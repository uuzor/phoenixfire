"""Cancel unfilled requests: who may cancel, where the escrow goes.

closePositionRequest2 requires a valid keeper in the keeper slot (it is not an
Optional account on-chain, whatever the IDL says), so owner-only cancel is
rejected. The keeper path is FORK-KEEPER (dummy sig for a hardcoded key).
"""
import hashlib, json, sys
sys.path.insert(0, "/workspace/project/tests"); sys.path.insert(0, "/workspace/project/analysis"); sys.path.insert(0, "/workspace/project/keeper_sim")
import flows, keeper
from harness import (Fork, SIDE_LONG, POOL, CUSTODY_SOL, JUP, TOKEN_PROGRAM, SYSTEM_PROGRAM,
                     ATA_PROGRAM, event_authority, ata, probe_increase_ix, position_pda,
                     position_request_pda, owner_pda, REQUEST_CHANGE_INCREASE)
from solders.instruction import AccountMeta, Instruction
from solders.keypair import Keypair

IX_CLOSE2 = hashlib.sha256(b"global:close_position_request2").digest()[:8]
IX_PROBE_RAW = bytes([239, 149, 133, 105, 24, 141, 82, 126])
PROBE = keeper.__dict__.get("PERP_PROBE")


def cancel_ix(user, owner, owner_ata, pos, req, req_ata, who, who_signer):
    """probe_raw wrapper so the CPI carries (keeper, owner, ...) to close2."""
    inner = [who, owner, owner_ata, POOL, req, req_ata, pos, flows.WSOL,
             TOKEN_PROGRAM, SYSTEM_PROGRAM, ATA_PROGRAM, event_authority(), JUP]
    metas = [AccountMeta(user, True, True), AccountMeta(owner, False, True)]
    metas += [AccountMeta(p, who_signer and p == who and p != owner, True) for p in inner]
    payload = IX_PROBE_RAW + IX_CLOSE2 + (0).to_bytes(4, "little")
    from harness import PERP_PROBE as PP
    return Instruction(PP, payload, metas)


def bal(fk, k):
    return flows.lamports(fk, k)


def main():
    payer = Keypair.from_json(open("/workspace/project/keys/payer.json").read())
    keeper.fund(payer.pubkey(), 100_000_000_000); keeper.fund(keeper.KEEPER, 10_000_000)
    fk = Fork(payer=payer)
    user = payer.pubkey(); owner = owner_pda(user)
    pos = position_pda(owner, POOL, CUSTODY_SOL, CUSTODY_SOL, SIDE_LONG)
    owner_ata = ata(owner, flows.WSOL)
    out = {}

    def new_increase():
        cnt = flows._counter()
        req = position_request_pda(pos, cnt, REQUEST_CHANGE_INCREASE); ra = ata(req, flows.WSOL)
        fk.set_token_account(owner, flows.WSOL, 2_000_000_000)
        flows.fresh_oracle(150.0)
        r = fk.send([probe_increase_ix(user, owner, owner_ata, pos, req, ra, CUSTODY_SOL, CUSTODY_SOL,
                                      flows.WSOL, size_usd_delta=100_000_000, collateral_token_delta=500_000_000,
                                      side=SIDE_LONG, price_slippage=10**12, counter=cnt)], [payer], label="req")
        return req, ra, r["ok"]

    req, ra, ok = new_increase()
    print("[increase request]", ok, "escrow ata:", bal(fk, ra))
    before = bal(fk, owner_ata)

    # 1. owner-only: keeper slot = owner
    r = fk.send([cancel_ix(user, owner, owner_ata, pos, req, ra, owner, True)], [payer], label="owner_cancel")
    err = str(r["err"])
    print("[owner-only cancel]", "ok" if r["ok"] else "REJECTED", "InvalidKeeper" if "InvalidKeeper" in err else err[:80])
    out["owner_only"] = "rejected InvalidKeeper" if "InvalidKeeper" in err else ("ok" if r["ok"] else err[:80])

    # 2. attacker as keeper
    atk = Keypair()
    r = fk.send([cancel_ix(user, owner, owner_ata, pos, req, ra, atk.pubkey(), True)], [payer, atk], label="atk_cancel")
    err = str(r["err"])
    print("[attacker keeper cancel]", "ok" if r["ok"] else "REJECTED", "InvalidKeeper" if "InvalidKeeper" in err else err[:80])
    out["attacker_keeper"] = "rejected InvalidKeeper" if "InvalidKeeper" in err else ("ok" if r["ok"] else err[:80])

    # 3. real keeper key via FORK-KEEPER
    r = keeper.send_as_keeper([cancel_ix(user, owner, owner_ata, pos, req, ra, keeper.KEEPER, True)], payer, label="keeper_cancel")
    after = bal(fk, owner_ata)
    print("[keeper cancel]", "ok" if r["ok"] else "REJECTED", str(r["err"])[:100])
    print("  owner_ata delta:", None if after is None else after - before,
          " request gone:", fk.account(req) is None, " request ata gone:", fk.account(ra) is None)
    out["keeper_cancel"] = {"ok": r["ok"], "owner_ata_delta": None if after is None else after - before,
                            "request_closed": fk.account(req) is None}
    json.dump(out, open("/workspace/logs/a02_cancel.json", "w"), indent=1, default=str)





