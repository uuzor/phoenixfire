/**
 * Audit regressions for the strategy engines.
 *
 * Each test pins a defect that the shipped suite does not exercise. The comment
 * records what the code did before the fix, so the test is evidence of a real
 * bug rather than a restatement of current behaviour.
 * Ported from strategy_engine/tests/audit.rs (11 tests).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  Bracket,
  Ladder,
  TrailingStop,
  Twap,
  type Action,
} from "../src/index.js";
import { U64_MAX } from "../src/types.js";

const P = 1_000_000n;

describe("audit", () => {
  it("a01_bracket_rejects_out_of_range_tp", () => {
    // BEFORE: Bracket::new(Short, _, 20_000, _, _) panicked with
    //         "attempt to subtract with overflow" because tp_bps was never
    //         validated and BPS - tp_bps underflowed.
    assert.throws(() => new Bracket("short", 100n * P, 20_000, 500, 500n));
    assert.throws(() => new Bracket("long", 100n * P, 20_000, 500, 500n));
    assert.throws(() => new Bracket("long", 100n * P, 0, 500, 500n));
    assert.throws(() => new Bracket("long", 100n * P, 1000, 500, 0n));
    assert.ok(new Bracket("long", 100n * P, 1000, 500, 500n));
  });

  it("a02_short_trigger_never_falls_below_entry_at_extremes", () => {
    // BEFORE: TrailingStop::new(Short, u64::MAX, 5000) gave a trigger at half
    //         the entry, because mul_bps cast an out-of-range u128 with `as u64`
    //         and wrapped. A short's stop must sit ABOVE entry; at half of it,
    //         `crossed` is true on every tick, so it fires immediately.
    const ts = new TrailingStop("short", U64_MAX, 5000, 0, null);
    assert.strictEqual(ts.trigger, U64_MAX, "saturating multiply must not wrap");

    // and the normal case is unchanged
    const ok = new TrailingStop("short", 100n * P, 500, 0, null);
    assert.strictEqual(ok.trigger, 105n * P);
  });

  it("a03_single_wick_does_not_destroy_a_short_stop", () => {
    // BEFORE (confirm = 1, still the default): a one-tick spike to 20 ratcheted
    // the trigger to 21, and the next tick at 100 crossed it (100 >= 21). A 5%
    // trailing stop became an instant exit on recovery.
    const naive = new TrailingStop("short", 100n * P, 500, 0, null);
    for (const p of [100, 100, 20, 100, 95]) {
      naive.onTick(BigInt(p) * P);
    }
    assert.strictEqual(naive.trigger, 21n * P, "documenting the vulnerable default");
    assert.ok(naive.crossed(95n * P), "a wick is enough to fire the stop");

    const guarded = new TrailingStop("short", 100n * P, 500, 0, null).withConfirm(3);
    for (const p of [100, 100, 20, 100, 95]) {
      guarded.onTick(BigInt(p) * P);
    }
    assert.strictEqual(guarded.trigger, 105n * P, "the wick must not move the stop");
    assert.ok(!guarded.crossed(95n * P));
  });

  it("a04_single_wick_does_not_destroy_a_long_stop", () => {
    const naive = new TrailingStop("long", 100n * P, 500, 0, null);
    for (const p of [100, 100, 200, 100, 95]) {
      naive.onTick(BigInt(p) * P);
    }
    assert.strictEqual(naive.trigger, 190n * P);
    assert.ok(naive.crossed(100n * P));

    const guarded = new TrailingStop("long", 100n * P, 500, 0, null).withConfirm(3);
    for (const p of [100, 100, 200, 100, 95]) {
      guarded.onTick(BigInt(p) * P);
    }
    assert.strictEqual(guarded.trigger, 95n * P, "the wick must not ratchet the stop to 190");
    assert.ok(guarded.trigger < 190n * P, "ratcheting to 190 is the defect");
  });

  it("a05_entry_twap_catch_up_is_bounded", () => {
    // BEFORE: a stalled entry fired every missed slice in one call, which is the
    // opposite of what a TWAP is for and would blow a per-transaction budget.
    const greedy = new Twap(900n, 3, 10n, 0n, true);
    assert.strictEqual(greedy.onTime(25n).length, 3, "documenting the default");

    const bounded = new Twap(900n, 3, 10n, 0n, true);
    bounded.maxCatchup = 1;
    let total = 0n;
    let calls = 0;
    for (let now = 25n; now < 40n; now++) {
      const acts = bounded.onTime(now);
      assert.ok(acts.length <= 1, "at most one slice per call");
      for (const a of acts) {
        calls += 1;
        if (a.kind === "IncreaseMarket") total += a.sizeUsd;
      }
    }
    assert.strictEqual(total, 900n, "still executes the full size, just paced");
    assert.strictEqual(calls, 3);
  });

  it("a06_zero_price_moves_nothing", () => {
    // BEFORE: on_tick(0) on a short set extreme = 0, cand = 0, and the trigger
    // collapsed to 0. crossed() is then true forever. Engines apply no gate
    // internally, so a caller that forgets `gate` is fully exposed.
    const ts = new TrailingStop("short", 100n * P, 500, 0, null);
    assert.strictEqual(ts.onTick(0n), null);
    assert.strictEqual(ts.trigger, 105n * P);

    const lad = new Ladder("short", 1000n, [[90n * P, 5000]]);
    assert.deepStrictEqual(lad.onTick(0n), []);
    assert.strictEqual(lad.closed, 0n);

    const br = new Bracket("long", 100n * P, 1000, 500, 500n);
    assert.deepStrictEqual(br.onTick(0n), []);
    assert.strictEqual(br.state, "Open");
  });

  it("a07_ladder_gap_fills_each_level_once", () => {
    const l = new Ladder("long", 1000n, [
      [110n * P, 5000],
      [120n * P, 5000],
    ]);
    const a = l.onTick(200n * P);
    assert.strictEqual(a.length, 2, "a gap through both levels fires both");
    assert.strictEqual(l.closed, 1000n);
    assert.deepStrictEqual(l.onTick(300n * P), [], "never re-fires");
    assert.strictEqual(l.closed, 1000n, "never over-closes");
  });

  it("a08_bracket_resolves_exactly_once", () => {
    const b = new Bracket("long", 100n * P, 1000, 500, 500n);
    const tp = b.onTick(111n * P);
    assert.strictEqual(tp.length, 2);
    assert.strictEqual(b.state, "TpHit");
    assert.deepStrictEqual(b.onTick(50n * P), [], "OCO: the SL cannot fire after the TP");
  });

  it("a09_min_step_above_100pct_is_rejected", () => {
    // BEFORE: accepted, then silently never updated the stop.
    assert.throws(() => new TrailingStop("long", 100n * P, 500, 20_000, null));
    assert.ok(new TrailingStop("long", 100n * P, 500, 10_000, null));
  });

  it("a10_twap_params_validated", () => {
    assert.throws(() => new Twap(1n, 5, 10n, 0n, false)); // total < slices
    assert.throws(() => new Twap(100n, 0, 10n, 0n, false)); // zero slices
    assert.throws(() => new Twap(100n, 2, 0n, 0n, false)); // zero interval
    assert.ok(new Twap(100n, 2, 10n, 0n, false));
  });

  it("a11_reduce_only_engines_never_emit_increase", () => {
    // The contract that lets these run under a reduce-only policy: only an
    // explicit entry TWAP may ever ask for open authority.
    const ts = new TrailingStop("long", 100n * P, 500, 0, null);
    const lad = new Ladder("long", 1000n, [
      [110n * P, 3000],
      [130n * P, 3000],
    ]);
    const br = new Bracket("long", 100n * P, 2000, 500, 500n);
    const twapExit = new Twap(900n, 3, 10n, 0n, false);
    for (const p of [100, 50, 200, 5, 150, 300, 10]) {
      const acts: Action[] = [
        ts.onTick(BigInt(p) * P),
        ...lad.onTick(BigInt(p) * P),
        ...br.onTick(BigInt(p) * P),
        ...twapExit.onTime(BigInt(p)),
      ].filter((a): a is Action => a !== null);
      assert.ok(
        acts.every((a) => a.kind !== "IncreaseMarket"),
        `increase emitted by a reduce-only engine at price ${p}: ${JSON.stringify(acts, (_, v) => (typeof v === "bigint" ? v.toString() : v))}`,
      );
    }
  });
});
