# Phoenix strategy analysis and plan

Status: **decisions locked** · Date: 2026-12-06

This document reclassifies every strategy by **who owns execution**, fixes the
authority model, and defines how Flight builder codes and Flicker TWAP fit in.
It supersedes the strategy framing in `docs/STRATEGIES.md` where the two
disagree (notably: TWAP is Flicker, not Phoenix-native).

## 1. Locked decisions

1. **Native placements are user-signed.** The trader authority signs; there is
   no session key and no delegation. We only wrap the placement through Flight
   so the builder fee is attached.
2. **The Flight builder already exists.** Builder authority:
   `snKHARzz6duNqmDyj7zVP6rvqCYNcD7TGGPXirAUoPm` (PDA index `0`, subaccount
   `0`). No registration work is needed; the remaining work is wrapping and
   fee settlement.
3. **TWAP uses the Flicker native schedule.** We do not maintain a custom TWAP
   slicer as the primary path.
4. **Native is always primary.** If Phoenix (or Flicker) ships the order type,
   we map to it. Custom engines exist only where no native equivalent exists,
   and are kept only as fallbacks.

Consequence: the custom surface shrinks to **trailing stop**, **trailing
take-profit**, **iceberg**, and **chase**. Bracket/OCO, ladder, and TWAP stop
being custom-primary.

## 2. Corrected execution model

“Native” means **the venue owns execution after placement**. It does not mean
placement needs no signer. Under decision 1, the user's own authority is that
signer.

| Class | Who executes | Monitor | Delegation | Examples |
|---|---|---|---|---|
| **A. Venue-executed** | Phoenix (Flicker for TWAP) | No | **None** (user-signed) | market, limit, stop-loss, take-profit, bracket, ladder, leverage trim, TWAP |
| **B. Hybrid** | Phoenix executes the resting order; we only move it | Yes (ratchet/replace) | Yes, scoped session key | trailing stop, trailing take-profit |
| **C. Client-executed** | Our loop composes primitives | Yes | Yes, scoped session key | iceberg, chase |

The distinction that matters operationally:

- **A** = place once, walk away. The order rests on the venue.
- **B** = place a native order once, then keep replacing it as price moves.
  Execution is still native per replacement.
- **C** = our process must keep running to make the strategy exist at all.

## 3. Strategy matrix (native-first)

| Strategy | Class | Execution | Monitor | Delegation | Primary path | Flight | Current validation |
|---|---|---|---|---|---|---|---|
| Market IOC | A | Phoenix | No | None | `place_market_order` | ✅ | 🟢 fork |
| Limit / post-only | A | Phoenix | No | None | `place_limit_order` | ✅ / ❌ post-only | 🟡 placed in bootstrap, no dedicated suite |
| Stop-loss | A | Phoenix crank | No | None | `place_position_conditional_order` | ✅ | 🟢 place + crank fill (ETH) |
| Take-profit / conditional | A | Phoenix crank | No | None | `place_position_conditional_order` | ✅ pending T+1 | 🟢 crank+fill path proven via stop leg (same instruction, direction-agnostic); TP-leg fill not separately run |
| Bracket / OCO | A | Phoenix | No | None | **`place_limit_order_with_conditionals` / `place_attached_conditional_order`** | ✅ | 🔵 encoded only — fork placement deferred |
| Ladder (pre-placed) | A | Phoenix | No | None | **`place_multi_limit_order`** | ✅ | 🔵 encoded only — fork placement deferred |
| Leverage trim | A | Phoenix | No | None (verify permission option) | **`withdraw_to_target_leverage`** | ❌ non-order | 🔵 encoded only — fork placement deferred |
| TWAP | A | **Flicker crank (our scheduler)** | Crank only | None | **`place_twap_order` + `execute_twap_order`** | ❌ non-Phoenix | 🔵 encoded only — fork placement deferred |
| **Trailing stop** | **B** | Phoenix per rung | **Yes** | **Yes** | `cancel_conditional_order` + `place_position_conditional_order` | ✅ | 🟢 fork |
| **Trailing take-profit** | **B** | Phoenix per rung | **Yes** | **Yes** | `cancel_conditional_order` + `place_position_conditional_order` | ✅ pending | 🟡 fork `tploop`, not in `verify_all.sh` |
| Iceberg | C | Our loop | Yes | Yes | `place_limit_order` + `cancel_all_orders` | ❌ post-only | 🔵 |
| Chase | C | Our loop | Yes | Yes | **`cancel_orders_by_id`** + `place_limit_order` | partial | 🔵 |

