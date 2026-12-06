/**
 * Chase.
 *
 * Phoenix has no native chase, but it does have a book, so this is finally
 * implementable: re-quote a limit at a fixed distance from the touch whenever
 * the touch improves by at least `stepBps`.
 *
 * `maxChaseBps` bounds how far the order may travel from the first quote.
 * Without it a one-way market walks the order indefinitely.
 * Ported from strategy_engine/src/chase.rs.
 */
import { BPS, mulBps } from "./types.js";
export class Chase {
    side;
    sizeUsd;
    offsetBps;
    stepBps;
    maxChaseBps;
    postOnly;
    expiryTs;
    reference = null;
    current = null;
    expired = false;
    constructor(side, sizeUsd, offsetBps, stepBps, maxChaseBps, postOnly, expiryTs) {
        if (sizeUsd === 0n) {
            throw new Error("size must be non-zero");
        }
        if (BigInt(offsetBps) >= BPS) {
            throw new Error("offset_bps out of range");
        }
        if (stepBps === 0 || BigInt(stepBps) >= BPS) {
            throw new Error("step_bps out of range");
        }
        if (BigInt(maxChaseBps) >= BPS) {
            throw new Error("max_chase_bps out of range");
        }
        this.side = side;
        this.sizeUsd = sizeUsd;
        this.offsetBps = offsetBps;
        this.stepBps = stepBps;
        this.maxChaseBps = maxChaseBps;
        this.postOnly = postOnly;
        this.expiryTs = expiryTs;
    }
    target(bid, ask) {
        return this.side === "long"
            ? mulBps(ask, BPS - BigInt(this.offsetBps))
            : mulBps(bid, BPS + BigInt(this.offsetBps));
    }
    withinBound(target) {
        if (this.reference === null)
            return true;
        const r = this.reference;
        return this.side === "long"
            ? target <= mulBps(r, BPS + BigInt(this.maxChaseBps))
            : target >= mulBps(r, BPS - BigInt(this.maxChaseBps));
    }
    onTime(now) {
        if (!this.expired && now >= this.expiryTs) {
            this.expired = true;
            return [{ kind: "CancelAll" }];
        }
        return [];
    }
    onBook(bid, ask, now) {
        const expiry = this.onTime(now);
        if (expiry.length > 0 || this.expired) {
            return expiry;
        }
        if (bid === 0n || ask === 0n || bid > ask) {
            return [];
        }
        const target = this.target(bid, ask);
        if (this.reference === null) {
            this.reference = target;
        }
        if (!this.withinBound(target)) {
            return [];
        }
        const place = (p) => ({
            kind: "PlaceLimit",
            price: p,
            sizeUsd: this.sizeUsd,
            postOnly: this.postOnly,
            reduceOnly: false,
        });
        if (this.current === null) {
            this.current = target;
            return [place(target)];
        }
        const cur = this.current;
        const better = this.side === "long" ? target > cur : target < cur;
        const moved = ((target > cur ? target - cur : cur - target) * BPS) / cur;
        if (better && moved >= BigInt(this.stepBps)) {
            this.current = target;
            return [{ kind: "CancelOrder", id: 0n }, place(target)];
        }
        return [];
    }
}
//# sourceMappingURL=chase.js.map