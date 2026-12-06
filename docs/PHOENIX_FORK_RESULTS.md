# Phoenix fork results

Current validation of the Phoenix automation stack against a Surfpool mainnet
fork. Run date: **2026-12-06**. Fork slot at bootstrap: **~478,119,238**.
Upstream RPC: Helius mainnet (key in gitignored `.env`; never committed).

## Toolchain

| Component | Version |
|---|---|
| rustc / cargo | 1.89.0 |
| solana-cli (Agave) | 4.1.2 |
| surfpool | 1.9.0 |
| solders (Python) | 0.29.0 |
| anchor-cli | 1.2.2 (installed; this repo has no Anchor programs) |

## Fork

```bash
. ./env.sh
surfpool start --no-tui --no-studio \
  -u "$HELIUS_RPC_URL" --port 8899
```

The real Phoenix program and accounts are cloned; nothing is mocked:

- Phoenix program `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih`
  (executable `BPFLoaderUpgradeable`).
- SOL market `71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2`
  (1,185,216 bytes).
- SOL spline collection `EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM`
  (10,800 bytes).
- Perp asset map `2nHGAaEw3D5dd4hVueaUNoygkQFmoeKqRQWnSPqSMFUC`.

All instructions are encoded by `tools/phoenix_ix_builder`, which uses the
official `phoenix-rise-ix` 0.15 encoders. Python signs with solders and submits.

## Bootstrap

The fork starts empty. Onboarding must run in this order, because `flight`
requires the builder trader from `register`, and `user` requires the onboarded
trader.

| Step | Instruction | Result |
|---|---|---|
| 1 | `RegisterTrader` (builder key) | pass, 5,360-byte trader account |
| 2 | `RegisterBuilder` | pass |
| 3 | `SetOnboarderSigner` | pass |
| 4 | `OnboardTrader` | pass; seats trader, grants caps |
| 5 | Capabilities read back | `0x3e` (limit, market, risk±, deposit, withdraw) |
| 6 | `DepositNativeSol` (2 SOL) | pass; `ReallocTrader` + `SyncNative` |
| 7 | `CreateConditionalOrdersAccount` | pass |
| 8 | `PlaceLimitOrder` | pass; activates trader and opens a position |
| 9 | `PlaceStopLoss` (legacy account) | pass |
| 10 | `UpdateSplinePrice` | expected refusal: `Spline trader not registered for price update` |

The onboarding budget is not an on-chain default; the harness grants one unit
to the builder on the fork so the lifecycle can run. That is fabricated fork
state, not a protocol step.

## Suite results

`./verify_all.sh` end to end:

```
== rust ==
  strategy_engine            OK   8 test binaries ok
  phoenix_adapter            OK   3 test binaries ok
  phoenix_ix_builder         OK

== offline python ==
  builder offline            OK   passed: 19  failed: 0
  watchdog                   OK   5/5 passed

== phoenix fork suites ==
  adversarial signer         OK   17/17 passed
  policy extras              OK   6/6 passed
  delegation limits          OK   5/5 passed
  exit escalation            OK   4/4 passed
  fill reconcile             OK   2/2 passed
  class A ownership          OK
  class A fill (ETH)         OK

suites passed: 12   failed: 0
```

### Builder offline — 19/19

Every CLI command round-trips against the official encoders:
`cancel_orders_by_id`, `place_limit_order_with_conditionals`,
`place_attached_conditional_order`, `place_multi_limit_order`,
`withdraw_to_target_leverage`, `place_twap_order`, `execute_twap_order`,
`cancel_twap_order`, `create_twap_account`, owner-signed and
position-authority-signed `wrap_flight`, plus `create_permission`,
`set_permission`, `revoke_permission`, `withdraw_funds` (builder fee claim),
`claim_fees` (risk-authority protocol path), `execute_conditional_orders`
and `ping_conditional_orders` (official keeper account ordering), and `plan`
(adapter `Action → NativeIx` routing). The tests assert program id,
discriminator, and the discriminator-adjacent argument bytes.

### Class A ownership — PROVEN / PROVEN, fill — PROVEN (ETH)

