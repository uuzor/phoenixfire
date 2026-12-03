"""A15b: drive a real liquidation, then check what the trailing stop does afterwards.

Answers the ordering question: if the position is liquidated, does a stop crank
still fire, or is it refused?
"""
import json, sys
sys.path.insert(0, "/workspace/project/tests"); sys.path.insert(0, "/workspace/project/analysis"); sys.path.insert(0, "/workspace/project/keeper_sim")
import flows, keeper
from harness import (Fork, SIDE_LONG, POOL, CUSTODY_SOL, JUP, TOKEN_PROGRAM, SYSTEM_PROGRAM,
                     ATA_PROGRAM, PERPETUALS, event_authority)
from solders.instruction import AccountMeta, Instruction
from solders.keypair import Keypair

D_LIQ = keeper.D["liquidate_full_position4"] if "liquidate_full_position4" in keeper.D else None
if D_LIQ is None:
    import hashlib
    D_LIQ = hashlib.sha256(b"global:liquidate_full_position4").digest()[:8]


def liq_ix(pos, collateral=CUSTODY_SOL):
    ta = keeper.pda([b"transfer_authority"], JUP)
    c, col = keeper.custody_at(CUSTODY_SOL), keeper.custody_at(collateral)
    metas = [AccountMeta(keeper.KEEPER, True, False), AccountMeta(PERPETUALS, False, False),
             AccountMeta(POOL, False, True), AccountMeta(pos, False, True),
             AccountMeta(CUSTODY_SOL, False, True),
             AccountMeta(keeper.Pubkey.from_string(c["dovesAgOracle"]), False, False),
             AccountMeta(keeper.Pubkey.from_string(c["oracle"]["oracleAccount"]), False, False),
             AccountMeta(collateral, False, True),
             AccountMeta(keeper.Pubkey.from_string(col["dovesAgOracle"]), False, False),
             AccountMeta(keeper.Pubkey.from_string(col["oracle"]["oracleAccount"]), False, False),
             AccountMeta(keeper.Pubkey.from_string(col["tokenAccount"]), False, True),
             AccountMeta(event_authority(), False, False), AccountMeta(JUP, False, False)]
    return Instruction(JUP, D_LIQ, metas)


def main():
    user = Keypair(); keeper.fund(user.pubkey(), 50_000_000_000)
    fk = Fork(payer=user)
    op = flows.open_position(fk, payer=user, usd=100_000_000, coll=500_000_000, price=150.0)
    print("[open]", op["ok"])
    if not op["ok"]:
        print(op); return
    pos, owner = op["pos"], op["owner"]
    ct = flows.create_trigger(fk, user, owner, pos, 100.0, side="long")
    print("[native stop at 100]", ct["ok"])
    before = flows.read_position(fk, pos)
    print("[position]", {k: before[k] for k in ("sizeUsd", "collateralUsd", "price")})

    flows.advance(30, 40.0)          # deep drop: collateral should fall under maintenance
    after_drop = flows.read_position(fk, pos)
    print("[after drop to 40]", {k: after_drop[k] for k in ("sizeUsd", "collateralUsd")})
    liq = keeper.send_as_keeper([liq_ix(pos)], user)
    errs = [l for l in liq["logs"] if "Error Code" in l]
    print("[liquidate]", "ok" if liq["ok"] else "REJECTED", (errs[:1] or [str(liq["err"])[:140]])[0][:150])
    post = flows.read_position(fk, pos)
    print("[position after liquidation]", None if post is None else
          {k: post[k] for k in ("sizeUsd", "collateralUsd")})

    ut = flows.update_trigger(fk, user, owner, pos, ct["req"], 110.0)
    ue = [l for l in ut["logs"] if "Error Code" in l]
    print("[stop crank after liquidation]", "ok" if ut["ok"] else "REJECTED",
          (ue[:1] or [str(ut.get("err"))[:140]])[0][:150])
    json.dump({"liquidated": liq["ok"], "position_after": None if post is None else
               {k: str(post[k]) for k in ("sizeUsd", "collateralUsd")},
               "crank_after": "ok" if ut["ok"] else str((ue[:1] or [ut.get("err")])[:1])[:160]},
              open("/workspace/logs/a15_liquidation.json", "w"), indent=1)


if __name__ == "__main__":
    main()
