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

export const PHOENIX_PROGRAM_ID = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";

/** Discriminators for the self-crank fallback (`sha256("global:<snake_case>")[..8]`). */
export const DISC_EXECUTE_CONDITIONAL_ORDERS = new Uint8Array([
  0x65, 0xd6, 0x6e, 0x00, 0xbe, 0xe2, 0xb1, 0xec,
]);
export const DISC_PING_CONDITIONAL_ORDERS = new Uint8Array([
  0x87, 0xaa, 0xa6, 0x22, 0xd0, 0xe6, 0x5b, 0x40,
]);

export type Authority =
  /** The trader wallet. Only this can withdraw. */
  | "wallet"
  /** Delegated position authority. Can trade and manage conditionals. */
  | "position";

/** Who owns execution for a strategy. This is the load-bearing classification:
 * it decides whether a session key is needed at all. */
export type ExecutionClass =
  /** Phoenix (or Flicker) owns execution after placement. Owner-signed. */
  | "venue"
  /** Phoenix executes each resting order; we only move it (trailing). */
  | "hybrid"
  /** Our loop composes primitives and must keep running (iceberg, chase). */
  | "client";

export type NativeIx =
  | { kind: "PlaceStopLoss"; trigger: bigint; limit: bigint | null; sizeUsd: bigint; reduceOnly: boolean }
  | { kind: "CancelStopLoss"; id: bigint }
  | { kind: "PlacePositionConditionalOrder"; greater: bigint | null; less: bigint | null; sizeUsd: bigint }
  | { kind: "CancelConditionalOrder"; id: bigint }
  | { kind: "PlaceTwapOrder"; totalUsd: bigint; slices: number; interval: bigint; reduceOnly: boolean }
  | { kind: "PlaceMarketOrder"; sizeUsd: bigint; reduceOnly: boolean }
  | { kind: "PlaceLimitOrder"; price: bigint; sizeUsd: bigint; postOnly: boolean; reduceOnly: boolean }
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
  | { kind: "PlaceMultiLimit"; bids: Array<[bigint, bigint]>; asks: Array<[bigint, bigint]> }
  | { kind: "CancelOrdersById"; id: bigint }
  | { kind: "CancelAll" }
  | { kind: "WithdrawToTargetLeverage"; targetBps: number }
  | { kind: "ExecuteConditionalOrders"; matchLimit: bigint }
  | { kind: "PingConditionalOrders" };

/**
 * Withdrawals are wallet-only. Every other instruction can be owner-signed
 * (venue-executed) or position-authority-signed (hybrid / client-executed).
 */
export function isWalletOnly(ix: NativeIx): boolean {
  return ix.kind === "WithdrawToTargetLeverage";
}

/** Which key must sign this instruction under a given execution class. */
export function requiredAuthority(ix: NativeIx, cls: ExecutionClass): Authority {
  if (isWalletOnly(ix) || cls === "venue") {
    return "wallet";
  }
  return "position";
}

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

export class AdapterError extends Error {
  constructor() {
    super("WrongAuthority");
    this.name = "AdapterError";
  }
}

/** Compile engine intents into native calls. */
export function compile(actions: Action[], ctx: Ctx): NativeCall[] {
  const out: NativeCall[] = [];
  const push = (ix: NativeIx, cls: ExecutionClass): void => {
    out.push({ ix, authority: requiredAuthority(ix, cls), subaccount: ctx.subaccount });
  };
  for (const a of actions) {
    const cls = actionClass(a, ctx.execution);
    switch (a.kind) {
      // Trailing stop ratchet: replace the native stop. Stops are
      // conditional orders now; the legacy stop-loss instruction is
      // deprecated (see rise-public README).
      case "UpdateTrigger": {
        push({ kind: "CancelConditionalOrder", id: 1n }, cls);
        push(stopFor(ctx.side, a.trigger, ctx.positionSizeUsd), cls);
        break;
      }
      case "ReduceMarket":
        push({ kind: "PlaceMarketOrder", sizeUsd: a.sizeUsd, reduceOnly: true }, cls);
        break;
      case "IncreaseMarket":
        push({ kind: "PlaceMarketOrder", sizeUsd: a.sizeUsd, reduceOnly: false }, cls);
        break;
      case "CancelTrigger":
        push({ kind: "CancelConditionalOrder", id: BigInt(a.id) }, cls);
        break;
      case "PlaceStop": {
        // Market stops use the live conditional-order account. The legacy
        // `PlaceStopLoss` instruction is deprecated, but it is the only
        // builder that carries a stop-limit price today, so a `limit` keeps
        // that path rather than silently dropping it.
        if (a.limit !== null) {
          push(
            { kind: "PlaceStopLoss", trigger: a.trigger, limit: a.limit, sizeUsd: a.sizeUsd, reduceOnly: true },
            cls,
          );
        } else {
          push(stopFor(ctx.side, a.trigger, a.sizeUsd), cls);
        }
        break;
      }
      case "PlaceTakeProfit":
        push(conditionalFor(ctx.side, a.trigger, a.sizeUsd), cls);
        break;
      case "UpdateTakeProfit":
        push({ kind: "CancelConditionalOrder", id: 1n }, cls);
        push(conditionalFor(ctx.side, a.trigger, ctx.positionSizeUsd), cls);
        break;
      case "PlaceLimit":
        push(
          { kind: "PlaceLimitOrder", price: a.price, sizeUsd: a.sizeUsd, postOnly: a.postOnly, reduceOnly: a.reduceOnly },
          cls,
        );
        break;
      case "PlaceLimitWithConditionals":
        push(
          {
            kind: "PlaceLimitWithConditionals",
            price: a.price,
            sizeUsd: a.sizeUsd,
            postOnly: a.postOnly,
            reduceOnly: a.reduceOnly,
            greaterTrigger: a.greaterTrigger,
            lessTrigger: a.lessTrigger,
          },
          cls,
        );
        break;
      case "PlaceAttachedConditional":
        push(
          {
            kind: "PlaceAttachedConditional",
            priceInTicks: a.priceInTicks,
            orderSequenceNumber: a.orderSequenceNumber,
            greaterTrigger: a.greaterTrigger,
            lessTrigger: a.lessTrigger,
          },
          cls,
        );
        break;
      case "PlaceMultiLimit":
        push({ kind: "PlaceMultiLimit", bids: [...a.bids], asks: [...a.asks] }, cls);
        break;
      case "CancelOrder":
        push({ kind: "CancelOrdersById", id: a.id }, cls);
        break;
      case "CancelAll":
        push({ kind: "CancelAll" }, cls);
        break;
      case "PlaceTwap":
        push(
          { kind: "PlaceTwapOrder", totalUsd: a.totalUsd, slices: a.slices, interval: a.interval, reduceOnly: a.reduceOnly },
          cls,
        );
        break;
      case "CrankConditionalOrders":
        push({ kind: "ExecuteConditionalOrders", matchLimit: 100n }, cls);
        break;
      case "WithdrawToTargetLeverage":
        push({ kind: "WithdrawToTargetLeverage", targetBps: a.targetBps }, cls);
        break;
    }
  }
  return out;
}

