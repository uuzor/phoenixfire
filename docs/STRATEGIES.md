# Strategies — native vs. ours

Two questions must stay separate:

1. **Is the order type native on Phoenix?** Then we map to it, never reimplement it.
2. **Can our stack execute it?** That depends on the authority model and on who
   cranks conditional orders.

## Native on Phoenix (adapter only)

`phoenix_adapter/src/lib.rs` compiles an engine `Action` into exactly one native
instruction. There is no order plumbing to maintain here.

| Native instruction | Engine intent | Notes |
|---|---|---|
| `PlaceMarketOrder` | `IncreaseMarket`, `ReduceMarket` | IOC by construction |
| `PlaceLimitOrder` | `PlaceLimit` | includes post-only |
| `PlaceStopLoss` | `PlaceStop` | `limit: Some(p)` is stop-limit |
| `PlacePositionConditionalOrder` | `PlaceTakeProfit` | greater leg for long, less for short |
| `CancelOrdersById`, `CancelAll`, `CancelConditionalOrder` | `CancelOrder`, `CancelAll`, `CancelTrigger` | |
| `PlaceTwapOrder` | `PlaceTwap` | Phoenix runs the schedule |
| `WithdrawToTargetLeverage` | `WithdrawToTargetLeverage` | wallet authority only |
| `ExecuteConditionalOrders`, `PingConditionalOrders` | `CrankConditionalOrders` | raw; third-party crank unproven |

Authority is part of the mapping: every trading/conditional instruction accepts
the delegated **position authority**; `WithdrawToTargetLeverage` requires the
**trader wallet**, so a delegated key can never move funds out.

## Ours (pure logic in `strategy_engine`)

| Engine | File | Why it cannot be native |
|---|---|---|
| **Trailing stop ratchet** | `trail.rs` | Phoenix stops are fixed. The ratchet, the `min_step_bps` floor and the `with_confirm` wick guard are our logic. |
| **Trailing take-profit** | `trailing_tp.rs` | Phoenix TPs are fixed. Arms at activation, trails the extreme, floors at a locked profit. |
| Iceberg | `iceberg.rs` | No native iceberg; the CLOB makes manual slicing possible. |
| Chase | `chase.rs` | No native chase; re-quotes a limit against the touch. |
| Ladder sizing | `ladder.rs` | Sizing is ours; execution is one native reduce-only limit per rung. |
| Bracket / OCO | `bracket.rs` | Native placement via `plan()`; `on_tick` is the fallback. |
| TWAP schedule | `twap.rs` | Phoenix runs native TWAP; the schedule is kept for non-native venues. |
| Auto-leverage | `leverage.rs` | The trim is native; the decision and the hard max-leverage gate are ours. |

### Trailing stop semantics

- Long trigger = `extreme * (1 - trail_bps)`, short trigger = `extreme * (1 + trail_bps)`.
- The trigger only improves (ratchets), never retreats.
- `min_step_bps` prevents dust updates.
- `with_confirm(n)` requires `n` consecutive better ticks before a ratchet. A
  single wick must not move the stop (audit A03/A04). Use 2–3 live.
- The adapter emits **cancel + place in one transaction**, so a failed replace
  reverts the cancel and the old stop survives.

### Trailing take-profit semantics

- Arms once price reaches `entry * (1 + activation_bps)` (short: `1 -`).
- Trails at `trail_bps` behind the extreme.
- Never drops below `lock_bps` of profit; `lock_bps <= activation_bps` is enforced.
- Fires when price retraces to the trigger, so it can only close in profit.

## Build and test status

```
strategy_engine  49 tests   audit 11, engines 14, fuzz 1, new strategies 23
phoenix_adapter  15 tests   mapping + authority
```

Run `cargo test -p strategy_engine -p phoenix_adapter`.

The audit suite (`strategy_engine/tests/audit.rs`) pins real defects found in the
shipped code (A01–A06). The important ones are A03/A04: before `with_confirm`,
one wick could destroy a trailing stop.

## Open items

1. **Conditional execution.** Phoenix's crank is authority-gated; a third-party
   crank was not proven. Until it is, execution is venue-dependent.
2. **Fork staleness.** Surfpool outruns the cloned oracle, so test scaffolding
   rewrites `last_update_slot`. This is not a protocol step.
3. **Entry strategies.** `IncreaseMarket` needs open authority. Trailing exits
   need none, which is why the exit-focused strategies ship first.
