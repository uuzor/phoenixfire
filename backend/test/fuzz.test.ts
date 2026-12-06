/**
 * Deterministic fuzz: monotonic ratchets, exact TWAP accounting.
 * Ported from strategy_engine/tests/fuzz.rs (1 test). The LCG matches the
 * Rust wrapping arithmetic bit for bit (u64 wrap, then >> 33).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Ladder, TrailingStop, Twap, type Action } from "../src/index.js";

const U64_MASK = (1n << 64n) - 1n;

class Lcg {
  private s: bigint;
  constructor(seed: bigint) {
    this.s = seed;
  }
  next(): bigint {
    this.s = (this.s * 6364136223846793005n + 1442695040888963407n) & U64_MASK;
    return this.s >> 33n;
  }
}

describe("fuzz", () => {
  it("fuzz_invariants", () => {
    const r = new Lcg(42n);
    for (let iter = 0; iter < 2000; iter++) {
      const side = r.next() % 2n === 0n ? ("long" as const) : ("short" as const);
      const entry = 1_000_000n + (r.next() % 500_000_000n);
      const trail = Number(1n + (r.next() % 5000n));
      const ts = new TrailingStop(side, entry, trail, Number(r.next() % 50n), null);
      const lad = new Ladder(side, 1_000_000n, [
        [entry + entry / 10n, 3000],
        [entry + entry / 5n, 3000],
      ]);
      let prev = ts.trigger;
      let p = entry;
      for (let i = 0; i < 200; i++) {
        const step = (r.next() % (entry / 5n)) - entry / 10n;
        p = p + step >= 1n ? p + step : 1n;
        ts.onTick(p);
        lad.onTick(p);
        if (side === "long") assert.ok(ts.trigger >= prev);
        else assert.ok(ts.trigger <= prev);
        prev = ts.trigger;
        assert.ok(lad.closed <= 1_000_000n);
      }
    }
    for (let iter = 0; iter < 2000; iter++) {
      const slices = Number(1n + (r.next() % 50n));
      const total = BigInt(slices) + (r.next() % 10_000_000n);
      const t = new Twap(total, slices, 1n + (r.next() % 100n), 0n, false);
      let sum = 0n;
      for (let now = 0n; now < 10_000n; now += 7n) {
        for (const a of t.onTime(now)) {
          if (a.kind === "ReduceMarket") sum += a.sizeUsd;
        }
      }
      assert.strictEqual(sum, total);
    }
  });
});
