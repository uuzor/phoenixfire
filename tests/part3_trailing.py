"""Part 3: trailing stop end to end, PDA owner vs EOA owner, long and short.

Engine ratchets the stop -> updateDecreasePositionRequest2 -> price crosses ->
keeper fills -> proceeds to the owner. Includes the pinned fee transfer and the
price floor from Part 2. Every keeper leg is FORK-KEEPER.
"""
import json, sys
sys.path.insert(0, "/workspace/project/tests"); sys.path.insert(0, "/workspace/project/analysis"); sys.path.insert(0, "/workspace/project/keeper_sim")
import flows, keeper
from harness import (Fork, SIDE_LONG, SIDE_SHORT, POOL, CUSTODY_SOL, JUP, TOKEN_PROGRAM,
                     SYSTEM_PROGRAM, ATA_PROGRAM, PERPETUALS, event_authority, ata,
                     position_pda, position_request_pda, owner_pda, REQUEST_CHANGE_INCREASE)
from solders.instruction import AccountMeta, Instruction
from solders.keypair import Keypair
from solders.pubkey import Pubkey

IX_INCREASE_MARKET_REQ = bytes([184, 85, 199, 24, 105, 171, 156, 56])
FEE_ACCOUNT = Pubkey.from_string("9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM")
FEE_LAMPORTS = 100_000  # pinned, tiny


def direct_increase_ix(owner, funding, pos, req, req_ata, size, coll, side, slip, counter):
    data = (IX_INCREASE_MARKET_REQ + size.to_bytes(8, "little") + coll.to_bytes(8, "little")
            + bytes([side]) + slip.to_bytes(8, "little") + b"\x00" + counter.to_bytes(8, "little"))
    # AccountMeta order is (pubkey, is_signer, is_writable)
    metas = [AccountMeta(owner, True, True), AccountMeta(funding, False, True),
             AccountMeta(PERPETUALS, False, False), AccountMeta(POOL, False, True),
             AccountMeta(pos, False, True), AccountMeta(req, False, True),
             AccountMeta(req_ata, False, True), AccountMeta(CUSTODY_SOL, False, False),
             AccountMeta(CUSTODY_SOL, False, False), AccountMeta(flows.WSOL, False, False),
             AccountMeta(JUP, False, False), AccountMeta(TOKEN_PROGRAM, False, False),
             AccountMeta(ATA_PROGRAM, False, False), AccountMeta(SYSTEM_PROGRAM, False, False),
             AccountMeta(event_authority(), False, False), AccountMeta(JUP, False, False)]
    return Instruction(JUP, data, metas)


def fee_ix(owner_ata, owner, amount=FEE_LAMPORTS, mint=None):
    """Pinned fee as a native lamport transfer: no ATA or mint needed, so it cannot
    be blocked by a missing token account. Owner signs."""
    return Instruction(SYSTEM_PROGRAM, bytes([2, 0, 0, 0]) + amount.to_bytes(8, "little"),
                       [AccountMeta(owner, True, True), AccountMeta(FEE_ACCOUNT, False, True)])


