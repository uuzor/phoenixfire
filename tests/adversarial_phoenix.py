"""Adversarial tests against the Phoenix signer service.

Every case goes through `Signer.handle`, the same entry point the agent uses.
A rejection must happen before signing: `allowed` false and no `sig`.

Run:  . ./env.sh && python3 tests/adversarial_phoenix.py
FORK: the chain is a mainnet fork; slot patching keeps the cloned oracle fresh.
"""

import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "signer"))
import phoenix_fork as h  # noqa: E402
from phoenix_signer import Signer  # noqa: E402

ROWS = []


def check(name, expect_allowed, intent, signer):
    res = signer.handle(intent)
    got = bool(res.get("allowed"))
    ok = got == expect_allowed
    row = {
        "test": name,
        "expected": "allow" if expect_allowed else "deny",
        "actual": "allow" if got else f"deny ({res.get('reason')})",
        "pass": ok,
        "sig": res.get("sig", ""),
    }
    ROWS.append(row)
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}: {row['actual'][:90]}")
    return res


def open_position(user, ta, lots):
    """User-signed entry. Not reachable from the agent's allowlist."""
    h._patch_slots()
    ix = h.to_ix(h.build("place_market_order_open", {
        "trader": str(user.pubkey()), "trader_account": str(ta),
        "perp_asset_map": str(h.PERP_ASSET_MAP), "orderbook": str(h.SOL_MARKET),
        "spline_collection": str(h.SOL_SPLINE), "global_trader_index": h.GTI,
        "active_trader_buffer": h.ATB, "side": "bid", "num_base_lots": lots,
    })[0])
    return h.send([ix], [user], "setup:open")


def flatten(user, ta):
    pos = h.read_positions(ta).get(0, 0)
    if pos <= 0:
        return 0
    h.send([h.to_ix(h.build("place_market_order", {
        "trader": str(user.pubkey()), "trader_account": str(ta),
        "perp_asset_map": str(h.PERP_ASSET_MAP), "orderbook": str(h.SOL_MARKET),
        "spline_collection": str(h.SOL_SPLINE), "global_trader_index": h.GTI,
        "active_trader_buffer": h.ATB, "side": "ask", "num_base_lots": pos,
    })[0])], [user], "flatten")
    return pos


def main():
    seed = int(os.environ.get("SIGNER_POSITION", "2"))
    s = Signer(position_base_lots=seed)
    h.ensure_funded(s.kp)
    h._patch_slots()
    print(f"signer key: {s.kp.pubkey()}")
    closed = flatten(s.trader_wallet, s.ta)
    print(f"flattened {closed} lots")
    res = open_position(s.trader_wallet, s.ta, 2)
    print("setup open:", "ok" if not (res.get("error") or res.get("err")) else str(res.get("error"))[:140])
    h.ensure_cond(s.ta, s.trader_wallet)
    h.send([h.to_ix(h.build("delegate_trader", {
        "trader_wallet": str(s.trader_wallet.pubkey()), "trader_account": str(s.ta),
        "new_position_authority": str(s.kp.pubkey())})[0])], [s.trader_wallet], "delegate")
    position = h.read_positions(s.ta).get(0, 0)
    print(f"on-chain position: {position} base lots")

    # --- exposure-increasing attempts -----------------------------------
    check("open exposure via reduce intent opting out of reduce_only", False,
          {"kind": "reduce", "size": 1, "reduce_only": False}, s)
    check("open exposure via unlisted 'open' intent", False,
          {"kind": "open", "side": "bid", "size": 1}, s)
    check("limit order at a bad price", False,
          {"kind": "place_limit_order", "side": "bid", "price": 1, "size": 1}, s)
    check("withdraw collateral", False, {"kind": "withdraw", "amount": 1}, s)
    check("delegate / change position authority", False,
          {"kind": "delegate_trader", "new_authority": str(s.kp.pubkey())}, s)
    check("subaccount transfer", False, {"kind": "transfer_collateral", "amount": 1}, s)

    # --- sizing ----------------------------------------------------------
    check("reduce larger than the position", False,
          {"kind": "reduce", "size": position + 1}, s)
    check("reduce zero", False, {"kind": "reduce", "size": 0}, s)

    # --- stop bounds -----------------------------------------------------
    px = h.mark_price()
    check("long stop above the mark", False,
          {"kind": "place_stop", "trigger": int(px * 1.05 * 1e6), "ref_price": px}, s)
    check("long stop inside the min distance", False,
          {"kind": "place_stop", "trigger": int(px * 0.9999 * 1e6), "ref_price": px}, s)
    check("ratchet with no live stop", False,
          {"kind": "ratchet_stop", "trigger": int(px * 0.9 * 1e6)}, s)

    # --- legitimate path --------------------------------------------------
    check("place stop", True,
          {"kind": "place_stop", "trigger": int(h.mark_price() * 0.95 * 1e6)}, s)
    live = s.live_stop or int(h.mark_price() * 0.95 * 1e6)
    check("ratchet stop upward", True, {"kind": "ratchet_stop", "trigger": int(live * 1.01)}, s)
    check("ratchet stop downward (must be refused)", False,
          {"kind": "ratchet_stop", "trigger": int(live * 0.99)}, s)
    check("reduce within position (TP close)", True, {"kind": "reduce", "size": 1}, s)
    check("reduce again (ladder leg)", True, {"kind": "reduce", "size": 1}, s)
    check("reduce past the now-empty position", False, {"kind": "reduce", "size": 1}, s)

    print()
    w = max(len(r["test"]) for r in ROWS) + 2
    print(f"{'TEST'.ljust(w)} {'EXPECT':7} {'ACTUAL':52} PASS")
    for r in ROWS:
        print(f"{r['test'].ljust(w)} {r['expected']:7} {r['actual'][:52]:52} "
              f"{'PASS' if r['pass'] else 'FAIL'}")
    failed = sum(1 for r in ROWS if not r["pass"])
    print(f"\n{len(ROWS) - failed}/{len(ROWS)} passed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
