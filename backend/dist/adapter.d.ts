/**
 * Thin Phoenix adapter: `Action` -> native Phoenix instruction.
 *
 * Nothing here decides anything. It translates an intent into the instruction
 * Phoenix already provides, and records which authority is allowed to sign it.
 *
 * Authority model:
 *   * **Venue-executed** (Class A): the trader wallet signs placement. No
 *     delegation, no session key. Phoenix (or Flicker) owns execution after
 *     that, so no monitor is needed.
 *   * **Hybrid / client-executed** (Classes B and C): a scoped position
 *     authority signs ratchets, slices, and cancels.
 *   * `WithdrawFunds` / `WithdrawToTargetLeverage` require the **trader wallet**
 *     as a signer, so a delegated key can never move funds out.
 *
 * Ported from phoenix_adapter/src/lib.rs.
 */
import { Action, Side } from "./types.js";
export declare const PHOENIX_PROGRAM_ID = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";
/** Discriminators for the self-crank fallback (`sha256("global:<snake_case>")[..8]`). */
export declare const DISC_EXECUTE_CONDITIONAL_ORDERS: Uint8Array<ArrayBuffer>;
export declare const DISC_PING_CONDITIONAL_ORDERS: Uint8Array<ArrayBuffer>;
export type Authority = 
/** The trader wallet. Only this can withdraw. */
"wallet"
/** Delegated position authority. Can trade and manage conditionals. */
 | "position";
/** Who owns execution for a strategy. This is the load-bearing classification:
 * it decides whether a session key is needed at all. */
export type ExecutionClass = 
/** Phoenix (or Flicker) owns execution after placement. Owner-signed. */
"venue"
/** Phoenix executes each resting order; we only move it (trailing). */
 | "hybrid"
/** Our loop composes primitives and must keep running (iceberg, chase). */
 | "client";
export type NativeIx = {
    kind: "PlaceStopLoss";
    trigger: bigint;
    limit: bigint | null;
    sizeUsd: bigint;
    reduceOnly: boolean;
} | {
    kind: "CancelStopLoss";
    id: bigint;
} | {
    kind: "PlacePositionConditionalOrder";
    greater: bigint | null;
    less: bigint | null;
    sizeUsd: bigint;
} | {
    kind: "CancelConditionalOrder";
    id: bigint;
} | {
    kind: "PlaceTwapOrder";
    totalUsd: bigint;
    slices: number;
    interval: bigint;
    reduceOnly: boolean;
} | {
    kind: "PlaceMarketOrder";
    sizeUsd: bigint;
    reduceOnly: boolean;
} | {
    kind: "PlaceLimitOrder";
    price: bigint;
    sizeUsd: bigint;
    postOnly: boolean;
    reduceOnly: boolean;
}
/** `PlaceLimitOrderWithConditionals`: atomic entry + bracket legs. */
 | {
    kind: "PlaceLimitWithConditionals";
    price: bigint;
    sizeUsd: bigint;
    postOnly: boolean;
    reduceOnly: boolean;
    greaterTrigger: bigint | null;
    lessTrigger: bigint | null;
}
/** `PlaceAttachedConditionalOrder`: attach legs to a resting order. */
 | {
    kind: "PlaceAttachedConditional";
    priceInTicks: bigint;
    orderSequenceNumber: bigint;
    greaterTrigger: bigint | null;
    lessTrigger: bigint | null;
}
/** `PlaceMultiLimitOrder`: every ladder rung in one instruction. */
 | {
    kind: "PlaceMultiLimit";
    bids: Array<[bigint, bigint]>;
    asks: Array<[bigint, bigint]>;
} | {
    kind: "CancelOrdersById";
    id: bigint;
} | {
    kind: "CancelAll";
} | {
    kind: "WithdrawToTargetLeverage";
    targetBps: number;
} | {
    kind: "ExecuteConditionalOrders";
    matchLimit: bigint;
} | {
    kind: "PingConditionalOrders";
};
/**
 * Withdrawals are wallet-only. Every other instruction can be owner-signed
 * (venue-executed) or position-authority-signed (hybrid / client-executed).
 */
export declare function isWalletOnly(ix: NativeIx): boolean;
/** Which key must sign this instruction under a given execution class. */
export declare function requiredAuthority(ix: NativeIx, cls: ExecutionClass): Authority;
/** Per-position context. One `Ctx` per position the adapter manages. */
export interface Ctx {
    side: Side;
    subaccount: number;
    /** Size of the position being managed; `UpdateTrigger` carries no size. */
    positionSizeUsd: bigint;
    /** Default execution class for actions that do not imply one themselves. */
    execution: ExecutionClass;
}
export interface NativeCall {
    ix: NativeIx;
    authority: Authority;
    subaccount: number;
}
export declare class AdapterError extends Error {
    constructor();
}
/** Compile engine intents into native calls. */
export declare function compile(actions: Action[], ctx: Ctx): NativeCall[];
/** Guard a call before it is signed. Mirrors the on-chain requirement so a
 * delegated key can never be used to withdraw. */
export declare function check(call: NativeCall, signer: Authority): void;
/** Self-crank fallback: build the raw instruction header for
 * `ExecuteConditionalOrders` when Phoenix's own cranker has not fired. */
export declare function selfCrankIx(): {
    programId: string;
    discriminator: Uint8Array;
    matchLimit: bigint;
};
