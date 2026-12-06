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
**11 suites passed, 0 failed** — 3 Rust builds, 2 offline Python suites, and 6
fork suites (including the Class A ownership proof). Full rows and errors are
in `PHOENIX_FORK_RESULTS.md`.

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
| `ExecuteConditionalOrders` | venue-owned — owner crank refused (`Signer is not the market authority`); market-authority crank reaches the matching engine (fork-only patch, restored after) |
| Builder CLI commands (bracket, multi-limit, TWAP, Flight, permissions, fee claim, keeper, plan) | pass offline round-trip (19/19) |
| Native-first adapter composites + class/authority decision | pass (18/18 mapping tests) |
| Permission create/set/revoke through the builder | pass on fork (delegation limits, policy extras) |

## Constraints

- **Conditional execution is Phoenix's.** We place stops and take-profits;
  Phoenix's crank fires them. Only the market authority (or its keeper) can
  crank `ExecuteConditionalOrders`; the keeper permission is granted by the
  market authority, never by the trader. Proven on fork (`execproof_owner`).
- **The runtime signer routes through the adapter and covers both sides and
  any market.** Intents compile via the builder `plan` command
  (`Action → NativeIx` + required authority); the signer refuses plans that
  demand an authority it lacks. Symbol/side come from the intent
  (`SOL`/long by default). Short legs mirror the adapter: stop = greater
  trigger / bid, TP = less trigger / bid, reduce buys above the mark.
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

1. **Venue-cranked fill on a liquid book.** Authority and trigger activation
   are proven; the remaining step is a crank fill where the cloned book has
   real counterparty liquidity (mainnet read-only sizing comes first).
2. **Flicker crank scheduling.** `tools/crank_twap.py` is the scheduler
   (`ExecuteTWAPOrder` is permissionless — no signer in its accounts); decide
   the production poll interval and alerting, then run it against the fork TWAP
   lifecycle.
3. **T+1 fee operations.** `tools/claim_flight_fees.py` + `docs/FLIGHT_FEES.md`
   cover the builder `withdraw_funds` path; run the first real withdrawal and
   record it.
4. **Mainnet read-only checks.** Liquidity and slippage on target SOL/BTC/ETH
   size before promising an AON stop fills in stress.
