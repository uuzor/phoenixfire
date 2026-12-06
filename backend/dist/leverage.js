/**
 * Auto-leverage.
 *
 * Phoenix has `WithdrawToTargetLeverage`, which takes the target leverage and
 * does the arithmetic on chain. Our job is only to decide *whether* to act and
 * to enforce a hard ceiling before anything is sent.
 * Ported from strategy_engine/src/leverage.rs.
 */
import { BPS, U32_MAX } from "./types.js";
export class LeverageError extends Error {
    code;
    constructor(code) {
        super(code === "NoCollateral" ? "NoCollateral" : "OverMax");
        this.name = "LeverageError";
        this.code = code;
    }
}
export class AutoLeverage {
    /** Target leverage in bps, where 10_000 = 1x (so 20_000 = 2x). */
    targetBps;
    /** Hard ceiling. Anything above this is refused, not trimmed. */
    maxBps;
    /** Do nothing while within this band around the target. */
    toleranceBps;
    constructor(targetBps, maxBps, toleranceBps) {
        if (targetBps === 0) {
            throw new Error("target_bps must be non-zero");
        }
        if (maxBps < targetBps) {
            throw new Error("max_bps below target");
        }
        if (BigInt(toleranceBps) >= BPS) {
            throw new Error("tolerance_bps out of range");
        }
        this.targetBps = Math.trunc(targetBps);
        this.maxBps = Math.trunc(maxBps);
        this.toleranceBps = Math.trunc(toleranceBps);
    }
    /** Leverage in bps, saturated at u32::MAX. */
    currentBps(notionalUsd, collateralUsd) {
        if (collateralUsd === 0n) {
            throw new LeverageError("NoCollateral");
        }
        const lev = (notionalUsd * BPS) / collateralUsd;
        const cap = BigInt(U32_MAX);
        return Number(lev > cap ? cap : lev);
    }
    /** Collateral needed to sit exactly at the target. */
    requiredCollateral(notionalUsd) {
        const r = (notionalUsd * BPS) / BigInt(this.targetBps);
        const U64_MAX = (1n << 64n) - 1n;
        return r > U64_MAX ? U64_MAX : r;
    }
    /** `null` means "leave it alone". A thrown `LeverageError("OverMax")` must
     * block the trade. */
    plan(notionalUsd, collateralUsd) {
        if (notionalUsd === 0n) {
            return null;
        }
        const lev = this.currentBps(notionalUsd, collateralUsd);
        if (lev > this.maxBps) {
            throw new LeverageError("OverMax");
        }
        const diff = BigInt(Math.abs(lev - this.targetBps));
        const deviation = (diff * BPS) / BigInt(this.targetBps);
        if (deviation <= BigInt(this.toleranceBps)) {
            return null;
        }
        return { kind: "WithdrawToTargetLeverage", targetBps: this.targetBps };
    }
}
//# sourceMappingURL=leverage.js.map