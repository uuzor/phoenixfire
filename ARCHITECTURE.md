# Architecture (final)

## Decision

**Architecture B: delegated trading agent, using Phoenix's native
`DelegateTrader` session key.** Verified end to end on a mainnet fork. The
delegate can trade but not withdraw; it is not reduce-only, and the docs say so
below.

Architecture A (a PDA-owned position cranked by our own program) is abandoned:
the trader seat, the collateral capability, and conditional-order execution are
all held by Phoenix authorities.

## The onboarding path (verified)

Flight is the sanctioned way to get a seated, capability-granted trader.

1. `RegisterBuilder(trader_authority, trader_account, pda_index, subaccount, fee_bps)`
   is permissionless on-chain. It ties your wallet to a builder state and lets
   you collect fees. No allowlist.
2. `SetOnboarderSigner(builder_authority, signer)` sets the key your backend
   signs onboardings with.
3. `OnboardTrader(builder_authority, onboarder_signer, payer, trader_wallet, ...)`
   registers and seats the trader and grants capabilities in one instruction.

Measured: a freshly onboarded trader comes out with capability flags `0x3e`
(place limit, place market, risk-increasing, risk-reducing, deposit, withdraw)
and activates on its first order ("Successfully activated selected trader").

Caveat: on-chain registration left the onboarding counter at 0, and the docs
say a new builder gets a default allowance. Granting that allowance is a
dashboard/Discord step, not something the chain does by itself. The fork run
patched the counter to proceed.

## The delegation mechanism (verified)

`DelegateTrader(trader_wallet, trader_account, new_position_authority)` is
signed once by the owner. It rewrites `position_authority` and nothing else.

| Field | Offset | After delegation |
|---|---|---|
| `authority` (owner) | 56 | owner wallet (unchanged) |
| `position_authority` | 120 | session key |

Revoke by calling it again with `new_position_authority = trader_wallet`.

## What the session key can do (measured)

| Action | Result |
|---|---|
| `PlaceStopLoss` | allowed |
| `CancelStopLoss` | allowed (when it funded the stop) |
| Cancel-and-replace (the ratchet) | allowed |
| `PlaceMarketOrder` reduce-only | allowed |
| **`PlaceMarketOrder` that opens exposure** | **allowed** |
| `WithdrawNativeSol` | **denied, `IncorrectAuthority`** |
| `CancelStopLoss` as the old owner, after delegation | denied, `StopLossFunderMismatch` |

**`DelegateTrader` grants trading authority, not reduce-only authority.** Two
non-reduce-only market orders signed by the session key opened exposure on the
fork. The only hard boundary is withdrawal: collateral cannot leave.

This matters in both directions:

- Good: the agent can close a position and scale out, so the trailing
  take-profit can complete itself and the ladder is buildable.
- Bad: a compromised agent can open leverage up to the account's collateral. It
  cannot steal, but it can lose. The blast radius is the account balance.

Do not call this "reduce-only". If reduce-only is required, enforce it outside
`DelegateTrader`: a policy wallet (Turnkey/Privy) that refuses to sign
risk-increasing instructions, or permission accounts with an action budget.

## The strategy layer (verified end to end)

The wedge is the strategy engine, and it is wired and running:

`strategy_engine` (trail, trailing TP, chase, iceberg, ladder, TWAP, bracket)
-> `tape_runner` emits one JSON action per tick, with the oracle gate applied
before any strategy sees a price -> `phoenix_adapter` plans the native pair ->
the chain.

Observed on the fork with a 200 bps trail and confirm=2:

| Tick | Price | Trigger | Action |
|---|---|---|---|
| 0 | 66.0 | 64.680 | initial place |
| 1 | 66.4 | 64.680 | none (one better tick, confirm=2) |
| 2 | 66.6 | 65.268 | atomic cancel+place |
| 3 | 66.3 | 65.268 | none (retrace holds) |
| 4 | 65.9 | 65.268 | none (wick does not downgrade) |
| - | stale | 65.268 | `gate=Stale`, no tx |

Cancel and place go in **one transaction**, so a failed replace reverts the
cancel and the old stop survives. There is no unprotected window.

### Trailing take-profit

Same shape, different instruction. The engine arms at `entry * (1 + activation)`,
trails at `trail_bps`, floors at the lock price, and emits
`UpdateTakeProfit`. The conditional-orders account is created once, then each
ratchet replaces the order in place (no cancel needed).

| Tick | Price | Trigger | Action |
|---|---|---|---|
| 0 | 68.0 | 68.680 (lock) | none, not armed |
| 1 | 68.7 | 68.357 | arm, place TP |
| 2 | 69.2 | 68.357 | none (confirm=2) |
| 3 | 69.0 | 68.655 | replace in place |
| 4 | 69.5 | 68.655 | none |
| 5 | 68.4 | 68.655 | `crossed=true`, reduce would fire |

