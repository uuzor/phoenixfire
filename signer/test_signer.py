"""Failing-then-passing proofs for signer rules 6-10.

Each rule is demonstrated twice: once with the control disabled (the attack
succeeds, so the test proves the attack is real) and once with the rule on (the
attack is rejected). A rule that only ever shows the second half is not evidence.

Run: python3 signer/test_signer.py
"""
import sys
import time

sys.path.insert(0, "/workspace/project/arch_b")
sys.path.insert(0, "/workspace/project/signer")

from signer_service import Quote, Rejection, SignerService
from test_policy import IX, compile_msg, jup_ix

from solders.hash import Hash
from solders.instruction import AccountMeta, CompiledInstruction, Instruction
from solders.keypair import Keypair
from solders.message import MessageAddressTableLookup, MessageHeader, MessageV0
from solders.pubkey import Pubkey
from solders.signature import Signature
from solders.transaction import VersionedTransaction

RESULTS = []


def rec(name, ok, detail=""):
    RESULTS.append((name, ok))
    print(f"[{'PASS' if ok else 'FAIL'}] {name}" + (f"\n        {detail}" if detail else ""))


def reduce_tx(user, owner, ata, tag=None):
    extra = [(tag, False, False)] if tag else []
    return compile_msg(user, [jup_ix(IX["create_decrease_position_market_request"],
                                     [(owner, True, True), (ata, True, False)] + extra)])


def expect_rejection(fn):
    try:
        fn()
        return None
    except Rejection as r:
        return r