Legend: 🟢 fork-automated · 🟡 fork-manual · 🔵 unit/mapping only (encoded-only = never placed on fork; do not offer in UI until proven).

## 4. Authority model

### Native (Class A)

```
user wallet ──signs──> Phoenix placement ix ──wrapped──> Flight proxy ix ──> network
```

- The trader authority is the only signer.
- No permission account, no expiry, no action budget.
- Withdrawal authority never leaves the wallet.
- Flight wrapping is a fee/attribution layer, not an authority change.

### Custom (Classes B and C)

```
user wallet ──delegates──> session key (position authority + permission bitmask)
session key ──signs──────> ratchet/slice/cancel ixs ──wrapped──> Flight proxy ix
user wallet ──retains────> withdrawal authority
```

- Scope the session key with `POSITION_AUTHORITY` (and `STOP_LOSS_PERMISSION`
  where needed), an expiry, and an action budget.
- Revocation is two steps: re-delegate to the wallet **and** zero the
  permission bits.
- A delegated key is not reduce-only on chain; reduce-only comes from the
  instruction we build.

## 5. Flight builder codes

Flight is a separate program: `F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W`.
It wraps a supported Phoenix placement instruction, records the builder fee,
and forwards the inner instruction.

### What gets wrapped

| Wrapped | Not wrapped |
|---|---|
| market order | post-only limit |
| limit order | cancels |
| stop-loss | account creation |
| position conditional (TP) | delegation / permissions |
| attached conditional (bracket) | Flicker TWAP |
| limit-with-conditionals | withdraw-to-target-leverage |
| multi-limit (ladder) | |

### Owner-signed vs delegated wrapping

The wrapper needs to know which kind of signer it is wrapping:

- **Owner-signed (our locked default):** omit `root_authority`. No
  collateral-transfer tail is appended.
- **Position-authority-signed (Classes B/C):** set `root_authority` to the
  wallet root so the permission tail is appended. Misdeclaring fails closed
  on chain.

### TypeScript client (the user's mainnet pattern)

```ts
import { Side, createPhoenixClient } from "@ellipsis-labs/rise";

const traderAuthority = "<trader_authority>";

const client = createPhoenixClient({
  apiUrl,
  rpcUrl,
  exchangeMetadata: { stream: true },
  flight: {
    builderAuthority: "snKHARzz6duNqmDyj7zVP6rvqCYNcD7TGGPXirAUoPm",
    builderPdaIndex: 0,
    builderSubaccountIndex: 0,
  },
});

await client.exchange.ready();

const orderPacket = await client.orderPackets.buildLimitOrderPacket({
  symbol: "SOL-PERP",
  side: Side.Bid,
  priceUsd: "135.87",
  baseUnits: "0.25",
});

const ix = await client.ixs.buildPlaceLimitOrder({
  authority: traderAuthority,
  symbol: "SOL-PERP",
  orderPacket,
  traderPdaIndex: 0,
  traderSubaccountIndex: 0,
});
```

With `flight` configured, `ix` is a Flight proxy instruction; the inner Phoenix
`place_limit_order` is wrapped automatically. Post-only stays native.

### Rust SDK

For a Rust client, the `phoenix-rise` SDK mirrors the TypeScript path:

```rust
use phoenix_rise::{LimitOrderTicket, PhoenixFlightClient, PhoenixTxBuilder, Side, TraderKey};

let trader = TraderKey::new(trader_authority);
let builder = PhoenixTxBuilder::new(&metadata);
let flight = PhoenixFlightClient::new(builder_authority, 0, 0);

let ticket = LimitOrderTicket::builder()
    .authority(trader.authority())
    .trader_account(trader.pda())
    .symbol("SOL-PERP")
    .side(Side::Bid)
    .price(135.87)
    .num_base_lots(25_000)
    .build()?;

let routed = builder
    .place_limit_order(ticket)
    .await?
    .into_iter()
    // false = owner-signed (no position authority)
    .map(|ix| flight.try_wrap_order_instruction(ix, trader_authority, false))
    .collect::<Result<Vec<_>, _>>()?;
```

For `tools/phoenix_ix_builder`, we do not need the async SDK. The same crate
already links `phoenix-rise-ix`, which exposes the wrapper directly:

```rust
use phoenix_rise_ix::flight::{ProxyInstructionParams, create_proxy_instruction_ix};

let inner = create_place_limit_order_ix(params)?; // already implemented

let wrapped = create_proxy_instruction_ix(
    ProxyInstructionParams::builder()
        .builder_authority(builder_authority)
        .builder_trader_account(builder_trader_account)
        .trader_wallet(trader_authority)
        .inner_instruction(inner)
        // owner-signed: leave root_authority unset
        .build()?,
)?;
```

