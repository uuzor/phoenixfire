# Architecture

Native-first automation for Phoenix perpetuals. Every strategy Phoenix ships —
market, limit, stop-loss, take-profit, bracket/OCO, ladder, and leverage trim —
is mapped to the native instruction rather than reimplemented. The product adds
only what the venue lacks: a **trailing stop** and **trailing take-profit**
(hybrid, moved by a scoped session key), plus **iceberg** and **chase**
(client-executed). TWAP uses Flicker's native schedule. The user's wallet keeps
withdrawal authority; native placements are user-signed with no delegation.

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

## 3. Native-first strategy classes

Classification is by **who owns execution after placement**. Native is always
primary; custom engines exist only where Phoenix/Flicker has no equivalent, and
the in-repo bracket/ladder/TWAP engines are kept only as fallbacks.

| Class | Who executes | Monitor | Delegation |
|---|---|---|---|
| **A. Venue-executed** | Phoenix (Flicker for TWAP) | No | None — the user signs |
| **B. Hybrid** | Phoenix executes each resting order; we replace it | Yes | Scoped session key |
| **C. Client-executed** | Our loop composes primitives | Yes | Scoped session key |

- **Native (Class A):** market/IOC, limit/post-only, fixed stop-loss/stop-limit,
  fixed take-profit/conditional, bracket/OCO via
  `PlaceLimitOrderWithConditionals` / `PlaceAttachedConditionalOrder`, ladder via
  `PlaceMultiLimitOrder`, leverage trim via `WithdrawToTargetLeverage`, and
  cancels.
- **Flicker (Class A):** TWAP via `PlaceTWAPOrder` / `ExecuteTWAPOrder` /
  `CancelTWAPOrder`. This is not a Phoenix instruction and Flight does not wrap
  it.
- **Ours (Classes B/C):** trailing stop ratchet, trailing take-profit, iceberg,
  chase. Ladder sizing and leverage policy remain ours as decisions.

The full matrix is in [STRATEGIES.md](STRATEGIES.md).

### Flight wrapping

Class A placements that Flight supports are wrapped through
`F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W` with builder authority
`snKHARzz6duNqmDyj7zVP6rvqCYNcD7TGGPXirAUoPm` (PDA `0`, subaccount `0`).
Owner-signed wrapping omits `root_authority`; position-authority-signed wrapping
(Classes B/C) must set it. Post-only, cancels, account creation,
delegation/permissions, Flicker TWAP, and leverage trim are not wrapped.
Conditional/resting fill fees pend T+1 and are claimed separately.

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
`ExecuteConditionalOrders` is authority-gated: the signer must be the market
authority or hold a keeper permission **granted by the market authority** — a
trader can never grant it to themselves or their session key. An owner-signed
crank is refused on chain with `Unauthorized: Signer is not the market
authority` (`IncorrectAuthority`); proven on fork by
`python3 tests/phoenix_fork.py execproof_owner`, which also shows a
market-authority crank (fork-only global-config patch, restored afterwards)
passing auth and reaching `Successfully activated selected trader` in the
matching engine. The builder's `execute_conditional_orders` /
`ping_conditional_orders` commands mirror the official keeper account ordering
(explicit `market_authority`, permission default = signer iff signer is the
market authority, else `permission_pda(market_authority, signer)`). Our
`CrankConditionalOrders` / `self_crank_ix()` path exists only as a simulation
fallback. Treat execution as venue-dependent.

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
6. **Current runtime scope.** The signer routes every intent through
   `phoenix_adapter` (builder `plan` command: `Action → NativeIx` + required
   authority) and covers **both sides and any market** (`symbol`/`side` per
   intent, `SOL`/long by default). Short legs mirror the adapter (stop =
   greater trigger / bid, TP = less trigger / bid, reduce buys above the mark).

## 11. Known gaps

- **Conditional execution is venue-side.** We place; Phoenix fires. Only the
  market authority (or its keeper) can crank; proven on fork
  (`execproof_owner`).
- **No main IDL.** Instruction layouts come from the published SDK encoders and
  on-chain behaviour, not a Phoenix IDL.
- **Fork, not mainnet.** The Surfpool fork outruns the cloned oracle, so the
  harness rewrites `last_update_slot` before any order. The rewrite window is
  anchored to the live fork slot, not a fixed range. That is test scaffolding,
  not a protocol step.
- **BTC market on the fork** panics in the cloned orderbook (no liquidity); the
  behaviour is a fork artifact, not a program error.
- **Runtime unification is done.** The signer compiles intents through the
  adapter (builder `plan`) and maps the resulting `NativeIx` to payloads;
  the mapping lives in one place.
- **Flicker crank ownership.** `ExecuteTWAPOrder` is permissionless (no signer
  in its accounts; no documented keeper), so production runs its own
  scheduler (`tools/crank_twap.py`). Placement/cancel stay trader-signed;
  Flight never wraps Flicker and TWAP accrues no builder fee.

## The product claim

> Native-first automation for Phoenix Perps. Every order type Phoenix ships is
> mapped to the venue instruction, not reimplemented; native placements are
> user-signed and, where supported, Flight-wrapped so the builder fee is
> attached. The only monitored strategies are a trailing stop and trailing
> take-profit, which keep replacing a native order through a scoped session key.
> Iceberg and chase are client-executed and documented as such. TWAP runs on
> Flicker's native schedule. The session key can trade but cannot withdraw
> collateral.

Do not call the delegation "reduce-only" or "time-limited": `DelegateTrader` has
no expiry and no action budget. If you need those, use a permission account and
enforce reduce-only in the signer.
