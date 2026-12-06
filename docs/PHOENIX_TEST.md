# Phoenix: what I tested, and how their strategies compare to ours

> **Correction (2026-12-06):** `PlaceTwapOrder` / `ExecuteTwapOrder` /
> `CancelTwapOrder` / `CreateTwapAccount` are **Flicker** instructions
> (`FLickryJ5sBSyBRj7sSzMnsP93jvPxEqNKjvG49q9CEU`), not the Phoenix program.
> Where this note says "Phoenix native TWAP", read "Flicker native TWAP". See
> [Analysis.md](../Analysis.md) and [STRATEGIES.md](STRATEGIES.md) for the
> locked model. The "no Rust toolchain" note below is historical; the toolchain
> is now installed and the fork suites run.

Read-only. Mainnet RPC, the published instruction fixtures in
`Ellipsis-Labs/rise-public`, and the SDK source. No keys, nothing signed.
LiteSVM was **not** run: this environment no longer has a Rust toolchain
(`cargo`/`rustc` are absent), so the four open questions from `PHOENIX_REVIEW.md`
were answered from live chain data and source instead of a local harness.

## Test results

| # | Test | Method | Result |
|---|---|---|---|
| 1 | Is there a trigger-execution instruction? | 136-instruction map from `test-fixtures/sdk-instruction-fixtures.json` | Yes: `ExecuteStopLoss`, `ExecuteConditionalOrders`, `PingConditionalOrders`, `UncrossCrank`, `ForceCancelStopLoss` |
| 2 | Who calls it on mainnet? | Sampled 300 recent program txs, decoded discriminators, grouped by fee payer | **One payer each.** `ExecuteConditionalOrders` 2 txs / 1 payer (`9RGvZQUiGScd…`), `PingConditionalOrders` 1 / 1, `UncrossCrank` 4 / 1 (`kkUbnzG1DZxy…`) |
| 3 | Is the crank permissionless? | Payer diversity | No evidence of it. Compare `UpdateOraclePricesWithOrdering`: 22 txs / **5 payers** — that one is permissionless. Conditional execution is not |
| 4 | Can a delegated key withdraw? | `rust/ix/src/withdraw_funds.rs` | No. `WithdrawFunds` requires `trader_wallet` as a **signer** (account 3). A position authority cannot withdraw |
| 5 | Can a delegated key place stops? | `rust/ix/src/place_stop_loss.rs` | Yes. `PlaceStopLoss` needs `funder` (writable signer) and `position_authority` (readonly signer) |
| 6 | Is delegation a bitmask? | `rust/ix/src/delegate_trader.rs` | No. `DelegateTrader` sets a single **position authority**; passing the wallet resets it. Scope is "positions", not per-action flags |
| 7 | Native TWAP? | Instruction list | Yes: `PlaceTwapOrder`, `ExecuteTwapOrder`, `CancelTwapOrder`, `CreateTwapAccount` |
| 8 | Program id | `rust/ix/src/constants.rs` | `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih` (the `RiSe…` id in the docs is not the perps program) |

### What test 2 means

The execution instructions exist and are callable, but in production they are
driven by a **small set of dedicated backend keys**, one per instruction family.
That is the same trust shape we were trying to escape on Jupiter: a third party
decides when your stop fires.

It is *better* than Jupiter in two ways: the instruction is public and we can
derive its accounts, so self-cranking is a fallback; and the trigger is a protocol
object with no 45 s request window and no `RequestUpdatedTooRecent`. But I did not
prove a third party can call `ExecuteConditionalOrders` successfully — that is the
single most important thing to verify before depending on it.

Caveat on sample size: 47 resolved transactions is small. Absence of
`PlaceStopLoss` in the sample is not evidence it is unused.

## Strategy comparison: ours vs Phoenix native

"Our" column is `STRATEGIES.md` (4 engines, 26 tests).

| Strategy | Ours | Phoenix native | Verdict |
|---|---|---|---|
| Trailing stop loss | **built** (ratchet + `with_confirm`) | Reduce-only SL, mark-price trigger, market **or limit** execution | Keep our ratchet; execute as cancel + replace SL. Much simpler than Jupiter |
| Trailing take profit | not built | TP leg exists, not trailing | Ours to build, on native primitives |
| TWAP exit | **built** | **native** `PlaceTwapOrder` / `ExecuteTwapOrder` | Drop ours in favour of native |
| TWAP entry | **built** | same native TWAP | Drop ours; no budget-account work needed |
| Scaled / ladder exit | **built** | multiple conditional + limit orders, bounded per market | Our sizing logic on native orders |
| Bracket / OCO | **built** | `PlaceLimitOrderWithConditionals`, `PlaceAttachedConditionalOrder` | Native |
| Stop-limit | **unreachable on Jupiter** (slippage bound only) | SL with **limit** execution style | **Native — this was impossible before** |
| Post-only | abandoned (no book) | native post-only | **Unblocked** |
| Iceberg | abandoned (no book) | no native iceberg, but a real book exists | Buildable, not native |
| Chase / trailing limit | abandoned | no native chase | Buildable now |
| Scale-in | via TWAP | TWAP + resting limit orders | Native |
| Auto-adjust leverage | abandoned | `WithdrawToTargetLeverage` | Partially native |

Net: Phoenix natively covers six things Jupiter could not express at all
(stop-limit, post-only, bracket, TWAP, scale-in, leverage adjust). Our engine
still earns its place for the trailing ratchet, the wick guard (`with_confirm`),
and the risk gating — that logic is venue-independent and already tested.

## Recommendation

1. Keep our `strategy_engine` for trailing logic and gating; stop building order
   plumbing per venue.
2. Use Phoenix natives for TWAP, bracket, stop-limit, post-only.
3. **Before shipping a stop, answer test 2 properly**: build `ExecuteConditionalOrders`
   from the discriminator and try to call it from a non-Phoenix key on a fork. If
   it is whitelisted, the stop depends on Phoenix's cranker and that must be
   disclosed, exactly as we did for Jupiter.
4. Delegation is a clean fit for reduce-only automation: position authority can
   place and cancel stops, and cannot withdraw. That is protocol-enforced, not
   policy-enforced.
