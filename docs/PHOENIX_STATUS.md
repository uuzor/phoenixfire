# Status

Current state of the Phoenix automation stack. For the underlying findings see
[ARCHITECTURE.md](ARCHITECTURE.md) and the raw evidence in
[PHOENIX_FORK_RESULTS.md](PHOENIX_FORK_RESULTS.md).

## Implemented

| Component | State | Tests |
|---|---|---|
| `strategy_engine` — trail, trailing TP, iceberg, chase, ladder, bracket, TWAP, leverage | Pure, deterministic, no I/O; native-first `plan()` for bracket/ladder | 49 (audit 11, engines 14, fuzz 1, new strategies 23) |
| `phoenix_adapter` — `Action` → native instruction, class/authority, subaccount | Mapping contract; native composites + Flight-aware authority | 17 |
| `tools/phoenix_ix_builder` — official `phoenix-rise-ix` encoders | Emits real instruction bytes as JSON; all Phase 1 commands | 14 offline round-trips |
| `tests/phoenix_fork.py` — fork harness (build, sign, submit, read state) | Working against Surfpool; permissions through the builder | integration |
| `signer/phoenix_signer.py` — session-key policy + signing | Long/SOL exit path | integration |
| `signer/phoenix_agent.py` — intent-only agent | Holds no key | — |
| `signer/watchdog.py` — heartbeat + stale-monitor alert | Working | 5 rows |

`cargo test -p strategy_engine -p phoenix_adapter` covers the Rust side;
`python3 tests/builder_offline.py` round-trips every builder command;
`./verify_all.sh` runs all of it plus the Phoenix fork suites when a Surfpool RPC
is available.

## Verified on a mainnet fork

The real Phoenix program, SOL market and spline cloned from mainnet through
Helius (slot ~478,119,238 for the 2026-12-06 run). `verify_all.sh` reports
**10 suites passed, 0 failed** — 3 Rust builds, 2 offline Python suites, and 5
fork suites. Full rows and errors are in `PHOENIX_FORK_RESULTS.md`.

| Area | Result |
|---|---|
| Program + market cloned | pass |
| Trader PDA derivation | pass |
| `RegisterTrader` | pass (fresh trader not seated) |
| `PlaceStopLoss` / `CancelStopLoss` encoding | decoded; state-blocked without a position |
| Onboarding: `RegisterBuilder` → `SetOnboarderSigner` → `OnboardTrader` | pass (after onboarding-budget grant) |
| Capabilities from onboarding | `0x3e` (limit, market, risk±, deposit, withdraw) |
| Deposit + activate on first order | pass |
| Open position | pass (SOL market) |
| Place / cancel / ratchet a stop | pass |
| `DelegateTrader` (owner → session) | pass; `position_authority` rewritten, owner field intact |
| Session places, cancels and ratchets a stop | pass |
| Session withdraw | **denied** (`IncorrectAuthority`) |
| User withdraw | allowed (authority check passes) |
| Trailing-stop loop (200 bps, confirm=2) | pass: ratchets, retrace holds, wick ignored |
| Stale oracle gate | pass: `gate=Stale`, no tx |
| Trailing take-profit | pass: arms, ratchets in place, `crossed=true` |
| Reduce closes position | pass |
| Fill reconciliation | pass: reports chain fill, not intent |
| Exit escalation ladder (10/20/30/50 bps) | pass; a crossing rung fills |
| Atomic revoke (delegate back + zero permission bits) | pass |
| Expired permission / action budget | pass (both enforced on chain) |
| Multi-market SOL + ETH | pass |
| `ExecuteConditionalOrders` | **blocked** — third-party crank rejected (`AuthPermissionAuthorityMismatch`) |
| Builder CLI Phase 1 commands (bracket, multi-limit, TWAP, Flight, permissions) | pass offline round-trip (14/14) |
| Native-first adapter composites + class/authority decision | pass (17/17 mapping tests) |
| Permission create/set/revoke through the builder | pass on fork (delegation limits, policy extras) |

## Constraints

- **Conditional execution is Phoenix's.** We place stops and take-profits;
  Phoenix's crank fires them. A permissionless third-party crank was not proven.
- **The runtime signer is long/SOL.** The engines and adapter are side-generic,
  but `phoenix_signer.py` currently hardcodes asset 0 / the SOL market and the
  long exit path. Shorts and other markets are engine-complete, signer-open.
- **Delegation is not reduce-only.** The session key can open exposure; only the
  signer's instruction construction keeps exits reduce-only. Withdrawal is the
  one on-chain hard boundary.
- **Revocation is two steps.** Removing the delegation leaves a live permission
  account; zero its bits to stop the key.
- **Stops are funded by the agent.** `PlaceStopLoss` requires the funder to sign
  and `CancelStopLoss` requires the funder to match, so a user cannot cancel an
  agent-funded stop directly. Revoke and close is the escape hatch.
- **Onboarding is not self-serve.** Seating and the deposit capability come from
  Phoenix's onboarding path, not from a bot bootstrapping an empty wallet.
- **No main IDL.** Layouts come from the SDK encoders and on-chain behaviour.
- **Fork artifacts.** Surfpool runs ahead of the cloned oracle, so the harness
  rewrites `last_update_slot` before ordering. The BTC market panics in the
  cloned orderbook (no liquidity). Neither is a protocol behaviour.

## Next

1. **Route the runtime signer through the adapter.** Keep `phoenix_adapter` as
   the single `Action → native` source of truth so the fork harness and
   production share one mapping and one class/authority decision.
2. **Wire short-side and multi-asset signer support.** The engines already
   handle both sides; the signer needs the non-SOL market/asset plumbing.
3. **Settle conditional execution.** Confirm whether a third party can crank; if
   not, document the venue dependency in the product contract.
4. **Prove Class A end to end.** Fire an owner-signed stop and conditional TP
   without the fork-only crank-authority patch.
5. **Flicker crank ownership.** Decide who calls `ExecuteTWAPOrder` in
   production.
6. **Mainnet read-only checks.** Liquidity and slippage on target SOL/BTC/ETH
   size before promising an AON stop fills in stress.
