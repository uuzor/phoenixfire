# SETUP — the three hardening deliverables

```bash
./verify_all.sh          # runs everything below and prints a summary
```

---

## 1. Turnkey policies

```
turnkey/policies/01_reduce_only_allow.json   EFFECT_ALLOW  (5 AND-ed conditions)
turnkey/policies/02_deny_alts.json           EFFECT_DENY
turnkey/policies/03_deny_priority_fee.json   EFFECT_DENY
turnkey/policies/04_deny_cu_limit.json       EFFECT_DENY
turnkey/policies/05_deny_increase.json       EFFECT_DENY
turnkey/evaluate.py                          loads those same JSON files
turnkey/test_policies.py                     13 adversarial tests, 13/13
turnkey/apply.py                             validate + emit API payloads
```

**One allow policy, not five.** Under Turnkey semantics any matching ALLOW
passes, so a program-allowlist policy split out on its own would override the
narrow token rule. All five conditions live in one document and are AND-ed.

**Deny policies are split per limit.** Two independent caps AND-ed inside a single
DENY never fire unless both trip — a 50M µLam/CU price with the default CU limit
passes the CU condition. Separate files, separate firings.

**Not applied.** There is no tenant or API key here, so `apply.py` validates and
prints payloads; it does not submit, and it does not implement request stamping.
The `solana.*` field names are Turnkey's documented style but were **not verified
against a live engine**. They are centralised in `evaluate.FIELD_RESOLVERS` and
`apply.KNOWN_FIELDS` so a correction is two one-line edits.

---

## 2. Corrected IDL

```
idl/build_idl.py                  generates idl/jupiter_perps.policy.json
idl/jupiter_perps.policy.json     5 instructions, 9.7 KB (trimmed on purpose)
idl/test_idl.py                   7 tests, 7/7
```

| Field | Published IDL | Deployed program | How we know |
|---|---|---|---|
| `entirePosition` | `bool` | `Option<bool>` | bare `0x01` → `InstructionDidNotDeserialize` (102) |
| `Position` | 202 B | **216 B** | `getAccountInfo` length |
| `close_position_request3` | absent | present, `keeper: Option<Pubkey>` | dispatches with `keeper=None`, no permission error |

The test decodes the exact payloads the fork accepted and rejected, so a future
edit that reverts to the published layout fails here instead of silently
mis-decoding inside a policy engine.

---

## 3. Signer service

```
signer/signer_service.py     rules 6-9 + the rule-10 builder gate
signer/test_signer.py        20 tests, 20/20
```

Every rule is proven **failing-then-passing**: the control shows the attack
succeeding with the rule disabled, then the same attack rejected with it on.

| Rule | Control (rule off) | With rule on |
|---|---|---|
| 6 enumerate accounts | resolvable ALT enumerates fine | unresolvable ALT rejected; duplicate key rejected |
| 7 trigger bounds | loosening accepted with no floor | loosening, market-slam, far-away all rejected; legal ratchet accepted |
| 8 rate limits | — | stops at 5/min, fee budget, per-position close cap |
| 9 expiry/revoke/replay | — | replay, expired, revoked, stale blockhash all rejected |
| 10 staleness | — | 120s old, 250bps confidence, future-dated all blocked |

`stop_is_crossed` is the documented escape hatch: a trigger 0.7 bps from the
oracle is only allowed when the strategy state says the stop is genuinely crossed.

---

## Boundary summary

| Layer | Rules | Verified here? |
|---|---|---|
| Turnkey policy engine | 1-5 | logic yes (same JSON), engine no |
| Signer service | 6-9 | yes, 20/20 |
| Builder | 10 | yes, included in the 20 |

Rules 7 and 10 have no provider home. That is a category difference, not a vendor
gap: they need history and an off-chain price respectively.
