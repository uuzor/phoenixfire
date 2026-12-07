/** Signer-service watchdog: fee float, delegation budget, leg tracking.
 *
 * Node port of the former tools/watchdog.py (zero new deps). Polls the
 * signer service (`GET /health` unauthenticated, `GET /status` with the
 * bearer token) and exits non-zero with an ALERT summary when anything needs
 * an operator. Cron mails that output (MAILTO in tools/crontab.example);
 * an optional webhook POST carries the same JSON for chat/phone paging.
 *
 * Exit codes: 0 = all checks pass, 1 = at least one ALERT, 2 = usage/config.
 */
import { hasFlag, numOpt, parseArgv, strOpt } from "./argv.js";

export const ASSET_IDS: Record<string, number> = { SOL: 0, BTC: 1, ETH: 2 };
export const CHAIN_FAILURE_MARKS = ["chain rejected", "no fill at any rung", "alert raised"];

export interface WatchReport {
  ok: boolean;
  alerts: string[];
  info: string[];
}

interface StatusLike {
  permission?: unknown;
  liveStops?: unknown;
  tpLive?: unknown;
  onchainLegs?: unknown;
  recent?: unknown;
  alerts?: unknown;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

async function getJson(url: string, token: string, timeoutMs: number): Promise<{ code: number; body: unknown }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(url, { headers, signal: ctrl.signal });
    let body: unknown = {};
    try {
      body = await res.json();
    } catch {
      body = {};
    }
    return { code: res.status, body };
  } catch (e) {
    return { code: -1, body: { _fetch_error: String((e as Error)?.message ?? e).slice(0, 200) } };
  } finally {
    clearTimeout(timer);
  }
}

export function checkHealth(
  health: unknown,
  minBalance: number,
  expectNetwork: string,
  alerts: string[],
  info: string[],
): void {
  if (!isRecord(health) || health.ok !== true) {
    alerts.push(`service unhealthy or unreachable: ${JSON.stringify(health).slice(0, 160)}`);
    return;
  }
  const raw = health.sessionLamports;
  const lamports = raw === null || raw === undefined ? null : Number(raw);
  if (lamports === null || !Number.isFinite(lamports)) {
    alerts.push("session balance unknown");
  } else if (lamports < minBalance) {
    alerts.push(`session fee float low: ${lamports} lamports < ${minBalance}`);
  } else {
    info.push(`session balance ${lamports} lamports`);
  }
  if (expectNetwork) {
    const got = health.fork === true ? "fork" : "mainnet-beta";
    if (got !== expectNetwork) {
      alerts.push(`network mismatch: service on ${got}, expected ${expectNetwork}`);
    }
  }
}

export function checkPermission(
  status: StatusLike,
  minActions: number,
  horizonHours: number,
  alerts: string[],
  info: string[],
): void {
  const perm = status.permission;
  if (!isRecord(perm)) {
    alerts.push("delegation not usable: no permission record");
    return;
  }
  const left = Number(perm.actionsLeft ?? "0");
  if (!Number.isFinite(left) || left < minActions) {
    alerts.push(`delegation budget low: ${Number.isFinite(left) ? left : perm.actionsLeft} actions left < ${minActions} (re-delegate soon)`);
  } else {
    info.push(`delegation actions left ${left}`);
  }
  const expiresAt = Number(perm.expiresAt ?? "0");
  if (expiresAt > 0) {
    const hoursLeft = (expiresAt - Date.now() / 1000) / 3600;
    if (hoursLeft < horizonHours) {
      alerts.push(`delegation expires in ${hoursLeft.toFixed(1)}h < ${horizonHours}h (re-delegate soon)`);
    }
  } else {
    alerts.push("delegation expiry unreadable");
  }
}

interface LegLike {
  index?: unknown;
  assetId?: unknown;
  kind?: unknown;
  triggerUsd?: unknown;
}

function legsOf(status: StatusLike, kind: string): LegLike[] {
  const legs = status.onchainLegs;
  if (!Array.isArray(legs)) return [];
  return legs.filter((l): l is LegLike => isRecord(l) && l.kind === kind);
}

