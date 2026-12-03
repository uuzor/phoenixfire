# Threat model: delegated reduce-only agent

Scope: Architecture B. The user's wallet stays cold. A Strands agent holds a
session key that can only reduce exposure on Phoenix Perps. Every claim below
was checked on the Surfpool fork against the real Eternal program; evidence is
in `PHOENIX_FORK_RESULTS.md`.

## Assets

1. Trader collateral held by Phoenix.
2. Open position (size and entry price).
3. The user's wallet key. It never leaves the user's device.

## Trust boundaries

| Boundary | Who is trusted | What crosses it |
|----------|----------------|-----------------|
| User -> trader | Fully | Signed entries, deposits, delegation |
| Agent -> session key | Not trusted with funds | Reduce intents only |
| Session key -> Phoenix | Bounded by the permission account | `PlaceMarketOrderDelegated`, reduce-only |
| Agent -> price feed | Not trusted | Mark price used for caps and triggers |

The agent is assumed compromisable. Everything it can do must be bounded by
on-chain state, not by its own policy code.

## Threats and status

| # | Threat | Mitigation | Status |
|---|--------|-----------|--------|
| T1 | Agent fills far from the mark | Sell limit is set `max_slippage_bps` below the mark, so the order rests instead of filling worse | Verified on-chain |
| T2 | Agent reduces more than the position | `ReduceOnly` flag is forced by the builder; program rejects excess | Verified |
| T3 | Agent increases exposure | **Not enforced on-chain.** `1<<13` plus `OrderFlags::None` increased the position 3 -> 4. The boundary is the signer, which only builds `ReduceOnly` orders; the on-chain guards are the expiry and the action budget | **Verified gap** |
| T4 | Agent redirects proceeds | Proceeds settle into the trader account, not an agent-chosen account | Verified by account layout |
| T5 | Stale permission after revocation | `revoke_session` sends the delegation reset and `set_permission(0)` in one transaction; the test asserts bits 0 and a refused reduce | Fixed and verified |
| T6 | Replay of a signed tx | Blockhash expiry plus program duplicate checks | Verified (replay rejected) |
| T7 | Intent spam | `max_intents_per_min` in the signer | Verified |
| T8 | Prompt injection in market data or user text | The agent cannot build an open, withdraw, or unlisted-program tx: the signer only emits `PlaceMarketOrderDelegated` | Verified by construction |
| T9 | Oracle staleness or wick triggers a bad stop | On-chain cap limits fill price; a stale feed can still trigger the stop early | Partially mitigated |
| T10 | Conditional-order execution abused by the agent | `ExecuteConditionalOrders` is blocked for a delegate, so the agent cannot execute them. The helper is labelled `FORK_ONLY` in code | Verified blocked |
| T11 | Session key lives forever | `expires_at_timestamp` and `allowed_signer_actions` are enforced on-chain: an expired key is refused, a budget of N allows exactly N actions | Verified |
| T12 | Resting order left after a failed exit | The last rung rests and a delegate cannot cancel (`Incorrect authority provided`). It stays until the wallet cancels it or the next reduce cancels it via `cancel_existing` | Verified, partially mitigated |

## Residual risks

1. **The permission bit is not reduce-only (T3).** This is the highest-impact
   gap. A session key that can sign arbitrary transactions can open positions.
   The mitigation is structural: the agent never holds a generic signer, it
   calls a builder that only emits `ReduceOnly`. Add an expiry and an action
   budget so a leaked key is bounded even then.
2. **Stale oracle (T9).** On the fork, stale splines burn compute and skew
   uPnL. On mainnet a stale feed could fire a stop at a bad moment. The cap
   bounds the fill price but not the decision to exit.
3. **Increase authority is untested.** `1<<13` was only exercised on
   reduce-only orders. Whether it also permits an increase is unknown.
4. **BTC liquidity on the fork.** The cloned book panics. Multi-market
   behaviour on BTC is unverified.
5. **Closed-source program.** Instruction introspection, keeper behaviour, and
   any hidden owner checks are not observable. Everything above is behavioural
   evidence from the fork.

## Non-goals

- Custodial vaults. A bot key that can withdraw is out of scope.
- On-chain trailing stops. `ExecuteConditionalOrders` is blocked, so the trail
  runs off-chain and submits reduces.

## Liveness

The trailing stop exists only while the monitor ticks. `ExecuteConditionalOrders`
is blocked for a delegate, so nothing on-chain enforces the trail. If the process
dies, the position is unprotected.

`signer/watchdog.py` records a heartbeat each tick and fires one alert when it
goes stale. The alert does not protect the position; it tells an operator to act.
Run it as a separate process so it also notices a monitor that never started.

## Secret hygiene

Scan of tracked files and history: no keypairs, private keys, API keys, or
high-entropy literals. `keys/*.json` is gitignored, and `env.sh` only sets PATH.
