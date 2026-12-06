/**
 * Engine behavior tests. Ported from strategy_engine/tests/engines.rs
 * (14 tests).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  Bracket,
  BracketState,
  Ladder,
  TrailingStop,
  Twap,
  gate,
  type Action,
} from "../src/index.js";
import { U64_MAX } from "../src/types.js";

const P = 1_000_000n;

const path = (pts: number[]): bigint[] => pts.map((x) => BigInt(x) * P);

describe("engines", () => {
  it("gate_rules", () => {
    const t = { price: 100n * P, confBps: 10, ts: 1000n };
    assert.strictEqual(gate(t, 1010n, 30n, 50), null);
    assert.strictEqual(gate(t, 1100n, 30n, 50), "Stale");
    assert.strictEqual(gate({ ...t, confBps: 250 }, 1010n, 30n, 50), "WideConfidence");
    assert.strictEqual(gate(t, 900n, 30n, 50), "Future");
    assert.strictEqual(gate({ ...t, price: 0n }, 1010n, 30n, 50), "ZeroPrice");
  });

  it("trail_long_ratchets_up_only_and_fires_on_retrace", () => {
    const ts = new TrailingStop("long", 100n * P, 500, 0, null); // 5%
    assert.strictEqual(ts.trigger, 95n * P);
    let last = ts.trigger;
    let fired: number | null = null;
    for (const [i, p] of path([102, 110, 108, 120, 115, 113, 112]).entries()) {
      const a = ts.onTick(p);
      if (a && a.kind === "UpdateTrigger") {
        assert.ok(a.trigger > last);
        last = a.trigger;
      }
      assert.ok(ts.trigger >= last);
      if (ts.crossed(p)) {
        fired = i;
        break;
      }
    }
    assert.strictEqual(ts.trigger, 114n * P); // 120 * 0.95
    assert.strictEqual(fired, 5); // 113 <= 114
  });

  it("trail_short_ratchets_down_only", () => {
    const ts = new TrailingStop("short", 100n * P, 500, 0, null);
    assert.strictEqual(ts.trigger, 105n * P);
    for (const p of path([98, 90, 95, 99])) {
      const before = ts.trigger;
      ts.onTick(p);
      assert.ok(ts.trigger <= before);
    }
    assert.strictEqual(ts.trigger, 94_500_000n); // 90 * 1.05
    assert.ok(ts.crossed(95n * P));
  });

  it("trail_never_loosens_on_adverse_ticks", () => {
    const ts = new TrailingStop("long", 100n * P, 300, 0, null);
    ts.onTick(110n * P);
    const t = ts.trigger;
    for (const p of path([109, 105, 101, 99, 50])) {
      assert.strictEqual(ts.onTick(p), null);
      assert.strictEqual(ts.trigger, t);
    }
  });

  it("trail_activation_and_min_step", () => {
    const ts = new TrailingStop("long", 100n * P, 500, 0, 110n * P);
    assert.ok(ts.onTick(105n * P) === null && ts.trigger === 95n * P); // not active yet
    assert.notStrictEqual(ts.onTick(112n * P), null);
    const st = new TrailingStop("long", 100n * P, 500, 100, null); // min step 1%
    assert.strictEqual(st.onTick(100_100_000n), null); // tiny move: no update spam
    assert.notStrictEqual(st.onTick(104n * P), null);
  });

  it("trail_bounds_rejected", () => {
    assert.throws(() => new TrailingStop("long", 100n * P, 0, 0, null));
    assert.throws(() => new TrailingStop("long", 100n * P, 5001, 0, null));
  });

  it("trail_extreme_values_no_overflow", () => {
    const ts = new TrailingStop("long", U64_MAX / 2n, 5000, 0, null);
    ts.onTick(U64_MAX);
    assert.ok(ts.trigger > 0n);
  });

  it("twap_sums_exactly_with_remainder", () => {
    const t = new Twap(1_000_003n, 4, 60n, 0n, false);
    let sum = 0n;
    let n = 0;
    for (let now = 0n; now <= 300n; now += 30n) {
      for (const a of t.onTime(now)) {
        if (a.kind === "ReduceMarket") {
          sum += a.sizeUsd;
          n += 1;
        }
      }
    }
    assert.strictEqual(sum, 1_000_003n);
    assert.strictEqual(n, 4);
    assert.ok(t.finished());
    assert.deepStrictEqual(t.onTime(10_000n), []); // never over-executes
  });

  it("twap_catches_up_after_downtime_and_entry_flag", () => {
    const t = new Twap(900n, 3, 10n, 0n, true);
    const a = t.onTime(25n); // missed two intervals: fires 3 (t=0,10,20)
    assert.strictEqual(a.length, 3);
    assert.ok(a.every((x) => x.kind === "IncreaseMarket"));
    assert.throws(() => new Twap(1n, 5, 10n, 0n, false));
  });

  it("ladder_each_level_once_never_exceeds_position", () => {
    const l = new Ladder("long", 1000n, [
      [110n * P, 3000],
      [120n * P, 3000],
      [130n * P, 4000],
    ]);
    assert.deepStrictEqual(l.onTick(105n * P), []);
    assert.deepStrictEqual(l.onTick(111n * P), [{ kind: "ReduceMarket", sizeUsd: 300n }]);
    assert.deepStrictEqual(l.onTick(111n * P), []); // no double fire
    const gap = l.onTick(135n * P); // gap through two levels
    assert.strictEqual(gap.length, 2);
    assert.strictEqual(l.closed, 1000n);
    assert.throws(() => new Ladder("long", 1000n, [[1n, 6000], [2n, 6000]]));
  });

  it("ladder_short", () => {
    const l = new Ladder("short", 1000n, [[90n * P, 5000]]);
    assert.deepStrictEqual(l.onTick(95n * P), []);
    assert.strictEqual(l.onTick(89n * P).length, 1);
  });

  it("bracket_tp_cancels_sl", () => {
    const b = new Bracket("long", 100n * P, 1000, 500, 500n);
    b.onTick(105n * P);
    const a = b.onTick(111n * P);
    assert.deepStrictEqual(a, [
      { kind: "ReduceMarket", sizeUsd: 500n },
      { kind: "CancelTrigger", id: 1 },
    ]);
    assert.deepStrictEqual(b.onTick(50n * P), []); // OCO: nothing after resolution
  });

  it("bracket_trailing_sl_fires_and_cancels_tp", () => {
    const b = new Bracket("long", 100n * P, 5000, 500, 500n);
    b.onTick(108n * P);
    const a = b.onTick(100n * P); // trigger now 102.6
    assert.deepStrictEqual(a, [
      { kind: "ReduceMarket", sizeUsd: 500n },
      { kind: "CancelTrigger", id: 0 },
    ]);
    assert.strictEqual(b.state, "SlHit" satisfies BracketState);
  });

  it("no_engine_but_twap_entry_emits_increase", () => {
    // reduce-only guarantee: trail/ladder/bracket must never emit IncreaseMarket on any path
    const prices = path([100, 130, 70, 200, 1, 150]);
    const ts = new TrailingStop("long", 100n * P, 500, 0, null);
    const l = new Ladder("long", 1000n, [[110n * P, 5000]]);
    const b = new Bracket("long", 100n * P, 2000, 500, 500n);
    for (const p of prices) {
      const head = ts.onTick(p);
      const all: Action[] = [
        ...(head === null ? [] : [head]),
        ...l.onTick(p),
        ...b.onTick(p),
      ];
      assert.ok(all.every((a) => a.kind !== "IncreaseMarket"));
    }
  });
});