export function checkLegs(status: StatusLike, alerts: string[], info: string[]): void {
  const legs = status.onchainLegs;
  if (!Array.isArray(legs)) {
    alerts.push("onchainLegs unreadable");
    return;
  }
  const stops = legsOf(status, "stop");
  const takes = legsOf(status, "take-profit");

  const check = (tracked: unknown, mates: LegLike[], kind: string) => {
    if (!isRecord(tracked)) return;
    for (const [sym, trig] of Object.entries(tracked)) {
      const asset = ASSET_IDS[String(sym).toUpperCase()];
      if (asset === undefined) {
        alerts.push(`tracked ${kind} on unknown market ${sym}`);
        continue;
      }
      const mine = mates.filter((l) => Number(l.assetId) === asset);
      if (mine.length === 0) {
        alerts.push(`tracked ${kind} ${sym} has no on-chain leg (filled? service restarted?)`);
        continue;
      }
      const want = Number(trig);
      if (!Number.isFinite(want)) {
        alerts.push(`tracked ${kind} ${sym} trigger unreadable: ${trig}`);
        continue;
      }
      const close = mine.some((l) => Math.abs(Number(l.triggerUsd ?? 0) * 1e6 - want) / Math.max(want, 1) < 0.01);
      if (!close) {
        const got = mine.map((l) => Number(l.triggerUsd ?? 0));
        alerts.push(`tracked ${kind} ${sym} stale: want ${want}, on-chain ${JSON.stringify(got)}`);
      }
    }
    const have = new Set(Object.keys(tracked).map((s) => ASSET_IDS[s.toUpperCase()]).filter((a) => a !== undefined));
    for (const l of mates) {
      if (!have.has(Number(l.assetId))) {
        alerts.push(`untracked on-chain ${kind}: index ${l.index} asset ${l.assetId} ${l.triggerUsd}`);
      }
    }
  };

  check(status.liveStops, stops, "stop");
  check(status.tpLive, takes, "take-profit");
  info.push(`legs: ${stops.length} stop(s), ${takes.length} take-profit(s)`);
}

export function checkServiceLog(status: StatusLike, alerts: string[]): void {
  const logged = status.alerts;
  if (Array.isArray(logged)) {
    for (const rec of logged) {
      if (isRecord(rec)) {
        alerts.push(`service alert: ${rec.msg} ${JSON.stringify(rec.ctx ?? {}).slice(0, 160)}`);
      } else {
        alerts.push(`service alert: ${rec}`);
      }
    }
  }
  const recent = status.recent;
  if (Array.isArray(recent)) {
    for (const rec of recent.slice(-10)) {
      if (isRecord(rec) && rec.allowed !== true) {
        const reason = String(rec.reason ?? "");
        if (CHAIN_FAILURE_MARKS.some((m) => reason.includes(m))) {
          alerts.push(`recent chain failure: ${reason.slice(0, 160)}`);
        }
      }
    }
  }
}

export async function buildReport(
  baseUrl: string,
  token: string,
  opts: { minBalance: number; minActions: number; horizonHours: number; expectNetwork: string; timeoutMs: number; wallet?: string },
): Promise<WatchReport> {
  const alerts: string[] = [];
  const info: string[] = [];
  const h = await getJson(`${baseUrl}/health`, "", opts.timeoutMs);
  if (h.code !== 200) {
    alerts.push(`/health unreachable (HTTP ${h.code}): ${JSON.stringify(h.body).slice(0, 160)}`);
    return { ok: false, alerts, info };
  }
  checkHealth(h.body, opts.minBalance, opts.expectNetwork, alerts, info);
  const statusUrl = opts.wallet ? `${baseUrl}/status?wallet=${encodeURIComponent(opts.wallet)}` : `${baseUrl}/status`;
  const s = await getJson(statusUrl, token, opts.timeoutMs);
  if (s.code === 401) {
    alerts.push("/status unauthorized: token mismatch (rotate SIGNER_API_TOKEN?)");
    return { ok: false, alerts, info };
  }
  if (s.code !== 200 || !isRecord(s.body)) {
    alerts.push(`/status unreadable (HTTP ${s.code}): ${JSON.stringify(s.body).slice(0, 160)}`);
    return { ok: false, alerts, info };
  }
  checkPermission(s.body, opts.minActions, opts.horizonHours, alerts, info);
  checkLegs(s.body, alerts, info);
  checkServiceLog(s.body, alerts);
  return { ok: alerts.length === 0, alerts, info };
}