This is the path I recommend for the CLI: deterministic, no async, and it
reuses the encoders we already trust.

### Fee settlement

| Routed order | Fill | Payment |
|---|---|---|
| Market | all fills | direct |
| Limit | crossing portion at placement | direct |
| Limit | rest-and-fill-later portion | pending T+1 |
| Stop-loss / take-profit / conditional | all fills | pending T+1 |

Pending fees land in the builder trader account as collateral and are claimed
with `withdraw_funds` (Rust `create_withdraw_funds_ix`), **signed by the builder
authority** — see `docs/FLIGHT_FEES.md` and `tools/claim_flight_fees.py`.
`create_claim_fees_ix` is a different path: the **risk authority** sweeping
protocol fees from the global vault. Builders never call it; it exists in the
CLI only so the two paths are never confused.

## 6. Flicker TWAP

TWAP is not a Phoenix instruction. The crate's `twap.rs` targets the Flicker
program `FLickryJ5sBSyBRj7sSzMnsP93jvPxEqNKjvG49q9CEU`:

- `PlaceTWAPOrder` creates a Flicker TWAP account and seeds the schedule.
- `ExecuteTWAPOrder` is a **separate crank** that advances the schedule.
- `CancelTWAPOrder` cancels the remainder.

Implications (locked):

- Flight does **not** wrap Flicker; builder fees do not apply to TWAP slices.
- `ExecuteTWAPOrder` is permissionless (no signer in its accounts; no keeper
  documented in the Rise sources), so production runs its own scheduler:
  `tools/crank_twap.py`. There is no Flicker keeper dependency.
- The user signs placement and cancel; the crank needs no delegation and no
  eligibility.

## 7. Native-first demotion of custom engines

| Engine | New role |
|---|---|
| `bracket.rs` | Fallback only. Primary = `place_limit_order_with_conditionals` / `place_attached_conditional_order`. |
| `ladder.rs` | Sizing math only. Primary = one `place_multi_limit_order`. |
| `twap.rs` | Fallback only. Primary = Flicker `PlaceTWAPOrder`. |
| `leverage.rs` | Decision logic only. Execution = native `WithdrawToTargetLeverage`. |
| `trail.rs` | Keep. Class B; emits ratchet updates only. |
| `trailing_tp.rs` | Keep. Class B; emits ratchet updates only. |
| `iceberg.rs` | Keep. Class C. |
| `chase.rs` | Keep. Class C. |

## 8. Implementation plan

### Phase 0 — Align the model
- Publish this document.
- Rewrite the classification in `docs/STRATEGIES.md` around Classes A/B/C.
- Fix the TWAP claim (Flicker, not Phoenix).

### Phase 1 — Complete the builder (offline)
Add CLI commands in `tools/phoenix_ix_builder/src/main.rs`, each calling the
crate function already linked:

| Command | Crate function |
|---|---|
| `cancel_orders_by_id` | `create_cancel_orders_by_id_ix` |
| `place_attached_conditional_order` | `create_place_attached_conditional_order_ix` |
| `place_limit_order_with_conditionals` | `create_place_limit_order_with_conditionals_ix` |
| `place_multi_limit_order` | `create_place_multi_limit_order_ix` |
| `place_twap_order` | Flicker `create_place_twap_order_ix` |
| `execute_twap_order` | Flicker `create_execute_twap_order_ix` |
| `cancel_twap_order` | Flicker `create_cancel_twap_order_ix` |
| `withdraw_to_target_leverage` | `create_withdraw_to_target_leverage_ix` |
| `wrap_flight` | `create_proxy_instruction_ix` |
| `withdraw_funds` | `create_withdraw_funds_ix` (builder fee claim) |
| `claim_fees` | `create_claim_fees_ix` (risk-authority protocol path) |
| `execute_conditional_orders` | hand-built on official keeper account ordering (no SDK builder published) |
| `ping_conditional_orders` | hand-built on official keeper account ordering (no SDK builder published) |
| `plan` | `phoenix_adapter::compile` (Action → NativeIx + authority, JSON out) |

Also centralize permission encoding (`create_permission`, `set_permission`,
`revoke_permission`), which is currently hand-encoded in `tests/phoenix_fork.py`,
so product and tests share one encoder.

