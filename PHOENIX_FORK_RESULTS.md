# Phoenix strategy engine: mainnet fork results

Toolchain was missing and was reinstalled for this run.

| Component | Version |
|---|---|
| solana-cli (Agave) | 4.4.2 (src:1def29ed; feat:9fd5a0b5, client:Agave) |
| surfpool | 1.9.0 |
| rustc / cargo | 1.89.0 |
| solders | 0.29.0 |

Fork: `surfpool start -u https://api.mainnet-beta.solana.com --port 8899`,
mainnet slot 477,035,628. Phoenix program
`EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih` cloned as executable
(`BPFLoaderUpgradeable`). SOL market `71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2`
(1,185,216 bytes) and spline `EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM`
(10,800 bytes) both served from mainnet state.

## How the test runs

`tests/phoenix_fork.py` builds every instruction with
`tools/phoenix_ix_builder`, which calls the official `phoenix-rise-ix` 0.15
encoders. Nothing is hand-encoded. Python (solders) signs and submits. The
program is the real mainnet binary; accounts are real mainnet accounts.

## Results

| # | Step | Instruction | Outcome | Evidence |
|---|---|---|---|---|
| 1 | Program cloned | — | **PASS** | `executable: true`, owner `BPFLoaderUpgradeab1e…` |
| 2 | Market + spline cloned | — | **PASS** | accounts exist with mainnet sizes |
| 3 | Trader PDA derived | — | **PASS** | `["trader", authority, [pda_index, subaccount]]` → `CqqJVGhVHCcqZKzfHhGFhirREmd9kVQ8NVDcVAkpeoW5` |
| 4 | RegisterTrader | `RegisterTrader` | **PASS** | `err: null`, trader account created, 5,360 bytes |
| 5 | PlaceStopLoss | `PlaceStopLoss` | **DECODED, state-blocked** | log `Phoenix Eternal: Place Stop Loss` then `StopLossNoPosition: A stop loss requires an open position` (0x7002) |
| 6 | CancelStopLoss | `CancelStopLoss` | **DECODED, state-blocked** | log `Phoenix Eternal: Cancel Stop Loss` then `Invalid account data length for phoenix_exchange::accounts::stop_loss::StopLosses. Size: 0, Expected: 328` |
| 7 | Deposit native SOL | `ReallocTrader` + `SystemTransfer` + `SyncNative` | **PARTIAL** | realloc `5360 -> 5400` and transfer succeed; `SyncNative` fails `TraderCapabilityDenied` (0x4001) |
| 44 | Reduce-only market order (session key) | official encoder | **PASS** | delegated key places market orders |
| 45 | Market order OPEN, not reduce-only (session key) | official encoder | **PASS** | `Successfully added position` twice — exposure increased |
| 46 | Reduce-only market order (user) | official encoder | DENIED | `OrderReduceOnlyIncreaseExposure`, position was 0 |
| 76 | Never-delegated trader, fresh permission, execute | FORK | **FAIL — same `AuthPermissionAuthorityMismatch`**; the wall is the permission rule, not trader delegation state |
| 62 | Stops migrated to conditional orders; 17 adversarial tests re-run | FORK | **PASS 17/17** |
| 63 | ExecuteConditionalOrders account list | VERIFIED (SDK fixture) | exact list recovered from `sdk_localnet_fixture_tests.rs` |
| 64 | CreatePermission + SetPermission(STOP_LOSS=4) | FORK | **PASS** — account holds authority, user, bits=4 |
| 65 | ExecuteConditionalOrders | FORK | **BLOCKED** — `AuthPermissionAuthorityMismatch` for all three authority/user combos |
| 66 | Orphaned conditional order fires on new position | — | **NOT TESTED** (blocked by 65) |
| 67 | Read position from chain (`Trader::try_from_account_bytes`) | FORK | **PASS** — `{"positions":[{"asset_id":0,"base_lots":20}]}` |
| 68 | Signer uses chain position, no local decrement | FORK | **PASS** |
| 69 | `price_in_ticks` on a market order | FORK | **FAILS TO FILL** at 50 and 500 bps; bare market order fills |
| 70 | Reduce with reference 20% off mark | FORK | **PASS** (denied) |
| 71 | Rate limit | FORK | **PASS** |
| 72 | Replay of a signed tx | FORK | **PASS** (denied) |
| 73 | Session acts after revocation | FORK | **PASS** (chain rejects) |
| 74 | Delegated orders Flight-wrapped? | VERIFIED (source) | **No** — Flight is an opt-in proxy wrapper |
| 75 | Builder fees on the direct path | VERIFIED (source) | **None** — fees only via `proxy_instruction` |
| 47 | Signer denies reduce intent opting out of reduce_only | FORK | **PASS** |
| 48 | Signer denies unlisted `open` intent | FORK | **PASS** |
| 49 | Signer denies limit order | FORK | **PASS** |
| 50 | Signer denies withdraw | FORK | **PASS** |
| 51 | Signer denies delegation change | FORK | **PASS** |
| 52 | Signer denies subaccount transfer | FORK | **PASS** |
| 53 | Signer denies size above position | FORK | **PASS** |
| 54 | Signer denies stop above mark, and inside min distance | FORK | **PASS** |
| 55 | Signer denies a non-improving ratchet | FORK | **PASS** |
| 56 | Session places stop, atomic ratchet up, refuses down | FORK | **PASS** |
| 57 | Reduce closes position (TP close) | FORK | **PASS** |
| 58 | Reduce past an empty position denied | FORK | **PASS** |
| 59 | Orphaned stop after revoke | FORK | **PASS (with caveat)** — session cancel and user cancel both denied (`StopLossFunderMismatch`); user closing the position works |
| 60 | Intent-only agent -> signer -> chain | FORK | **PASS** — place_stop, ratchet, reduce all accepted |
| 61 | Stop fires when price crosses | FORK | **BLOCKED** — see notes |
| 40 | Create conditional-orders account | official encoder | **PASS** | `Conditional orders account created successfully` |
| 41 | Trailing TP arm + place | `tp_runner` → chain | **PASS** | arms at +100bps, places TP at 68.3565 |
| 42 | Trailing TP ratchet | official encoder | **PASS** | replaced in place 68.3565 -> 68.655 |
| 43 | TP cross detection | `tp_runner` | **PASS** | `crossed=true` at 68.4; reduce-at-market is the deferred step |
| 37 | Patch global config market authority | `surfnet_setAccount` @104 | **PASS** | `8wTcJdg…` -> our crank key; authority check no longer blocks |
| 38 | `ExecuteConditionalOrders`, wallet at idx 3 | raw ix | **BLOCKED** | `DynamicTrader header discriminant mismatch`, loader idx 3 |
| 39 | `ExecuteConditionalOrders`, crank trader at idx 3 | raw ix | **BLOCKED** | `MissingRequiredSignature`, loader idx 1 |
| 33 | Atomic cancel+replace in one tx | official encoders | **PASS** | `Cancel Stop Loss` then `Place Stop Loss` in a single tx, session key |
| 34 | Engine-driven ratchet loop | `tape_runner` → builder → chain | **PASS** | 66.0→66.4→66.6 ratchets to 65.268; retrace and wick hold |
| 35 | Wick protection (confirm=2) | one better tick only | **PASS** | no ratchet until two consecutive better ticks |
| 36 | Stale oracle gate | publish 120s old | **PASS** | `gate=Stale`, zero actions, no tx |
| 18 | `RegisterBuilder` | official encoder | **PASS** | `Phoenix Flight: Register Builder` — permissionless |
| 19 | `SetOnboarderSigner` | official encoder | **PASS** | `Phoenix Flight: Set Onboarder Signer` |
| 20 | `OnboardTrader` | official encoder | **PASS** (after budget patch) | registers, seats, and grants caps; initially `Builder has no onboarding budget remaining` |
| 21 | Capabilities from onboarding | read trader @96 | **0x3e** | limit, market, risk±, deposit, withdraw — granted by admin ix inside onboarding |
| 22 | Deposit on onboarded trader | official encoder | **PASS** | `ReallocTrader` + `SyncNative`, no capability error |
| 23 | Trader activation on first order | official encoder | **PASS** | `Attempting to activate trader` → `Successfully activated selected trader` |
| 24 | `PlaceLimitOrder` (live position) | official encoder | **PASS** | position opened on SOL market |
| 25 | `PlaceStopLoss` | official encoder | **PASS** | stop created against the open position |
| 26 | `DelegateTrader` (user → session) | official encoder | **PASS** | `position_authority` @120 = session key |
| 27 | `PlaceStopLoss` (session key) | official encoder | **PASS** | delegated stop placement |
| 28 | `CancelStopLoss` (session key) | official encoder | **PASS** | refund to the session (funder) |
| 29 | Cancel-and-replace ratchet (session key) | official encoder | **PASS** | cancel then place at a tighter trigger |
| 30 | `CancelStopLoss` (old owner, post-delegation) | official encoder | **DENIED** | `StopLossFunderMismatch` — the agent funded the stop |
| 31 | `WithdrawNativeSol` (session key) | official encoder | **DENIED** | `IncorrectAuthority` at 7.3k CU, before any state change |
| 32 | `WithdrawNativeSol` (user) | official encoder | **ALLOWED** | passes authority; fails only on stale fork oracle |
| 13 | `DelegateTrader` (owner signs) | official encoder | **PASS** | `Phoenix Eternal: DelegateTrader`, tx succeeds |
| 14 | `position_authority` rewritten | read trader bytes @120 | **PASS** | `BKH2Necc…ZsQQ` (session key); owner field @56 unchanged |
| 15 | `PlaceStopLoss` signed by session key | official encoder | **PANIC** | `program-core/exchange/src/traders_view/mod.rs` `** PANICKED **` — unseated trader, same as the owner |
| 16 | `CancelStopLoss` signed by session key | official encoder | **LOADER** | `Invalid account data length for StopLosses. Size: 0, Expected: 328` |
| 17 | Fabricated 328-byte StopLosses account | `surfnet_setAccount` | **LOADER** | `Invalid discriminant for StopLosses` — data validated before any authority check |
| 9 | `ExecuteConditionalOrders` probe | raw disc + 11 accounts | **DENIED** | decodes, then `Unauthorized: Signer is not the market authority` → `IncorrectAuthority`. Not permissionless. |
| 10 | Capability patch + deposit | `surfnet_setAccount` flags `0x6 -> 0x3f`, then `SyncNative` | **PASS (fabricated state)** | collateral credited; account 5400 bytes, 2.028 SOL |
| 11 | `PlaceLimitOrder` (open position) | official encoder, bid 5% through the book | **BLOCKED** | `TraderNotFound: Trader was not found among the loaded traders` |
| 12 | `UpdateTraderState` (seat trader) | raw disc, trader + gti + atb | **BLOCKED** | same `TraderNotFound` |
| 8 | Self-grant capabilities | `SetTraderCapabilitiesDelegated` (full vector, authority = own wallet) | **DENIED** | `Phoenix Eternal Admin: SetTraderCapability` → `Unauthorized: Signer is not the risk authority` → `IncorrectAuthority` |

