"""Delegation limits: atomic revoke, expiry, action budget, increase probe.

Every row runs against the Surfpool fork with the real Eternal program.
No mocks. Raw program errors are printed verbatim.
"""
import sys
import os
import time

sys.path.insert(0, os.path.dirname(__file__))
import phoenix_fork as h  # noqa: E402

ROWS = []


def row(name, expected, actual, ok, risk):
    ROWS.append((name, expected, str(actual)[:70], ok, risk))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}: {str(actual)[:90]}")


def _cap(px=None, bps=300):
    px = px or h.mark_price()
    return h.price_ticks(px * (1 - bps / 10_000))


def delegated_market(session_kp, user_pk, ta, lots=1, cmd="place_market_order_delegated",
                     side="ask", price=None, cancel=True):
    payload = {
        "trader": str(user_pk), "trader_wallet": str(session_kp.pubkey()),
        "permission_account": str(h.permission_pda(user_pk, session_kp.pubkey())),
        "trader_account": str(ta), "perp_asset_map": str(h.PERP_ASSET_MAP),
        "orderbook": str(h.SOL_MARKET), "spline_collection": str(h.SOL_SPLINE),
        "global_trader_index": h.GTI, "active_trader_buffer": h.ATB,
        "side": side, "num_base_lots": lots, "cancel_existing": cancel,
    }
    if price is not None:
        payload["price_in_ticks"] = price
    return h.send([h.to_ix(h.build(cmd, payload)[0])], [session_kp], "probe")


def ensure_position(user_kp, ta, lots):
    have = h.read_positions(ta).get(0, 0)
    if have < lots:
        h._open_one(user_kp, ta, lots - have)
    return h.read_positions(ta).get(0, 0)


def main():
    user = h.keypair("phoenix_user")
    session = h.keypair("phoenix_session2")
    h.ensure_funded(session)
    ta = h.trader_pda(user.pubkey())
    h._patch_slots()
    print(f"position: {h.read_positions(ta)}")

    # --- A. atomic revoke ---------------------------------------------------
    h._patch_slots()
    h.ensure_permission(user, session.pubkey(), h.POSITION_AUTHORITY)
    bits = h.permission_bits(user.pubkey(), session.pubkey())
    ensure_position(user, ta, 1)
    before = h.read_positions(ta).get(0, 0)
    r = delegated_market(session, user.pubkey(), ta, 1, price=_cap())
    filled = h.read_positions(ta).get(0, 0) == before - 1
    row("granted key reduces", f"bits={h.POSITION_AUTHORITY}, fill",
        f"bits={bits}, filled={filled}", bits == h.POSITION_AUTHORITY and filled,
        "none")

    rv = h.revoke_session(user, session.pubkey(), ta)
    bits_after = h.permission_bits(user.pubkey(), session.pubkey())
    ensure_position(user, ta, 1)
    before = h.read_positions(ta).get(0, 0)
    r2 = delegated_market(session, user.pubkey(), ta, 1, price=_cap())
    refused = (r2.get("error") is not None or r2.get("err") is not None) and \
        h.read_positions(ta).get(0, 0) == before
    row("atomic revoke: bits zeroed and key refused", "bits=0, refused",
        f"bits={bits_after}, refused={refused}", bits_after == 0 and refused,
        "session keeps reduce authority")

    # --- B. expiry ----------------------------------------------------------
    h._patch_slots()
    now = int(time.time())
    h.ensure_permission(user, session.pubkey(), h.POSITION_AUTHORITY, expires_at=now - 60)
    ensure_position(user, ta, 1)
    before = h.read_positions(ta).get(0, 0)
    r = delegated_market(session, user.pubkey(), ta, 1, price=_cap())
    err = str(r.get("error") or r.get("err") or "")
    refused = bool(err) and h.read_positions(ta).get(0, 0) == before
    row("expired permission refused", "refused",
        err.split("Program log: ")[-1][:60] if err else "accepted", refused,
        "expired key still trading")
    h.ensure_permission(user, session.pubkey(), h.POSITION_AUTHORITY, expires_at=h.NO_EXPIRY)

    # --- C. action budget ---------------------------------------------------
    h._patch_slots()
    h.ensure_permission(user, session.pubkey(), h.POSITION_AUTHORITY, actions=1)
    ensure_position(user, ta, 2)
    before = h.read_positions(ta).get(0, 0)
    r1 = delegated_market(session, user.pubkey(), ta, 1, price=_cap())
    first = h.read_positions(ta).get(0, 0) == before - 1
    before2 = h.read_positions(ta).get(0, 0)
    r2 = delegated_market(session, user.pubkey(), ta, 1, price=_cap())
    err2 = str(r2.get("error") or r2.get("err") or "")
    second_refused = bool(err2) and h.read_positions(ta).get(0, 0) == before2
    row("action budget of 1", "1 fill then refused",
        f"first={first}, second_refused={second_refused}",
        first and second_refused, "unlimited signer actions")
    h.ensure_permission(user, session.pubkey(), h.POSITION_AUTHORITY, actions=None)

    # --- D. does the bit allow an increase? ---------------------------------
    h._patch_slots()
    ensure_position(user, ta, 1)
    before = h.read_positions(ta).get(0, 0)
    r = delegated_market(session, user.pubkey(), ta, 1, cmd="probe_market_order_delegated_open",
                         side="bid", price=_cap(h.mark_price(), bps=-500))
    err = str(r.get("error") or r.get("err") or "")
    after = h.read_positions(ta).get(0, 0)
    grew = after > before
    row("session key increases without ReduceOnly", "grows (finding)",
        f"position {before}->{after}" + (f" err={err.split('Program log: ')[-1][:40]}" if err else ""),
        grew, "session key can open risk")
    if grew:
        delegated_market(session, user.pubkey(), ta, after - before, price=_cap())
        print(f"  cleanup position: {h.read_positions(ta)}")

    print()
    w = max(len(x[0]) for x in ROWS) + 2
    print(f"{'test'.ljust(w)}{'expected'.ljust(26)}{'result'.ljust(6)}risk")
    for n, e, a, ok, risk in ROWS:
        print(f"{n.ljust(w)}{e.ljust(26)}{'PASS' if ok else 'FAIL':<6}{risk}")
    print(f"\n{sum(1 for x in ROWS if x[3])}/{len(ROWS)} passed")
    return 0 if all(x[3] for x in ROWS) else 1


if __name__ == "__main__":
    sys.exit(main())
