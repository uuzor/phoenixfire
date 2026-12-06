# Mainnet probe runbook — does Jupiter's real keeper fill a PDA-owned position?

One question. Everything else is noise.

> **Does Jupiter's production keeper pick up, fill, and later trigger-execute a
> request whose `owner` is a program-derived address rather than a user wallet?**

The fork can prove the instruction is well-formed and that any of the four
hardcoded keeper keys would accept it. It cannot prove that Jupiter's off-chain
keeper service selects such a request. Only mainnet can.

Hard limits: **<= $10 total spend, <= $5 collateral, SOL long, minimum leverage,
fresh burner only.** If any step exceeds the budget, stop.

---

## 0. Preconditions

* Fresh burner keypair, funded with ~$10 of SOL. Never reuse a wallet.
* The burner is the program's upgrade authority and is the only key that signs
  anything except the position owner (the PDA).
* `perp_probe` deployed **upgradeable** with the burner as authority, so the
  program can be closed and the rent recovered when the probe ends.

## 1. Open (the actual question, part 1)

1. Create an increase position request for the SOL custody through the PDA
   (`createIncreasePositionMarketRequest` via the probe CPI), collateral <= $5,
   leverage at the 1x minimum, `price_slippage` a ceiling ~1% above oracle.
2. Poll `positionRequest` and `position` every 1 s, up to 120 s.
3. Record: time to fill, whether `position.owner == PDA`, and the fill tx
   signature.

**Abort if** the request is still unfilled at 120 s: that is the answer (see the
decision table), and you must then recover the escrow — which requires a keeper,
because the owner cannot cancel alone (see `A_ITEMS.md` A02a).

## 2. Native stop (part 2)

1. `createDecreasePositionRequest2` with `requestType = Trigger`,
   `entirePosition = Some(true)`, a trigger far below market (e.g. -30%) so it
   will not fire during the probe, and `price_slippage` set to a floor ~1% below
   oracle (0 is rejected by the signer since Part 2).
2. Confirm the request exists on chain and read `triggerPrice` back.
3. `updateDecreasePositionRequest2` once, moving the trigger a little, and
   confirm the on-chain value changed. This is A07 on mainnet.
   * Expect a ~50 s wait first: `RequestUpdatedTooRecent` (6042) until the
     request is older than its execution window (`A_ITEMS.md`, A07).

## 3. Close (part 3)

1. `createDecreasePositionMarketRequest`, `entirePosition = Some(true)`,
   `price_slippage` = a floor ~1% below oracle.
2. Poll every 1 s up to 120 s for the position to go to size 0 and for the
   proceeds to land in the burner's WSOL ATA.
3. Record the amount received and the fill signature.

## 4. Recovery (only if something did not fill)

* Increase request unfilled -> `closePositionRequest2` **with a keeper**, not the
  owner. The owner alone gets `InvalidKeeper` (A02a). If no keeper cancels within
  the window, this is the funds-stuck case and must be reported as such.
* Decrease/trigger request unfilled -> needs `closePositionRequest3`, whose
  account list is not published. Expect to be stuck; say so in the report.

## 5. Sweep

Close the position, unwrap WSOL, sweep all SOL to the burner, close the probe
program and reclaim its rent.

---

## Dry-run guard (mandatory, before every send)

For every transaction:

1. `simulateTransaction` with `sigVerify: false, replaceRecentBlockhash: true`.
2. Abort on any error.
3. Walk the message and assert **every writable account is owned by, or equal
   to, one of**: the PDA owner, the burner, Jupiter Perps (`PERPHjGBq...`), the
   SPL token/ATA/system programs, the Doves/Pyth oracle accounts.
4. Assert the only token destination is an ATA whose authority is the PDA or the
   burner.
5. Log the guard result in the JSONL (below). A tx that fails the guard is never
   sent, even if the simulation succeeded.

---

## Decision table

| Keeper behaviour observed | Conclusion |
|---|---|
| Fills the open **and** the close **and** the trigger request | **A viable.** Ship it, with fund recovery still needing keeper cooperation. |
| Fills the open and the close, but not the trigger request | **A viable for entries/exits, not for stops.** Automation must fall back to the bot building market decreases itself. |
| Fills nothing | **A not viable.** State the recovery path: keeper-assisted `closePositionRequest2` for increase requests, nothing known for decrease requests (`A_ITEMS.md` A02e/f). |

Also record, even when everything fills: time from create to fill, and whether
the keeper fills a request whose owner is the *program* only when the program id
appears in the referral slot (we always pass the program id there).

---

## Logging format (JSONL, one object per event)

```json
{"ts":"2026-01-01T00:00:00Z","step":"open","event":"request_created","sig":"...","owner":"<pda>","collateral_usd":5.0,"leverage":1.0,"price":150.0}
{"ts":"...","step":"open","event":"poll","elapsed_s":3,"request_exists":true,"position_exists":false}
{"ts":"...","step":"open","event":"filled","elapsed_s":7,"sig":"...","position_owner":"<pda>","entry_price":150.1}
{"ts":"...","step":"stop","event":"trigger_created","sig":"...","trigger_price":105.0,"price_floor":148.5}
{"ts":"...","step":"stop","event":"trigger_updated","sig":"...","from":105.0,"to":107.0}
{"ts":"...","step":"close","event":"filled","elapsed_s":5,"sig":"...","amount_out_lamports":2700000000}
{"ts":"...","step":"guard","event":"simulate_ok","writable_set":["<pda>","<burner>","PERPHjGBq..."]}
```

## What to paste back

1. The whole JSONL, unedited.
2. Every transaction signature, so the fills can be read on an explorer.
3. The exact error string of any step that failed, plus the instruction name.
4. Confirmation of total spend and that the sweep completed.

That is enough to answer the one question and to decide whether Architecture A
ships, ships partially, or is abandoned.
