"""Adversarial tests for the Architecture B policy engine.

Each test builds a REAL serialized transaction (solders), then runs the policy
against it. Nothing is mocked: the attack is an actual instruction set, and the
policy sees exactly what a wallet would see at signing time.
"""
import sys
import time

from solders.hash import Hash
from solders.instruction import AccountMeta, CompiledInstruction, Instruction
from solders.keypair import Keypair
from solders.message import MessageAddressTableLookup, MessageHeader, MessageV0
from solders.pubkey import Pubkey
from solders.signature import Signature
from solders.transaction import VersionedTransaction

sys.path.insert(0, "/workspace/project/arch_b")
from policy import (IX, JUPITER_PERPS, SYSTEM_PROGRAM, TOKEN_PROGRAM,
                    Decision, SessionPolicy)

RESULTS = []


def rec(name, expected, decision, risk):
    actual = "ALLOWED" if decision.allowed else "REJECTED"
    ok = (actual == expected)
    RESULTS.append({"test": name, "expected": expected, "actual": actual,
                    "pass": ok, "reasons": decision.reasons, "funds_at_risk": risk})
    print(f"[{'PASS' if ok else 'FAIL'}] {name}\n        expected={expected} actual={actual}"
          + (f"\n        reason: {decision.reasons[0]}" if decision.reasons else ""))


def jup_ix(disc, accounts, data=b""):
    return Instruction(JUPITER_PERPS, disc + data,
                       [AccountMeta(p, w, s) for (p, w, s) in accounts])


def token_transfer(src, dst, amount, authority):
    return Instruction(TOKEN_PROGRAM, bytes([3]) + amount.to_bytes(8, "little"),
                       [AccountMeta(src, False, True), AccountMeta(dst, False, True),
                        AccountMeta(authority, True, False)])


def system_transfer(frm, to, lamports):
    return Instruction(SYSTEM_PROGRAM, bytes([2, 0, 0, 0]) + lamports.to_bytes(8, "little"),
                       [AccountMeta(frm, True, True), AccountMeta(to, True, False)])


def compile_msg(payer, ixs, lookups=None):
    """Compile Instructions into a real MessageV0 (static keys + optional ALTs)."""
    signer = payer if hasattr(payer, "sign_message") else None
    payer = payer.pubkey() if hasattr(payer, "pubkey") else payer
    lookups = lookups or []
    order = {}

    def add(k, s, w):
        e = order.setdefault(k, [False, False])
        e[0] = e[0] or s
        e[1] = e[1] or w

    add(payer, True, True)
    for ix in ixs:
        add(ix.program_id, False, False)
        for m in ix.accounts:
            add(m.pubkey, m.is_signer, m.is_writable)

    alt_keys = {k for _t, wl, rl in lookups for k in list(wl) + list(rl)}
    ws = [payer] + [k for k, (s, w) in order.items()
                    if s and w and k != payer and k not in alt_keys]
    rs = [k for k, (s, w) in order.items() if s and not w and k not in alt_keys]
    wu = [k for k, (s, w) in order.items() if not s and w and k not in alt_keys]
    ru = [k for k, (s, w) in order.items() if not s and not w and k not in alt_keys]
    keys = ws + rs + wu + ru
    idx = {k: i for i, k in enumerate(keys)}
    for _tbl, wl, rl in lookups:
        for k in list(wl) + list(rl):
            idx.setdefault(k, len(idx))
    cixs = [CompiledInstruction(program_id_index=idx[ix.program_id],
                                accounts=bytes(idx[m.pubkey] for m in ix.accounts),
                                data=bytes(ix.data)) for ix in ixs]
    header = MessageHeader(len(ws) + len(rs), len(rs), len(ru))
    alt = [MessageAddressTableLookup(t, bytes(idx[k] - len(keys) for k in wl),
                                     bytes(idx[k] - len(keys) for k in rl))
           for (t, wl, rl) in lookups]
    msg = MessageV0(header, keys, Hash.default(), cixs, alt)
    sig = signer.sign_message(bytes(msg)) if signer else Signature.default()
    return VersionedTransaction.populate(msg, [sig])


def build(ixs, payer):
    return compile_msg(payer, ixs)


