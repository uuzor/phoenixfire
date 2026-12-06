# Migration notes: Jupiter-era engine -> Phoenix

## What was deleted or replaced

| Before | After | Why |
|---|---|---|
| Order plumbing implied by `Action::UpdateTrigger` (Jupiter `createDecreasePositionRequest2`) | `phoenix_adapter` maps it to `CancelStopLoss` + `PlaceStopLoss` | Phoenix has a native stop; we no longer build request objects |
| Stop-limit declared "unreachable" | `Action::PlaceStop { limit: Some(p) }` -> `PlaceStopLoss` with a limit | Phoenix's stop-loss takes a limit execution style |
| Bracket implemented only as `on_tick` reactions | `Bracket::plan()` -> `PlaceLimitOrderWithConditionals` (per-leg `fallback_plan()` kept) | Native atomic entry + OCO |
| TWAP stepped per slice | `Twap::as_native()` -> Flicker `PlaceTwapOrder` | Native TWAP on Flicker; per-slice `on_time` kept for non-native venues |
| Post-only "abandoned" | `Action::PlaceLimit { post_only: true }` | Real order book |
| Leverage adjust "abandoned" | `AutoLeverage` -> `WithdrawToTargetLeverage` | Native instruction |
| 45 s request window / `RequestUpdatedTooRecent` handling | gone | No request object on Phoenix |
| Keeper-pickup assumptions | replaced by an explicit `CrankConditionalOrders` self-crank intent | Execution is backend-cranked today; we can crank ourselves |

Nothing was removed from the public API. `Side`, `Tick`, `Reject`, `gate`,
`Action`, `TrailingStop`, `Twap`, `Ladder`, `Bracket`, `BracketState` keep their
signatures, so `use strategy_engine::*` call sites still compile.

## What stayed ours, and why

| Strategy | Reason it cannot be native |
|---|---|
| Trailing stop ratchet | Phoenix stop is fixed; the ratchet and the `with_confirm` wick guard are our logic |
| Trailing take-profit | Phoenix TP is fixed |
| Iceberg | No native iceberg instruction, though the book makes it possible |
| Chase | No native chase |
| Auto-leverage policy | The instruction is native; the *decision* and the max-leverage gate are ours |

## Layering

```
strategy_engine  (pure decisions, no I/O, no Solana types)
      |  Action
      v
phoenix_adapter  (Action -> NativeIx, authority + subaccount, self-crank)
      |  NativeIx + rise_builder()
      v
Rise SDK / raw instruction builder   (`tools/phoenix_ix_builder` uses `phoenix-rise-ix`)
```

`phoenix_adapter` deliberately has no Solana dependency: `NativeIx` names the
instruction and `rise_builder()` names the SDK constructor that produces it.
Wiring the SDK in is a swap behind that enum, and it keeps the mapping
unit-testable offline.

## Authority model

* Class A (venue-executed): native placements are **owner-signed** — the trader
  wallet, no delegation, no permission account. Flight wrapping is a fee layer,
  not an authority change.
* Class B/C (monitored): ratchets, slices and cancels are signed by the scoped
  **position authority** (a delegated key or permission account). Flight wrapping
  must set `root_authority` for these.
* `WithdrawToTargetLeverage` / `WithdrawFunds`: **trader wallet** only.
  `check(&call, Authority::Position)` returns `WrongAuthority` for a wallet-only
  instruction, matching the SDK, which marks the wallet as a signer.

## Known gap

`ExecuteConditionalOrders` is currently called by Phoenix's own backend keys
(one payer observed on mainnet). `CrankConditionalOrders` and
`self_crank_ix()` exist so we can crank ourselves, but a third party's ability
to call it has not been proven on chain. Until it is, treat conditional
execution as venue-dependent.
