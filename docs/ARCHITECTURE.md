# Architecture

Automated exit strategies for Phoenix perpetuals. The product adds the two
things Phoenix does not ship — a **trailing stop** and a **trailing
take-profit** — on top of Phoenix's native order types, and executes them
through a delegated session key. The user's wallet keeps withdrawal authority.

Phoenix program: `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`.

## 1. Authority model

A Phoenix trader account is a PDA of `(authority, pda_index, subaccount)`. The
owner `authority` and the `position_authority` are different fields, which is
what makes delegation possible.

### Delegation

`DelegateTrader(trader_wallet, trader_account, new_position_authority)` is
signed once by the owner and rewrites `position_authority` only. Revoking means
calling it again with `new_position_authority = trader_wallet`.

A permission account is the scoped alternative. It carries a permission
bitmask, an expiry and an action budget. `POSITION_AUTHORITY_PERMISSION =
1 << 13`; `STOP_LOSS_PERMISSION = 1 << 2`. The important operational detail:
**revoking the delegation does not revoke the permission account.** Zeroing the
permission bits is what actually stops the session key.

### What the session key can do

| Action | Result |
|---|---|
| Place / cancel a stop | allowed |
| Cancel-and-replace (the ratchet) | allowed |
| Reduce-only market order | allowed |
| Market order that opens exposure | **allowed** |
| Withdraw collateral | **denied** (`IncorrectAuthority`) |
| Cancel a stop it did not fund | denied (`StopLossFunderMismatch`) |

**Delegation grants trading authority, not reduce-only authority.** The
reduce-only guarantee comes from the instructions our signer builds, not from
the chain. The hard on-chain boundary is withdrawal: collateral cannot leave.

### Onboarding

Phoenix's sanctioned path seats the trader and grants capabilities:

1. `RegisterBuilder` — permissionless.
2. `SetOnboarderSigner` — the key the backend signs onboarding with.
3. `OnboardTrader` — registers, seats and grants capabilities in one instruction.

A freshly onboarded trader comes out with capability flags `0x3e` (place limit,
place market, risk-increasing, risk-reducing, deposit, withdraw) and activates
on its first order. A builder's onboarding allowance is a dashboard/Discord
grant, not an on-chain default. A self-registered trader is not seated in the
global trader index, so `PlaceLimitOrder` fails with `TraderNotFound`; onboarding
is the path that both seats the trader and permits deposits.

## 2. Layers

```
prices -> oracle gate -> strategy_engine -> Action
       -> signer policy (allowlist, reduce-only, size, price cap, ratchet, rate limit)
       -> native Phoenix instruction -> chain
```

| Layer | Responsibility |
|---|---|
| `strategy_engine` (Rust) | Pure decisions. No I/O, no Solana types. Applies the oracle gate before any strategy sees a price. |
| `strategy_engine/src/bin/tape_runner.rs` | Replays a price tape through the trailing stop and emits one JSON action per tick. |
| `strategy_engine/src/bin/tp_runner.rs` | Replays a price tape through the trailing take-profit. |
| `phoenix_adapter` (Rust) | `Action` → `NativeIx`, plus the authority and subaccount the instruction needs. Mapping only; it decides nothing. |
| `tools/phoenix_ix_builder` (Rust) | Encodes real instruction bytes through the official `phoenix-rise-ix` encoders. No hand-written Borsh. |
| `signer/phoenix_agent.py` | Intent-only agent. Reads prices, emits intents, holds no key. |
| `signer/phoenix_signer.py` | Validates intents against policy and is the only process that signs. |
| `signer/watchdog.py` | Heartbeat + alert when the exit monitor goes stale. |

The adapter crate is the typed mapping contract and is kept in lockstep with the
runtime path by tests. The fork harness currently builds the same instructions
directly through `phoenix_ix_builder`; unifying the adapter into that encode path
is an integration item, not a behavioural change.

### Oracle gate

Every `Tick` passes `gate(t, now, max_age, max_conf_bps)` before a strategy sees
it. It rejects zero price, future timestamps, stale feeds and wide confidence
bands. The engines also ignore a zero price internally, so a missing oracle can
never produce an action.

## 3. Native vs. our strategies

Phoenix-native order types are mapped, never reimplemented. Only the trailing
behaviour and the extended engines are ours. The full table is in
[STRATEGIES.md](STRATEGIES.md); the short version:

- **Native:** market/IOC, limit/post-only, fixed stop-loss/stop-limit, fixed
  take-profit/conditional/OCO, TWAP, cancels, leverage trim.
- **Ours:** trailing stop ratchet, trailing take-profit, iceberg, chase, ladder
  sizing, TWAP schedule, auto-leverage policy.

## 4. Trailing stop

`TrailingStop` in `strategy_engine/src/trail.rs`:

- Long trigger = `extreme * (1 - trail_bps)`; short trigger = `extreme * (1 + trail_bps)`.
- The trigger only ratchets; it never retreats.
- `min_step_bps` suppresses dust updates.
- `with_confirm(n)` requires `n` consecutive better ticks before moving the
  stop, so a single wick cannot destroy the trail (audit A03/A04). Use 2–3 live.

