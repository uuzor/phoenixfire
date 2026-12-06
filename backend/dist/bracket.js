/**
 * Bracket / OCO.
 *
 * Native primary: `plan` emits one `PlaceLimitOrderWithConditionals`, which
 * installs the entry and both legs atomically. `fallbackPlan` keeps the old
 * two-instruction path for venues without the composite. `onTick` stays as the
 * self-crank fallback when a leg is missing.
 * Ported from strategy_engine/src/bracket.rs.
 */
import { TrailingStop } from "./trail.js";
import { BPS, mulBps } from "./types.js";
export class Bracket {
    side;
    /** Entry price. Used by the native entry-with-conditionals instruction. */
    entry;
    tp;
    sl;
    size;
    state = "Open";
    constructor(side, entry, tpBps, slTrailBps, size) {
        if (tpBps === 0 || BigInt(tpBps) >= BPS) {
            throw new Error("tp_bps out of range"); // A01
        }
        if (size === 0n) {
            throw new Error("size must be non-zero");
        }
        const tp = side === "long" ? mulBps(entry, BPS + BigInt(tpBps)) : mulBps(entry, BPS - BigInt(tpBps));
        this.side = side;
        this.entry = entry;
        this.tp = tp;
        this.sl = new TrailingStop(side, entry, slTrailBps, 5, null);
        this.size = size;
    }
    /** Native primary: one `PlaceLimitOrderWithConditionals` installs the
     * entry and both legs atomically. */
    plan() {
        const greater = this.side === "long" ? this.tp : this.sl.trigger;
        const less = this.side === "long" ? this.sl.trigger : this.tp;
        return [
            {
                kind: "PlaceLimitWithConditionals",
                price: this.entry,
                sizeUsd: this.size,
                postOnly: false,
                reduceOnly: false,
                greaterTrigger: greater,
                lessTrigger: less,
            },
        ];
    }
    /** Fallback for venues without an atomic entry+conditionals instruction. */
    fallbackPlan() {
        return [
            { kind: "PlaceStop", trigger: this.sl.trigger, limit: null, sizeUsd: this.size },
            { kind: "PlaceTakeProfit", trigger: this.tp, sizeUsd: this.size },
        ];
    }
    onTick(price) {
        if (price === 0n) {
            return []; // A06
        }
        if (this.state !== "Open") {
            return [];
        }
        const tpHit = this.side === "long" ? price >= this.tp : price <= this.tp;
        if (tpHit) {
            this.state = "TpHit";
            return [{ kind: "ReduceMarket", sizeUsd: this.size }, { kind: "CancelTrigger", id: 1 }];
        }
        if (this.sl.crossed(price)) {
            this.state = "SlHit";
            return [{ kind: "ReduceMarket", sizeUsd: this.size }, { kind: "CancelTrigger", id: 0 }];
        }
        const ratchet = this.sl.onTick(price);
        return ratchet === null ? [] : [ratchet];
    }
}
//# sourceMappingURL=bracket.js.map