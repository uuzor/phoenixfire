/**
 * The adapter's job is fidelity: every engine intent must become exactly the
 * native Phoenix instruction we intend, signed by the right authority.
 * Ported from phoenix_adapter/tests/mapping.rs (18 tests).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  Bracket,
  Chase,
  Iceberg,
  Ladder,
  Twap,
  compile,
  check,
  requiredAuthority,
  selfCrankIx,
  riseBuilder,
  isWalletOnly,
  AdapterError,
  DISC_EXECUTE_CONDITIONAL_ORDERS,
  DISC_PING_CONDITIONAL_ORDERS,
  PHOENIX_PROGRAM_ID,
  type Action,
  type Ctx,
  type NativeIx,
} from "../src/index.js";

const P = 1_000_000n;

function ctx(): Ctx {
  return {
    side: "long",
    subaccount: 0,
    positionSizeUsd: 500n,
    execution: "venue",
  };
}

describe("adapter mapping", () => {
  it("trailing_ratchet_replaces_the_native_stop", () => {
    const calls = compile([{ kind: "UpdateTrigger", trigger: 95n * P }], ctx());
    assert.strictEqual(calls.length, 2, "cancel then place, never an in-place edit");
    assert.deepStrictEqual(calls[0].ix, { kind: "CancelConditionalOrder", id: 1n });
    assert.deepStrictEqual(calls[1].ix, {
      kind: "PlacePositionConditionalOrder",
      greater: null,
      less: 95n * P,
      sizeUsd: 500n,
    });
  });

  it("stop_limit_carries_the_limit_price", () => {
    const calls = compile(
      [{ kind: "PlaceStop", trigger: 95n * P, limit: 94n * P, sizeUsd: 10n }],
      ctx(),
    );
    assert.deepStrictEqual(calls[0].ix, {
      kind: "PlaceStopLoss",
      trigger: 95n * P,
      limit: 94n * P,
      sizeUsd: 10n,
      reduceOnly: true,
    });
  });

  it("stop_uses_less_for_long_and_greater_for_short", () => {
    const long = compile(
      [{ kind: "PlaceStop", trigger: 95n * P, limit: null, sizeUsd: 10n }],
      ctx(),
    );
    assert.deepStrictEqual(long[0].ix, {
      kind: "PlacePositionConditionalOrder",
      greater: null,
      less: 95n * P,
      sizeUsd: 10n,
    });

    const shortCtx: Ctx = { ...ctx(), side: "short" };
    const short = compile(
      [{ kind: "PlaceStop", trigger: 105n * P, limit: null, sizeUsd: 10n }],
      shortCtx,
    );
    assert.deepStrictEqual(short[0].ix, {
      kind: "PlacePositionConditionalOrder",
      greater: 105n * P,
      less: null,
      sizeUsd: 10n,
    });
  });

  it("take_profit_uses_greater_for_long_and_less_for_short", () => {
    const long = compile([{ kind: "PlaceTakeProfit", trigger: 110n * P, sizeUsd: 10n }], ctx());
    assert.deepStrictEqual(long[0].ix, {
      kind: "PlacePositionConditionalOrder",
      greater: 110n * P,
      less: null,
      sizeUsd: 10n,
    });

    const shortCtx: Ctx = { ...ctx(), side: "short" };
    const short = compile([{ kind: "PlaceTakeProfit", trigger: 90n * P, sizeUsd: 10n }], shortCtx);
    assert.deepStrictEqual(short[0].ix, {
      kind: "PlacePositionConditionalOrder",
      greater: null,
      less: 90n * P,
      sizeUsd: 10n,
    });
  });

  it("bracket_plan_installs_one_native_entry_with_conditionals", () => {
    const b = new Bracket("long", 100n * P, 1000, 500, 500n);
    const calls = compile(b.plan(), ctx());
    assert.strictEqual(calls.length, 1, "entry + both legs are one instruction");
    assert.deepStrictEqual(calls[0].ix, {
      kind: "PlaceLimitWithConditionals",
      price: 100n * P,
      sizeUsd: 500n,
      postOnly: false,
      reduceOnly: false,
      greaterTrigger: b.tp,
      lessTrigger: b.sl.trigger,
    });
    // The per-leg path survives only as an explicit fallback.
    assert.strictEqual(b.fallbackPlan().length, 2);
  });

  it("ladder_plan_installs_one_multi_limit", () => {
    const l = new Ladder("long", 1000n, [
      [110n * P, 3000],
      [120n * P, 3000],
    ]);
    const calls = compile(l.plan(), ctx());
    assert.strictEqual(calls.length, 1);
    assert.deepStrictEqual(calls[0].ix, {
      kind: "PlaceMultiLimit",
      bids: [],
      asks: [
        [110n * P, 300n],
        [120n * P, 300n],
      ],
    });
    assert.strictEqual(l.fallbackPlan().length, 2);
  });

  it("twap_is_handed_to_phoenix_whole", () => {
    const t = new Twap(900n, 3, 10n, 0n, true);
    const calls = compile([t.asNative()], ctx());
    assert.deepStrictEqual(calls[0].ix, {
      kind: "PlaceTwapOrder",
      totalUsd: 900n,
      slices: 3,
      interval: 10n,
      reduceOnly: false,
    });
  });

  it("post_only_survives_the_mapping", () => {
    const calls = compile(
      [{ kind: "PlaceLimit", price: 99n * P, sizeUsd: 5n, postOnly: true, reduceOnly: false }],
      ctx(),
    );
    assert.deepStrictEqual(calls[0].ix, {
      kind: "PlaceLimitOrder",
      price: 99n * P,
      sizeUsd: 5n,
      postOnly: true,
      reduceOnly: false,
    });
  });

  it("reduce_only_is_preserved_in_both_directions", () => {
    const calls = compile(
      [{ kind: "ReduceMarket", sizeUsd: 10n }, { kind: "IncreaseMarket", sizeUsd: 20n }],
      ctx(),
    );
    assert.deepStrictEqual(calls[0].ix, { kind: "PlaceMarketOrder", sizeUsd: 10n, reduceOnly: true });
    assert.deepStrictEqual(calls[1].ix, {
      kind: "PlaceMarketOrder",
      sizeUsd: 20n,
      reduceOnly: false,
    });
  });

  it("withdrawal_is_wallet_only_and_a_position_key_is_refused", () => {
    const calls = compile([{ kind: "WithdrawToTargetLeverage", targetBps: 20_000 }], ctx());
    assert.strictEqual(calls[0].authority, "wallet");
    assert.throws(() => check(calls[0], "position"), AdapterError);
    assert.doesNotThrow(() => check(calls[0], "wallet"));
  });

  it("venue_executed_placements_are_owner_signed", () => {
    const calls = compile(
      [
        { kind: "ReduceMarket", sizeUsd: 1n },
        { kind: "PlaceStop", trigger: 1n, limit: null, sizeUsd: 1n },
      ],
      ctx(),
    );
    for (const c of calls) {
      assert.strictEqual(c.authority, "wallet");
      assert.doesNotThrow(() => check(c, "wallet"));
      assert.throws(() => check(c, "position"), AdapterError);
    }
  });

  it("hybrid_and_client_classes_use_the_delegated_position_authority", () => {
    const hybrid = compile([{ kind: "UpdateTrigger", trigger: 95n * P }], ctx());
    assert.ok(hybrid.every((c) => c.authority === "position"));

    const clientCtx: Ctx = { ...ctx(), execution: "client" };
    const client = compile(
      [{ kind: "PlaceLimit", price: 99n * P, sizeUsd: 5n, postOnly: true, reduceOnly: false }],
      clientCtx,
    );
    assert.strictEqual(client[0].authority, "position");
  });

  it("subaccount_index_propagates_to_every_call", () => {
    const c: Ctx = { ...ctx(), subaccount: 7 };
    const calls = compile([{ kind: "CancelAll" }, { kind: "CrankConditionalOrders" }], c);
    assert.ok(
      calls.every((x) => x.subaccount === 7),
      "isolated subaccounts must be targeted",
    );
  });

  it("self_crank_fallback_is_buildable", () => {
    const { programId, discriminator, matchLimit } = selfCrankIx();
    assert.strictEqual(programId, PHOENIX_PROGRAM_ID);
    assert.deepStrictEqual(discriminator, DISC_EXECUTE_CONDITIONAL_ORDERS);
    assert.strictEqual(matchLimit, 100n);

    const calls = compile([{ kind: "CrankConditionalOrders" }], ctx());
    assert.deepStrictEqual(calls[0].ix, { kind: "ExecuteConditionalOrders", matchLimit: 100n });
    // Self-cranking is a position-authority action, not a wallet one.
    assert.strictEqual(calls[0].authority, "position");
  });

  it("discriminators_match_the_published_snake_case_preimages", () => {
    // sha256("global:execute_conditional_orders")[..8]
    assert.deepStrictEqual(
      DISC_EXECUTE_CONDITIONAL_ORDERS,
      new Uint8Array([0x65, 0xd6, 0x6e, 0x00, 0xbe, 0xe2, 0xb1, 0xec]),
    );
    // sha256("global:ping_conditional_orders")[..8]
    assert.deepStrictEqual(
      DISC_PING_CONDITIONAL_ORDERS,
      new Uint8Array([0x87, 0xaa, 0xa6, 0x22, 0xd0, 0xe6, 0x5b, 0x40]),
    );
  });

  it("every_instruction_names_a_rise_builder_or_is_marked_raw", () => {
    const all: NativeIx[] = [
      { kind: "PlaceStopLoss", trigger: 1n, limit: null, sizeUsd: 1n, reduceOnly: true },
      { kind: "CancelStopLoss", id: 0n },
      { kind: "PlacePositionConditionalOrder", greater: 1n, less: null, sizeUsd: 1n },
      { kind: "CancelConditionalOrder", id: 0n },
      { kind: "PlaceTwapOrder", totalUsd: 1n, slices: 1, interval: 1n, reduceOnly: true },
      { kind: "PlaceMarketOrder", sizeUsd: 1n, reduceOnly: true },
      { kind: "PlaceLimitOrder", price: 1n, sizeUsd: 1n, postOnly: false, reduceOnly: false },
      {
        kind: "PlaceLimitWithConditionals",
        price: 1n,
        sizeUsd: 1n,
        postOnly: false,
        reduceOnly: false,
        greaterTrigger: 1n,
        lessTrigger: null,
      },
      {
        kind: "PlaceAttachedConditional",
        priceInTicks: 1n,
        orderSequenceNumber: 1n,
        greaterTrigger: 1n,
        lessTrigger: null,
      },
      { kind: "PlaceMultiLimit", bids: [[1n, 1n]], asks: [] },
      { kind: "CancelOrdersById", id: 0n },
      { kind: "CancelAll" },
      { kind: "WithdrawToTargetLeverage", targetBps: 1 },
      { kind: "ExecuteConditionalOrders", matchLimit: 1n },
      { kind: "PingConditionalOrders" },
    ];
    for (const ix of all) {
      assert.ok(riseBuilder(ix).length > 0);
    }
    // Wallet-only + authority matrix sanity.
    assert.ok(isWalletOnly({ kind: "WithdrawToTargetLeverage", targetBps: 1 }));
    assert.strictEqual(requiredAuthority({ kind: "CancelAll" }, "venue"), "wallet");
  });

  it("iceberg_plan_compiles_to_one_post_only_limit", () => {
    const ice = new Iceberg("long", 100n * P, 1000n, 100n, true, 50);
    const calls = compile(ice.plan(), ctx());
    assert.strictEqual(calls.length, 1);
    assert.deepStrictEqual(calls[0].ix, {
      kind: "PlaceLimitOrder",
      price: 100n * P,
      sizeUsd: 100n,
      postOnly: true,
      reduceOnly: false,
    });
  });

  it("chase_requote_compiles_to_cancel_then_place", () => {
    const c = new Chase("long", 100n, 10, 5, 100, true, 1_000n);
    c.onBook(99n * P, 100n * P, 0n);
    const calls = compile(c.onBook(99n * P, 100_100_000n, 0n), ctx());
    assert.strictEqual(calls.length, 2);
    assert.deepStrictEqual(calls[0].ix, { kind: "CancelOrdersById", id: 0n });
    assert.strictEqual(calls[1].ix.kind, "PlaceLimitOrder");
    if (calls[1].ix.kind === "PlaceLimitOrder") {
      assert.strictEqual(calls[1].ix.postOnly, true);
    }
  });

  it("action_kinds_cover_the_adapter_match", () => {
    // Every Action kind must compile without throwing under a venue context.
    const actions: Action[] = [
      { kind: "UpdateTrigger", trigger: 1n },
      { kind: "ReduceMarket", sizeUsd: 1n },
      { kind: "IncreaseMarket", sizeUsd: 1n },
      { kind: "CancelTrigger", id: 1 },
      { kind: "PlaceStop", trigger: 1n, limit: null, sizeUsd: 1n },
      { kind: "PlaceTakeProfit", trigger: 1n, sizeUsd: 1n },
      { kind: "UpdateTakeProfit", trigger: 1n },
      { kind: "PlaceLimit", price: 1n, sizeUsd: 1n, postOnly: false, reduceOnly: false },
      {
        kind: "PlaceLimitWithConditionals",
        price: 1n,
        sizeUsd: 1n,
        postOnly: false,
        reduceOnly: false,
        greaterTrigger: 1n,
        lessTrigger: null,
      },
      {
        kind: "PlaceAttachedConditional",
        priceInTicks: 1n,
        orderSequenceNumber: 1n,
        greaterTrigger: 1n,
        lessTrigger: null,
      },
      { kind: "PlaceMultiLimit", bids: [], asks: [[1n, 1n]] },
      { kind: "CancelOrder", id: 1n },
      { kind: "CancelAll" },
      { kind: "PlaceTwap", totalUsd: 1n, slices: 1, interval: 1n, reduceOnly: false },
      { kind: "CrankConditionalOrders" },
      { kind: "WithdrawToTargetLeverage", targetBps: 1 },
    ];
    const calls = compile(actions, ctx());
    assert.strictEqual(calls.length, actions.length + 2); // ratchets expand to cancel+place
  });
});
