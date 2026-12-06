# Phoenix Bug Bounty — assessment and deferral

Status: **deferred**. No submission made. This file records what the program is,
what we found, why it does not clear the bar today, and what would change that.

Portal: <https://bounty.phoenix.trade/>

---

## TL;DR

We found two integration defects in the Phoenix Eternal ("Rise") program on a
mainnet fork. Both **fail closed**: they deny an action, they do not let anyone
steal, freeze, or leak funds. The bounty pays for security impact. A submission
costs 20 USDC burned on mainnet, non-refundable, and binds us to confidentiality.

Decision: do not submit. Ask the integration question in a free channel. Keep the
bounty in reserve for a fail-open, which is the only class of finding that would
justify the burn.

---

## 1. What the program is

From `/api/config` and `/api/terms`:

| Field | Value |
|---|---|
| Target repos | `Ellipsis-Labs/phoenix`, `Ellipsis-Labs/phoenix-v1`, `Ellipsis-Labs/plasma` |
| Burn asset | USDC `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v` |
| Burn amount | 20 USDC (6 decimals) |
| Burn window | 1800 s |
| Evidence | HTTPS links only; file uploads rejected |
| Output | Private draft GitHub Security Advisory |
| Attribution | Researcher's GitHub identity + supplied Solana wallet |

### Flow

1. Sign in with GitHub (prevents impersonation, attributes the advisory).
2. Write the report: affected repository, impact, reproducible steps.
3. Burn 20 USDC on Solana with the unique memo shown for that submission.
4. Submit, which creates a private draft GHSA.

### Severity guidance (their words, Immunefi-style)

- **Critical** — direct theft or permanent loss of funds, permanent freezing,
  protocol insolvency, or equivalent catastrophic impact.
- **High** — temporary freezing of funds or another major impact below critical.
- **Medium** — profitable value leakage, materially worse fills, rent theft,
  account data loss, order-sequence reuse, comparable limited impact.
- **Low** — griefing, temporary denial of service, or another limited security
  impact.

Ellipsis decides severity, eligibility, duplication and reward. Submitting does
not guarantee an award.

### Terms that matter to us

- Keep details confidential until Ellipsis permits disclosure.
- Burns are non-refundable even when a report is invalid, duplicate, out of
  scope, or not rewarded.
- One burn transaction per report.
- Ineligible when: already known, duplicated, outside scope, based only on a
  third-party dependency, theoretical without demonstrable impact, produced
  through prohibited testing, or unreproducible.

---

## 2. Scope check

| Repo | Public status | In scope |
|---|---|---|
| `Ellipsis-Labs/phoenix` | **404** publicly — private closed-source program repo | yes |
| `Ellipsis-Labs/rise-public` | public: "Rise is the developer-facing SDK for Phoenix perpetuals" | **no** |
| `Ellipsis-Labs/phoenix-v1` | listed | yes |
| `Ellipsis-Labs/plasma` | listed | yes |

The program we integrate (`EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`,
logs "Phoenix Eternal") is the closed-source program in the private `phoenix`
repo, so the **program is in scope**. The SDK we build against (`rise-public`)
is not, so SDK-level documentation defects are out of scope by repo.

---

## 3. What we have

Full evidence rows in `PHOENIX_FORK_RESULTS.md` (rows 62–76).

### Finding A — `ExecuteConditionalOrders` rejects every permission we can build

- Account list recovered from the SDK's own `sdk_localnet_fixture_tests.rs`.
- Permission PDA `[b"permission", authority, user]`, `STOP_LOSS_PERMISSION = 1<<2`.
- `CreatePermission` succeeds; `SetPermission` succeeds.
- Reading the account back shows `authority=user`, `user=executor`, `bits=4`.
- Execute fails: `AuthPermissionAuthorityMismatch` (4099), then
  `Unauthorized (Delegated): Stop loss permission is not granted to signer`,
  loader `IncorrectAuthority` at index 2.
- Tried `(user, session)`, `(session, session)`, `(session, user)` — identical.
- Tried a **never-delegated** trader — identical. Trader delegation state is not
  the variable.