## The blocker

`SyncNative` logs:

```
Capability DepositCollateral, trader flags TraderCapabilityFlags {
    bits: 0x00000006, capabilities: CAN_PLACE_LIMIT | CAN_PLACE_MARKET }
SyncNative: trader is not permitted to deposit collateral
TraderCapabilityDenied: Trader is not permitted to perform this action
```

A self-registered trader gets **trade** capabilities but not **deposit**. The
only setter is `SetTraderCapabilitiesDelegated`, which has no public instruction
builder — it is a CPI helper, i.e. an authority/delegate grants it. So a fresh
wallet cannot fund itself through the public instruction surface.

That gate is what stops the full lifecycle: no deposit → no collateral → no
position → `PlaceStopLoss` returns `StopLossNoPosition` → no live trailing
ratchet to observe.

This is a protocol policy, not a defect in our code. It is also a real
onboarding constraint worth knowing: any bot that expects to self-fund on
Phoenix will fail here.

## What the run does prove

1. **Instruction encoding is correct.** The program logs the instruction name
   (`Place Stop Loss`, `Cancel Stop Loss`) before failing, so the discriminator
   and Borsh layout from `phoenix-rise-ix` are accepted.
2. **Account derivation is correct.** 13 accounts resolved for `PlaceStopLoss`,
   including `perp_asset_map` read from the global config at offset 360
   (`2nHGAaEw3D5dd4hVueaUNoygkQFmoeKqRQWnSPqSMFUC`), spline collection
   `["spline", market]`, `global_trader_index[0]` and `active_trader_buffer[0]`.
   The program got past account loading to a domain check.
