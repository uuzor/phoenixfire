/**
 * Phoenix-native strategy engines + adapter, ported from the Rust crates
 * (`strategy_engine`, `phoenix_adapter`). Pure logic: no I/O, no RPC, no
 * signing.
 */

export { BPS, U64_MAX, U32_MAX, gate, mulBps, satAdd } from "./types.js";
export type { Action, Reject, Side, Tick } from "./types.js";
export { TrailingStop } from "./trail.js";
export { TrailingTakeProfit } from "./trailingTp.js";
export type { TpState } from "./trailingTp.js";
export { Iceberg } from "./iceberg.js";
export { Chase } from "./chase.js";
export { Ladder } from "./ladder.js";
export type { LadderLevel } from "./ladder.js";
export { Bracket } from "./bracket.js";
export type { BracketState } from "./bracket.js";
export { Twap } from "./twap.js";
export { AutoLeverage, LeverageError } from "./leverage.js";
export type { LeverageErrorCode } from "./leverage.js";
export {
  PHOENIX_PROGRAM_ID,
  DISC_EXECUTE_CONDITIONAL_ORDERS,
  DISC_PING_CONDITIONAL_ORDERS,
  isWalletOnly,
  requiredAuthority,
  compile,
  check,
  selfCrankIx,
  riseBuilder,
  AdapterError,
} from "./adapter.js";
export type { Authority, Ctx, ExecutionClass, NativeCall, NativeIx } from "./adapter.js";