Impact: a delegated executor cannot crank a stop. **Fails closed** — the trader
owner can still close manually. Feature does not work; funds are not at risk.

### Finding B — `price_in_ticks` on a market order prevents the fill

| Order | Result |
|---|---|
| market, no `price_in_ticks` | fills (position → 0) |
| market, cap 50 bps | tx ok, position unchanged |
| market, cap 500 bps | tx ok, position unchanged |

Impact: a priced market order is accepted and silently does not fill. Possibly
intended (priced market order = resting limit), possibly a unit or flag issue on
our side — **not yet verified** (tick scale assumed 1e4, unproven).

---

## 4. Why we are not submitting now

| Finding | Best-fit category | Verdict |
|---|---|---|
| A | Low (limited security impact) at best; likely "not a security impact" | Does not clear the bar |
| B | Medium ("materially worse fills") *if* the behaviour is unintended | Unproven; depends on tick-scale check |

- Both fail closed. No theft, no freezing, no leakage.
- A is a functionality gap in a delegated-execution path.
- B may be our own unit error. Reporting it unverified risks a non-refundable
  burn on an out-of-scope or invalid report.
- 20 USDC of real mainnet money per report conflicts with the project rule of
  no real funds.
- The confidentiality clause would block discussing it in a demo or judging.

Expected value of submitting either today is negative.

---

## 5. What would change the decision

A **fail-open** is worth the burn. Each is a fork test, no mainnet funds:

1. **Self-granted permission.** Can an attacker create a permission account
   naming themselves and have it accepted against someone else's trader? Is
   `authority` checked at execute time, or only at grant time?
2. **Proceeds redirection.** Does a decrease/close request let the executor
   choose the receiving custody, destination ATA, or a spoofed owner?
3. **Expiry enforcement.** Is `expires_at_timestamp` actually enforced, or can a
   stale permission execute indefinitely?
4. **Cross-trader replay.** Can a permission granted for trader X be replayed
   against trader Y owned by the same wallet?

If any returns "accepted", we have a High/Critical and submit. If all deny, we
have evidence the program is fail-closed, which is worth stating in the demo.

---

## 6. Free channel for the integration question

Finding A is a "how does your permission rule work" question, not a
vulnerability. Ask it where it costs nothing: Phoenix Discord/Telegram, or a
GitHub discussion on `rise-public`. Include:

- the instruction and account list, and the fixture it came from;
- the permission account dump (`authority`, `user`, `bits=4`, PDA seed);
- the raw error (4099 then "not granted to signer");
- trader state: never delegated, authority = user;
- one question: what does the authority check compare against?

---

## 7. If and when we submit

- [ ] Reproduce on a fresh fork with a single script and capture the full logs.
- [ ] Confirm the finding is fail-open, not fail-closed.
- [ ] Confirm the affected code is in `Ellipsis-Labs/phoenix` (not `rise-public`).
- [ ] Check the four probes in §5 and note which deny and which accept.
- [ ] Host evidence at an HTTPS URL (no file uploads).
- [ ] Sign in with GitHub; keep the identity we want credited.
- [ ] Prepare exactly 20 USDC and the wallet that will burn.
- [ ] Copy the memo shown for that submission; burn with that exact memo.
- [ ] Submit once. One burn, one report.
- [ ] Do not disclose until Ellipsis permits it.

---

## 8. References

- `PHOENIX_FORK_RESULTS.md` rows 62–76 — raw results for both findings.
- `ARCHITECTURE.md` — "Execution: blocked on one rule", "Slippage: off-chain".
- SDK fixture: `rise-public/rust/sdk/tests/sdk_localnet_fixture_tests.rs`
  (`execute_conditional_order_ix`, `create_permission_ix`, `set_permission_ix`).
- Error catalog: `rise-public/rust/ix/src/diagnostics/catalog.rs`
  (4099 `AuthPermissionAuthorityMismatch`, 4103 `AuthPermissionUserMismatch`).