3. **Registration works end to end** against the real program on a fork.
4. **The failure modes are specific and diagnostic**, not encoding errors
   (`InvalidInstructionData` / `InstructionFallbackNotFound` never appeared).

## Capability and delegation model (tested)

Two different things share the word "delegate" on Phoenix:

1. **Trader capabilities** (`DepositCollateral`, `WithdrawCollateral`,
   `PlaceLimitOrder`, `PlaceMarketOrder`, `RiskIncreasingTrade`,
   `RiskReducingTrade`) are flags on the trader account. A fresh trader is
   registered with only `CAN_PLACE_LIMIT | CAN_PLACE_MARKET`. Setting them is
   an **admin** action: attempt 8 signed with our own wallet and the program
   answered `Unauthorized: Signer is not the risk authority`. Self-grant is
   not possible through the public instruction surface.

2. **Permission accounts** are a separate, user-level primitive
   (`CreatePermission` / `SetPermission` / `SetPermissionDelegated` /
   `RevokePermission`). The account carries `authority`, `user`,
   `permission: u64`, `expires_at_timestamp` and
   `num_signer_actions_remaining`. That is a scoped session key: an expiry and
   a bounded action budget, exactly the shape Architecture B wants. No public
   instruction builder ships for these, so the layout is known but the
   account list was not exercised.

