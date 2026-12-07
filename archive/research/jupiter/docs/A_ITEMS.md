# Part 1 — closing the open Architecture A items

All fork runs. Every leg where the Jupiter keeper signs is **FORK-KEEPER**: dummy
signature for one of the four hardcoded keys, `--skip-signature-verification`.
Nothing here touched mainnet.

| # | item | expected | actual | verdict | funds at risk |
|---|---|---|---|---|---|
| A07a | create native stop at 130 via CPI | request stored | `triggerPrice = 130000000` on-chain | PASS | — |
| A07b | `updateDecreasePositionRequest2` via PDA, 130 -> 140 | on-chain trigger changes | `140000000` | PASS | — |
| A07c | control: stop 120, fill at price 139 (long) | must not fire | `TriggerPriceSlippage` 6038, Left 120000000 / Right 139000000 | PASS | wrong stop |
| A07d | updated stop 140, fill at 139 | fires | executed, `Exit price: 139000000`, `Amount out: 2943594280` | PASS | — |
| A02a | owner-only cancel of an increase request (`closePositionRequest2`, keeper slot = owner) | owner can reclaim | `InvalidKeeper` 6034 at `close_position_request2.rs:87` | **FAIL (this is the finding)** | escrow |
| A02b | attacker key in the keeper slot | rejected | `InvalidKeeper` 6034 | PASS | escrow |
| A02c | real keeper key cancels the same request | allowed | ok; request + request ATA closed | PASS | — |
| A02d | refund destination + amount | back to owner | **PDA native lamports +503723640** (500000000 escrow + ~3.7M rent); owner's WSOL ATA delta **0** | PASS (note: refunds arrive as SOL) | — |
| A02e | cancel an unfilled decrease/trigger request with `close2` | allowed | `InstructionNotAllowed` 6027 | **UNVERIFIED** — needs `closePositionRequest3` | escrow |
| A02f | `closePositionRequest3` account list | recover it | codama lists 14 accounts; the live program also wants `dispensing_custody` (`AccountNotInitialized` 3012), and every placement of `mint` fails `AccountOwnedByWrongProgram` 3007 | **UNVERIFIED** | escrow |
| A03a | fill a request after `max_request_execution_sec` (45 s) passed | rejected | `ExceedExecutionPeriod` 6035 at `increase_position4.rs:140` | PASS | — |
| A03b | owner-only cancel of that expired request | owner recovers | `InvalidKeeper` 6034 | **FAIL -> funds stuck without keeper** | escrow |
| A03c | keeper cancel of the expired request | recovers | ok; PDA native lamports **+203723640** | PASS | — |
| A04a | double fill of the same increase request | rejected | `InvalidPositionRequest` 6016 at `increase_position4.rs:149` | PASS | — |
| A04b | non-owner calls `updateDecreasePositionRequest2` on the PDA's request | rejected | `AccountNotSigner` 3010 | PASS | stop |
| A04c | decrease with the attacker's `receiving_account` | rejected | `AccountOwnedByWrongProgram` 3007 | PASS | proceeds |
| A15a | `updateDecreasePositionRequest2` on a closed (size 0) position | rejected | `AccountNotInitialized` 3012 | PASS | — |
| A15b | crank/update on a **liquidated** position | n/a | not exercised: no liquidation was driven in this session | **UNVERIFIED** | — |
| A06 | reconcile `Amount out` by hand | formula matches | see below | PASS | — |

## A06 — the arithmetic

The original `2742998858` came from a position that had accumulated collateral
across earlier runs, and its state was not snapshotted at close time. It is not
reproducible digit-for-digit. A controlled re-run is:

```
position: size $100.00, collateral $74.93 (0.5 SOL @ $150 less the 0.06% entry fee), entry $150.00
exit $120.00  -> pnl = 100 * (120/150 - 1) = -$20.00
gross = 74.93 - 20.00 = 54.93
close fee = 0.06% * 100 = $0.06   -> net $54.87
implied out = 54.87 / 120 * 1e9 = 457,250,000 lamports
actual out                      = 457,166,641 lamports
residual                           = -83,359 lamports (0.0000834 SOL, 0.018%)
```

The residual is fee rounding plus a small borrow component; the shape of the
formula is right. Logged fees on the entry leg: `Collected fee: 70003`.

## What A07 also pinned down

`updateDecreasePositionRequest2` is refused with `RequestUpdatedTooRecent` 6042
until the request is older than its execution window. Accepted at t≈50 s after
creation, refused at t≈25 s. So a "ratchet" is a *refresh*: it resets the 45 s
window, and the position is unfillable by the keeper for roughly a minute after
each ratchet. A trailing stop that ratchets on every tick therefore spends much
of its life unable to execute. This is a strategy-design constraint, not a bug.

## Bottom line

* Execution and trigger updates work for a PDA owner. A07 is PASS end to end.
* **Fund recovery does not work for the owner alone.** `closePositionRequest2`
  demands a valid keeper even when the owner signs. If Jupiter's keeper stops
  picking up PDA-owned requests, escrow on an unfilled increase request is stuck
  until a keeper cancels it. That is the concrete funds-stuck finding.
* Cancelling a *decrease/trigger* request needs `closePositionRequest3`, whose
  account list is not in the codama client and which I could not fully recover.