`python3 tests/phoenix_fork.py execproof_owner` (self-cleaning; restores the
market authority afterwards): owner-signed conditional placement succeeds;
the owner-signed crank is refused with `Unauthorized: Signer is not the market
authority` (`IncorrectAuthority`) — venue-owned execution: PROVEN. With the
fork-only patch (market authority → our crank key) the crank passes auth and
reaches `Successfully activated selected trader` in the matching engine —
trigger activation: PROVEN.

`python3 tests/phoenix_fork.py execproof_fill` runs the full chain on ETH,
whose cloned book has two-sided liquidity: open 1 lot → crossed stop → owner
crank refused → market-authority crank → position reads 0. Venue-cranked fill:
PROVEN, deterministically (raises on any unexpected outcome). SOL's cloned
book is too thin for the conditional IOC leg and BTC's panics — both
fork-data artifacts, not protocol.

### Native-first adapter

`phoenix_adapter` now compiles the native composites and makes the
class/authority decision explicit: Class A (venue-executed) is owner-signed and
needs no delegation; Classes B/C use the scoped position authority. Bracket
`plan()` emits one `PlaceLimitOrderWithConditionals`; ladder `plan()` emits one
`PlaceMultiLimitOrder`; the per-leg paths survive as `fallback_plan()`. Mapping
tests: 18/18 (added short-side stop mapping: less-for-long / greater-for-short).

### Oracle staleness anchoring

The earlier harness rewrote slot fields only in `477_000_000..=478_000_000`.
Once mainnet advanced past that range, `_patch_slots` silently stopped patching,
the spline read as soft-stale, and a market order panicked in
`program-core/math/src/quantities/types.rs` after repeated
`ORACLE STALENESS` punishments. The window is now anchored to the fork's live
slot (`cur - 1_000_000 ..= cur + 1_000`), so it does not rot as mainnet advances.

### Adversarial signer — 17/17

Exposure-increasing and out-of-scope intents are denied before signing:
reduce-only opt-out, unlisted `open`, limit order, withdraw, delegation change,
subaccount transfer. Sizing rejects `size > position` and `size = 0`. Stop
placement rejects a trigger above the mark or inside the minimum distance. A
ratchet with no live stop is refused, as is a ratchet that does not improve the
stop.

The legitimate path then succeeds through the same `Signer.handle` entry point:
place stop, ratchet up, reduce 1, reduce 1 again, and refuse a reduce once the
position is empty.

### Policy extras — 6/6

- A reference price 20% away from the mark is refused.
- A reduce with no reference price is bounded by the on-chain price cap; it
  either fills or rests.
- The 4th intent inside a one-minute window is refused by the rate limiter.
- Replaying an already-landed signed transaction is refused.
- Revoking the delegation but leaving the permission account live still allows
  the session key to trade (documented finding).
- Zeroing the permission bits is what actually stops the session key.
- The signer now uses the delegated entrypoint only when the permission is
  actually usable (POSITION_AUTHORITY set, not expired, actions left). A
  leftover zero-bit account cannot shadow a still-valid delegation, which makes
  repeated suite runs deterministic.

### Delegation limits — 5/5

- `POSITION_AUTHORITY = 1 << 13` is enough for a delegated reduce-only market
  order to fill (position 3 → 2).
- Atomic revoke (`DelegateTrader` back to the wallet + `SetPermission(bits=0)`)
  zeroes the bits and the key is refused.
- An expired permission is refused on chain.
- An action budget of one allows exactly one fill, then refuses the next.
- **Finding:** with the same position-authority bit and `OrderFlags::None`, the
  session key can increase exposure (position 1 → 2). The permission is not
  reduce-only; the reduce-only guarantee comes from the order our signer builds.

### Exit escalation — 4/4

- With a thin book, the ladder is walked in order (`10, 20, 30, 50` bps) and all
  rungs rest.
- A crossing rung fills and reports the rung (`reduced 1 at 300bps`).
- An exhausted ladder denies, raises one alert, and attempts a cancel.
- The ladder never exceeds `exit_max_slippage_bps`.

The cloned book is normally tight against its mark, so this suite shifts the
reference price 2% above the book to create the thin-book condition
deterministically. The instructions and program are real.

### Fill reconciliation — 2/2

- A reduce that fills is reported as a fill with the correct position change.
- A reduce whose cap cannot cross is denied as `no fill at any rung` and the
  chain position does not move.

The suite now exits non-zero when a check fails, so `verify_all.sh` cannot
report a false pass.

## Confirmed on-chain behaviour