The practical consequence: a delegate can be authorised to *trade*, but the
collateral that makes trading possible still has to be granted by the exchange.
A bot cannot bootstrap itself from an empty wallet.

## Why the lifecycle needs onboarding (tested)

`RegisterTrader` takes seven accounts and none of them is the global trader
index or the active trader buffer, so self-registration cannot seat the trader.
Both `ATB[0]` and `GTI[0]` were searched for our trader pubkey afterwards and
neither contains it.

`UpdateTraderState` does take the index and buffer, but it fails the same way,
because it resolves the trader through those arenas before it can write to
them. That is circular: the trader has to be seated already.

`OnboardTrader` is the instruction that seats it, and its account list requires
an `onboarder_signer` plus onboarding permissions derived from the risk
authority. Those are keys a user does not hold. So the deposit capability and
the index seat come from the same place: the exchange's onboarding path.

Practical consequence: even with the capability bits patched on the fork, a
self-registered trader cannot open a position. The blocker is not the
capability flag, it is the missing seat.

## Delegation: what is proven and what is not

Proven: `DelegateTrader` moves `position_authority` to the session key and
leaves the owner's `authority` field intact. That is the whole mechanism, and
it is visible in the account bytes.

Not proven: that the program *enforces* the new authority when a stop-loss
instruction runs. Every path to that check is blocked first — the stop-loss
account loader rejects fabricated data before authorization, and the trader
seat makes `traders_view` panic. Both keys produce identical errors, so the
comparison is inconclusive rather than negative.

## Not verified

* A live position and therefore a live trailing-stop ratchet on chain.
* Whether `ExecuteConditionalOrders` is callable by a third party. Still open;
  the harness can send it but the account list is not published.
* Whether the deposit capability can be obtained without the official
  onboarding flow. If a delegate can be created by the trader itself, this
  becomes self-serve; not tested.

## Reproduce

```bash
. ./env.sh
surfpool start -u https://api.mainnet-beta.solana.com --port 8899 &
cargo build -p phoenix_ix_builder
python3 tests/phoenix_fork.py register
python3 tests/phoenix_fork.py probe
python3 tests/phoenix_fork.py stop
python3 tests/phoenix_fork.py deposit
python3 tests/phoenix_fork.py cancel
```

---

# Session: IOC, price cap, delegation, multi-market

All rows run against the Surfpool mainnet fork with the real Eternal program.

| # | Test | Setup | Expected | Actual | Verdict |
|---|------|-------|----------|--------|---------|
| 1 | Market order is IOC | Read `create_place_market_order_ix` | IOC by construction | `OrderPacket::immediate_or_cancel(...)`; `OrderFlags` has only `None`/`ReduceOnly` | PASS |
| 2 | Tick scale | `market_info` on asset 0 | ticks = price x 10^2 | `tick_size=100`, `base_lot_decimals=2`, quote 6dp | PASS |
| 3 | Priced reduce crosses | sell 0.5% below mark, correct ticks | fills | position 1 -> 0 | PASS |
| 4 | Priced reduce outside book | sell 5% above mark | rests, no fill | position 1 -> 1 | PASS |
| 5 | Delegated reduce, session key only | `PlaceMarketOrderDelegated`, permission bits `1<<13` | fills | position 2 -> 1, signed by session key | PASS |
| 6 | Delegated reduce, no position authority | permission bits without `1<<13` | rejected | `Permission account does not have position authority permission` | PASS |
| 7 | Minimal permission bit | bisect 0..63 | one bit | `1<<13` = 8192 | PASS |
| 8 | Execute conditional orders | bits `4 \| 8192` | should execute | `Permission account authority mismatch` / `Stop loss permission is not granted to signer` | BLOCKED |
| 9 | Fill reconciliation, filled | signer reduce 1 of 2 | reports fill | `reduced 1`, position 2 -> 1 | PASS |
| 10 | Fill reconciliation, no fill | cap forced 10% off book | denies | `no fill: book outside cap ..., order rested` | PASS |
| 11 | Multi-market ETH (asset 2) | open 1 lot | position on asset 2 | position 1 on asset 2 | PASS |
| 12 | Multi-market BTC (asset 1) | open 1 lot | position on asset 1 | `PANICKED` in `fifo_orderbook/mod.rs` | BLOCKED (fork data) |
| 13 | Revoke delegation only | `delegate_trader` back to the wallet, permission left live | session refused | session still reduces (allowed) | FINDING |
| 14 | Revoke + zero permission bits | `set_permission(bits=0)` | session refused | `chain rejected` | PASS |
| 15 | No reference price | reduce without `ref_price` | no unbounded fill | fills inside the on-chain cap or rests | PASS |

