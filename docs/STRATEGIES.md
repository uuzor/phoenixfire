# Strategies — native-first

The classification is by **who owns execution**, not by which order type we
happen to encode. See [Analysis.md](../Analysis.md) for the locked decisions.

| Class | Who executes | Monitor | Delegation | Strategies |
|---|---|---|---|---|
| **A. Venue-executed** | Phoenix (Flicker for TWAP) | No | None — user signs | market, limit, stop-loss, take-profit, bracket/OCO, ladder, leverage trim, TWAP |
| **B. Hybrid** | Phoenix executes each resting order; we move it | Yes | Scoped session key | trailing stop, trailing take-profit |
| **C. Client-executed** | Our loop composes primitives | Yes | Scoped session key | iceberg, chase |

Native is always primary. If Phoenix (or Flicker) ships the order type we map to
it; the in-repo engines for bracket, ladder and TWAP are **fallbacks** for venues
without the native composite.

## Native on Phoenix (adapter only)

`phoenix_adapter/src/lib.rs` compiles an engine `Action` into exactly one native
instruction. There is no order plumbing to maintain here.

| Native instruction | Engine intent | Notes |
|---|---|---|
| `PlaceMarketOrder` | `IncreaseMarket`, `ReduceMarket` | IOC by construction |
| `PlaceLimitOrder` | `PlaceLimit` | includes post-only; post-only is **not** Flight-wrapped |
| `PlaceStopLoss` | `PlaceStop` | `limit: Some(p)` is stop-limit |
| `PlacePositionConditionalOrder` | `PlaceTakeProfit` | greater leg for long, less for short |
| `PlaceLimitOrderWithConditionals` | `PlaceLimitWithConditionals` | one atomic entry + both bracket legs |
| `PlaceAttachedConditionalOrder` | `PlaceAttachedConditional` | attach legs to an order already resting |
| `PlaceMultiLimitOrder` | `PlaceMultiLimit` | every ladder rung in one instruction |
| `CancelOrdersById` | `CancelOrder`, chase re-quote | max 100 ids |
| `CancelAll`, `CancelConditionalOrder` | `CancelAll`, `CancelTrigger` | |
| `WithdrawToTargetLeverage` | `WithdrawToTargetLeverage` | wallet authority only |
| `ExecuteConditionalOrders`, `PingConditionalOrders` | `CrankConditionalOrders` | raw; third-party crank unproven |

**Flicker TWAP is not a Phoenix instruction.** `PlaceTwap` maps to the Flicker
program `FLickryJ5sBSyBRj7sSzMnsP93jvPxEqNKjvG49q9CEU`
(`PlaceTWAPOrder` / `ExecuteTWAPOrder` / `CancelTWAPOrder`). Flight does not
wrap it, so builder fees do not apply to TWAP slices. Execution is owned by
whoever cranks `ExecuteTWAPOrder`.

### Authority

- **Class A is user-signed.** The trader wallet signs placement; there is no
  session key and no permission account. We only wrap supported placements
  through Flight so the builder fee is attached.
- **Classes B and C use a scoped position authority.** The session key needs
  `POSITION_AUTHORITY` (and `STOP_LOSS_PERMISSION` where a stop is involved),
  an expiry, and an action budget. Revocation is two steps: delegate back to the
  wallet **and** zero the permission bits.
- `WithdrawToTargetLeverage` and `WithdrawFunds` require the **trader wallet**,
  so a delegated key can never move funds out.

## Ours (pure logic in `strategy_engine`)

| Engine | Class | File | Why it is ours |
|---|---|---|---|
| **Trailing stop ratchet** | B | `trail.rs` | Phoenix stops are fixed. We cancel + place the native stop atomically as price moves. |
| **Trailing take-profit** | B | `trailing_tp.rs` | Phoenix TPs are fixed. Arms at activation, trails the extreme, floors at a locked profit. |
| Iceberg | C | `iceberg.rs` | No native iceberg; the CLOB makes manual slicing possible. |
| Chase | C | `chase.rs` | No native chase; re-quotes a limit against the touch. |
| Ladder sizing | fallback | `ladder.rs` | Sizing is ours; `plan()` emits one native `PlaceMultiLimitOrder`. |
| Bracket / OCO | fallback | `bracket.rs` | `plan()` emits one `PlaceLimitOrderWithConditionals`; `fallback_plan()` keeps the two-leg path. |
| TWAP schedule | fallback | `twap.rs` | Flicker owns native TWAP; the schedule is kept for non-native venues. |
| Auto-leverage | decision | `leverage.rs` | The trim is native `WithdrawToTargetLeverage`; the decision and hard max-leverage gate are ours. |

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

## Flight wrapping

Flight (`F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W`) wraps supported Phoenix
placements to attach the builder fee. Builder authority
`snKHARzz6duNqmDyj7zVP6rvqCYNcD7TGGPXirAUoPm`, PDA index `0`, subaccount `0`.

- Owner-signed (Class A): omit `root_authority`.
- Position-authority-signed (Classes B/C): set `root_authority`; otherwise the
  wrapper cannot append the permission tail and fails closed.
- Not wrapped: post-only, cancels, account creation, delegation/permissions,
  Flicker TWAP, and leverage trim.
- Conditional/resting fill fees pend T+1 and are claimed with
  `create_claim_fees_ix` / `buildAcceptEscrowRequest`.

## Build and test status

```
backend/test      68 tests   node:test, zero deps (TS port of the below)
builder offline  19 checks  every CLI command round-trips
```

The Rust originals (`strategy_engine` 49 tests, `phoenix_adapter` 18 tests)
are archived under `archive/` for reference; the TS port in `backend/` is
what ships and what `verify_all.sh` runs.

Run `npm test` in `backend/` and `python3 tests/builder_offline.py`.

## Open items

1. **Venue execution proven, including the fill.** `execproof_owner` shows the
   owner crank refused (`Signer is not the market authority`); `execproof_fill`
   runs the full chain on ETH (open → crossed stop → crank → position 0).
   Per-book note: SOL's cloned book is too thin for the conditional leg and
   BTC's panics — fork-data artifacts, not protocol.
2. **Fork staleness.** Surfpool outruns the cloned oracle, so the harness
   rewrites `last_update_slot` (anchored to the live fork slot). This is test
   scaffolding, not a protocol step.
3. **Flicker crank ownership (decided).** `ExecuteTWAPOrder` is permissionless;
   we run our own scheduler (`tools/crank_twap.py`). See `docs/FLIGHT_FEES.md`
   for the T+1 fee runbook (`tools/claim_flight_fees.py`).
4. **Post-only earns no builder fee.** Iceberg/chase stay post-only for now.
