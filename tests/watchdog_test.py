"""Watchdog: a dead monitor must be visible, not silent."""
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from signer.watchdog import Heartbeat, Watchdog  # noqa: E402

ROWS = []


def row(name, expected, actual, ok, risk):
    ROWS.append((name, expected, str(actual)[:70], ok, risk))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}: {str(actual)[:100]}")


def main():
    path = "/tmp/phoenix_watchdog_test.beat"
    if os.path.exists(path):
        os.remove(path)

    hb = Heartbeat(path=path, max_age=30)
    fired = []
    wd = Watchdog(hb, notifier=fired.append)

    rec = wd.check()
    row("no heartbeat yet", "not ok", rec["msg"], not rec["ok"], "monitor never started")

    hb.beat("tick")
    rec = wd.check()
    row("fresh heartbeat", "ok", f"age={rec.get('age'):.1f}s", rec["ok"], "false alarm")

    hb.beat("tick")
    with open(path, "w") as f:
        import json
        json.dump({"ts": time.time() - 120, "note": "stalled"}, f)
    n0 = len(fired)
    rec = wd.check()
    row("stalled monitor", "not ok + alert", rec["msg"],
        (not rec["ok"]) and len(fired) == n0 + 1, "dead monitor invisible")

    n1 = len(fired)
    rec = wd.check()
    row("alert is not repeated every poll", "no new alert", f"{len(fired) - n1} new",
        len(fired) == n1, "alert storm")

    hb.beat("recovered")
    rec = wd.check()
    row("recovers on a new beat", "ok", f"age={rec.get('age'):.1f}s", rec["ok"], "stuck alert")

    os.remove(path)
    print()
    w = max(len(x[0]) for x in ROWS) + 2
    print(f"{'test'.ljust(w)}{'expected'.ljust(24)}{'result'.ljust(6)}risk")
    for n, e, a, ok, risk in ROWS:
        print(f"{n.ljust(w)}{e.ljust(24)}{'PASS' if ok else 'FAIL':<6}{risk}")
    print(f"\n{sum(1 for x in ROWS if x[3])}/{len(ROWS)} passed")
    return 0 if all(x[3] for x in ROWS) else 1


if __name__ == "__main__":
    sys.exit(main())
