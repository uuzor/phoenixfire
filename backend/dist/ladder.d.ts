/**
 * Scale-out ladder.
 *
 * Sizing is ours (it is venue-independent); execution is native. `plan` emits
 * one `PlaceMultiLimitOrder`, `fallbackPlan` one reduce-only limit per rung.
 * Ported from strategy_engine/src/ladder.rs.
 */
import { Action, Side } from "./types.js";
export interface LadderLevel {
    price: bigint;
    /** Share of the original position in bps. */
    pctBps: number;
    hit: boolean;
}
export declare class Ladder {
    side: Side;
    levels: LadderLevel[];
    position: bigint;
    closed: bigint;
    constructor(side: Side, position: bigint, levels: Array<readonly [bigint, number]>);
    /** Native primary: one `PlaceMultiLimitOrder` places every rung. */
    plan(): Action[];
    /** Fallback: one reduce-only limit per rung for venues without a batch
     * placement instruction. */
    fallbackPlan(): Action[];
    onTick(price: bigint): Action[];
}
