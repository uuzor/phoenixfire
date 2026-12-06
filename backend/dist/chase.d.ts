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
import { Action, Side } from "./types.js";
export declare class Chase {
    side: Side;
    sizeUsd: bigint;
    offsetBps: number;
    stepBps: number;
    maxChaseBps: number;
    postOnly: boolean;
    expiryTs: bigint;
    reference: bigint | null;
    current: bigint | null;
    expired: boolean;
    constructor(side: Side, sizeUsd: bigint, offsetBps: number, stepBps: number, maxChaseBps: number, postOnly: boolean, expiryTs: bigint);
    private target;
    private withinBound;
    onTime(now: bigint): Action[];
    onBook(bid: bigint, ask: bigint, now: bigint): Action[];
}