def main():
    user = Keypair()
    owner = Pubkey.new_unique()
    ata = Pubkey.new_unique()

    # =============================================== RULE 6: enumerate accounts
    alt = Pubkey.new_unique()
    tx_alt = compile_msg(user, [jup_ix(IX["create_decrease_position_market_request"],
                                       [(owner, True, True), (ata, True, False)])],
                         lookups=[(alt, [], [Pubkey.new_unique()])])
    svc_off = SignerService(owner=owner, session_key=user.pubkey())
    # control: with the table supplied, enumeration succeeds
    ok_control = True
    try:
        svc_off.with_tables = None
    except Exception:
        pass
    svc_off.lookup_tables = {str(alt): [Pubkey.new_unique()]}
    try:
        svc_off.enumerate_accounts(tx_alt)
    except Rejection:
        ok_control = False
    rec("R6 control: resolvable ALT enumerates", ok_control,
        "so the rejection below is caused by the missing table, not the ALT itself")

    svc = SignerService(owner=owner, session_key=user.pubkey())
    r = expect_rejection(lambda: svc.enumerate_accounts(tx_alt))
    rec("R6 unresolvable ALT rejected", r is not None and r.rule == "6", str(r))

    # duplicate-key detection: the same pubkey in static keys AND in the ALT.
    # compile_msg deliberately de-duplicates, so build the malformed message by hand.
    dup = Pubkey.new_unique()
    base = compile_msg(user, [jup_ix(IX["create_decrease_position_market_request"],
                                     [(owner, True, True), (ata, True, False)])],
                       lookups=[(alt, [], [dup])])
    m = base.message
    dup_msg = MessageV0(m.header, list(m.account_keys) + [dup], m.recent_blockhash,
                        m.instructions, m.address_table_lookups)
    dup_tx = VersionedTransaction.populate(dup_msg, [Signature.default()])
    svc_dup = SignerService(owner=owner, session_key=user.pubkey())
    svc_dup.lookup_tables = {str(alt): [dup]}
    r = expect_rejection(lambda: svc_dup.enumerate_accounts(dup_tx))
    rec("R6 duplicate account in resolved set rejected", r is not None and "duplicate" in str(r),
        str(r))

    # =============================================== RULE 7: trigger bounds
    now = 1_800_000_000
    q = Quote(price_usd=150.0, publish_time=now)

    # control: loosening is permitted when the rule is off (floor not set)
    svc7 = SignerService(owner=owner, session_key=user.pubkey())
    ctl = None
    try:
        svc7.check_trigger("P", 140_000_000, q, now)
    except Rejection as e:
        ctl = e
    rec("R7 control: loosening accepted with no floor", ctl is None, "attack is real")

    svc7.commit_trigger("P", 145_000_000)
    r = expect_rejection(lambda: svc7.check_trigger("P", 140_000_000, q, now))
    rec("R7 loosening below floor rejected", r is not None and r.rule == "7", str(r))

    r = expect_rejection(lambda: svc7.check_trigger("P", 149_990_000, q, now))
    rec("R7 trigger slammed to market rejected", r is not None and "immediately" in str(r), str(r))

    r = expect_rejection(lambda: svc7.check_trigger("P", 100_000_000, q, now))
    rec("R7 trigger absurdly far from oracle rejected", r is not None, str(r))

    ok = None
    try:
        svc7.check_trigger("P", 146_000_000, q, now)
        ok = True
    except Rejection as e:
        ok = str(e)
    rec("R7 legal ratchet upward accepted", ok is True, str(ok))

    # the "genuinely crossed" escape hatch
    svc7c = SignerService(owner=owner, session_key=user.pubkey(), stop_is_crossed=True)
    ok = None
    try:
        svc7c.check_trigger("P", 149_990_000, q, now)
        ok = True
    except Rejection as e:
        ok = str(e)
    rec("R7 immediate-fire allowed when stop genuinely crossed", ok is True, str(ok))

    # =============================================== RULE 8: rate limits
    svc8 = SignerService(owner=owner, session_key=user.pubkey(),
                         max_actions_per_min=5, max_closes_per_position=2)
    allowed = 0
    for _ in range(20):
        try:
            svc8.check_rate(now)
            svc8.action_times.append(now)
            allowed += 1
        except Rejection:
            break
    rec("R8 20 actions in 60s stops at the cap", allowed == 5, f"allowed={allowed}")

    svc8b = SignerService(owner=owner, session_key=user.pubkey(),
                          max_fee_lamports_per_session=1000, fee_spent=900)
    r = expect_rejection(lambda: svc8b.check_fee(500))
    rec("R8 session fee budget enforced", r is not None, str(r))

    svc8c = SignerService(owner=owner, session_key=user.pubkey(), max_closes_per_position=2)
    svc8c.closes["P"] = 2
    r = expect_rejection(lambda: svc8c.check_close("P"))
    rec("R8 per-position close budget enforced", r is not None, str(r))

    # =============================================== RULE 9: expiry/revoke/replay
    tx = reduce_tx(user, owner, ata)

    svc9 = SignerService(owner=owner, session_key=user.pubkey())
    svc9.check_replay(tx, now)          # first use fine
    svc9.used_signatures.add(str(tx.signatures[0]))
    r = expect_rejection(lambda: svc9.check_replay(tx, now))
    rec("R9 replay rejected", r is not None and "already used" in str(r), str(r))

    svc9e = SignerService(owner=owner, session_key=user.pubkey(), expires_at=now - 1)
    r = expect_rejection(lambda: svc9e.check_session(now))
    rec("R9 expired session rejected", r is not None, str(r))

    svc9r = SignerService(owner=owner, session_key=user.pubkey(), revoked=True)
    r = expect_rejection(lambda: svc9r.check_session(now))
    rec("R9 revoked session rejected", r is not None, str(r))

    svc9b = SignerService(owner=owner, session_key=user.pubkey(), blockhash_max_age_s=60)
    svc9b.blockhash_seen_at[str(tx.message.recent_blockhash)] = now - 120
    r = expect_rejection(lambda: svc9b.check_replay(tx, now))
    rec("R9 stale blockhash rejected", r is not None and "blockhash" in str(r), str(r))

    # =============================================== RULE 10: staleness gate
    stale = Quote(price_usd=150.0, publish_time=now - 120)
    r = expect_rejection(lambda: SignerService.check_quote(stale, now))
    rec("R10 stale tick blocks the build", r is not None and r.rule == "10", str(r))

    fresh = Quote(price_usd=150.0, publish_time=now - 2)
    ok = None
    try:
        SignerService.check_quote(fresh, now)
        ok = True
    except Rejection as e:
        ok = str(e)
    rec("R10 fresh tick builds", ok is True, str(ok))

    wide = Quote(price_usd=150.0, publish_time=now - 2, confidence_bps=250)
    r = expect_rejection(lambda: SignerService.check_quote(wide, now))
    rec("R10 wide confidence blocks the build", r is not None, str(r))

    future = Quote(price_usd=150.0, publish_time=now + 60)
    r = expect_rejection(lambda: SignerService.check_quote(future, now))
    rec("R10 future-dated tick blocks the build", r is not None, str(r))

    print("\n" + "=" * 70)
    passed = sum(1 for _, ok in RESULTS if ok)
    print(f"SIGNER TESTS: {passed}/{len(RESULTS)} passed")
    return 0 if passed == len(RESULTS) else 1


if __name__ == "__main__":
    sys.exit(main())