def run_leg(kind, side, price_up, price_down):
    """kind = 'pda' | 'eoa'. Longs are collateralised in SOL, shorts in USDC."""
    from harness import CUSTODY_USDC, USDC_MINT
    user = Keypair()
    keeper.fund(user.pubkey(), 50_000_000_000)
    fk = Fork(payer=user)
    owner = owner_pda(user.pubkey()) if kind == "pda" else user.pubkey()
    s_ = SIDE_LONG if side == "long" else SIDE_SHORT
    coll_cust = CUSTODY_SOL if side == "long" else CUSTODY_USDC
    mint = flows.WSOL if side == "long" else USDC_MINT
    pos = position_pda(owner, POOL, CUSTODY_SOL, coll_cust, s_)
    funding = ata(owner, mint)
    fk.set_account(owner, 3_000_000_000)
    fk.set_token_account(owner, mint, 3_000_000_000)
    flows.fresh_oracle(150.0)
    cnt = flows._counter()
    req = position_request_pda(pos, cnt, REQUEST_CHANGE_INCREASE); ra = ata(req, mint)
    outcome = {"owner_kind": kind, "side": side}

    if kind == "pda":
        from harness import probe_increase_ix
        r = fk.send([probe_increase_ix(user.pubkey(), owner, funding, pos, req, ra, CUSTODY_SOL,
                                       coll_cust, mint, size_usd_delta=100_000_000,
                                       collateral_token_delta=500_000_000, side=s_,
                                       price_slippage=10**12, counter=cnt)], [user], label="entry")
    else:
        ix = flows.increase_ix_direct(user, funding, pos, req, ra, 100_000_000, 500_000_000,
                                      s_, 10**12, cnt, collateral=coll_cust, mint=mint)
        r = fk.send([ix], [user], label="entry")
    if not r["ok"]:
        outcome.update(ok=False, stage="entry", err=str(r["err"])[:260])
        return outcome
    flows.advance(5, 150.0)
    f = keeper.send_as_keeper([keeper.increase_ix(owner, pos, req, ra, collateral=coll_cust)], user)
    if not f["ok"]:
        outcome.update(ok=False, stage="entry_fill", err=str(f["err"])[:260])
        return outcome
    outcome["entry"] = "filled"

    # ---- trailing stop: create 10% away, ratchet to 5%, then cross ----
    start_px = 135.0 if side == "long" else 165.0
    trail_px = 142.0 if side == "long" else 158.0
    slip = flows.price_floor(150.0, side)
    if kind == "pda":
        ct = flows.create_trigger(fk, user, owner, pos, start_px, side=side,
                                  slippage=None, collateral=coll_cust, mint=mint)
        req2, ra2 = ct["req"], ct["req_ata"]
        trig_ok = ct["ok"]
    else:
        d = flows.create_trigger_direct(user, pos, start_px, side=side,
                                        collateral=coll_cust, desired_mint=mint, slippage=slip)
        t = fk.send([d["ix"]], [user], label="trigger")
        req2, ra2, trig_ok = d["req"], d["req_ata"], t["ok"]
        if not t["ok"]:
            outcome.update(ok=False, stage="trigger", err=str(t["err"])[:260])
            return outcome
    if not trig_ok:
        err = ct.get("err") if kind == "pda" else "see above"
        outcome.update(ok=False, stage="trigger", err=str(err)[:300])
        return outcome
    outcome["trigger_before"] = flows.read_request(fk, req2)["triggerPrice"]

    flows.advance(50, price_up)
    if kind == "pda":
        ut = flows.update_trigger(fk, user, owner, pos, req2, trail_px)
        upd_ok = ut["ok"]
    else:
        u = fk.send([flows.update_trigger_direct(user, pos, req2, trail_px)], [user], label="update")
        upd_ok = u["ok"]
    if not upd_ok:
        outcome.update(ok=False, stage="update", err=str(u.get("err") if kind == "eoa" else ut.get("err"))[:200])
        return outcome
    outcome["trigger_after"] = flows.read_request(fk, req2)["triggerPrice"]
    outcome["trigger"] = outcome["trigger_after"]

    flows.advance(5, price_down)
    fill = keeper.send_as_keeper([keeper.decrease_ix(owner, pos, req2, ra2, ata(owner, mint),
                                                     collateral=coll_cust)], user)
    for l in fill["logs"]:
        if "Amount out" in l:
            outcome["amount_out"] = int(l.split(":")[-1])
    outcome.update(ok=fill["ok"], stage="fill",
                   fill="filled" if fill["ok"] else str(fill["err"])[:200])
    if kind == "eoa":
        fee = fk.send([fee_ix(ata(owner, mint), owner, mint=mint)], [user], label="fee")
        outcome["fee_ix"] = fee["ok"]
        if not fee["ok"]:
            print("   [fee] error:", str(fee["err"])[:300])
    else:
        # The PDA would have to sign the token transfer via invoke_signed; the
        # probe program does not expose a token-program CPI, so this leg is not
        # exercised. Not a failure of the fee design, a gap in the harness.
        outcome["fee_ix"] = "not run (needs invoke_signed)"
    outcome["position"] = flows.read_position(fk, pos)
    return outcome


def main():
    rows = []
    for kind in ("pda", "eoa"):
        for side in ("long", "short"):
            up, down = (160.0, 140.0) if side == "long" else (140.0, 160.0)
            try:
                r = run_leg(kind, side, up, down)
            except Exception as e:
                r = {"ok": False, "stage": "exception", "err": repr(e)[:200]}
            rows.append(r)
            print(f"[{kind}/{side}] stage={r.get('stage')} ok={r.get('ok')} "
                  f"fill={r.get('fill')} err={str(r.get('err'))[:170]}")
            if not r.get("ok"):
                import re
                m = re.search(r"caused by account: ([a-zA-Z_]+)\. Error Code: ([A-Za-z]+)", str(r.get("err")))
                if m: print("   failing account:", m.group(1), m.group(2))
    print("\n| owner | side | trigger | fill | amount out | fee ix |")
    print("|---|---|---|---|---|---|")
    for r in rows:
        print(f"| {r.get('owner_kind')} | {r.get('side')} | {r.get('trigger')} | "
              f"{r.get('fill')} | {r.get('amount_out')} | {r.get('fee_ix')} |")
    json.dump(rows, open("/workspace/logs/part3.json", "w"), indent=1, default=str)


if __name__ == "__main__":
    main()