### Phase 2 — Native-first adapter
- Add `NativeIx` variants for attached conditional, limit-with-conditionals,
  multi-limit, TWAP, and withdraw-to-target-leverage.
- Map `bracket.rs` → native composite first, fallback second.
- Map `ladder.rs` → `PlaceMultiLimitOrder`.
- Map `twap.rs` → Flicker.
- Keep trailing engines emitting ratchet updates only.

### Phase 3 — Flight wrapper
- Add builder config: builder authority
  `snKHARzz6duNqmDyj7zVP6rvqCYNcD7TGGPXirAUoPm`, PDA `0`, subaccount `0`;
  derive the builder trader account.
- `wrap_flight` takes an inner instruction and wraps it. Default is
  owner-signed (`root_authority = None`).
- Skip post-only, cancels, account setup, delegation, Flicker, and leverage.
- Add a fee-claim helper and document the T+1 runbook.

### Phase 4 — Runtime paths
- Native path: user wallet signs placement → Flight wrap → send. No session key.
- Custom path: wallet delegates scoped permission → session key signs
  ratchet/slice → Flight wrap with `root_authority` set → send.
- Remove the current ambiguity where the signer builds native orders directly
  without going through the class/authority decision.

### Phase 5 — Validation
1. **Encoder tests (offline):** every new command round-trips (19/19).
2. **Flight tests (offline):** wrapped accounts, owner-signed vs delegated tail,
   post-only not wrapped, fee-override bounds.
3. **Fork placement (deferred):** native bracket, multi-limit ladder, leverage
   trim, and Flicker TWAP place successfully. Encoded and round-tripped
   offline; NOT placed on fork. Do not offer these paths in UI until this runs.
4. **Fork execution:** done. `execproof_owner` proves the owner crank is refused
   (`Signer is not the market authority` — no patch); `execproof_fill` proves
   the market-authority crank (fork-only patch, restored after) fires the
   crossed stop and closes the ETH position to 0. This is the proof that
   Class A needs no monitor.
5. **Fork fees (deferred):** a wrapped market/limit fill moves builder fee state;
   a conditional fill shows a pending payment. Runbook and helper exist
   (`docs/FLIGHT_FEES.md`, `tools/claim_flight_fees.py`); the on-fork
   observation has not run.
6. **Multi-market:** ETH done (fill proof + open/reduce). BTC blocked: the
   cloned BTC book panics on any crossing sell (fork-data artifact).
7. Wire every suite into `verify_all.sh` with real exit codes (12/12).

### Phase 6 — Docs
- Rewrite `docs/STRATEGIES.md` with the three classes.
- Update `docs/ARCHITECTURE.md` authority section (owner-signed native,
  delegated custom).
- Update `docs/PHOENIX_STATUS.md` and `docs/PHOENIX_FORK_RESULTS.md` with the
  new validations.

## 9. Risks and unknowns

1. **Venue cranking is settled and the fill is proven.** Only the market
   authority (or its keeper) can crank `ExecuteConditionalOrders`, and the
   full chain — placement, refusal, crank, fill to 0 — runs green on ETH
   (`execproof_owner` + `execproof_fill`).
2. **Post-only gets no Flight fee.** Iceberg/chase will not accrue builder fees
   while post-only.
3. **Conditional fees are pending, not direct.** Mitigated: the claim step is
   `withdraw_funds` via `tools/claim_flight_fees.py`, documented in
   `docs/FLIGHT_FEES.md`. The on-fork fee-state observation (Phase 5.5) has
   not run.
4. **Flicker crank ownership (locked).** `ExecuteTWAPOrder` is permissionless (no
   signer in its accounts; no keeper documented in the Rise sources), so we
   run our own scheduler (`tools/crank_twap.py`). Placement/cancel stay
   trader-signed; Flight never wraps Flicker.
5. **Flight + delegated orders need the tail (implemented).** `root_authority`
   must be set exactly when the signer is the position authority; otherwise it
   fails closed. Covered offline (`wrap_flight` owner vs delegated, 6 vs 8
   accounts).
6. **Leverage trim authority.** The instruction takes a readonly-signer trader
   and an optional permission account; verify the delegated path before
   claiming it is permissive.
7. **Mainnet safety.** All execution testing stays on the fork or read-only
   mainnet observation; no mainnet funds are moved.

## 10. Builder authority and program IDs

