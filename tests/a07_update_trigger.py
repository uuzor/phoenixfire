"""A07: native trigger -> updateDecreasePositionRequest2 via CPI -> keeper fill
executes under the UPDATED trigger. FORK-KEEPER (dummy sigs, patched keeper key).

Discriminator: at price 139 a stop at 130 must NOT fire (long: price <= trigger),
a stop at 140 MUST. Filling the updated request at 139 therefore only succeeds if
the update took effect. A fresh 120 request at 139 is the negative control.
"""
import json
import sys

sys.path.insert(0, "/workspace/project/tests")
sys.path.insert(0, "/workspace/project/analysis")
sys.path.insert(0, "/workspace/project/keeper_sim")

import flows
import keeper
from harness import Fork, SIDE_LONG, ata
from solders.keypair import Keypair


def tp(fk, req):
    r = flows.read_request(fk, req)
    return None if r is None else r.get("triggerPrice")


def fill(fk, payer, owner, pos, req, req_ata):
    return keeper.send_as_keeper([keeper.decrease_ix(owner, pos, req, req_ata,
                                                     ata(owner, flows.WSOL))], payer)


def main():
    payer = Keypair.from_json(open("/workspace/project/keys/payer.json").read())
    keeper.fund(payer.pubkey(), 100_000_000_000)
    keeper.fund(keeper.KEEPER, 10_000_000)
    fk = Fork(payer=payer)
    out = {}

    op = flows.open_position(fk, payer, side=SIDE_LONG, usd=100_000_000,
                             coll=500_000_000, price=150.0)
    print("[open]", op["ok"])
    if not op["ok"]:
        print(op); return
    owner, pos = op["owner"], op["pos"]

    ct = flows.create_trigger(fk, payer, owner, pos, trigger_price=130.0, side="long")
    print("[create trigger 130]", ct["ok"], "on-chain:", tp(fk, ct["req"]))
    req, req_ata = ct["req"], ct["req_ata"]

    # update is refused until the request is older than its execution window
    flows.advance(50, 150.0)
    ut = flows.update_trigger(fk, payer, owner, pos, req, 140.0)
    print("[update -> 140]", ut["ok"])
    after = tp(fk, req)
    print("[on-chain trigger after update]", after,
          "PASS" if after == 140_000_000 else "FAIL")
    out["trigger_before"], out["trigger_after"] = 130_000_000, after

    # negative control: fresh stop at 120, fill at 139
    ctl = flows.create_trigger(fk, payer, owner, pos, trigger_price=120.0, side="long")
    print("[control create 120]", ctl["ok"])
    flows.advance(5, 139.0)
    r1 = fill(fk, payer, owner, pos, ctl["req"], ctl["req_ata"])
    errs = [l for l in r1["logs"] if "Error Code" in l or "Left:" in l or "Right:" in l]
    print("[control fill @139 trigger=120]", "EXECUTED" if r1["ok"] else "rejected", errs[:3])
    out["control_120_at_139"] = "executed" if r1["ok"] else "rejected"

    # the updated request: 139 <= 140 fires
    flows.advance(5, 139.0)
    r2 = fill(fk, payer, owner, pos, req, req_ata)
    print("[fill @139 trigger=140]", "EXECUTED" if r2["ok"] else "rejected", str(r2["err"])[:160])
    for l in r2["logs"]:
        if any(k in l for k in ("Exit price", "Amount out", "Error Code", "Pnl", "pnl")):
            print("   ", l)
    out["updated_140_at_139"] = "executed" if r2["ok"] else "rejected"
    out["position_after"] = flows.read_position(fk, pos)
    json.dump(out, open("/workspace/logs/a07.json", "w"), indent=1, default=str)


if __name__ == "__main__":
    main()
