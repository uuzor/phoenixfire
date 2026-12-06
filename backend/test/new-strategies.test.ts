/**
 * Tests for the strategies that stay in our layer because Phoenix has no
 * native equivalent: trailing TP, iceberg, chase, auto-leverage.
 * Ported from strategy_engine/tests/new_strategies.rs (23 tests).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  AutoLeverage,
  Bracket,
  Chase,
  Iceberg,
  TrailingStop,
  TrailingTakeProfit,
  type Action,
} from "../src/index.js";
import { LeverageError } from "../src/leverage.js";

const P = 1_000_000n;

// ---------------- trailing take-profit ----------------

describe("trailing take-profit", () => {
  it("ttp_stays_idle_until_activation", () => {
    const tp = new TrailingTakeProfit("long", 100n * P, 200, 100, 50, 10n);
    assert.strictEqual(tp.state, "Waiting");
    assert.strictEqual(tp.onTick(101n * P), null);
    assert.ok(!tp.crossed(101n * P), "an unarmed TP must never fire");
  });

  it("ttp_arms_and_trails_the_extreme", () => {
    const tp = new TrailingTakeProfit("long", 100n * P, 200, 100, 50, 10n);
    // 102 arms it; trigger = max(102*0.99, 100*1.005) = 100.98
    const a = tp.onTick(102n * P);
    assert.deepStrictEqual(a, { kind: "UpdateTakeProfit", trigger: 100_980_000n });
    assert.strictEqual(tp.state, "Armed");

    const b = tp.onTick(120n * P);
    assert.deepStrictEqual(b, { kind: "UpdateTakeProfit", trigger: 118_800_000n });
    assert.ok(!tp.crossed(119n * P), "still above the 118.8 trail");
    assert.ok(tp.crossed(118n * P), "retrace through the trail fires");
  });

  it("ttp_never_drops_below_lock", () => {
    const tp = new TrailingTakeProfit("long", 100n * P, 200, 500, 50, 10n);
    tp.onTick(102n * P); // 102*0.95 = 96.9, clamped up to the 0.5% lock
    assert.strictEqual(tp.trigger, 100_500_000n);
  });

  it("ttp_wick_guard_blocks_a_single_spike", () => {
    const tp = new TrailingTakeProfit("long", 100n * P, 200, 100, 0, 10n).withConfirm(3);
    tp.onTick(102n * P); // arm
    const before = tp.trigger;
    tp.onTick(200n * P); // spike, 1 of 3
    tp.onTick(100n * P); // retrace resets the counter
    tp.onTick(150n * P); // 1 of 3 again
    assert.strictEqual(tp.trigger, before, "a wick must not move the take-profit");
  });

  it("ttp_short_mirrors", () => {
    const tp = new TrailingTakeProfit("short", 100n * P, 200, 100, 50, 10n);
    assert.strictEqual(tp.onTick(99n * P), null);
    tp.onTick(98n * P); // arms; min(98*1.01, 99.5)
    assert.strictEqual(tp.trigger, 98_980_000n);
    assert.ok(tp.crossed(99n * P));
  });

  it("ttp_tick_and_check_latches_hit", () => {
    const tp = new TrailingTakeProfit("long", 100n * P, 200, 100, 0, 10n);
    tp.onTick(110n * P);
    const [, hit] = tp.tickAndCheck(100n * P);
    assert.ok(hit);
    assert.strictEqual(tp.state, "Hit");
    assert.strictEqual(tp.onTick(200n * P), null, "a hit TP stops emitting");
  });

  it("ttp_rejects_bad_config", () => {
    assert.throws(() => new TrailingTakeProfit("long", 100n * P, 0, 100, 0, 10n));
    assert.throws(() => new TrailingTakeProfit("long", 100n * P, 200, 0, 0, 10n));
    assert.throws(() => new TrailingTakeProfit("long", 100n * P, 100, 100, 200, 10n));
    assert.throws(() => new TrailingTakeProfit("long", 100n * P, 200, 100, 0, 0n));
    assert.throws(() => new TrailingTakeProfit("long", 0n, 200, 100, 0, 10n));
  });
});

// ---------------- iceberg ----------------

describe("iceberg", () => {
  it("iceberg_places_display_and_tops_up_partial_fill", () => {
    const ice = new Iceberg("long", 100n * P, 1000n, 100n, true, 50);
    const a = ice.plan();
    assert.deepStrictEqual(a, [
      { kind: "PlaceLimit", price: 100n * P, sizeUsd: 100n, postOnly: true, reduceOnly: false },
    ]);
    assert.strictEqual(ice.resting, 100n);

    // 40 of the visible 100 fills: we top up exactly 40 to stay at 100 visible
    const b = ice.onFill(40n);
    assert.deepStrictEqual(b, [
      { kind: "PlaceLimit", price: 100n * P, sizeUsd: 40n, postOnly: true, reduceOnly: false },
    ]);
    assert.strictEqual(ice.resting, 100n);
    assert.strictEqual(ice.filled, 40n);
    assert.strictEqual(ice.placed, 140n);
    assert.strictEqual(ice.placed - ice.filled, ice.resting);
  });

  it("iceberg_never_exceeds_total_and_finishes_exactly", () => {
    const ice = new Iceberg("long", 100n * P, 250n, 100n, false, 50);
    ice.plan();
    let guard = 0;
    while (!ice.done() && guard < 20) {
      const resting = ice.resting;
      ice.onFill(resting);
      guard += 1;
    }
    assert.ok(ice.done());
    assert.strictEqual(ice.filled, 250n);
    assert.strictEqual(ice.placed, 250n, "never over-places past the total");
    assert.strictEqual(ice.remaining(), 0n);
  });

  it("iceberg_clamps_an_oversized_fill", () => {
    const ice = new Iceberg("short", 100n * P, 1000n, 100n, false, 50);
    ice.plan();
    ice.onFill(500n); // only 100 was live
    assert.strictEqual(ice.filled, 100n);
    assert.strictEqual(ice.resting, 100n);
  });

  it("iceberg_sell_side_is_reduce_only", () => {
    const ice = new Iceberg("short", 100n * P, 1000n, 100n, false, 50);
    const a = ice.plan();
    assert.strictEqual(a.length, 1);
    assert.strictEqual(a[0].kind, "PlaceLimit");
    if (a[0].kind === "PlaceLimit") {
      assert.strictEqual(a[0].reduceOnly, true);
    }
  });

  it("iceberg_cancels_on_price_drift_and_rolls_back", () => {
    const ice = new Iceberg("long", 100n * P, 1000n, 100n, true, 50);
    ice.plan();
    assert.deepStrictEqual(ice.onTick(100n * P), []);
    assert.deepStrictEqual(ice.onTick(101n * P), [{ kind: "CancelAll" }]); // 100 bps drift > 50
    assert.strictEqual(ice.resting, 0n);
    assert.strictEqual(ice.placed, 0n);
    assert.deepStrictEqual(ice.onTick(101n * P), [], "already flat, no repeat cancel");
  });

  it("iceberg_rejects_bad_config", () => {
    assert.throws(() => new Iceberg("long", 0n, 1000n, 100n, false, 50));
    assert.throws(() => new Iceberg("long", 100n * P, 0n, 100n, false, 50));
    assert.throws(() => new Iceberg("long", 100n * P, 100n, 200n, false, 50));
  });
});

// ---------------- chase ----------------

describe("chase", () => {
  it("chase_places_then_requotes_only_past_step", () => {
    const c = new Chase("long", 100n, 10, 5, 100, true, 1_000n);
    const a = c.onBook(99n * P, 100n * P, 0n);
    assert.deepStrictEqual(a, [
      { kind: "PlaceLimit", price: 99_900_000n, sizeUsd: 100n, postOnly: true, reduceOnly: false },
    ]);
    // 2 bps improvement is below the 5 bps step
    assert.deepStrictEqual(c.onBook(99n * P, 100_020_000n, 0n), []);
    // 10 bps improvement re-quotes
    const b = c.onBook(99n * P, 100_100_000n, 0n);
    assert.strictEqual(b.length, 2);
    assert.deepStrictEqual(b[0], { kind: "CancelOrder", id: 0n });
    assert.strictEqual(b[1].kind, "PlaceLimit");
    if (b[1].kind === "PlaceLimit") {
      assert.strictEqual(b[1].price, 99_999_900n);
    }
  });

  it("chase_respects_max_chase_bound", () => {
    const c = new Chase("long", 100n, 0, 1, 50, false, 1_000n);
    c.onBook(99n * P, 100n * P, 0n); // reference 100
    assert.strictEqual(c.onBook(99n * P, 100_400_000n, 0n).length, 2); // +40 bps, allowed
    assert.deepStrictEqual(c.onBook(99n * P, 101n * P, 0n), []); // +100 bps, refused
  });

  it("chase_expires_and_stops_quoting", () => {
    const c = new Chase("long", 100n, 10, 5, 100, false, 100n);
    c.onBook(99n * P, 100n * P, 0n);
    assert.deepStrictEqual(c.onTime(99n), []);
    assert.deepStrictEqual(c.onTime(100n), [{ kind: "CancelAll" }]);
    assert.ok(c.expired);
    assert.deepStrictEqual(c.onBook(99n * P, 100n * P, 101n), []);
  });

  it("chase_short_chases_down", () => {
    const c = new Chase("short", 100n, 10, 5, 100, false, 1_000n);
    const a = c.onBook(100n * P, 101n * P, 0n);
    assert.deepStrictEqual(a, [
      { kind: "PlaceLimit", price: 100_100_000n, sizeUsd: 100n, postOnly: false, reduceOnly: false },
    ]);
    const b = c.onBook(99n * P, 100n * P, 0n);
    assert.strictEqual(b.length, 2, "a lower bid is an improvement for a seller");
  });

  it("chase_rejects_bad_config", () => {
    assert.throws(() => new Chase("long", 0n, 10, 5, 100, false, 1n));
    assert.throws(() => new Chase("long", 100n, 10_000, 5, 100, false, 1n));
    assert.throws(() => new Chase("long", 100n, 10, 0, 100, false, 1n));
    assert.throws(() => new Chase("long", 100n, 10, 5, 10_000, false, 1n));
  });
});

// ---------------- auto-leverage ----------------

describe("auto-leverage", () => {
  it("leverage_trims_to_target", () => {
    const al = new AutoLeverage(20_000, 50_000, 100); // 2x target, 5x cap, 1% band
    assert.deepStrictEqual(al.plan(300n, 100n), {
      kind: "WithdrawToTargetLeverage",
      targetBps: 20_000,
    });
    assert.strictEqual(al.plan(201n, 100n), null, "within the band");
    assert.strictEqual(al.requiredCollateral(300n), 150n);
  });

  it("leverage_blocks_over_max", () => {
    const al = new AutoLeverage(20_000, 50_000, 100);
    assert.throws(() => al.plan(600n, 100n), (e: unknown) => e instanceof LeverageError && e.code === "OverMax");
    assert.throws(() => al.plan(100n, 0n), (e: unknown) => e instanceof LeverageError && e.code === "NoCollateral");
    assert.strictEqual(al.plan(0n, 100n), null, "flat position needs nothing");
  });

  it("leverage_rejects_bad_config", () => {
    assert.throws(() => new AutoLeverage(0, 50_000, 100));
    assert.throws(() => new AutoLeverage(60_000, 50_000, 100));
    assert.throws(() => new AutoLeverage(20_000, 50_000, 10_000));
  });
});

// ---------------- oracle spikes + reduce-only across all engines ----------------

describe("spikes and reduce-only", () => {
  it("spike_never_triggers_a_reduce_from_a_trailing_engine", () => {
    // A spike can ratchet a stop, but must not itself produce a close.
    const ts = new TrailingStop("long", 100n * P, 500, 0, null).withConfirm(3);
    const tp = new TrailingTakeProfit("long", 100n * P, 200, 100, 0, 10n).withConfirm(3);
    for (const p of [100, 1_000, 100, 1_000, 100]) {
      const a = ts.onTick(BigInt(p) * P);
      const b = tp.onTick(BigInt(p) * P);
      assert.ok(a === null || a.kind !== ("ReduceMarket" as Action["kind"]));
      assert.ok(b === null || b.kind !== ("ReduceMarket" as Action["kind"]));
    }
  });

  it("zero_price_is_ignored_everywhere", () => {
    const ts = new TrailingStop("long", 100n * P, 500, 0, null);
    const tp = new TrailingTakeProfit("long", 100n * P, 200, 100, 0, 10n);
    const ice = new Iceberg("long", 100n * P, 1000n, 100n, false, 50);
    ice.plan();
    assert.strictEqual(ts.onTick(0n), null);
    assert.strictEqual(tp.onTick(0n), null);
    assert.deepStrictEqual(ice.onTick(0n), []);
  });
});