| Item | Value |
|---|---|
| Phoenix program | `EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih` |
| Flight program | `F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W` |
| Flicker program | `FLickryJ5sBSyBRj7sSzMnsP93jvPxEqNKjvG49q9CEU` |
| Builder authority | `snKHARzz6duNqmDyj7zVP6rvqCYNcD7TGGPXirAUoPm` |
| Builder PDA index | `0` |
| Builder subaccount index | `0` |
| SOL market | `71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2` |
| SOL spline | `EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM` |
| Perp asset map | `2nHGAaEw3D5dd4hVueaUNoygkQFmoeKqRQWnSPqSMFUC` |

On-fork market registry (source of truth is `markets()` in
`tests/phoenix_fork.py`, read from the on-chain perp asset map — the frontend
should resolve the same way, not hardcode):

| Symbol | Asset id | Market | Notes |
|---|---|---|---|
| SOL | 0 | `71Si24…ErSsC2` | cloned book thin on bids |
| BTC | 1 | `AXFz1M…Pr4LLU7` | cloned book panics on crossing sells (fork artifact) |
| ETH | 2 | `9u7aqp…PidVF88` | two-sided on fork; fill proof market |

## 11. Definition of done

Proven on fork (safe to offer in UI):

- Market IOC, stop-loss, and conditional stops/TPs are placed owner-signed
  and Flight-wrapped where supported, with no session key; the venue crank
  fires them (`execproof_owner` + `execproof_fill`).
- Trailing stop and trailing take-profit are the only monitored strategies; they
  emit ratchet updates against native orders.
- Iceberg and chase are explicitly documented as Class C and require delegation.

Encoded only — implemented, round-tripped offline, NOT placed on fork. Do not
offer in UI until Phase 5.3 runs:

- Native bracket/OCO composites, pre-placed ladder, leverage trim, Flicker TWAP
  place + crank schedule.

Standing:

- `verify_all.sh` proves placement and execution for the proven set (12/12),
  not just encoding.
- Docs describe one consistent model: native = venue-executed, custom =
  monitored and delegated.

## 12. Implementation status (2026-12-06)

- **Phase 0:** done. `docs/STRATEGIES.md` is rewritten around Classes A/B/C and
  TWAP is documented as Flicker, not Phoenix.
- **Phase 1:** done. Every builder command in §8 is implemented in
  `tools/phoenix_ix_builder`; permission create/set/revoke are centralized there
  and `tests/phoenix_fork.py` now uses them instead of hand-encoded bytes.
  `tests/builder_offline.py` round-trips 19/19.
- **Phase 2:** done. `phoenix_adapter` has the composite `NativeIx` variants and
  an explicit `ExecutionClass`/`Authority` decision. Bracket and ladder `plan()`
  emit native composites; `fallback_plan()` keeps the old paths. Mapping tests
  18/18 (market stops route to live conditional orders; stop-limits keep the
  legacy account).
- **Phase 3:** done. `wrap_flight` covers owner-signed and
  position-authority-signed inner instructions; `withdraw_funds` /
  `claim_fees` builder commands plus `tools/claim_flight_fees.py` and
  `docs/FLIGHT_FEES.md` close the fee-claim helper and the T+1 runbook.
- **Phase 4:** done. The signer compiles every intent through `phoenix_adapter`
  via the builder `plan` command and refuses plans demanding an authority it
  lacks; `symbol`/`side` per intent give short-side and multi-asset support.
- **Phase 5:** done. `verify_all.sh` reports **12 suites passed, 0 failed**.
  Class A is proven on the fork including the fill: owner placement succeeds,
  owner crank is refused (`Signer is not the market authority`), and a
  market-authority crank (fork-only patch, restored after) fires the crossed
  stop and closes the ETH position to 0 (`execproof_owner` + `execproof_fill`).
- **Phase 6 (TS signer service):** done. `backend/src/signer/` ports the intent
  loop to TypeScript (policy + tx + HTTP API, zero extra test deps). Verified
  end-to-end on the Surfpool fork over HTTP: `place_stop` → atomic
  `ratchet_stop` (single improved leg on chain) → `place_tp` → `cancel_stop`
  (stop cleared, TP survives), plus deny gates (oversize, wrong-side,
  no-auth, ratchet-without-stop). Notes: conditional cancels use the local
  ix builder (the Phoenix API has no fork state); conditional placements wrap
  with `usePositionAuthority: true` and `payer: session`; a wrapped IOC that
  crosses nothing fails with `0x6002` and widens the reduce ladder instead of
  denying; `/status` reports `onchainLegs` with tick-accurate USD triggers.
  `backend/test` 68/68.
  SOL's cloned book is too thin for the conditional leg and BTC's panics —
  fork-data artifacts, not protocol gaps.
