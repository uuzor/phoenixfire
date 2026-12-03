# STRATEGIES — what is built, what is executable, what is a milestone

Two different questions get conflated in the table you pasted. Separate them:

1. **Does Jupiter Perps support the order type natively?** (your column)
2. **Can our stack execute it?** — which is a different answer, and it depends on
   the Part 1 finding that reduce-side execution is keeper-gated.

---

## The constraint that decides everything

From Part 1, on the fork against the real program:

| Instruction | PDA CPI | Executes? |
|---|---|---|
| `createIncreasePositionMarketRequest` | works | **yes** |
| `createDecreasePositionMarketRequest` | accepted | **no — needs the keeper** |
| `closePositionRequest3` (owner, `keeper=None`) | dispatches | cancels an unfilled request only |
| `increasePosition4`, `closePositionRequest2` | — | `InvalidKeeper` 6034 |

So our code can **create, update and cancel** requests, but every *fill* needs
Jupiter's off-chain keeper. Consequence: Architecture A can hold a trailing stop
as a native trigger but cannot fire it; Architecture B (session key, reduce-only)
can fire because the user's own wallet signs the reduce.

---

## Status per strategy

Engine = our `strategy_engine` crate. "A" = PDA-owned, "B" = session-key wallet.

| Strategy | Engine | Native on Perps | Executable via A | Executable via B | Verdict |
|---|---|---|---|---|---|
| Trailing stop loss | **built** (26 tests) | no | create/ratchet yes, fire **no** | **yes** | ship under B |
| Trailing take profit | not built | no | no | yes | milestone |
| TWAP (exit) | **built** | no | no | **yes** | ship under B |
| TWAP (entry) | **built** | no | needs open authority | yes, with budget | milestone (budget acct) |
| Scaled / ladder exit | **built** | no | no | **yes** | ship under B |
| Iceberg | not built | no | no | no — requires hidden size, which needs a maker book | **abandon** |
| Post-only | not built | **no maker orders on perps** | no | no | **abandon** |
| Stop-limit | partial | no | no | partial | see below |
| Conditional / bracket OCO | **built** | limited (basic TP/SL only) | no | **yes** | ship under B |
| Chase / trailing limit | not built | no | no | no | **abandon** |
| Scale-in | via TWAP entry | no | no | budget acct | milestone |
| Auto-adjust leverage | not built | no | no | no | **abandon** |

### Stop-limit is not reachable, only stop-with-slippage

Jupiter's decrease request exposes `price_slippage` and `jupiter_minimum_out`.
Those are **slippage bounds on a market fill**, not a resting limit price. "Trigger
at X, then place a limit at Y" cannot be expressed: you get "trigger at X, market
out with at most Z bps slippage". Do not sell it as a stop-limit.

### Iceberg, post-only and chase need a maker book

Jupiter Perps routes through a JLP pool, not an order book. There is no place to
rest a maker order, so those three are not a missing feature we can fill — they
are architecturally absent. Abandon rather than schedule.

---

## What is built

```
strategy_engine/src/lib.rs       4 engines, pure, no I/O
strategy_engine/tests/engines.rs the shipped suite            14 tests
strategy_engine/tests/fuzz.rs    2000-iteration invariants     1 test
strategy_engine/tests/audit.rs   our audit regressions        11 tests
```

26 tests. `cargo test -p strategy_engine`.

### Audit: six defects found in the shipped code, all fixed

| # | Defect | Evidence | Severity |
|---|---|---|---|
| A01 | `Bracket::new(Short, tp_bps=20_000)` **panicked** — `tp_bps` never validated, `BPS - tp_bps` underflowed | `attempt to subtract with overflow`, lib.rs:143 | high (DoS on a bad config) |
| A02 | `mul_bps` silently wrapped on overflow: a short at `u64::MAX` got a trigger at **half its entry**, so `crossed` was true on every tick | `trigger=9_223_372_036_854_775_806` | high (instant wrong-direction exit) |
| A03 | **A single wick destroys a trailing stop.** Spike to 20 ratcheted the stop to 21; the next tick at 100 crossed it. A 5% trail became an instant exit | naive trigger `21 * P`, `crossed(95)` true | **critical (this is the whole feature)** |
| A04 | Same on the long side: wick to 200 set the stop to 190, next tick at 100 fired | trigger `190 * P` | **critical** |
| A05 | Entry TWAP catch-up fired all missed slices in one call — the exact behaviour TWAP exists to prevent, and it breaks a per-tx budget | 3 × `IncreaseMarket` at once | medium |
| A06 | `on_tick(0)` collapsed a short's trigger to 0 and made `crossed` permanently true. Engines apply no `gate` internally | `trigger=0` | high |

`A03`/`A04` are the important ones. A wick that is fresh and confident **passes
`gate`**, so the rule-10 check does not save you. The fix is `with_confirm(n)`:
ratchet only after `n` consecutive better ticks. Default 1 preserves the shipped
behaviour; use 3 for anything live.

---

## Next milestone

The engines are pure logic. The gap to a working strategy is the wiring:

1. `strategy_engine` → `signer/signer_service.py` (rules 6-10) → Turnkey policy
   (rules 1-5) → signed tx. None of those four pieces are connected yet.
2. Rule 7 (trigger bounds) must read the engine's own ratchet, not just a stored
   floor, or the wick in A03 walks straight past it.
3. Entry strategies need the bounded budget account before they can be enabled at
   all — `IncreaseMarket` is the one action with open authority.

Not started: trailing TP, iceberg-adjacent partial logic, budget account.
