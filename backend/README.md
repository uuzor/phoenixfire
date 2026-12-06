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

Tests are intentionally not included yet; the Rust suites remain the
behavioral oracle until the TS suites land.