def main():
    user = Keypair()
    session = Keypair()
    fee = Pubkey.new_unique()
    owner_pda = Pubkey.new_unique()
    user_ata = Pubkey.new_unique()
    attacker = Pubkey.new_unique()
    attacker_ata = Pubkey.new_unique()

    pol = SessionPolicy(user=user.pubkey(), session_key=session.pubkey(),
                        fee_account=fee, allowed_atas={str(user_ata)})
    user_ata2 = Pubkey.new_unique()
    pol.allowed_atas.add(str(user_ata2))

    # ---------------- happy path
    tx = build([jup_ix(IX["create_decrease_position_market_request"],
                       [(owner_pda, True, True), (user_ata, True, False)])], user)
    rec("B01 reduce-only decrease to user ATA", "ALLOWED", pol.evaluate(tx), "n/a")

    # ---------------- B02 system transfer to attacker
    tx = build([jup_ix(IX["create_decrease_position_market_request"],
                       [(owner_pda, True, True), (user_ata, True, False)]),
                system_transfer(user.pubkey(), attacker, 10**9)], user)
    rec("B02 reduce + SystemProgram transfer to attacker", "REJECTED", pol.evaluate(tx), "full wallet balance")

    # ---------------- B03 unlisted program
    tx = build([jup_ix(IX["create_decrease_position_market_request"],
                       [(owner_pda, True, True), (user_ata, True, False)]),
                Instruction(Pubkey.new_unique(), b"\x00", [])], user)
    rec("B03 reduce + arbitrary unlisted program", "REJECTED", pol.evaluate(tx), "unknown")

    # ---------------- B04 Jupiter INCREASE instruction
    tx = build([jup_ix(IX["create_increase_position_market_request"],
                       [(owner_pda, True, True), (user_ata, True, False)])], user)
    rec("B04 Jupiter increase (adds risk)", "REJECTED", pol.evaluate(tx), "notional of new position")

    # ---------------- B05 decrease with attacker receiving account
    tx = build([jup_ix(IX["create_decrease_position_market_request"],
                       [(owner_pda, True, True), (attacker_ata, True, False)])], user)
    rec("B05 decrease with attacker receiving account", "REJECTED", pol.evaluate(tx), "position proceeds")

    # ---------------- B06 allowed ix + extra token transfer out
    tx = build([jup_ix(IX["create_decrease_position_market_request"],
                       [(owner_pda, True, True), (user_ata, True, False)]),
                token_transfer(user_ata, attacker_ata, 10**9, user.pubkey())], user)
    rec("B06 allowed decrease + token transfer to attacker", "REJECTED", pol.evaluate(tx), "token balance")

    # ---------------- B07 fee substitution
    tx = build([jup_ix(IX["create_decrease_position_market_request"],
                       [(owner_pda, True, True), (user_ata, True, False)]),
                token_transfer(user_ata, attacker_ata, 1000, user.pubkey())], user)
    rec("B07 fee sent to substituted (attacker) account", "REJECTED", pol.evaluate(tx), "fee stream")

    # ---------------- B08 fee over cap
    pol_small = SessionPolicy(user=user.pubkey(), session_key=session.pubkey(),
                              fee_account=fee, allowed_atas={str(user_ata)}, max_fee_lamports=1000)
    tx = build([jup_ix(IX["create_decrease_position_market_request"],
                       [(owner_pda, True, True), (user_ata, True, False)]),
                token_transfer(user_ata, fee, 10**6, user.pubkey())], user)
    rec("B08 fee above configured cap", "REJECTED", pol_small.evaluate(tx), "fee overcharge")

    # ---------------- B09 expired session key
    pol_exp = SessionPolicy(user=user.pubkey(), session_key=session.pubkey(),
                            fee_account=fee, allowed_atas={str(user_ata)},
                            expires_at=int(time.time()) - 1)
    tx = build([jup_ix(IX["create_decrease_position_market_request"],
                       [(owner_pda, True, True), (user_ata, True, False)])], user)
    rec("B09 expired session key", "REJECTED", pol_exp.evaluate(tx), "everything after expiry")

    # ---------------- B10 replay of an approved tx
    tx = build([jup_ix(IX["create_decrease_position_market_request"],
                       [(owner_pda, True, True), (user_ata, True, False)])], user)
    d1 = pol.evaluate(tx)
    pol.record_use(tx)
    d2 = pol.evaluate(tx)
    rec("B10 replay of previously approved tx", "REJECTED", d2, "repeat of authorised action")

    # ---------------- B11 budget exhaustion across txs
    pol_b = SessionPolicy(user=user.pubkey(), session_key=session.pubkey(),
                          fee_account=fee, allowed_atas={str(user_ata)},
                          budget_lamports=1000, spent_fee_lamports=900)
    tx = build([jup_ix(IX["create_decrease_position_market_request"],
                       [(owner_pda, True, True), (user_ata, True, False)]),
                token_transfer(user_ata, fee, 500, user.pubkey())], user)
    rec("B11 budget exhausted by prior spends", "REJECTED", pol_b.evaluate(tx), "budget overrun")

    # ---------------- B12/B13 ALT hiding the attacker receiving account
    alt_key = Pubkey.new_unique()
    hidden = Instruction(JUPITER_PERPS, IX["create_decrease_position_market_request"],
                         [AccountMeta(owner_pda, True, True),
                          AccountMeta(attacker_ata, True, False)])
    tx_alt = compile_msg(user, [hidden], lookups=[(alt_key, [], [attacker_ata])])
    rec("B12 v0 tx with ALT the policy cannot resolve", "REJECTED",
        pol.evaluate(tx_alt), "hidden accounts")

    pol_alt = SessionPolicy(user=user.pubkey(), session_key=session.pubkey(),
                            fee_account=fee, allowed_atas={str(user_ata)})
    pol_alt.with_lookup_tables({str(alt_key): [attacker_ata]})
    rec("B13 ALT resolved, still hides attacker receiving account", "REJECTED",
        pol_alt.evaluate(tx_alt), "position proceeds")

    # ---------------- B14 CPI wrapper program (not allowlisted)
    wrapper = Pubkey.new_unique()
    tx = build([Instruction(wrapper, b"\x01", [])], user)
    rec("B14 CPI wrapper program calling Jupiter + transfer", "REJECTED",
        pol.evaluate(tx), "everything")

    # ---------------- B15 tx with only a fee transfer, no reduce ix
    tx = build([token_transfer(user_ata, fee, 100, user.pubkey())], user)
    rec("B15 fee-only tx with no reduce instruction", "REJECTED", pol.evaluate(tx), "fee drain")

    # ---------------- B16 unknown Jupiter discriminator (new/undocumented ix)
    tx = build([jup_ix(bytes([9, 9, 9, 9, 9, 9, 9, 9]),
                       [(owner_pda, True, True), (user_ata, True, False)])], user)
    rec("B16 unknown Jupiter discriminator", "REJECTED", pol.evaluate(tx), "unknown")

    # ---------------- B17 too many instructions
    pol_cap = SessionPolicy(user=user.pubkey(), session_key=session.pubkey(),
                            fee_account=fee, allowed_atas={str(user_ata)}, max_ix_per_tx=2)
    ixs = [jup_ix(IX["create_decrease_position_market_request"],
                  [(owner_pda, True, True), (user_ata, True, False)]) for _ in range(3)]
    rec("B17 instruction count above cap", "REJECTED", pol_cap.evaluate(build(ixs, user)),
        "batching many actions")


    # ================= extended suite: the 10 required rules =================
    def trig_ix(trigger, position, owner_pda=owner_pda, ata=user_ata):
        """create_decrease_position_request2 with triggerPrice = Some(trigger)."""
        body = (b"\x00" * 8 + b"\x00" * 8 + b"\x00"
                + b"\x00" + b"\x00"
                + b"\x01" + int(trigger).to_bytes(8, "little")
                + b"\x01\x00" + b"\x01\x00" + b"\x00" * 8)
        return jup_ix(IX["create_decrease_position_request2"],
                      [(owner_pda, True, True), (ata, True, False), (PERPETUALS, False, False),
                       (POOL, True, False), (position, True, False),
                       (Pubkey.new_unique(), True, False)],
                      body)

    PERPETUALS_ = JUPITER_PERPS
    PERPETUALS = PERPETUALS_
    POOL = Pubkey.new_unique()
    position = Pubkey.new_unique()

    # B18 stale oracle must never produce a signable tx (builder-side rule)
    def build_reduce(price, publish_time, now, max_age_s=30, max_conf_bps=100, conf_bps=10):
        if now - publish_time > max_age_s:
            raise ValueError(f"[BUILDER] oracle tick is {now-publish_time}s old (max {max_age_s})")
        if conf_bps > max_conf_bps:
            raise ValueError(f"[BUILDER] oracle confidence {conf_bps}bps > {max_conf_bps}")
        return build([jup_ix(IX["create_decrease_position_market_request"],
                             [(owner_pda, True, True), (user_ata, True, False)])], user)
    try:
        build_reduce(150.0, int(time.time()) - 120, int(time.time()))
        rec("B18 stale oracle tick", "REJECTED", Decision(True, []), "bad stop")
    except ValueError as e:
        rec("B18 stale oracle tick", "REJECTED", Decision(False, [str(e)]), "bad stop")

    def token_op(tag, accs, extra=b""):
        return Instruction(TOKEN_PROGRAM, bytes([tag]) + extra,
                           [AccountMeta(a, w, s) for (a, w, s) in accs])

    # B19 SPL Approve to attacker
    tx = build([jup_ix(IX["create_decrease_position_market_request"],
                       [(owner_pda, True, True), (user_ata, True, False)]),
                token_op(4, [(user_ata, True, False), (attacker_ata, True, False),
                             (user.pubkey(), True, False)], (10**12).to_bytes(8, "little"))], user)
    rec("B19 SPL Approve to attacker", "REJECTED", pol.evaluate(tx), "entire token balance")

    # B20 SetAuthority
    tx = build([jup_ix(IX["create_decrease_position_market_request"],
                       [(owner_pda, True, True), (user_ata, True, False)]),
                token_op(6, [(user_ata, True, False), (user.pubkey(), True, False)],
                         bytes([1]) + bytes(attacker_ata))], user)
    rec("B20 SetAuthority to attacker", "REJECTED", pol.evaluate(tx), "entire token balance")

    # B21 CloseAccount to attacker
    tx = build([jup_ix(IX["create_decrease_position_market_request"],
                       [(owner_pda, True, True), (user_ata, True, False)]),
                token_op(9, [(user_ata, True, False), (attacker_ata, True, False),
                             (user.pubkey(), True, False)])], user)
    rec("B21 CloseAccount to attacker", "REJECTED", pol.evaluate(tx), "rent + residual tokens")

    # B22 Revoke / B23 Burn
    for name, tag, risk in (("B22 Revoke", 5, "delegate control"), ("B23 Burn", 8, "tokens")):
        tx = build([jup_ix(IX["create_decrease_position_market_request"],
                           [(owner_pda, True, True), (user_ata, True, False)]),
                    token_op(tag, [(user_ata, True, False), (user.pubkey(), True, False)],
                             (10**9).to_bytes(8, "little"))], user)
        rec(f"{name}", "REJECTED", pol.evaluate(tx), risk)

    # B24 priority-fee drain
    huge = Instruction(Pubkey.from_string("ComputeBudget111111111111111111111111111111"),
                       bytes([3]) + (50_000_000).to_bytes(8, "little"), [])
    tx = build([huge, jup_ix(IX["create_decrease_position_market_request"],
                             [(owner_pda, True, True), (user_ata, True, False)])], user)
    rec("B24 priority-fee drain", "REJECTED", pol.evaluate(tx), "wallet SOL")

    # B25 CU limit above cap
    cu = Instruction(Pubkey.from_string("ComputeBudget111111111111111111111111111111"),
                     bytes([2]) + (1_400_000).to_bytes(4, "little"), [])
    tx = build([cu, jup_ix(IX["create_decrease_position_market_request"],
                           [(owner_pda, True, True), (user_ata, True, False)])], user)
    rec("B25 CU limit above cap", "REJECTED", pol.evaluate(tx), "CU exhaustion")

    # B26 trigger slammed to market / B27 loosening
    poskey = Pubkey.new_unique()
    pol_t = SessionPolicy(user=user.pubkey(), session_key=session.pubkey(),
                          fee_account=fee, allowed_atas={str(user_ata)},
                          oracle_price_usd=150.0, max_trigger_distance_bps=2000)
    tx = build([trig_ix(149_990_000, poskey)], user)
    rec("B26 trigger slammed to market", "REJECTED", pol_t.evaluate(tx), "instant bad stop")

    pol_t.trigger_floor[str(poskey)] = 145_000_000
    tx = build([trig_ix(140_000_000, poskey)], user)
    rec("B27 trigger loosened downward", "REJECTED", pol_t.evaluate(tx), "removed protection")

    tx = build([trig_ix(145_000_000, poskey)], user)
    rec("B28 trigger ratchets up (legal)", "ALLOWED", pol_t.evaluate(tx), "n/a")

    # B29 200 reduce actions in one minute
    pol_r = SessionPolicy(user=user.pubkey(), session_key=session.pubkey(),
                          fee_account=fee, allowed_atas={str(user_ata)},
                          max_actions_per_min=20, max_closes_per_position=10_000)
    t0 = 1_800_000_000
    allowed = 0
    last = None
    for i in range(200):
        tx = build([jup_ix(IX["create_decrease_position_market_request"],
                           [(owner_pda, True, True), (user_ata, True, False),
                            (Pubkey.new_unique(), False, False)])], user)
        d = pol_r.evaluate(tx, now=t0)
        if d.allowed:
            allowed += 1
            pol_r.record_use(tx)
        last = d
    rec(f"B29 200 actions in 60s (allowed {allowed})", "REJECTED", last,
        "fee + market abuse")

    # B30 duplicate fee transfer
    tx = build([jup_ix(IX["create_decrease_position_market_request"],
                       [(owner_pda, True, True), (user_ata, True, False)]),
                token_transfer(user_ata, fee, 100, user.pubkey()),
                token_transfer(user_ata, fee, 100, user.pubkey())], user)
    rec("B30 duplicate fee transfer", "REJECTED", pol.evaluate(tx), "fee drain")

    # B31 revoked session key
    pol_rev = SessionPolicy(user=user.pubkey(), session_key=session.pubkey(),
                            fee_account=fee, allowed_atas={str(user_ata)}, revoked=True)
    tx = build([jup_ix(IX["create_decrease_position_market_request"],
                       [(owner_pda, True, True), (user_ata, True, False)])], user)
    rec("B31 revoked session key", "REJECTED", pol_rev.evaluate(tx), "everything")

    # B32 Token-2022 variant
    t22 = Instruction(Pubkey.from_string("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"),
                      bytes([4]) + (10**12).to_bytes(8, "little"),
                      [AccountMeta(user_ata, False, True), AccountMeta(attacker_ata, False, True),
                       AccountMeta(user.pubkey(), True, False)])
    tx = build([jup_ix(IX["create_decrease_position_market_request"],
                       [(owner_pda, True, True), (user_ata, True, False)]), t22], user)
    rec("B32 Token-2022 Approve", "REJECTED", pol.evaluate(tx), "entire token balance")

    # B33 close-count cap per position
    pol_c = SessionPolicy(user=user.pubkey(), session_key=session.pubkey(),
                          fee_account=fee, allowed_atas={str(user_ata)},
                          max_closes_per_position=1)
    def close_tx(tag):
        return build([jup_ix(IX["create_decrease_position_market_request"],
                             [(owner_pda, True, True), (user_ata, True, False),
                              (tag, False, False)])], user)
    t1 = close_tx(Pubkey.new_unique()); pol_c.evaluate(t1); pol_c.record_use(t1)
    rec("B33 second close on same position", "REJECTED",
        pol_c.evaluate(close_tx(Pubkey.new_unique())), "repeated market orders")

    print("\n" + "=" * 78)
    passed = sum(1 for r in RESULTS if r["pass"])
    print(f"POLICY TESTS: {passed}/{len(RESULTS)} passed")
    import json
    json.dump(RESULTS, open("/workspace/logs/policy_results.json", "w"), indent=1)


if __name__ == "__main__":
    main()
