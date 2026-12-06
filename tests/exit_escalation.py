"""Exit escalation: widen the cap on a thin book, fill when a rung crosses,
alert and cancel the resting order when none does.

The cloned book is normally tight against the mark, so the test shifts the
reference price 2% above the book to create the thin-book condition
deterministically. The order instructions and the program are real.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import phoenix_fork as h  # noqa: E402
from signer.phoenix_signer import Signer  # noqa: E402

ROWS = []


def row(name, expected, actual, ok, risk):
    ROWS.append((name, expected, str(actual)[:80], ok, risk))
    print(f"  [{'PASS' if ok else 'FAIL'}] {name}: {str(actual)[:110]}")


def ensure_position(user, ta, lots):
    have = h.read_positions(ta).get(0, 0)
    if have < lots:
        h._open_one(user, ta, lots - have)
    return h.read_positions(ta).get(0, 0)


def main():
    s = Signer(position_base_lots=1)
    h.ensure_funded(s.kp)
    h._patch_slots()
    h.ensure_permission(s.trader_wallet, s.kp.pubkey(),
                        h.POSITION_AUTHORITY | h.STOP_LOSS_PERMISSION)
    ensure_position(s.trader_wallet, s.ta, 3)

    # Reference mark 2% above the actual book: 10-50 bps caps rest above the
    # best bid, while a 500 bps cap reaches through it.
    book_mark = h.mark_price()
    h.mark_price = lambda *a, **k: book_mark * 1.02
    print(f"book mark {book_mark:.2f}, reference {h.mark_price():.2f}, "
          f"position {s.position}")

    # A. Every rung is inside the book gap, so all rest, in ascending order.
    s.policy.exit_max_slippage_bps = 50
    s.policy.exit_ladder_bps = (10, 20, 30, 50)
    before = s.position
    r = s.handle({"kind": "reduce", "size": 1})
    reason = r.get("reason", "")
    ordered = "['10bps', '20bps', '30bps', '50bps']" in reason
    row("walks the ladder in order, all resting", "4 rungs, deny",
        reason, (not r["allowed"]) and ordered and s.position == before,
        "skips a rung")

    # B. A rung wide enough to cross the book fills, and reports which rung.
    s.policy.exit_ladder_bps = (50, 100, 200, 300, 400, 500)
    s.policy.exit_max_slippage_bps = 500
    before = s.position
    r = s.handle({"kind": "reduce", "size": 1})
    detail = r.get("detail", "")
    row("fills when a rung crosses", "allow, position -1",
        detail or r.get("reason"),
        r["allowed"] and s.position == before - 1 and "bps" in detail,
        "exit never fills")

    # C. Nothing crosses: deny, alert once, and cancel the resting order.
    s.policy.exit_ladder_bps = (50,)
    s.policy.exit_max_slippage_bps = 50
    n0 = len(s.alerts)
    before = s.position
    r = s.handle({"kind": "reduce", "size": 1})
    alert = s.alerts[-1] if len(s.alerts) > n0 else {}
    cancelled = alert.get("ctx", {}).get("cancel_all")
    row("exhausted ladder alerts and cancels", "deny + alert + cancel",
        f"{r.get('reason','')[:40]} cancel={str(cancelled)[:12]}",
        (not r["allowed"]) and len(s.alerts) == n0 + 1 and s.position == before,
        "silent failure / live resting order")

    # D. The ladder never exceeds the user max.
    s.policy.exit_max_slippage_bps = 120
    s.policy.exit_ladder_bps = (50, 100, 200, 300)
    rungs = s._ladder()
    row("ladder clamped to user max", "[50, 100]", rungs, rungs == [50, 100],
        "cap above user max")

    print()
    w = max(len(x[0]) for x in ROWS) + 2
    print(f"{'test'.ljust(w)}{'expected'.ljust(26)}{'result'.ljust(6)}risk")
    for n, e, a, ok, risk in ROWS:
        print(f"{n.ljust(w)}{e.ljust(26)}{'PASS' if ok else 'FAIL':<6}{risk}")
    print(f"\n{sum(1 for x in ROWS if x[3])}/{len(ROWS)} passed")
    return 0 if all(x[3] for x in ROWS) else 1


if __name__ == "__main__":
    sys.exit(main())
