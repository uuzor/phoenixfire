"""Expiry path + cancelling a decrease/trigger request.

Q: a PDA-owned request that is never filled - can the owner get the escrow back?
A: not alone. closePositionRequest2 requires a valid keeper even for the owner, so
   without keeper participation the escrow is stuck. With the keeper it returns to
   the PDA as native lamports.
FORK-KEEPER for every keeper leg.
"""
import json, sys
sys.path.insert(0, "/workspace/project/tests"); sys.path.insert(0, "/workspace/project/analysis"); sys.path.insert(0, "/workspace/project/keeper_sim")
import flows, keeper
from harness import (Fork, SIDE_LONG, POOL, CUSTODY_SOL, JUP, TOKEN_PROGRAM, SYSTEM_PROGRAM,
                     ATA_PROGRAM, event_authority, ata, probe_increase_ix, position_pda,
                     position_request_pda, owner_pda, REQUEST_CHANGE_INCREASE)
from a02_cancel import cancel_ix
from solders.keypair import Keypair
from solders.pubkey import Pubkey


def main():
    payer = Keypair.from_json(open("/workspace/project/keys/payer.json").read())
    keeper.fund(payer.pubkey(), 100_000_000_000); keeper.fund(keeper.KEEPER, 10_000_000)
    fk = Fork(payer=payer)
    user = payer.pubkey(); owner = owner_pda(user)
    pos = position_pda(owner, POOL, CUSTODY_SOL, CUSTODY_SOL, SIDE_LONG)
    owner_ata = ata(owner, flows.WSOL)
    out = {}

    # a position to hang a trigger on
    op = flows.open_position(fk, payer, usd=100_000_000, coll=500_000_000, price=150.0)
    print("[open]", op["ok"])
    if not op["ok"]:
        print(op); return
    pos = op["pos"]

    # ---- 1. cancel an UNFILLED decrease/trigger request ----
    ct = flows.create_trigger(fk, payer, owner, pos, trigger_price=90.0, side="long")
    print("[trigger request]", ct["ok"])
    before_pda = flows.lamports(fk, owner)
    r = keeper.send_as_keeper([cancel_ix(user, owner, owner_ata, pos, ct["req"], ct["req_ata"],
                                         keeper.KEEPER, True)], payer)
    after_pda = flows.lamports(fk, owner)
    print("[cancel trigger request] keeper:", "ok" if r["ok"] else str(r["err"])[:120],
          " pda delta:", None if after_pda is None else after_pda - (before_pda or 0))
    out["cancel_trigger"] = {"ok": r["ok"], "pda_delta": None if after_pda is None else after_pda - (before_pda or 0),
                             "request_closed": fk.account(ct["req"]) is None}

    # ---- 2. expiry: create, never fill, wait past max_request_execution_sec ----
    cnt = flows._counter()
    req = position_request_pda(pos, cnt, REQUEST_CHANGE_INCREASE); ra = ata(req, flows.WSOL)
    fk.set_token_account(owner, flows.WSOL, 2_000_000_000); flows.fresh_oracle(150.0)
    r = fk.send([probe_increase_ix(user, owner, owner_ata, pos, req, ra, CUSTODY_SOL, CUSTODY_SOL,
                                   flows.WSOL, size_usd_delta=50_000_000, collateral_token_delta=200_000_000,
                                   side=SIDE_LONG, price_slippage=10**12, counter=cnt)], [payer], label="req")
    print("[expiring request]", r["ok"], "escrow:", flows.lamports(fk, ra))
    flows.advance(120, 150.0)

    fill = keeper.send_as_keeper([keeper.increase_ix(owner, pos, req, ra)], payer)
    errs = [l for l in fill["logs"] if "Error Code" in l]
    print("[fill after expiry]", "ok" if fill["ok"] else "rejected", errs[:1])
    out["fill_after_expiry"] = "ok" if fill["ok"] else (errs[0][:120] if errs else str(fill["err"])[:120])

    owner_only = fk.send([cancel_ix(user, owner, owner_ata, pos, req, ra, owner, True)], [payer], label="owner_cancel")
    e = str(owner_only["err"])
    print("[owner-only cancel of expired request]", "ok" if owner_only["ok"] else "REJECTED",
          "InvalidKeeper" if "InvalidKeeper" in e else e[:100])
    out["owner_only_expired"] = "rejected InvalidKeeper" if "InvalidKeeper" in e else ("ok" if owner_only["ok"] else e[:100])

    before_pda = flows.lamports(fk, owner)
    k = keeper.send_as_keeper([cancel_ix(user, owner, owner_ata, pos, req, ra, keeper.KEEPER, True)], payer)
    after_pda = flows.lamports(fk, owner)
    print("[keeper cancel of expired request]", "ok" if k["ok"] else str(k["err"])[:120],
          " pda delta:", None if after_pda is None else after_pda - (before_pda or 0))
    out["keeper_cancel_expired"] = {"ok": k["ok"], "pda_delta": None if after_pda is None else after_pda - (before_pda or 0)}
    json.dump(out, open("/workspace/logs/a03_expiry.json", "w"), indent=1, default=str)


if __name__ == "__main__":
    main()
