# @phoenixfire/backend

Phoenix-native strategy engines + adapter, ported from the Rust crates
(`strategy_engine`, `phoenix_adapter`). **Pure logic: no I/O, no RPC, no
signing.** The UI reuses these semantics in `../ui/src/lib/`; the future
signer service will import this package directly.

## Layout

| File | Ports |
|---|---|
| `src/types.ts` | `strategy_engine::types` (Side, Tick, gate, Action, mulBps) |
| `src/trail.ts` | `TrailingStop` (Class B) |
| `src/trailingTp.ts` | `TrailingTakeProfit` (Class B) |
| `src/iceberg.ts` | `Iceberg` (Class C) |
| `src/chase.ts` | `Chase` (Class C) |
| `src/ladder.ts` | `Ladder` sizing + native `plan()` |
| `src/bracket.ts` | `Bracket` + native composite `plan()` |
| `src/twap.ts` | `Twap` decision layer (Flicker executes) |
| `src/leverage.ts` | `AutoLeverage` decision + ceiling |
| `src/adapter.ts` | `Action → NativeIx` + `ExecutionClass`/`Authority` |

## Conventions

- All u64 money/price quantities are `bigint` (1e6 decimals, as in Rust);
  u32/i64 quantities are `number`/`bigint` as marked.
- `mulBps` clamps at u64::MAX exactly like the Rust cast (audit A02).
- Fallible constructors throw `Error` with the Rust validation message.
- `Action`/`NativeIx` are discriminated unions on `kind`.

## Build

```bash
npm install
npm run build    # tsc -> dist/
npm run typecheck
```

## Tests

67 ported vectors + 1 exhaustiveness check, run with zero dependencies
(`node:test` + `node:assert/strict`):

```bash
npm test    # tsc build, then node --test dist/test/
```

| File | Source | Count |
|---|---|---|
| `test/audit.test.ts` | `strategy_engine/tests/audit.rs` | 11 |
| `test/engines.test.ts` | `strategy_engine/tests/engines.rs` | 14 |
| `test/fuzz.test.ts` | `strategy_engine/tests/fuzz.rs` (LCG bit-identical) | 1 |
| `test/new-strategies.test.ts` | `strategy_engine/tests/new_strategies.rs` | 23 |
| `test/mapping.test.ts` | `phoenix_adapter/tests/mapping.rs` + Action-coverage check | 19 |

Errors are asserted by message (identical to the Rust validation strings);
`LeverageError.code` distinguishes `NoCollateral` from `OverMax`.