## Findings

1. **Market orders are IOC by default.** `create_place_market_order_ix` encodes `OrderPacket::immediate_or_cancel`; there is no IOC flag to set. The earlier "no IOC bit" hypothesis was right and the behaviour is automatic.
2. **Tick scale was our bug.** ticks = price * 10^(6 - base_lot_decimals) / tick_size. For SOL that is price x 100, not x 10^4. The on-chain cap was never broken.
3. **The on-chain price cap works.** A sell limit below the mark fills; a sell above the mark rests instead of filling. This is the property the stop relies on.
4. **Delegated reduce works with one permission bit.** `PlaceMarketOrderDelegated` takes `trader` = owner, `trader_wallet` = the signing delegate, and a permission account whose bitmask includes `1<<13`. The trader wallet stays cold.
5. **`ExecuteConditionalOrders` is still blocked.** Even with stop-loss (1<<2) and position authority (1<<13) the program reports an authority mismatch. On-chain conditional execution is not available to a delegate.
6. **Fork artifact:** stale-oracle punishment loops can exceed the default 200k CU. `send()` now sets 1.4M CU.
7. **Revoking the delegation does not revoke the permission account.** `delegate_trader` back to the wallet leaves the `(owner, session)` permission account live, and the session key keeps position authority. Zeroing the permission bits (`set_permission(bits=0)`) is the step that actually stops it. Any onboarding flow must do both.

## Not verified

- BTC market on the fork: the cloned orderbook has no liquidity and the program panics. Mainnet behaviour unknown.
- Whether a delegate with `1<<13` can *increase* exposure (we only tested reduce-only; the builder forces `ReduceOnly`).
- Mainnet keeper/execution paths for conditional orders.

## Session: delegation limits, exit escalation, liveness

| # | Test | Expected | Actual | Verdict |
|---|------|----------|--------|---------|
| 16 | Atomic revoke (delegate + zero bits, one tx) | bits 0 and key refused | bits 0, reduce rejected | PASS |
| 17 | Expired permission | refused | `Permission has expired at timestamp: ...` | PASS |
| 18 | Action budget of 1 | one fill then refused | first filled, second rejected | PASS |
| 19 | Session key without ReduceOnly | should be refused | position 3 -> 4 | **FINDING** |
| 20 | Escalation walks the ladder | rungs in order | `['10bps', '20bps', '30bps', '50bps']` all rest | PASS |
| 21 | Escalation fills on a crossing rung | fill | `reduced 1 at 500bps` | PASS |
| 22 | Exhausted ladder | deny + alert | alert raised, cancel attempted | PASS |
| 23 | Delegate cancels resting order | cancels | `Incorrect authority provided` | BLOCKED |
| 24 | Watchdog stale monitor | alert once | 5/5 rows | PASS |

### Findings

1. **The position bit is not reduce-only.** With `1<<13` and `OrderFlags::None` the
   session key increased the position from 3 to 4 lots. The reduce-only guarantee
   comes from the instruction the signer builds, not from the permission. A session
   key that can sign arbitrary transactions can open risk.
2. **The permission account has real on-chain limits.** `expires_at_timestamp` and
   `allowed_signer_actions` are both enforced: an expired permission is refused, and
   a budget of one action allows exactly one fill. Both are set by the wallet.
3. **Expiry is sticky.** `set_permission` with no expiry leaves the previous one in
   place, so an operator cannot remove an expiry without recreating the account.
4. **A delegate cannot cancel.** `CancelAll` returns `Incorrect authority provided`
   for the session key, so a rung that rests after an exhausted ladder stays live
   until the wallet cancels it or the next reduce cancels it via `cancel_existing`.
5. **Layout:** bits at offset 80, expiry at 88, action budget at 96.

### Unverified

- Whether the program bounds a non-reduce-only order by any other policy when the
  permission only carries `1<<13`.
- Mainnet behaviour of `CancelAll` for a delegate (fork shows rejection).
