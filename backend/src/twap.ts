/**
 * TWAP.
 *
 * Native TWAP is the Flicker program (`PlaceTWAPOrder` / `ExecuteTWAPOrder` /
 * `CancelTWAPOrder`), so this engine is only a *decision* layer: it owns the
 * slice schedule and can either emit per-slice market actions (the fallback) or
 * a single `PlaceTwap` intent that the adapter hands to Flicker.
 * Ported from strategy_engine/src/twap.rs.
 */

import { Action } from "./types.js";

export class Twap {
  total: bigint;
  slices: number;
  interval: bigint;
  start: bigint;
  done = 0;
  executed = 0n;
  entry: boolean;
  /** Max slices one `onTime` call may emit. Default = all, matching the
   * original catch-up behaviour. Set it to 1 for entries: catching up a
   * stalled entry dumps the remaining size at once, which is what TWAP exists
   * to avoid (audit A05). */
  maxCatchup: number;

  constructor(total: bigint, slices: number, interval: bigint, start: bigint, entry: boolean) {
    if (slices === 0 || interval <= 0n || total < BigInt(slices)) {
      throw new Error("bad twap params");
    }
    this.total = total;
    this.slices = Math.trunc(slices);
    this.interval = interval;
    this.start = start;
    this.entry = entry;
    this.maxCatchup = this.slices;
  }

  /** Hand the whole schedule to Phoenix instead of stepping it ourselves. */
  asNative(): Action {
    return {
      kind: "PlaceTwap",
      totalUsd: this.total,
      slices: this.slices,
      interval: this.interval,
      reduceOnly: !this.entry,
    };
  }

  onTime(now: bigint): Action[] {
    const out: Action[] = [];
    while (
      this.done < this.slices &&
      out.length < this.maxCatchup &&
      now >= this.start + this.interval * BigInt(this.done)
    ) {
      const size =
        this.done + 1 === this.slices ? this.total - this.executed : this.total / BigInt(this.slices);
      this.executed += size;
      this.done += 1;
      out.push(
        this.entry ? { kind: "IncreaseMarket", sizeUsd: size } : { kind: "ReduceMarket", sizeUsd: size },
      );
    }
    return out;
  }

  finished(): boolean {
    return this.done === this.slices;
  }
}
