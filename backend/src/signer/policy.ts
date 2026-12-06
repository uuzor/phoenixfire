/**
 * Signer policy: the boundary that refuses unsafe intents. Pure functions —
 * no RPC, no signing. Mirrors signer/phoenix_signer.py::Policy plus the
 * per-intent guards. All money math stays integer (micro-USD, bps).
 */

export interface PolicyConfig {
  allowed: Set<string>;
  maxSlippageBps: number;
  exitMaxSlippageBps: number;
  exitLadderBps: number[];
  minDistanceBps: number;
  maxIntentsPerMin: number;
}

export const DEFAULT_POLICY: PolicyConfig = {
  allowed: new Set(["place_stop", "cancel_stop", "ratchet_stop", "reduce", "place_tp"]),
  maxSlippageBps: 50,
  exitMaxSlippageBps: 300,
  exitLadderBps: [50, 100, 200, 300],
  minDistanceBps: 10,
  maxIntentsPerMin: 30,
};

/** Sliding-window rate limiter. */
export class RateLimiter {
  private recent: number[] = [];
  constructor(private readonly maxPerMin: number) {}
  take(nowMs = Date.now()): boolean {
    while (this.recent.length > 0 && nowMs - this.recent[0] > 60_000) {
      this.recent.shift();
    }
    if (this.recent.length >= this.maxPerMin) return false;
    this.recent.push(nowMs);
    return true;
  }
}

export type Side = "long" | "short";

/** Distance in bps between mark and trigger. */
export function distanceBps(markU: bigint, triggerU: bigint): bigint {
  const diff = markU > triggerU ? markU - triggerU : triggerU - markU;
  if (markU === 0n) return 0n;
  return (diff * 10_000n) / markU;
}

export interface StopCheck {
  side: Side;
  triggerU: bigint;
  markU: bigint;
  exposureLots: bigint;
  condExists: boolean;
  minDistanceBps: number;
}

export function checkPlaceStop(c: StopCheck): string | null {
  if (c.exposureLots <= 0n) return `no ${c.side} position to protect`;
  if (!c.condExists) return "conditional-orders account not initialised";
  if (c.side === "long" && c.triggerU >= c.markU) return "long stop must sit below the mark";
  if (c.side === "short" && c.triggerU <= c.markU) return "short stop must sit above the mark";
  if (distanceBps(c.markU, c.triggerU) < BigInt(c.minDistanceBps)) return "stop too close to the mark";
  return null;
}

export interface TpCheck extends StopCheck {}

export function checkPlaceTp(c: TpCheck): string | null {
  if (c.exposureLots <= 0n) return `no ${c.side} position`;
  if (!c.condExists) return "conditional-orders account not initialised";
  if (c.side === "long" && c.triggerU <= c.markU) return "long take-profit must sit above the mark";
  if (c.side === "short" && c.triggerU >= c.markU) return "short take-profit must sit below the mark";
  return null;
}

export function checkRatchet(args: {
  side: Side;
  liveStop: bigint | null;
  triggerU: bigint;
  markU: bigint;
}): string | null {
  if (args.liveStop === null) return "ratchet with no live stop";
  if (args.side === "long" && args.triggerU <= args.liveStop) return "ratchet must improve the stop";
  if (args.side === "short" && args.triggerU >= args.liveStop) return "ratchet must improve the stop";
  if (args.side === "long" && args.triggerU >= args.markU) return "stop must sit below the mark";
  if (args.side === "short" && args.triggerU <= args.markU) return "short stop must sit above the mark";
  return null;
}

export function checkReduce(args: {
  sizeLots: bigint;
  exposureLots: bigint;
  markUsd: number;
  refUsd: number | null;
  exitMaxSlippageBps: number;
  reduceOnlyOptOut: boolean;
}): string | null {
  if (args.reduceOnlyOptOut) return "reduce intent must not opt out of reduce_only";
  if (args.sizeLots <= 0n) return "size must be positive";
  if (args.sizeLots > args.exposureLots)
    return `size ${args.sizeLots} exceeds position ${args.exposureLots}`;
  if (args.refUsd !== null && args.refUsd > 0) {
    const driftBps = (Math.abs(args.markUsd - args.refUsd) / args.refUsd) * 10_000;
    if (driftBps > args.exitMaxSlippageBps)
      return `mark drifted ${driftBps.toFixed(0)}bps from reference`;
  }
  return null;
}

/** Runged worst-price caps for an exit ladder, outermost first. */
export function ladderCaps(markUsd: number, side: Side, ladderBps: number[]): number[] {
  return ladderBps.map((bps) =>
    side === "long" ? markUsd * (1 - bps / 10_000) : markUsd * (1 + bps / 10_000),
  );
}

export function ladderSet(policy: PolicyConfig): number[] {
  const rungs = new Set([policy.maxSlippageBps, ...policy.exitLadderBps]);
  return [...rungs].filter((b) => b > 0 && b <= policy.exitMaxSlippageBps).sort((a, b) => a - b);
}