The reduce-at-market on cross is the deferred step: it is the same
`ReduceMarket` authority question as the ladder.

## The signer boundary

The agent holds no key. It emits intents; `signer/phoenix_signer.py` validates
and signs.

| Layer | Responsibility |
|---|---|
| Agent (`phoenix_agent.py`) | reads prices, emits intents, holds nothing |
| Signer (`phoenix_signer.py`) | allowlist, reduce-only, size, price cap, rate limit, atomic ratchets |
| Builder (Rust) | forces `ReduceOnly`, sets the worst-price cap as a limit price |

What the signer refuses, verified on the fork: exposure-increasing market
orders, limit orders, withdrawals, delegation changes, subaccount transfers,
size above the position, stops on the wrong side of the mark, non-improving
ratchets.

The boundary is honest: the signer is *our* code, so a bug there is a bug. The
chain still permits the session key to trade, which is why the signer has to be
the thing that refuses.

## Stops are conditional orders now

The legacy stop-loss account is deprecated by Phoenix. Stops, take-profits and
ratchets all go through `PlacePositionConditionalOrder` / `CancelConditionalOrder`.
The conditional-orders account is created once per trader (index is 1-based,
1..=191).

## Position comes from the chain

`signer/phoenix_signature.py` no longer keeps a counter. Each check decodes the
trader account with the SDK's own `Trader::try_from_account_bytes`, so a restart
or an out-of-band close cannot desync it.

## Execution: blocked on one rule

`ExecuteConditionalOrders` now has the right account list (recovered from the
SDK's localnet fixture). The permission account is created and granted
(`STOP_LOSS_PERMISSION = 1 << 2`), and the program reads it: authority, user,
bits all correct. It still returns `AuthPermissionAuthorityMismatch` for every
authority/user pair we can construct. Until that rule is documented, a stop
cannot be proven to fire on a fork.

## Slippage: off-chain, not on-chain

Setting `price_in_ticks` on a market order stopped it from filling at 50 bps and
at 500 bps; a bare market order filled. So the worst-price guard is a pre-trade
check against a reference price, not a limit price on the order.

## Fees need Flight

Delegated orders are not Flight-wrapped. Flight is an opt-in proxy
(`proxy_instruction`) that records a builder fee before forwarding. Our direct
instructions bypass it, so no builder fee accrues. Earning a fee means routing
every order through the proxy, which needs a registered builder.

## Two constraints that shape the product

1. **`PlaceStopLoss` requires the funder to sign.** The funder creates and pays
   for the stop-loss account. A delegated agent therefore has to hold a small
   SOL float and fund the stops itself; it cannot spend the user's lamports.
2. **`CancelStopLoss` requires the funder to match.** A stop the agent funded
   cannot be cancelled by the user. The user's escape hatch is to revoke the
   delegation and close the position directly, which orphans the stop account
   and its rent. Worth disclosing, and worth designing around (re-delegate
   before cancelling, or have the agent cancel on request).

## The product claim

> Automated trailing stops and advanced exit strategies for Phoenix Perps,
> using native orders and position-authority delegation. Users onboard, fund
> and open positions through the normal Phoenix/Flight flow. They delegate
> position authority to a session key, and our engine manages exits: trailing
> stop with ratchet, trailing take-profit, iceberg, chase, ladder. The delegate
> can place and cancel stops but cannot withdraw collateral. Stop execution is
> performed by Phoenix's crank, not by us.

Do not claim "time-limited" unless you use permission accounts instead of
`DelegateTrader`. `DelegateTrader` has no expiry and no action budget.

## Known gaps

- **Stop execution is Phoenix's, and could not be reproduced.** The market
  authority gate is understood and was patched on the fork, but
  `ExecuteConditionalOrders` then rejects the account list: a wallet at index 3
  gives `DynamicTrader header discriminant mismatch`, a trader account at index
  3 gives `MissingRequiredSignature`. No IDL or SDK builder publishes this
  account list, so the ordering could not be reconstructed. Execution stays
  Phoenix's, unverified.
- **Stop execution is Phoenix's.** `ExecuteConditionalOrders` needs the market
  authority. We place the order; they fire it.
- **Permission accounts** (`POSITION_AUTHORITY_PERMISSION = 1<<13`, with expiry
  and an action budget) are the time-limited alternative. Their bits are known
  but they were not exercised.
- **Fork artifact:** surfpool outruns the cloned oracle, so the spline,
  orderbook, and asset-map `last_update_slot` fields must be rewritten to the
  current slot before any order. This is test scaffolding, not a protocol step.
