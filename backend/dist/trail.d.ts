/**
 * Trailing stop.
 *
 * Phoenix has no trailing stop, so the ratchet stays here. The engine decides
 * the trigger price; the adapter emits cancel + place for the native stop.
 * Ported from strategy_engine/src/trail.rs.
 */
import { Action, Side } from "./types.js";
export declare class TrailingStop {
    side: Side;
    trailBps: number;
    minStepBps: number;
    activation: bigint | null;
    extreme: bigint;
    trigger: bigint;
    active: boolean;
    /** Consecutive better ticks required before ratcheting. 1 = original
     * behaviour. Raise it to survive a flash wick (audit A03/A04). */
    confirm: number;
    private pending;
    constructor(side: Side, entry: bigint, trailBps: number, minStepBps: number, activation: bigint | null);
    /** Survive a single wick: only move the stop after `n` consecutive better ticks. */
    withConfirm(n: number): this;
    /** Initial placement, as a native stop. */
    placeStop(sizeUsd: bigint): Action;
    onTick(price: bigint): Action | null;
    crossed(price: bigint): boolean;
}
