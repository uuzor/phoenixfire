# Status: Phoenix strategy engine + fork validation

## Done

1. **Toolchain rebuilt from scratch** (it was missing): rustup 1.89, Agave
   4.4.2, surfpool 1.9.0, Anchor/avm.
2. **`strategy_engine` split into modules** with the public API unchanged:
   `types`, `trail`, `trailing_tp`, `twap`, `iceberg`, `bracket`, `ladder`,
   `chase`, `leverage`. `Action` now carries native intents
   (`PlaceStop`, `PlaceTakeProfit`, `UpdateTakeProfit`, `PlaceLimit`,
   `PlaceTwap`, …).
3. **`phoenix_adapter` crate** maps those intents to native Phoenix
   instructions, with 15 mapping tests.
4. **64 unit tests green** (adapter 15, audit 11, engines 14, fuzz 1, new 23),
   debug and release, clippy clean.
5. **Mainnet fork** at slot 477,035,628 with the real Phoenix program, SOL
   market, spline and global config.
6. **`tools/phoenix_ix_builder`**: emits real instruction bytes through the
   official `phoenix-rise-ix` encoders. No hand-written Borsh anywhere.
7. **`tests/phoenix_fork.py`**: signs and submits against the fork with solders.

## Verified on the fork

| Step | Result |
|---|---|
| Program + market cloned | pass |
| Trader PDA derivation | pass |
| `RegisterTrader` | pass, account created (5,360 bytes) |
| `PlaceStopLoss` encoding | decoded, blocked by `StopLossNoPosition` |
| `CancelStopLoss` encoding | decoded, blocked by missing `StopLosses` account |
| `ReallocTrader` + SOL transfer | pass |
| `SyncNative` (deposit) | denied, `TraderCapabilityDenied` |
| `SetTraderCapabilitiesDelegated` self-grant | denied, `not the risk authority` |
| Capability patch + deposit (fabricated state) | pass, collateral credited |
| `ExecuteConditionalOrders` | denied, `not the market authority` |
| `PlaceLimitOrder` / `UpdateTraderState` | blocked, `TraderNotFound` |

## Limitations

* **No live position was opened.** Even after patching the capability flags to
  all six bits and depositing successfully, `PlaceLimitOrder` fails with
  `TraderNotFound`: the trader is absent from the cloned global trader index
  and active trader buffer. Seating is only reachable through Flight
  onboarding, which needs an onboarder signer.
* **No trailing ratchet ran against real state**, because no position could be
  opened.
* **Deposit capability is not self-serve.** The setter is admin-gated by the
  risk authority. Onboarding is the only path that both grants the capability
  and seats the trader, and it requires an onboarder signer plus a
  risk-authority permission.
* **No instruction builders exist for the permission instructions**
  (`CreatePermission`, `SetPermission`, `SetPermissionDelegated`,
  `RevokePermission`). The account layout is known from
  `accounts/src/permission.rs`, but the account list was not exercised.
* **`ExecuteConditionalOrders` is authority-gated.** Probed with a raw
  discriminator and an 11-account list: it decodes and then answers
  `Unauthorized: Signer is not the market authority`. Stop-loss execution is
  not third-party callable.
* **No main IDL exists.** Only a helper program ships one. Everything here was
  derived from the SDK encoders and on-chain behaviour.
* **Fork, not mainnet.** Keeper timing, liquidity and oracle behaviour on
  mainnet are not reproduced.
* Nothing was signed with a real key; the trader key lives in `keys/` and is
  gitignored.

## Delegation (Architecture B) — verified end to end

The full lifecycle now runs on the fork: register builder, set onboarder,
onboard a user, deposit, open a position, place a stop, delegate to a session
key, then cancel and replace the stop as that key.

The safety property holds. The session key can place and cancel stops and
cannot withdraw: `WithdrawNativeSol` signed by the delegate returns
`IncorrectAuthority` at 7.3k compute units, before any state change. Signed by
the user, the same instruction passes the authority check.

Two constraints found: `PlaceStopLoss` requires its funder to sign (so the
agent funds stops from its own SOL float), and `CancelStopLoss` requires the
funder to match (so a user cannot cancel an agent-funded stop without going
through the agent or revoking and closing the position directly).

## What this means for the product

Reduce-only automation is still the right shape: `PlaceStopLoss`,
`CancelStopLoss` and the conditional-order path need no deposit, so a user who
funds and opens positions themselves can have automated exits. Entries and
top-ups need a funded, capability-granted trader, which means onboarding must
go through Phoenix rather than being bootstrapped by the bot.
