/**
 * TWAP.
 *
 * Native TWAP is the Flicker program (`PlaceTWAPOrder` / `ExecuteTWAPOrder` /
 * `CancelTWAPOrder`), so this engine is only a *decision* layer: it owns the
 * slice schedule and can either emit per-slice market actions (the fallback) or
 * a single `PlaceTwap` intent that the adapter hands to Flicker.
 * Ported from strategy_engine/src/twap.rs.
 */
import { Action } from "./types.js";
export declare class Twap {
    total: bigint;
    slices: number;
    interval: bigint;
    start: bigint;
    done: number;
    executed: bigint;
    entry: boolean;
    /** Max slices one `onTime` call may emit. Default = all, matching the
     * original catch-up behaviour. Set it to 1 for entries: catching up a
     * stalled entry dumps the remaining size at once, which is what TWAP exists
     * to avoid (audit A05). */
    maxCatchup: number;
    constructor(total: bigint, slices: number, interval: bigint, start: bigint, entry: boolean);
    /** Hand the whole schedule to Phoenix instead of stepping it ourselves. */
    asNative(): Action;
    onTime(now: bigint): Action[];
    finished(): boolean;
}