async function postWebhook(url: string, report: WatchReport, timeoutMs: number): Promise<void> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ok: report.ok, alerts: report.alerts, info: report.info, source: "phoenixfire-watchdog", ts: Math.floor(Date.now() / 1000) }),
      signal: ctrl.signal,
    });
    if (res.status >= 300) throw new Error(`webhook HTTP ${res.status}`);
  } finally {
    clearTimeout(timer);
  }
}

const HELP = `phoenixfire watchdog: signer health, fee float, delegation budget, leg tracking.

Usage: node dist/src/ops/watchdog.js [options]

  --url <base>            signer base URL (env SIGNER_API_URL, default http://127.0.0.1:8787)
  --token <bearer>        bearer token (env SIGNER_API_TOKEN or SESSION_API_TOKEN)
  --min-balance <n>     fee-float floor in lamports (default 5000000 = 0.005 SOL)
  --min-actions <n>       delegation budget floor (default 25)
  --expiry-horizon-hours <n>  alert when delegation expires within this (default 48)
  --expect-network <name> mainnet-beta|fork — fail closed on mismatch
  --wallet <pubkey>     scope /status to one trader wallet (open mode has no
                        service default; omit to use TRADER_WALLET)
  --timeout <s>           per-request timeout (default 15)
  --webhook <url>         POST the JSON report (or env WATCHDOG_WEBHOOK_URL)
  --json                  print the report as JSON

Exit codes: 0 healthy, 1 alert, 2 usage/config.`;

export async function main(argv: string[]): Promise<number> {
  const m = parseArgv(argv);
  if (m.get("help") === true || m.get("h") === true) {
    console.log(HELP);
    return 0;
  }
  const token = strOpt(m, "token", { env: ["SIGNER_API_TOKEN", "SESSION_API_TOKEN"] });
  if (!token) {
    console.error("usage: SIGNER_API_TOKEN (or SESSION_API_TOKEN) must be set");
    return 2;
  }
  const baseUrl = strOpt(m, "url", { env: ["SIGNER_API_URL"], dflt: "http://127.0.0.1:8787" }).replace(/\/+$/, "");
  const wallet = strOpt(m, "wallet", { env: ["WATCH_WALLET"] });
  const report = await buildReport(baseUrl, token, {
    minBalance: numOpt(m, "min-balance", 5_000_000),
    minActions: numOpt(m, "min-actions", 25),
    horizonHours: numOpt(m, "expiry-horizon-hours", 48),
    expectNetwork: strOpt(m, "expect-network", {}),
    timeoutMs: numOpt(m, "timeout", 15) * 1000,
    ...(wallet ? { wallet } : {}),
  });
  if (hasFlag(m, "json")) {
    console.log(JSON.stringify(report, null, 1));
  } else if (report.ok) {
    console.log(`OK: signer service healthy${report.info.length ? ` (${report.info.join("; ")})` : ""}`);
  } else {
    console.log("ALERT: signer service needs an operator");
    for (const line of report.alerts) console.log(`  - ${line}`);
  }
  const webhook = strOpt(m, "webhook", { env: ["WATCHDOG_WEBHOOK_URL"] });
  if (webhook) {
    try {
      await postWebhook(webhook, report, numOpt(m, "timeout", 15) * 1000);
    } catch (e) {
      console.error(`webhook delivery failed: ${String((e as Error)?.message ?? e)}`);
    }
  }
  return report.ok ? 0 : 1;
}

const invokedDirectly = (process.argv[1] ?? "").endsWith("ops/watchdog.js");
if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(String((e as Error)?.message ?? e));
      process.exitCode = 2;
    },
  );
}