1. **Delegation is not reduce-only.** `DelegateTrader` rewrites
   `position_authority` and has no expiry or action budget. A session key with
   `POSITION_AUTHORITY` can open exposure unless the instruction is built
   reduce-only. The only hard on-chain boundary is withdrawal.
2. **Permission accounts enforce real limits.** `expires_at_timestamp` and
   `allowed_signer_actions` are checked by the program. `STOP_LOSS_PERMISSION =
   1 << 2`; position authority is `1 << 13`.
3. **Revocation is two steps.** Re-delegating to the wallet does not clear an
   existing `(owner, session)` permission account. Zero its bits to stop it.
4. **Stops are conditional orders, and execution is venue-owned — fill proven
   on ETH.** `PlaceStopLoss` through the legacy account still works, but stop
   placement, ratcheting and take-profit use `PlacePositionConditionalOrder`
   against the per-trader `conditional_orders` account. Class A proof
   (`python3 tests/phoenix_fork.py execproof_owner`,
   `python3 tests/phoenix_fork.py execproof_fill`): owner-signed placement
   succeeds; an owner-signed `ExecuteConditionalOrders` is refused with
   `Unauthorized: Signer is not the market authority` (`IncorrectAuthority`)
   because the keeper permission must be granted by the market authority, never
   by the trader. With the fork-only patch (global config market authority →
   our crank key, restored after), the crank fires the crossed stop and the
   ETH position reads 0 — venue-cranked fill: PROVEN. Per-book notes: SOL's
   cloned book is too thin (conditional IOC fills 0 while a direct reduce
   fills), and BTC's cloned book panics on any crossing sell (`fifo_orderbook`
   — an empty-book fork artifact that leaves the 1-lot BTC long opened by the
   `multi` probe unclosable on this fork). Book liquidity is a market
   condition, not an authority or construction gap. The patch is simulation-only
   and is restored afterwards; production treats execution as venue-dependent.
5. **A delegate cannot `CancelAll`.** The session key gets
   `Incorrect authority provided`; a resting rung is cancelled by the wallet or
   by the next reduce with `cancel_existing`.
6. **Market orders are IOC.** The official encoder builds
   `immediate_or_cancel`; there is no separate IOC flag. The price cap in ticks
   is the only fill bound.
7. **The price-cap tick scale is** `price * 10^(6 - base_lot_decimals) /
   tick_size`; for SOL that is `price * 100`.

## Fork artifacts (not protocol behaviour)

- Surfpool clones accounts at a slot behind the live API. The harness derives
  its reference price from the **fork's on-chain spline mid**, not the live
  Phoenix API, so price caps match the book the fork will trade. Reading the
  live API made a 300 bps cap sit above a stale book and look like a no-fill.
- `_patch_slots()` rewrites stale `last_update_slot` fields in the cloned market,
  spline and perp-asset-map accounts. It now patches only the markets a test
  uses; rewriting every 1.2 MB orderbook took ~20s per call and distorted the
  rate-limit window.
- `ensure_cond()` creates the per-trader conditional-orders account, and
  `ensure_funded()` gives each session key fee SOL. Both are fork setup, not
  product paths.
- The fork logs repeated `ORACLE STALENESS` punishments. Risk-reducing orders
  still fill; risk-increasing orders may need a wider cap before they cross.
  This is the cloned-oracle lag, not a Phoenix policy.

## Reproduce

```bash
source ~/.cargo/env
export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.local/bin:$PATH"
source .venv/bin/activate

# 1. Start the fork (detach it so it outlives the shell).
setsid nohup surfpool start --no-tui --no-studio \
  -u "$HELIUS_RPC_URL" --port 8899 \
  > /tmp/opencode/surfpool.log 2>&1 < /dev/null &

# 2. Build the encoder and seed the lifecycle in order.
cargo build -p phoenix_ix_builder
python3 tests/phoenix_fork.py register
python3 tests/phoenix_fork.py flight
python3 tests/phoenix_fork.py user

# 3. Run everything.
bash verify_all.sh

# 4. Class A ownership + fill proofs (self-cleaning; restore the market authority).
python3 tests/phoenix_fork.py execproof_owner
python3 tests/phoenix_fork.py execproof_fill
```

## Not verified

- Mainnet slippage and fill probability for target position sizes.
- BTC execution on a healthy book (the fork's cloned BTC book panics).
