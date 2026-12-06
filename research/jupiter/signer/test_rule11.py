"""Failing-then-passing proofs for signer rule 11 (price-limit gate).

price_slippage on a Jupiter decrease is a LIMIT PRICE in USD 6dp, measured on the
fork: a floor for a long close, a ceiling for a short close. A value of 0 means no
protection and Jupiter accepts it, so the signer has to refuse it.

Each case runs twice: with the gate disabled (the tx is accepted, proving the input
is really dangerous) and with it enabled (rejected).

Run: python3 signer/test_rule11.py
"""
import sys

sys.path.insert(0, "/workspace/project/arch_b")
sys.path.insert(0, "/workspace/project/signer")

from signer_service import JUPITER, Rejection, SignerService, decode_price_slippage
from test_policy import IX, compile_msg, jup_ix

ORACLE = 150_000_000  # $150.000000

RESULTS = []


def rec(name, ok, detail=""):
    RESULTS.append((name, ok))
    print(f"[{'PASS' if ok else 'FAIL'}] {name}" + (f"\n        {detail}" if detail else ""))


def market_ix(limit: int):
    """create_decrease_position_market_request carrying `limit` as price_slippage."""
    data = (0).to_bytes(8, "little") + (100_000_000).to_bytes(8, "little") + limit.to_bytes(8, "little")
    data += b"\x00" + b"\x01\x01" + (1).to_bytes(8, "little")
    from solders.pubkey import Pubkey
    owner = Pubkey.new_unique()
    ata = Pubkey.new_unique()
    return jup_ix(IX["create_decrease_position_market_request"], [(owner, True, True), (ata, True, False)], data)


def trigger_ix(limit: int | None):
    """create_decrease_position_request2 with an optional limit price."""
    data = (0).to_bytes(8, "little") + (0).to_bytes(8, "little") + b"\x01"
    data += b"\x00" if limit is None else b"\x01" + limit.to_bytes(8, "little")
    data += b"\x00" + (90_000_000).to_bytes(8, "little") + b"\x01\x00" + b"\x01\x01" + (1).to_bytes(8, "little")
    from solders.pubkey import Pubkey
    owner = Pubkey.new_unique()
    ata = Pubkey.new_unique()
    return jup_ix(IX["create_decrease_position_request2"], [(owner, True, True), (ata, True, False)], data)


def evaluate(ix, side, limit_for_rule=None):
    svc = SignerService(owner=JUPITER, session_key=JUPITER)
    decoded = decode_price_slippage(bytes(ix.data))
    assert decoded is not None, "instruction did not decode"
    svc.check_price_limit(decoded[0], decoded[1], ORACLE, side)
    return svc


def run_case(name, ix, side, expect_reject, control="huge_bps"):
    """control: prove the input passes when the gate is relaxed.

    "huge_bps"  relax only the distance bound (proves the bps rule bites).
    "off"       apply no gate at all (the absolute checks - zero, missing, wrong
                side of oracle - have no relaxing parameter; Jupiter itself
                accepted a 0 floor on the fork, see A_ITEMS.md).
    """
    svc = SignerService(owner=JUPITER, session_key=JUPITER)
    decoded = decode_price_slippage(bytes(ix.data))
    if control == "huge_bps":
        try:
            svc.check_price_limit(decoded[0], decoded[1], ORACLE, side, max_slip_bps=1_000_000)
        except Rejection as e:
            rec(name, False, f"control (bps gate relaxed) still rejected: {e}")
            return
    try:
        svc.check_price_limit(decoded[0], decoded[1], ORACLE, side)
        rejected, reason = False, "accepted by the gate"
    except Rejection as e:
        rejected, reason = True, str(e)
    if expect_reject:
        rec(name, rejected, reason)
    else:
        rec(name, not rejected, "" if not rejected else reason)


def main():
    # 1. floor = 0
    run_case("r11 floor=0 rejected (long close)", market_ix(0), "long", True, control="off")
    # 2. floor 5% below oracle, limit 100 bps
    run_case("r11 floor 5% below oracle rejected (long)", market_ix(int(ORACLE * 0.95)), "long", True)
    # 3. floor within 100 bps accepted
    run_case("r11 floor within 100bps accepted (long)", market_ix(int(ORACLE * 0.995)), "long", False)
    # 4. short mirrored: ceiling 5% above rejected, within accepted
    run_case("r11 ceiling 5% above oracle rejected (short)", market_ix(int(ORACLE * 1.05)), "short", True)
    run_case("r11 ceiling within 100bps accepted (short)", market_ix(int(ORACLE * 1.005)), "short", False)
    # 5. floor above oracle on a long close: could never fill
    run_case("r11 floor above oracle rejected (long)", market_ix(int(ORACLE * 1.01)), "long", True, control="off")
    # 6. trigger request with no price limit at all
    run_case("r11 trigger with no limit rejected", trigger_ix(None), "long", True, control="off")
    run_case("r11 trigger with a sane floor accepted", trigger_ix(int(ORACLE * 0.99)), "long", False)

    passed = sum(1 for _, ok in RESULTS if ok)
    print(f"\n{passed}/{len(RESULTS)} rule-11 cases passed")
    return 0 if passed == len(RESULTS) else 1


if __name__ == "__main__":
    sys.exit(main())
