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
import { Action, Side } from "./types.js";
export type BracketState = "Open" | "TpHit" | "SlHit";
export declare class Bracket {
    side: Side;
    /** Entry price. Used by the native entry-with-conditionals instruction. */
    entry: bigint;
    tp: bigint;
    sl: TrailingStop;
    size: bigint;
    state: BracketState;
    constructor(side: Side, entry: bigint, tpBps: number, slTrailBps: number, size: bigint);
    /** Native primary: one `PlaceLimitOrderWithConditionals` installs the
     * entry and both legs atomically. */
    plan(): Action[];
    /** Fallback for venues without an atomic entry+conditionals instruction. */
    fallbackPlan(): Action[];
    onTick(price: bigint): Action[];
}
