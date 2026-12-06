/**
 * Scale-out ladder.
 *
 * Sizing is ours (it is venue-independent); execution is native. `plan` emits
 * one `PlaceMultiLimitOrder`, `fallbackPlan` one reduce-only limit per rung.
 * Ported from strategy_engine/src/ladder.rs.
 */
import { BPS, mulBps } from "./types.js";
export class Ladder {
    side;
    levels;
    position;
    closed = 0n;
    constructor(side, position, levels) {
        const total = levels.reduce((acc, l) => acc + BigInt(l[1]), 0n);
        if (total > BPS) {
            throw new Error("levels exceed 100%");
        }
        this.side = side;
        this.levels = levels.map(([p, b]) => ({ price: p, pctBps: b, hit: false }));
        this.position = position;
    }
    /** Native primary: one `PlaceMultiLimitOrder` places every rung. */
    plan() {
        const rungs = this.levels
            .map((l) => [l.price, mulBps(this.position, BigInt(l.pctBps))])
            .filter(([, size]) => size > 0n);
        return this.side === "long"
            ? [{ kind: "PlaceMultiLimit", bids: [], asks: rungs }]
            : [{ kind: "PlaceMultiLimit", bids: rungs, asks: [] }];
    }
    /** Fallback: one reduce-only limit per rung for venues without a batch
     * placement instruction. */
    fallbackPlan() {
        return this.levels.map((l) => ({
            kind: "PlaceLimit",
            price: l.price,
            sizeUsd: mulBps(this.position, BigInt(l.pctBps)),
            postOnly: false,
            reduceOnly: true,
        }));
    }
    onTick(price) {
        if (price === 0n) {
            return []; // A06
        }
        const out = [];
        for (const l of this.levels) {
            const reached = this.side === "long" ? price >= l.price : price <= l.price;
            if (!l.hit && reached) {
                l.hit = true;
                const sized = mulBps(this.position, BigInt(l.pctBps));
                const remaining = this.position - this.closed;
                const size = sized < remaining ? sized : remaining;
                this.closed += size;
                if (size > 0n) {
                    out.push({ kind: "ReduceMarket", sizeUsd: size });
                }
            }
        }
        return out;
    }
}
//# sourceMappingURL=ladder.js.map