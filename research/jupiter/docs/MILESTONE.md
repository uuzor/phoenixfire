# MILESTONE — the four layers are connected

```bash
./verify_all.sh        # 8/8 suites
```

```
engine (Rust)  ->  build_tx  ->  Turnkey policy (1-5)  ->  signer (6-10)  ->  signed tx
strategy_engine    pipeline/       turnkey/evaluate.py      signer/signer_service.py
```

A trailing stop now runs end to end against the fork: the Rust engine ratchets,
the Python pipeline turns the action into a Jupiter instruction, both policy
layers check it, and the transaction reaches the program.

## The proof that matters

`pipeline/test_pipeline.py` T9 sends a real transaction to the fork:

```
Program PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu invoke [1]
Program log: Instruction: CreateDecreasePositionRequest2
AnchorError caused by account: position.
  AccountOwnedByWrongProgram. Error Number: 3007.
```

That is the end-to-end result. The instruction **decoded**, the args **parsed**
(no `InstructionDidNotDeserialize`), and the program then rejected the random
pubkey I passed as the position. The arg layout — including `triggerPrice` and
`entirePosition` as `Option<bool>` — is confirmed correct against the live
program, not just against my own IDL.

---

## Two bugs the wiring exposed

**Rule 7 was direction-blind and blocked every short.** A short's trailing stop
moves *down* as the price falls. `check_trigger` treated any decrease as
"loosening":

```
short ratchet 105 -> 94.5:  REJECTED  [rule 7] trigger 94500000 loosens below floor 105000000
```

That would have blocked the flagship feature for half of all positions. Now
side-aware: long may only rise, short may only fall, and the stop must sit on the
correct side of the market. Both directions are covered by T5 and T7.

**The builder had the account flags inverted.** `AccountMeta` in solders is
`(pubkey, is_signer, is_writable)`; I had written `(pubkey, is_writable,
is_signer)`, so the request PDA was marked a signer and the tx failed with
`not enough signers`. Caught by the first pipeline run.

Two smaller ones: the `blockhash_max_age_s=0` sentinel was treated as *zero
tolerance* instead of *disabled*, which rejected every repeated blockhash; and a
test assertion looked for the string "rate limit" when the message says "3
actions in 60s".

---

## What each layer now does

| Layer | File | Rules | Test |
|---|---|---|---|
| Engine | `strategy_engine/src/lib.rs` | strategy logic, gate (10) | 26 cargo tests |
| Tape runner | `strategy_engine/src/bin/tape_runner.rs` | emits actions + the engine's own ratchet | via pipeline |
| Builder | `pipeline/build_tx.py` | Action → Jupiter ix | T9 (on chain) |
| Wallet policy | `turnkey/policies/*.json` | 1-5 | 13 tests |
| Signer | `signer/signer_service.py` | 6-9 | 20 tests |
| Pipeline | `pipeline/pipeline.py` | layer order | 9 tests |

## Rule 7 reads the engine's ratchet

The pipeline passes the trigger from the tape_runner record, not from a stored
floor alone. The engine is the only component that knows the ratchet's direction.
T5 forges a lower trigger from a compromised agent and rule 7 rejects it against
the engine's own high-water mark — so a wick that slips past the engine still
cannot loosen the stop at the signer.

## Pipeline tests

| # | Test | Result |
|---|---|---|
| T1 | engine ratchet passes policy and signer | PASS |
| T2 | a single wick produces no `update_trigger` | PASS |
| T3 | stale tick blocked at the gate | PASS |
| T4 | increase blocked by wallet policy (rule 2) | PASS |
| T5 | forged lower trigger blocked (rule 7) | PASS |
| T6 | update spam hits the rate limit (rule 8) | PASS |
| T7 | short ratchets **down** and passes both layers | PASS |
| T8 | replay of a signed tx refused (rule 9) | PASS |
| T9 | real submit: program decodes the instruction | PASS |

---

## Reproduce

```bash
cargo build -p strategy_engine --bin tape_runner
python3 pipeline/run_tape.py --side long --entry 100 --trail 500 --confirm 3 \
    --tape pipeline/tapes/rise_retrace_wick.csv            # dry run, logs JSONL
python3 pipeline/run_tape.py --side short --entry 100 --trail 500 --confirm 3 \
    --tape pipeline/tapes/wick_only.csv
python3 pipeline/test_pipeline.py                          # 9/9 incl. on-chain
```

## Not done

- **Positions are placeholders.** T9 proves the instruction is valid; it does not
  prove a fill, because a fill needs Jupiter's keeper (Part 1). Wiring a real
  position means opening one via Architecture B first.
- **No fee instruction is bundled yet.** `fee_transfer` exists and the policy
  pins its destination, but the pipeline does not add it to the reduce tx.
- **Trailing TP, ladder and bracket are not wired** — the engines exist and are
  tested, but only the trailing stop has a pipeline path.
- **The ladder/bracket `CancelTrigger { id }` mapping is still undefined**; the
  ids refer to sibling requests the pipeline does not track.
- **Entry budget account** still does not exist, so `IncreaseMarket` is blocked
  by design rather than by a budget.
