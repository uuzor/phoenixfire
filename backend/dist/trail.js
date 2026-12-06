/**
 * Trailing stop.
 *
 * Phoenix has no trailing stop, so the ratchet stays here. The engine decides
 * the trigger price; the adapter emits cancel + place for the native stop.
 * Ported from strategy_engine/src/trail.rs.
 */
import { BPS, mulBps, satAdd } from "./types.js";
export class TrailingStop {
    side;
    trailBps;
    minStepBps;
    activation;
    extreme;
    trigger;
    active;
    /** Consecutive better ticks required before ratcheting. 1 = original
     * behaviour. Raise it to survive a flash wick (audit A03/A04). */
    confirm;
    pending = 0;
    constructor(side, entry, trailBps, minStepBps, activation) {
        if (trailBps === 0 || trailBps > 5000) {
            throw new Error("trail_bps out of range");
        }
        if (BigInt(minStepBps) > BPS) {
            throw new Error("min_step_bps exceeds 100%");
        }
        const trigger = side === "long" ? mulBps(entry, BPS - BigInt(trailBps)) : mulBps(entry, BPS + BigInt(trailBps));
        this.side = side;
        this.trailBps = trailBps;
        this.minStepBps = minStepBps;
        this.activation = activation;
        this.extreme = entry;
        this.trigger = trigger;
        this.active = activation === null;
        this.confirm = 1;
    }
    /** Survive a single wick: only move the stop after `n` consecutive better ticks. */
    withConfirm(n) {
        this.confirm = Math.max(1, Math.trunc(n));
        return this;
    }
    /** Initial placement, as a native stop. */
    placeStop(sizeUsd) {
        return { kind: "PlaceStop", trigger: this.trigger, limit: null, sizeUsd };
    }
    onTick(price) {
        if (price === 0n) {
            return null; // A06: engines apply no gate internally
        }
        if (!this.active) {
            const hit = this.side === "long" && this.activation !== null
                ? price >= this.activation
                : this.side === "short" && this.activation !== null
                    ? price <= this.activation
                    : true;
            if (!hit) {
                return null;
            }
            this.active = true;
        }
        const better = this.side === "long" ? price > this.extreme : price < this.extreme;
        if (!better) {
            this.pending = 0;
            return null;
        }
        if (this.confirm > 1) {
            this.pending += 1;
            if (this.pending < this.confirm) {
                return null;
            }
        }
        this.pending = 0;
        this.extreme = price;
        const cand = this.side === "long"
            ? mulBps(price, BPS - BigInt(this.trailBps))
            : mulBps(price, BPS + BigInt(this.trailBps));
        const rawStep = mulBps(this.trigger, BigInt(this.minStepBps));
        const step = rawStep > 1n ? rawStep : 1n;
        const ok = this.side === "long"
            ? cand >= satAdd(this.trigger, step)
            : satAdd(cand, step) <= this.trigger;
        if (!ok) {
            return null;
        }
        this.trigger = cand; // monotonic by construction
        return { kind: "UpdateTrigger", trigger: cand };
    }
    crossed(price) {
        return this.side === "long" ? price <= this.trigger : price >= this.trigger;
    }
}
//# sourceMappingURL=trail.js.map