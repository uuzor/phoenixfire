"""Run the adversarial suite against the Turnkey policy DOCUMENTS.

Not against reference Python. `turnkey/evaluate.py` loads the same JSON files that
would be uploaded, so a change to a policy file changes these results.

Run: python3 turnkey/test_policies.py
"""
import sys

sys.path.insert(0, "/workspace/project/arch_b")
sys.path.insert(0, "/workspace/project/turnkey")

from evaluate import COMPUTE_BUDGET as CB, PolicySet
from test_policy import (IX, compile_msg, jup_ix, system_transfer,
                         token_transfer)


from solders.instruction import AccountMeta, Instruction
from solders.keypair import Keypair
from solders.pubkey import Pubkey

COMPUTE_BUDGET_PK = Pubkey.from_string(CB)


def token_op(tag, accs, extra=b""):
    return Instruction(Pubkey.from_string("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"),
                       bytes([tag]) + extra,
                       [AccountMeta(a, w, sg) for (a, w, sg) in accs])

COMPUTE_BUDGET_PK = Pubkey.from_string(CB)

FEE = Pubkey.new_unique()
RESULTS = []


def rec(name, expected, got, note=""):
    allowed, why = got
    actual = "ALLOWED" if allowed else "REJECTED"
    ok = actual == expected
    RESULTS.append((name, ok))
    print(f"[{'PASS' if ok else 'FAIL'}] {name}\n        expected={expected} "
          f"actual={actual}  {why[0] if why else ''}{note}")


def main():
    user = Keypair()
    pol = PolicySet(fee_account=str(FEE))
    owner = Pubkey.new_unique()
    ata_ = Pubkey.new_unique()
    attacker = Pubkey.new_unique()
    MINT = Pubkey.new_unique()

    # T01 happy path: reduce-only, no token instruction at all
    rec("T01 reduce-only decrease, no fee ix", "ALLOWED",
        pol.evaluate(compile_msg(user, [jup_ix(
            IX["create_decrease_position_market_request"],
            [(owner, True, True), (ata_, True, False)])])))

    # T02 same, plus a legitimate fee transfer to the fee account
    rec("T02 reduce + TransferChecked to fee account", "ALLOWED",
        pol.evaluate(compile_msg(user, [
            jup_ix(IX["create_decrease_position_market_request"],
                   [(owner, True, True), (ata_, True, False)]),
            token_op(12, [(ata_, True, False), (MINT, False, False),
                          (FEE, True, False), (user.pubkey(), True, False)],
                     b"\x00" * 8 + b"\x06")])))

    # T03 increase is denied
    rec("T03 increase instruction", "REJECTED",
        pol.evaluate(compile_msg(user, [jup_ix(
            IX["create_increase_position_market_request"],
            [(owner, True, True), (ata_, True, False)])])))

    # T04 SPL Approve to an attacker
    rec("T04 SPL Approve to attacker", "REJECTED",
        pol.evaluate(compile_msg(user, [
            jup_ix(IX["create_decrease_position_market_request"],
                   [(owner, True, True), (ata_, True, False)]),
            token_op(4, [(ata_, True, False), (attacker, True, False),
                         (user.pubkey(), True, False)], (10**12).to_bytes(8, "little"))])))

    # T05 SetAuthority
    rec("T05 SetAuthority to attacker", "REJECTED",
        pol.evaluate(compile_msg(user, [
            jup_ix(IX["create_decrease_position_market_request"],
                   [(owner, True, True), (ata_, True, False)]),
            token_op(6, [(ata_, True, False), (user.pubkey(), True, False)],
                     bytes([1]) + bytes(attacker))])))

    # T06 CloseAccount to attacker
    rec("T06 CloseAccount to attacker", "REJECTED",
        pol.evaluate(compile_msg(user, [
            jup_ix(IX["create_decrease_position_market_request"],
                   [(owner, True, True), (ata_, True, False)]),
            token_op(9, [(ata_, True, False), (attacker, True, False),
                         (user.pubkey(), True, False)])])))

    # T07 fee to the wrong account (well-formed TransferChecked, 4 accounts)
    rec("T07 fee transfer to attacker", "REJECTED",
        pol.evaluate(compile_msg(user, [
            jup_ix(IX["create_decrease_position_market_request"],
                   [(owner, True, True), (ata_, True, False)]),
            token_op(12, [(ata_, True, False), (MINT, False, False),
                          (attacker, True, False), (user.pubkey(), True, False)],
                     b"\x00" * 8 + b"\x06")])))

    # T08 fee above cap (correct destination, 9 USDC)
    rec("T08 fee above cap", "REJECTED",
        pol.evaluate(compile_msg(user, [
            jup_ix(IX["create_decrease_position_market_request"],
                   [(owner, True, True), (ata_, True, False)]),
            token_op(12, [(ata_, True, False), (MINT, False, False),
                          (FEE, True, False), (user.pubkey(), True, False)],
                     (9_000_000).to_bytes(8, "little") + b"\x06")])))

    # T09 priority-fee drain
    huge = Instruction(COMPUTE_BUDGET_PK,
                       bytes([3]) + (50_000_000).to_bytes(8, "little"), [])
    rec("T09 priority-fee drain", "REJECTED",
        pol.evaluate(compile_msg(user, [huge, jup_ix(
            IX["create_decrease_position_market_request"],
            [(owner, True, True), (ata_, True, False)])])))

    # T10 unknown program
    rec("T10 unknown program in tx", "REJECTED",
        pol.evaluate(compile_msg(user, [jup_ix(
            IX["create_decrease_position_market_request"],
            [(owner, True, True), (ata_, True, False)]),
            Instruction(Pubkey.new_unique(), b"\\x00", [])])))

    # T11 SytemProgram transfer (not in allowlist)
    rec("T11 SystemProgram transfer", "REJECTED",
        pol.evaluate(compile_msg(user, [
            jup_ix(IX["create_decrease_position_market_request"],
                   [(owner, True, True), (ata_, True, False)]),
            system_transfer(user.pubkey(), attacker, 10**9)])))

    # T12 v0 tx with an ALT (deny policy)
    alt = Pubkey.new_unique()
    tx_alt = compile_msg(user, [jup_ix(
        IX["create_decrease_position_market_request"],
        [(owner, True, True), (ata_, True, False)])],
        lookups=[(alt, [], [attacker])])
    rec("T12 v0 tx with ALT", "REJECTED", pol.evaluate(tx_alt))
    rec("T13 same ALT, table resolvable", "REJECTED",
        pol.evaluate(tx_alt, lookup_tables={str(alt): [attacker]}))

    print("\\n" + "=" * 70)
    pased = sum(1 for _, ok in RESULTS if ok)
    print(f"TURNKEY POLICY TESTS: {pased}/{len(RESULTS)} passed")
    return 0 if pased == len(RESULTS) else 1


if __name__ == "__main__":
    sys.exit(main())
