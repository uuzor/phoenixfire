/**
 * Shared primitives for every strategy engine.
 *
 * Prices are bigint with 1e6 decimals. BPS is 10_000n, so 100% = 10_000 bps.
 * Ported from strategy_engine/src/types.rs. All u64 quantities are bigint;
 * u32/i64 quantities are number/bigint as noted. Fallible constructors throw
 * Error with the Rust validation message; the one meaningful nullable outcome
 * (AutoLeverage.plan) returns Action | null.
 */

export const BPS = 10_000n;

/** Saturating u64 ceiling: mulBps clamps here exactly like the Rust cast. */
export const U64_MAX = (1n << 64n) - 1n;

/** Saturating u32 ceiling for leverage math. */
export const U32_MAX = 0xffff_ffff;

export type Side = "long" | "short";

export interface Tick {
  price: bigint;
  confBps: number;
  ts: bigint;
}

export type Reject = "Stale" | "WideConfidence" | "Future" | "ZeroPrice";

/** Oracle gate. Every engine input passes through this before it is trusted. */
export function gate(tick: Tick, now: bigint, maxAge: bigint, maxConfBps: number): Reject | null {
  if (tick.price === 0n) {
    return "ZeroPrice";
  }
  if (tick.ts > now) {
    return "Future";
  }
  if (now - tick.ts > maxAge) {
    return "Stale";
  }
  if (tick.confBps > maxConfBps) {
    return "WideConfidence";
  }
  return null;
}

/**
 * What an engine wants done. The adapter turns these into Phoenix instructions.
 *
 * The first four variants are the pre-Phoenix vocabulary, kept unchanged so
 * existing call sites and tests do not move. The rest are Phoenix-native
 * intents; each maps to exactly one instruction in the adapter.
 */
export type Action =
  /** Reduce-only: move a native stop to a new price. */
  | { kind: "UpdateTrigger"; trigger: bigint }
  /** Reduce-only: close `sizeUsd` (1e6 decimals) at market. */
  | { kind: "ReduceMarket"; sizeUsd: bigint }
  /** Needs open authority (user-signed, or a bounded budget account). */
  | { kind: "IncreaseMarket"; sizeUsd: bigint }
  /** Reduce-only: cancel a sibling trigger (OCO). */
  | { kind: "CancelTrigger"; id: number }
  /** `PlaceStopLoss`. `limit = null` is a market stop, otherwise a stop-limit. */
  | { kind: "PlaceStop"; trigger: bigint; limit: bigint | null; sizeUsd: bigint }
  /** `PlacePositionConditionalOrder`, greater-trigger leg. */
  | { kind: "PlaceTakeProfit"; trigger: bigint; sizeUsd: bigint }
  /** Replace the take-profit leg at a new price (cancel + place). */
  | { kind: "UpdateTakeProfit"; trigger: bigint }
  /** `PlaceLimitOrder`. `postOnly` is native on Phoenix. */
  | { kind: "PlaceLimit"; price: bigint; sizeUsd: bigint; postOnly: boolean; reduceOnly: boolean }
  /** `PlaceLimitOrderWithConditionals`: one instruction installs the entry
   * and both bracket legs atomically. Native primary for bracket/OCO. */
  | {
      kind: "PlaceLimitWithConditionals";
      price: bigint;
      sizeUsd: bigint;
      postOnly: boolean;
      reduceOnly: boolean;
      greaterTrigger: bigint | null;
      lessTrigger: bigint | null;
    }
  /** `PlaceAttachedConditionalOrder`: attach stop/take-profit legs to an
   * order that is already resting on the book. */
  | {
      kind: "PlaceAttachedConditional";
      priceInTicks: bigint;
      orderSequenceNumber: bigint;
      greaterTrigger: bigint | null;
      lessTrigger: bigint | null;
    }
  /** `PlaceMultiLimitOrder`: one instruction places every ladder rung. */
  | { kind: "PlaceMultiLimit"; bids: Array<[bigint, bigint]>; asks: Array<[bigint, bigint]> }
  /** `CancelOrdersById`. */
  | { kind: "CancelOrder"; id: bigint }
  /** `CancelAll`. */
  | { kind: "CancelAll" }
  /** `PlaceTwapOrder`: Flicker runs the schedule, we only decide its shape. */
  | { kind: "PlaceTwap"; totalUsd: bigint; slices: number; interval: bigint; reduceOnly: boolean }
  /** Self-crank fallback for `ExecuteConditionalOrders` / `PingConditionalOrders`. */
  | { kind: "CrankConditionalOrders" }
  /** `WithdrawToTargetLeverage`, native leverage trim. */
  | { kind: "WithdrawToTargetLeverage"; targetBps: number };

/**
 * Saturating bps multiply. Clamps at u64::MAX: `as u64` on an out-of-range
 * u128 would wrap silently, which once put a short's stop at half its entry
 * (audit A02). Bigint division truncates toward zero, matching Rust's `/`.
 */
export function mulBps(v: bigint, bps: bigint): bigint {
  const r = (v * bps) / BPS;
  return r > U64_MAX ? U64_MAX : r;
}

/** u64 saturating add, mirroring Rust's `saturating_add`. */
export function satAdd(a: bigint, b: bigint): bigint {
  const r = a + b;
  return r > U64_MAX ? U64_MAX : r;
}
