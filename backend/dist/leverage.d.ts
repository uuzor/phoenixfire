/**
 * Auto-leverage.
 *
 * Phoenix has `WithdrawToTargetLeverage`, which takes the target leverage and
 * does the arithmetic on chain. Our job is only to decide *whether* to act and
 * to enforce a hard ceiling before anything is sent.
 * Ported from strategy_engine/src/leverage.rs.
 */
import { Action } from "./types.js";
export type LeverageErrorCode = "NoCollateral" | "OverMax";
export declare class LeverageError extends Error {
    code: LeverageErrorCode;
    constructor(code: LeverageErrorCode);
}
export declare class AutoLeverage {
    /** Target leverage in bps, where 10_000 = 1x (so 20_000 = 2x). */
    targetBps: number;
    /** Hard ceiling. Anything above this is refused, not trimmed. */
    maxBps: number;
    /** Do nothing while within this band around the target. */
    toleranceBps: number;
    constructor(targetBps: number, maxBps: number, toleranceBps: number);
    /** Leverage in bps, saturated at u32::MAX. */
    currentBps(notionalUsd: bigint, collateralUsd: bigint): number;
    /** Collateral needed to sit exactly at the target. */
    requiredCollateral(notionalUsd: bigint): bigint;
    /** `null` means "leave it alone". A thrown `LeverageError("OverMax")` must
     * block the trade. */
    plan(notionalUsd: bigint, collateralUsd: bigint): Action | null;
}
