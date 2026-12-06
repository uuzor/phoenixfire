"""Extra policy tests: worst price, rate limit, replay, expiry.

Run:  . ./env.sh && python3 tests/policy_extras.py
FORK: chain is a mainnet fork.
"""

import base64
import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "signer"))
import phoenix_fork as h
from solders.compute_budget import set_compute_unit_limit  # noqa: E402
from phoenix_signer import Signer  # noqa: E402
from solders.hash import Hash  # noqa: E402
from solders.message import Message  # noqa: E402
from solders.transaction import Transaction  # noqa: E402

ROWS = []


def row(name, expected, actual, ok, risk):
    ROWS.append((name, expected, actual, ok, risk))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}: {actual}")


def open_position(user, ta, lots):
    h._patch_slots()
    return h.send([h.to_ix(h.build("place_market_order_open", {
        "trader": str(user.pubkey()), "trader_account": str(ta),
        "perp_asset_map": str(h.PERP_ASSET_MAP), "orderbook": str(h.SOL_MARKET),
        "spline_collection": str(h.SOL_SPLINE), "global_trader_index": h.GTI,
        "active_trader_buffer": h.ATB, "side": "bid", "num_base_lots": lots,
    })[0])], [user], "open")


def main():
    s = Signer(position_base_lots=1)
    h.ensure_funded(s.kp)
    h._patch_slots()
    # Create a live permission account for the session. Without it, revoking
    # the delegation leaves the key with no authority at all, and the 5a check
    # would be testing an empty account rather than a stale live permission.
    h.ensure_permission(s.trader_wallet, s.kp.pubkey(),
                        h.POSITION_AUTHORITY | h.STOP_LOSS_PERMISSION)
    open_position(s.trader_wallet, s.ta, 1)
    h.send([h.to_ix(h.build("delegate_trader", {
        "trader_wallet": str(s.trader_wallet.pubkey()), "trader_account": str(s.ta),
        "new_position_authority": str(s.kp.pubkey())})[0])], [s.trader_wallet], "delegate")
    print(f"position: {h.read_positions(s.ta)}")

    # 1. worst price: reference far from the mark
    px = h.mark_price()
    r = s.handle({"kind": "reduce", "size": 1, "ref_price": px * 0.80})
    row("reduce with reference 20% off the mark", "deny", r.get("reason"),
        not r["allowed"], "slippage beyond cap")

    # 2. no reference at all: still bounded by the on-chain price cap, so the
    # order either fills inside the cap or rests. Neither can fill worse.
    r = s.handle({"kind": "reduce", "size": 1})
    bounded = r["allowed"] or "no fill" in (r.get("reason") or "")
    row("reduce with no reference price", "allow or bounded rest", r.get("reason"),
        bounded, "no unbounded fill")

    # 3. rate limit
    s.policy.max_intents_per_min = 3
    s.recent.clear()
    last = None
    for _ in range(4):
        last = s.handle({"kind": "reduce", "size": 999})
    row("4th intent inside the minute", "deny", last.get("reason"),
        not last["allowed"] and "rate" in last.get("reason", ""), "spam crank")

    # 4. replay: resend the same signed transaction
    open_position(s.trader_wallet, s.ta, 1)
    bh = h.rpc("getLatestBlockhash", [{"commitment": "confirmed"}])["value"]["blockhash"]
    ix = h.to_ix(h.build("place_market_order", {
        "trader": str(s.trader_wallet.pubkey()), "trader_account": str(s.ta),
        "perp_asset_map": str(h.PERP_ASSET_MAP), "orderbook": str(h.SOL_MARKET),
        "spline_collection": str(h.SOL_SPLINE), "global_trader_index": h.GTI,
        "active_trader_buffer": h.ATB, "side": "ask", "num_base_lots": 1,
    })[0])
    msg = Message.new_with_blockhash([set_compute_unit_limit(1_400_000), ix],
                                    s.trader_wallet.pubkey(), Hash.from_string(bh))
    tx = Transaction.new_unsigned(msg)
    tx.sign([s.trader_wallet], Hash.from_string(bh))
    raw = base64.b64encode(bytes(tx)).decode()
    h.rpc("sendTransaction", [raw, {"encoding": "base64", "preflightCommitment": "confirmed"}])
    time.sleep(1.0)
    err = None
    try:
        h.rpc("sendTransaction", [raw, {"encoding": "base64", "preflightCommitment": "confirmed"}])
    except RuntimeError as e:
        err = str(e)
    row("replay of the same signed tx", "deny", (err or "accepted")[:60],
        err is not None, "double execution")

    # 5a. revoking the delegation does NOT clear an existing permission account.
    h.send([h.to_ix(h.build("delegate_trader", {
        "trader_wallet": str(s.trader_wallet.pubkey()), "trader_account": str(s.ta),
        "new_position_authority": str(s.trader_wallet.pubkey())})[0])],
        [s.trader_wallet], "revoke")
    open_position(s.trader_wallet, s.ta, 1)
    s.policy.max_intents_per_min = 30
    s.recent.clear()
    r = s.handle({"kind": "reduce", "size": 1})
    row("revoke delegation, permission left live", "allow (finding)",
        (r.get("reason") or "")[:60], r["allowed"], "stale permission account")

    # 5b. zeroing the permission bits is what actually stops the session key.
    h.ensure_permission(s.trader_wallet, s.kp.pubkey(), 0)
    open_position(s.trader_wallet, s.ta, 1)
    s.recent.clear()
    r = s.handle({"kind": "reduce", "size": 1})
    row("revoke + zero permission", "deny", (r.get("reason") or "")[:60],
        not r["allowed"], "session still trading")

    print()
    w = max(len(x[0]) for x in ROWS) + 2
    for n, e, a, ok, risk in ROWS:
        print(f"{n.ljust(w)} {e:6} {'PASS' if ok else 'FAIL':5} {risk}")
    failed = sum(1 for x in ROWS if not x[3])
    print(f"\n{len(ROWS) - failed}/{len(ROWS)} passed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
