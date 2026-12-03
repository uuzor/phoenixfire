# PROVIDER_FIT — can the real policy engine express the 10 rules?

**Provider assumption:** the field was left as `<FILL: Squads session keys / Privy
policies / Turnkey policies>`. I evaluated all three from their public docs and
recommend **Turnkey**, with **Privy** as the close second. Squads v4 multisig
cannot express most of this.

Sources read: `docs.privy.io/controls/policies/example-policies/solana[-idls]`,
`docs.turnkey.com/concepts/policies/examples/solana`,
`docs.turnkey.com/features/policies/examples/solana`,
`turnkey.com/blog/jupiter-solana-swap-policies`, Squads v4 docs.

---

## Rule-by-rule

| # | Rule | Privy | Turnkey | Squads v4 | Where it must actually live |
|---|---|---|---|---|---|
| 1 | Program allowlist: Jupiter + ComputeBudget + fee transfer | **native** — `solana_program_instruction` / `programId` `in [...]` | **native** — same model | **partial** — v4 multisig has no program allowlist; only the newer Smart Account "programmable policies" might | WALLET |
| 2 | Jupiter instruction allowlist **by discriminator**; ban increase | **native** — `solana_instruction_data` decodes via a supplied Anchor IDL, conditions on instruction name + args | **native** — "Allow IDL-specific program instructions" (Smart Contract Interfaces) | **no** | WALLET (with a hand-corrected IDL, see caveat) |
| 3 | Ban Approve/SetAuthority/CloseAccount/Revoke/Burn/etc.; one fee transfer only | **native** — `solana_token_program_instruction` / `instructionName` `in ['TransferChecked']` | **partial** — only `Transfer`, `TransferChecked`, `TransferCheckedWithFee` are modelled; other token instructions are not first-class conditions, so banning them needs a default-deny rule | **no** | WALLET |
| 4 | Cap priority fee (µLam/CU and total) and CU limit | **partial** — can allowlist ComputeBudget, but no documented numeric cap on `SetComputeUnitPrice` | **native** — V1 config fields cap priority fee in total lamports and require explicit resource limits | **no** | WALLET (Turnkey) / SIGNER (Privy) |
| 5 | `receiving_account` pinned to user-owned ATAs | **native** — IDL condition on the named account (`marinade` example pins the wallet's mSOL account) | **native** — IDL named accounts | **no** | WALLET |
| 6 | Reject unresolvable ALTs / unenumerable account sets | **partial, and dangerous** — see below | **native** — "Deny all address table lookups", "Deny sending to an address from a table lookup" | **no** | SIGNER (mandatory on Privy) |
| 7 | Trigger monotonic + within X% of oracle + not immediately firing | **no** | **no** | **no** | **SIGNER — unavoidable** |
| 8 | Rate limits (actions/min, actions/hour, cumulative fee, closes/position) | **partial** — time-window policies exist; per-session counters do not | **partial** — same | **partial** — spending limits are per-mint per-period, not per-instruction | **SIGNER** for exact semantics |
| 9 | Session expiry / revocation / replay | **partial** — expiry yes; replay is not a documented condition | **partial** — expiry yes; replay not documented | **native** for expiry (on-chain session keys) | WALLET (expiry) + **SIGNER** (replay) |
| 10 | Staleness / confidence gate before building | **no** | **no** | **no** | **BUILDER — unavoidable** |

---

## The two findings that change the design

### 1. A program allowlist does NOT stop an increase

`createIncreasePositionMarketRequest` and
`createDecreasePositionMarketRequest` are **the same program ID**. A rule that
allowlists `PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu` permits both. If you
stop at rule 1, your "reduce-only" agent can open a 10x long.

Rule 2 is not optional, and it must be expressed at instruction granularity.

### 2. Privy's ALT behaviour is a fail-open, not a fail-closed

Straight from the Privy docs:

> Transactions using ALTs work normally if your policy does not have address-based
> conditions... Policy evaluation will only fail if a policy condition needs to
> inspect an address that is stored in the ALT.

So a transaction that hides the attacker's receiving account in an ALT is
**allowed** by a programId-only policy. Turnkey is the opposite — it ships an
explicit `Deny all address table lookups` rule. If you pick Privy, rule 6 must be
enforced in your signer service, and this is the single strongest argument for
Turnkey.

---

## Caveat that invalidates the obvious Privy/Turnkey IDL setup

Both engines decode instructions from a **supplied IDL**. Jupiter's published IDL
is stale — we proved it on-chain in Phase 1:

| Field | Published IDL | Deployed program |
|---|---|---|
| `entirePosition` | `bool` | **`Option<bool>`** (a bare `0x01` → `InstructionDidNotDeserialize`) |
| `Position` size | 202 bytes | **216 bytes** |
| `closePositionRequest3` | absent | **present**, `keeper: Option<Pubkey>` |

An IDL-based policy built from the published repo will **mis-decode the decrease
request arguments** — which is exactly the instruction carrying `triggerPrice`.
A mis-decode in a policy engine is either a false reject (safe) or, if the field
is skipped, a **false accept**. Hand-correct the IDL from the empirical layout in
`RESULTS.md` before trusting rule 2 or 7 to an IDL engine.

---

## Where each rule must live — final answer

| Layer | Rules | Why |
|---|---|---|
| **Wallet policy engine** (Turnkey/Privy) | 1, 2, 3, 4, 5 | Stateless predicates over a decoded transaction. This is what these engines are for. |
| **Your signer service** (must write) | 6, 7, 8, 9-replay | Needs either full account enumeration (ALT resolution) or history (previous trigger, counters, used signatures). No stateless engine can do it. |
| **Your tx builder** | 10 | Staleness is an off-chain fact. It is not in the transaction. |

Rules 7 and 10 cannot be delegated to any provider. That is not a vendor
limitation to work around; it is a category difference.

---

## Recommendation

**Turnkey**, because of rule 6 and rule 4:

```
Allow:  programId in [PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu,
                      ComputeBudget111111111111111111111111111111,
                      TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA]
Deny:   any address table lookup
Allow:  IDL instruction in [create_decrease_position_request2,
                             update_decrease_position_request2,
                             close_position_request3,
                             create_decrease_position_market_request]
        with receiving_account == <user ATA>
Deny:   token instruction != TransferChecked to <fee account>
Cap:    priority fee <= 200_000 lamports total
```

Then `arch_b/policy.py` runs as the signer service for rules 6–10, with the same
decoder so the two layers cannot disagree about what an instruction is.

If you must use Privy, add `Deny any transaction containing an ALT` yourself —
Privy will not do it for you.
