"""Intent-only strategy agent.

This process holds no key. It reads prices, decides what it wants, and sends
intents to the signer service over a pipe. Everything that can move money is
decided on the other side of that pipe.

Run:  . ./env.sh && SIGNER_POSITION=1 python3 signer/phoenix_agent.py
"""

import json
import os
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
SIGNER = os.path.join(HERE, "phoenix_signer.py")
TAPE = os.path.join(HERE, "..", "target", "debug", "tape_runner")


class SignerClient:
    def __init__(self, position):
        env = {**os.environ, "SIGNER_POSITION": str(position)}
        self.p = subprocess.Popen(
            [sys.executable, SIGNER], stdin=subprocess.PIPE,
            stdout=subprocess.PIPE, text=True, env=env,
        )

    def send(self, intent):
        self.p.stdin.write(json.dumps(intent) + "\n")
        self.p.stdin.flush()
        return json.loads(self.p.stdout.readline())

    def close(self):
        self.p.stdin.close()
        self.p.wait(timeout=10)


def mark_price():
    import urllib.request
    with urllib.request.urlopen(
        "https://perp-api.phoenix.trade/v1/market/SOL/mark-price", timeout=20
    ) as r:
        j = json.loads(r.read())
    if isinstance(j.get("markPrice"), dict):
        return float(j["markPrice"]["price"])
    for k in ("markPrice", "mark_price", "price"):
        if isinstance(j.get(k), (int, float)):
            return float(j[k])
    raise RuntimeError("no mark price")


def main():
    position = int(os.environ.get("SIGNER_POSITION", "1"))
    trail_bps = int(os.environ.get("TRAIL_BPS", "200"))
    entry = mark_price()
    client = SignerClient(position)
    print(f"agent: entry {entry:.2f}, trail {trail_bps}bps, position {position}")

    stop = int(entry * (1 - trail_bps / 10_000) * 1_000_000)
    r = client.send({"kind": "place_stop", "trigger": stop})
    print(f"  intent place_stop {stop} -> {r.get('reason')}")
    if not r.get("allowed"):
        client.close()
        return
    live = stop

    tape = [entry, entry * 1.01, entry * 1.02, entry * 1.015, entry * 0.99, entry * 0.90]
    p = subprocess.Popen([TAPE, "long", str(entry), str(trail_bps), "2", "60", "100"],
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    now = int(time.time())
    for i, px in enumerate(tape):
        p.stdin.write(f"{now},{now},{px},5\n")
        p.stdin.flush()
        j = json.loads(p.stdout.readline())
        print(f"  tick {i} px={px:.2f} trigger={j['trigger']} crossed={j['crossed']}")
        for a in j["actions"]:
            if a["kind"] != "update_trigger" or a["trigger"] <= live:
                continue
            r = client.send({"kind": "ratchet_stop", "trigger": a["trigger"]})
            print(f"    intent ratchet_stop {a['trigger']} -> {r.get('reason')}")
            if r.get("allowed"):
                live = a["trigger"]
        if j["crossed"]:
            r = client.send({"kind": "reduce", "size": position})
            print(f"    intent reduce {position} -> {r.get('reason')}")
            break
    p.stdin.close()
    client.close()


if __name__ == "__main__":
    main()