/** Trailing actions are always hybrid: Phoenix executes the resting order, but
 * a session key has to move it. Everything else uses the context's class. */
function actionClass(action: Action, def: ExecutionClass): ExecutionClass {
  switch (action.kind) {
    case "UpdateTrigger":
    case "UpdateTakeProfit":
    case "CrankConditionalOrders":
      return "hybrid";
    default:
      return def;
  }
}

function conditionalFor(side: Side, trigger: bigint, sizeUsd: bigint): NativeIx {
  // A long takes profit upward (greater trigger); a short takes it downward.
  return side === "long"
    ? { kind: "PlacePositionConditionalOrder", greater: trigger, less: null, sizeUsd }
    : { kind: "PlacePositionConditionalOrder", greater: null, less: trigger, sizeUsd };
}

function stopFor(side: Side, trigger: bigint, sizeUsd: bigint): NativeIx {
  // A long stop is below the mark (less-than trigger); a short stop is above
  // it (greater-than trigger). Both are reduce-only conditional legs.
  return side === "long"
    ? { kind: "PlacePositionConditionalOrder", greater: null, less: trigger, sizeUsd }
    : { kind: "PlacePositionConditionalOrder", greater: trigger, less: null, sizeUsd };
}

/** The Rise SDK constructor that builds this instruction. */
export function riseBuilder(ix: NativeIx): string {
  switch (ix.kind) {
    case "PlaceStopLoss":
      return "create_place_stop_loss_ix";
    case "CancelStopLoss":
      return "create_cancel_stop_loss_ix";
    case "PlacePositionConditionalOrder":
      return "create_place_position_conditional_order_ix";
    case "CancelConditionalOrder":
      return "create_cancel_conditional_order_ix";
    case "PlaceTwapOrder":
      return "create_place_twap_order_ix";
    case "PlaceMarketOrder":
      return "create_place_market_order_ix";
    case "PlaceLimitOrder":
      return "create_place_limit_order_ix";
    case "PlaceLimitWithConditionals":
      return "create_place_limit_order_with_conditionals_ix";
    case "PlaceAttachedConditional":
      return "create_place_attached_conditional_order_ix";
    case "PlaceMultiLimit":
      return "create_place_multi_limit_order_ix";
    case "CancelOrdersById":
      return "create_cancel_orders_by_id_ix";
    case "CancelAll":
      return "create_cancel_all_ix";
    case "WithdrawToTargetLeverage":
      return "create_withdraw_to_target_leverage_ix";
    case "ExecuteConditionalOrders":
      return "raw only (no SDK builder published)";
    case "PingConditionalOrders":
      return "raw only (no SDK builder published)";
  }
}

/** Guard a call before it is signed. Mirrors the on-chain requirement so a
 * delegated key can never be used to withdraw. */
export function check(call: NativeCall, signer: Authority): void {
  if (call.authority !== signer) {
    throw new AdapterError();
  }
}

/** Self-crank fallback: build the raw instruction header for
 * `ExecuteConditionalOrders` when Phoenix's own cranker has not fired. */
export function selfCrankIx(): { programId: string; discriminator: Uint8Array; matchLimit: bigint } {
  return {
    programId: PHOENIX_PROGRAM_ID,
    discriminator: DISC_EXECUTE_CONDITIONAL_ORDERS,
    matchLimit: 100n,
  };
}
