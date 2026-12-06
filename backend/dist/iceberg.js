/**
 * Iceberg.
 *
 * Phoenix has a real order book but no native iceberg, so the slicing lives
 * here. The engine keeps a fixed visible size and replenishes as fills arrive.
 *
 * Invariants:
 *   * `placed` never exceeds `totalUsd`;
 *   * `resting` (live, unfilled) never exceeds `displayUsd`;
 *   * `placed - filled == resting` at all times.
 * Ported from strategy_engine/src/iceberg.rs.
 */
import { BPS } from "./types.js";
export class Iceberg {
    side;
    price;
    totalUsd;
    displayUsd;
    postOnly;
    /** Cancel the resting slice if price drifts more than this from `price`. */
    maxDriftBps;
    placed = 0n;
    filled = 0n;
    resting = 0n;
    constructor(side, price, totalUsd, displayUsd, postOnly, maxDriftBps) {
        if (price === 0n) {
            throw new Error("price must be non-zero");
        }
        if (totalUsd === 0n || displayUsd === 0n) {
            throw new Error("size must be non-zero");
        }
        if (displayUsd > totalUsd) {
            throw new Error("display exceeds total");
        }
        this.side = side;
        this.price = price;
        this.totalUsd = totalUsd;
        this.displayUsd = displayUsd;
        this.postOnly = postOnly;
        this.maxDriftBps = maxDriftBps;
    }
    /** First slice. */
    plan() {
        return [...this.replenish()];
    }
    replenish() {
        const remaining = this.totalUsd - this.placed;
        const want = this.displayUsd < remaining ? this.displayUsd : remaining;
        if (want <= this.resting) {
            return [];
        }
        const delta = want - this.resting;
        this.placed += delta;
        this.resting += delta;
        return [
            {
                kind: "PlaceLimit",
                price: this.price,
                sizeUsd: delta,
                postOnly: this.postOnly,
                reduceOnly: this.side === "short",
            },
        ];
    }
    /** Call with the size that just filled. Replenishes to keep the visible
     * slice at `displayUsd`. */
    onFill(filledDelta) {
        let delta = filledDelta;
        if (delta > this.resting)
            delta = this.resting;
        const unfilled = this.totalUsd - this.filled;
        if (delta > unfilled)
            delta = unfilled;
        this.filled += delta;
        this.resting -= delta;
        if (this.filled >= this.totalUsd) {
            return [];
        }
        return this.replenish();
    }
    /** Cancel the resting slice if the market has moved away from our price. */
    onTick(price) {
        if (price === 0n || this.resting === 0n || this.price === 0n) {
            return [];
        }
        const diff = price > this.price ? price - this.price : this.price - price;
        const drift = (diff * BPS) / this.price;
        if (drift > BigInt(this.maxDriftBps)) {
            this.placed -= this.resting;
            this.resting = 0n;
            return [{ kind: "CancelAll" }];
        }
        return [];
    }
    remaining() {
        return this.totalUsd - this.filled;
    }
    done() {
        return this.filled >= this.totalUsd;
    }
}
//# sourceMappingURL=iceberg.js.map