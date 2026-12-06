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
import { Action, Side } from "./types.js";
export declare class Iceberg {
    side: Side;
    price: bigint;
    totalUsd: bigint;
    displayUsd: bigint;
    postOnly: boolean;
    /** Cancel the resting slice if price drifts more than this from `price`. */
    maxDriftBps: number;
    placed: bigint;
    filled: bigint;
    resting: bigint;
    constructor(side: Side, price: bigint, totalUsd: bigint, displayUsd: bigint, postOnly: boolean, maxDriftBps: number);
    /** First slice. */
    plan(): Action[];
    private replenish;
    /** Call with the size that just filled. Replenishes to keep the visible
     * slice at `displayUsd`. */
    onFill(filledDelta: bigint): Action[];
    /** Cancel the resting slice if the market has moved away from our price. */
    onTick(price: bigint): Action[];
    remaining(): bigint;
    done(): boolean;
}
