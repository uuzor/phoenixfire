/** Offline checks of the watchdog's pure evaluation functions (no network).
 * Mirrors the checks the Python predecessor ran as --self-test. */
import test from "node:test";
import assert from "node:assert/strict";
import { checkHealth, checkLegs, checkPermission, checkServiceLog } from "../src/ops/watchdog.js";

const future = (days: number): string => String(Math.floor(Date.now() / 1000) + days * 86400);

function healthyStatus() {
  return {
    ok: true,
    permission: { bits: "8196", expiresAt: future(30), actionsLeft: "500" },
    liveStops: { SOL: "59500000" },
    tpLive: { SOL: "65000000" },
    onchainLegs: [
      { index: 1, assetId: 0, kind: "stop", side: "long", direction: "less", triggerUsd: 59.5 },
      { index: 2, assetId: 0, kind: "take-profit", side: "long", direction: "greater", triggerUsd: 65.0 },
    ],
    recent: [{ allowed: true, reason: "ok", ts: 1 }],
    alerts: [],
  };
}

test("healthy payload raises nothing", () => {
  const a: string[] = [];
  const i: string[] = [];
  checkPermission(healthyStatus(), 25, 48, a, i);
  checkLegs(healthyStatus(), a, i);
  checkServiceLog(healthyStatus(), a);
  assert.deepEqual(a, []);
});

test("low actions + near expiry alert", () => {
  const a: string[] = [];
  const i: string[] = [];
  checkPermission(
    { permission: { bits: "8196", expiresAt: String(Math.floor(Date.now() / 1000) + 3600), actionsLeft: "3" } },
    25,
    48,
    a,
    i,
  );
  assert.ok(a.some((x) => x.includes("budget low")), JSON.stringify(a));
  assert.ok(a.some((x) => x.includes("expires in")), JSON.stringify(a));
});

test("missing tracked stop + untracked leg alert", () => {
  const a: string[] = [];
  const i: string[] = [];
  checkLegs(
    {
      liveStops: { SOL: "59500000", ETH: "1400000000" },
      tpLive: {},
      onchainLegs: [{ index: 1, assetId: 1, kind: "stop", side: "long", direction: "less", triggerUsd: 1300.0 }],
    },
    a,
    i,
  );
  assert.ok(a.some((x) => x.includes("no on-chain leg")), JSON.stringify(a));
  assert.ok(a.some((x) => x.includes("untracked on-chain stop")), JSON.stringify(a));
});

test("stale trigger alert", () => {
  const a: string[] = [];
  const i: string[] = [];
  checkLegs(
    {
      liveStops: { SOL: "59500000" },
      tpLive: {},
      onchainLegs: [{ index: 1, assetId: 0, kind: "stop", side: "long", direction: "less", triggerUsd: 50.0 }],
    },
    a,
    i,
  );
  assert.ok(a.some((x) => x.includes("stale")), JSON.stringify(a));
});

test("chain failures surface, policy denies stay quiet", () => {
  const a: string[] = [];
  checkServiceLog(
    {
      recent: [
        { allowed: false, reason: "long stop must sit below the mark", ts: 1 },
        { allowed: false, reason: "chain rejected: Simulation failed", ts: 2 },
      ],
      alerts: [{ kind: "alert", msg: "exit not filled", ctx: {}, ts: 3 }],
    },
    a,
  );
  assert.ok(a.some((x) => x.includes("recent chain failure")), JSON.stringify(a));
  assert.ok(a.some((x) => x.includes("service alert")), JSON.stringify(a));
  assert.ok(!a.some((x) => x.includes("below the mark")), JSON.stringify(a));
});

test("low balance alert", () => {
  const a: string[] = [];
  const i: string[] = [];
  checkHealth({ ok: true, sessionLamports: "1000", fork: false }, 50_000_000, "mainnet-beta", a, i);
  assert.ok(a.some((x) => x.includes("fee float low")), JSON.stringify(a));
});

test("network mismatch alert", () => {
  const a: string[] = [];
  const i: string[] = [];
  checkHealth({ ok: true, sessionLamports: "999999999", fork: true }, 50_000_000, "mainnet-beta", a, i);
  assert.ok(a.some((x) => x.includes("network mismatch")), JSON.stringify(a));
});

test("unknown balance alert", () => {
  const a: string[] = [];
  const i: string[] = [];
  checkHealth({ ok: true, sessionLamports: null, fork: false }, 50_000_000, "", a, i);
  assert.ok(a.some((x) => x.includes("unknown")), JSON.stringify(a));
});

test("unhealthy service alerts", () => {
  const a: string[] = [];
  const i: string[] = [];
  checkHealth({ ok: false }, 50_000_000, "", a, i);
  assert.ok(a.length === 1, JSON.stringify(a));
});
