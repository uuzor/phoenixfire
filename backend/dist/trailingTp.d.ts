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
import { Action, Side } from "./types.js";
export type TpState = "Waiting" | "Armed" | "Hit";
export declare class TrailingTakeProfit {
    side: Side;
    entry: bigint;
    activationBps: number;
    trailBps: number;
    lockBps: number;
    extreme: bigint;
    trigger: bigint;
    size: bigint;
    confirm: number;
    state: TpState;
    private pending;
    constructor(side: Side, entry: bigint, activationBps: number, trailBps: number, lockBps: number, size: bigint);
    withConfirm(n: number): this;
    /** Initial placement once armed (the adapter treats this as place-or-replace). */
    place(): Action;
    private lockPrice;
    private targetFrom;
    onTick(price: bigint): Action | null;
    /** True once the trailing trigger is crossed, i.e. price retraced to it. */
    crossed(price: bigint): boolean;
    tickAndCheck(price: bigint): [Action | null, boolean];
}