def trace():
    """Second run: measure every plausible refund destination around a keeper cancel."""
    payer = Keypair.from_json(open("/workspace/project/keys/payer.json").read())
    keeper.fund(payer.pubkey(), 100_000_000_000)
    fk = Fork(payer=payer)
    user = payer.pubkey(); owner = owner_pda(user)
    pos = position_pda(owner, POOL, CUSTODY_SOL, CUSTODY_SOL, SIDE_LONG)
    owner_ata = ata(owner, flows.WSOL)
    cnt = flows._counter()
    req = position_request_pda(pos, cnt, REQUEST_CHANGE_INCREASE); ra = ata(req, flows.WSOL)
    fk.set_token_account(owner, flows.WSOL, 2_000_000_000); flows.fresh_oracle(150.0)
    fk.send([probe_increase_ix(user, owner, owner_ata, pos, req, ra, CUSTODY_SOL, CUSTODY_SOL,
                               flows.WSOL, size_usd_delta=100_000_000, collateral_token_delta=500_000_000,
                               side=SIDE_LONG, price_slippage=10**12, counter=cnt)], [payer], label="req")
    cust_ta = keeper.custody_sol()["tokenAccount"]
    keys = {"owner_pda_lamports": owner, "owner_ata": owner_ata, "req_ata": ra, "custody_ta": cust_ta,
            "keeper_ata": ata(keeper.KEEPER, flows.WSOL), "payer_ata": ata(user, flows.WSOL)}
    before = {k: (bal(fk, v) or 0) for k, v in keys.items()}
    r = keeper.send_as_keeper([cancel_ix(user, owner, owner_ata, pos, req, ra, keeper.KEEPER, True)], payer)
    after = {k: (bal(fk, v) or 0) for k, v in keys.items()}
    print("cancel ok:", r["ok"])
    for k in keys:
        print(f"  {k:12s} {after[k]-before[k]:+d}")
    print("  request ata exists:", fk.account(ra) is not None)
    meta = (keeper.rpc("getTransaction", [str(r["sig"]), {"encoding": "json", "maxSupportedTransactionVersion": 0}])
            ["result"] or {}).get("meta") or {}
    for tag in ("preTokenBalances", "postTokenBalances"):
        print(f"  {tag}:")
        for b in meta.get(tag) or []:
            print("    ", {k: b.get(k) for k in ("accountIndex", "mint", "owner", "uiTokenAmount")})


if __name__ == "__main__" and len(sys.argv) > 1 and sys.argv[1] == "trace":
    pass


if __name__ == "__main__":
    (trace if len(sys.argv) > 1 and sys.argv[1] == "trace" else main)()
