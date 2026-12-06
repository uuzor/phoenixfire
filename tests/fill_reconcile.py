"""Fill reconciliation: the signer must report what the chain did, not what it sent.

A reduce can succeed at the RPC level and still move nothing if the price cap
sits outside the book. This exercises both branches against the real program.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "signer"))

import phoenix_fork as h  # noqa: E402
from phoenix_signer import Signer  # noqa: E402


def pos(ta):
    return h.read_positions(ta).get(0, 0)


def close_all(kp, ta, cap):
    if pos(ta):
        h._reduce(kp, ta, pos(ta), cap, True)


def main():
    h._patch_slots()
    kp = h.keypair("phoenix_user")
    ta = h.trader_pda(kp.pubkey())
    px = h.mark_price()
    cap = h.price_ticks(px * 0.995)

    close_all(kp, ta, cap)
    if pos(ta) == 0:
        h._open_one(kp, ta, 2)
    start = pos(ta)
    print(f"setup: position={start}")

    h.ensure_funded(kp)
    h.ensure_permission(kp, h.keypair("phoenix_session2").pubkey(),
                        h.STOP_LOSS_PERMISSION | h.POSITION_AUTHORITY)
    s = Signer(position_base_lots=start)
    h.ensure_funded(s.kp)
    res = s.handle({"kind": "reduce", "size": 1})
    after = pos(ta)
    ok1 = res["allowed"] and "reduced 1" in res.get("detail", "") and after == start - 1
    print(f"{'PASS' if ok1 else 'FAIL'}  filled reduce reported: {res['reason'][:70]} | {start}->{after}")

    orig = h.price_ticks
    h.price_ticks = lambda p: orig(p * 1.10)
    try:
        res2 = s.handle({"kind": "reduce", "size": 1})
        after2 = pos(ta)
    finally:
        h.price_ticks = orig
    ok2 = not res2["allowed"] and "no fill" in res2["reason"] and after2 == after
    print(f"{'PASS' if ok2 else 'FAIL'}  no-fill denied: {res2['reason'][:70]} | {after}->{after2}")

    close_all(kp, ta, cap)
    print(f"cleanup: position={pos(ta)}")
    passed = sum([ok1, ok2])
    print(f"\n{passed}/2 passed")
    return 0 if passed == 2 else 1


if __name__ == "__main__":
    sys.exit(main())
