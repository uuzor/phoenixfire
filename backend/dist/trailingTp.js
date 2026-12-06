/**
 * Trailing take-profit.
 *
 * Phoenix has a fixed take-profit leg but nothing that trails it, so the
 * ratchet lives here. The engine emits `UpdateTakeProfit`, which the adapter
 * turns into cancel-conditional + place-conditional.
 *
 * Semantics: the leg arms once price reaches `activationBps` of profit, then
 * follows the extreme at `trailBps` distance and never drops below
 * `lockBps` of profit. It fires when price retraces to the trigger, so it can
 * only ever close in profit.
 * Ported from strategy_engine/src/trailing_tp.rs.
 */
import { BPS, mulBps } from "./types.js";
export class TrailingTakeProfit {
    side;
    entry;
    activationBps;
    trailBps;
    lockBps;
    extreme;
    trigger;
    size;
    confirm;
    state;
    pending = 0;
    constructor(side, entry, activationBps, trailBps, lockBps, size) {
        if (entry === 0n) {
            throw new Error("entry must be non-zero");
        }
        if (activationBps === 0 || BigInt(activationBps) >= BPS) {
            throw new Error("activation_bps out of range");
        }
        if (trailBps === 0 || trailBps > 5000) {
            throw new Error("trail_bps out of range");
        }
        // A lock above the activation point would put the trigger on the wrong
        // side of the arm price and fire instantly.
        if (lockBps > activationBps) {
            throw new Error("lock_bps must not exceed activation_bps");
        }
        if (size === 0n) {
            throw new Error("size must be non-zero");
        }
        const trigger = side === "long"
            ? mulBps(entry, BPS + BigInt(activationBps))
            : mulBps(entry, BPS - BigInt(activationBps));
        this.side = side;
        this.entry = entry;
        this.activationBps = activationBps;
        this.trailBps = trailBps;
        this.lockBps = lockBps;
        this.extreme = entry;
        this.trigger = trigger;
        this.size = size;
        this.confirm = 1;
        this.state = "Waiting";
    }
    withConfirm(n) {
        this.confirm = Math.max(1, Math.trunc(n));
        return this;
    }
    /** Initial placement once armed (the adapter treats this as place-or-replace). */
    place() {
        return { kind: "PlaceTakeProfit", trigger: this.trigger, sizeUsd: this.size };
    }
    lockPrice() {
        return this.side === "long"
            ? mulBps(this.entry, BPS + BigInt(this.lockBps))
            : mulBps(this.entry, BPS - BigInt(this.lockBps));
    }
    targetFrom(price) {
        const trailed = this.side === "long"
            ? mulBps(price, BPS - BigInt(this.trailBps))
            : mulBps(price, BPS + BigInt(this.trailBps));
        const lock = this.lockPrice();
        return this.side === "long" ? (trailed > lock ? trailed : lock) : trailed < lock ? trailed : lock;
    }
    onTick(price) {
        if (price === 0n) {
            return null;
        }
        if (this.state === "Hit") {
            return null;
        }
        if (this.state === "Waiting") {
            const armed = this.side === "long"
                ? price >= mulBps(this.entry, BPS + BigInt(this.activationBps))
                : price <= mulBps(this.entry, BPS - BigInt(this.activationBps));
            if (!armed) {
                return null;
            }
            this.state = "Armed";
            this.extreme = price;
            this.trigger = this.targetFrom(price);
            return { kind: "UpdateTakeProfit", trigger: this.trigger };
        }
        // Armed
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
        const cand = this.targetFrom(price);
        // Monotonic: a long's TP only rises, a short's only falls.
        const improved = this.side === "long" ? cand > this.trigger : cand < this.trigger;
        if (!improved) {
            return null;
        }
        this.trigger = cand;
        return { kind: "UpdateTakeProfit", trigger: cand };
    }
    /** True once the trailing trigger is crossed, i.e. price retraced to it. */
    crossed(price) {
        if (this.state !== "Armed") {
            return false;
        }
        return this.side === "long" ? price <= this.trigger : price >= this.trigger;
    }
    tickAndCheck(price) {
        const action = this.onTick(price);
        if (this.crossed(price)) {
            this.state = "Hit";
            return [action, true];
        }
        return [action, false];
    }
}
//# sourceMappingURL=trailingTp.js.map