Stops are Phoenix **conditional orders** now; the legacy stop-loss account is
deprecated. The adapter emits the ratchet as **cancel + place in one
transaction**, so a failed replace reverts the cancel and the old stop survives.
There is no unprotected window.

`PlaceStopLoss` requires its funder to sign, so a delegated agent funds stops
from its own SOL float. `CancelStopLoss` requires the funder to match, so a user
cannot cancel an agent-funded stop directly. The user's escape hatch is to
revoke the delegation and close the position; the stop account is then orphaned
(worth disclosing and designing around).

## 5. Trailing take-profit

`TrailingTakeProfit` in `strategy_engine/src/trailing_tp.rs`:

1. **Waiting** until price reaches `entry * (1 + activation_bps)` (short: `1 -`).
2. **Armed** — trails at `trail_bps` behind the extreme.
3. Floors at `lock_bps` of profit; `lock_bps <= activation_bps` is enforced at
   construction.
4. Fires when price retraces to the trigger, so it can only close in profit.

The conditional-orders account is created once per trader (1-based index,
`1..=191`). Each ratchet replaces the take-profit leg; the adapter emits
cancel + place for that leg.

## 6. Who executes conditional orders

Phoenix's own crank executes the stops and take-profits we place.
`ExecuteConditionalOrders` is authority-gated: a third party calling it returns
`AuthPermissionAuthorityMismatch`, even with the right permission bits. Our
`CrankConditionalOrders` / `self_crank_ix()` path exists as a fallback but is
**not** a proven execution path. Treat execution as venue-dependent.

## 7. Slippage and the price cap

Market orders are IOC by construction. The signer builds a reduce-only market
order with a worst-price cap in ticks and escalates through rungs
(50/100/200/300 bps, bounded by the configured maximum). A rung that does not
cross the book rests rather than filling. If no rung fills, the signer raises an
alert and attempts a cancel; a delegated key may be refused by `CancelAll`, in
which case the resting rung stays until the wallet cancels it.

The worst-price check is enforced off-chain by the signer against a reference
price; it is not a resting limit price on the order.

## 8. Position is read from the chain

The signer's `position` property decodes the trader account with
`phoenix_fork.read_positions`, so an out-of-band close or a restart cannot
desync it. The constructor's `position_base_lots` is only a fallback when the
read itself fails.

## 9. Signer policy

The signer is the boundary that refuses unsafe intents. It enforces:

- **Allowlist:** `place_stop`, `cancel_stop`, `ratchet_stop`, `reduce`, `place_tp`.
- **Reduce-only:** a reduce intent cannot opt out; size cannot exceed the
  on-chain position.
- **Stop placement:** correct side of the mark, at least `min_distance_bps` away.
- **Ratchets:** must improve the live stop and go out atomically.
- **Price cap:** reduce against a reference price with an escalation ladder.
- **Rate limit:** intents per minute.
- **Alerts:** a failed exit records an operator alert via the watchdog notifier.

## 10. Constraints that shape the product

1. **The funder signs stops.** The agent needs a small SOL float; it cannot
   spend the user's lamports.
2. **Delegate ≠ reduce-only.** A compromised session key can open leverage up to
   the account's collateral. It cannot withdraw.
3. **Revocation is two steps.** Delete the delegation *and* zero the permission
   bits, or the session key keeps position authority.
4. **Onboarding is Phoenix's.** Entries and top-ups need a seated,
   capability-granted trader; the bot cannot bootstrap one from an empty wallet.
5. **Multi-tenant means subaccounts.** With exchange gating, only `pda_index = 0`
   activates, so separate users/subaccounts live in `subaccount_index > 0`.
   Isolated subaccounts cap `max_positions` at 1.
6. **Current runtime scope.** The signer implements the **long, SOL** exit path
   (asset 0, SOL market). The engines are side-generic and the adapter maps both
   sides; short and multi-asset wiring in the signer is an open item.

## 11. Known gaps

- **Conditional execution is venue-side.** We place; Phoenix fires. Third-party
  cranking was not proven.
- **No main IDL.** Instruction layouts come from the published SDK encoders and
  on-chain behaviour, not a Phoenix IDL.
- **Fork, not mainnet.** The Surfpool fork outruns the cloned oracle, so the
  harness rewrites `last_update_slot` before any order. That is test scaffolding,
  not a protocol step.
- **BTC market on the fork** panics in the cloned orderbook (no liquidity); the
  behaviour is a fork artifact, not a program error.
- **Adapter/runtime unification** and **short-side signer support** are the next
  integration items.

## The product claim

> Automated trailing stops and advanced exit strategies for Phoenix Perps, using
> native conditional orders and position-authority delegation. Users onboard,
> fund and open positions through the normal Phoenix/Flight flow, then delegate
> position authority to a session key. Our engine manages the exits: trailing
> stop with ratchet, trailing take-profit, and the extended engines. The session
> key can trade but cannot withdraw collateral. Stop execution is performed by
> Phoenix's crank, not by us.

Do not call the delegation "reduce-only" or "time-limited": `DelegateTrader` has
no expiry and no action budget. If you need those, use a permission account and
enforce reduce-only in the signer.
