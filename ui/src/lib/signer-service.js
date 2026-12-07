import { createServerFn } from "@tanstack/react-start";

// Signer-service proxy. The service URL and bearer token are server-side
// only: Worker vars/secrets in production (`SIGNER_API_URL`, `SIGNER_API_TOKEN`),
// `.env`/`.dev.vars` in dev. They must NEVER become VITE_* — anything under
// `import.meta.env.VITE_*` ships to the browser. The browser only calls these
// same-origin server functions; the token never leaves the server.
//
// Intents carry no key material by construction: the service signs with its
// own session key, and the wallet only ever signs the owner-side delegation
// (see buildSessionAuthorization in phoenix.js). The validator below rejects
// anything key-shaped as defence in depth.

const INTENT_KINDS = new Set(["place_stop", "cancel_stop", "ratchet_stop", "reduce", "place_tp"]);
const KEYLIKE = /(secret|private|seed|mnemonic|keypair|password|token)/i;

function serviceConfig() {
  const env = typeof process !== "undefined" && process.env ? process.env : {};
  return {
    baseUrl: String(env.SIGNER_API_URL ?? "").replace(/\/+$/, ""),
    token: String(env.SIGNER_API_TOKEN ?? ""),
  };
}

function asRecord(v) {
  return v && typeof v === "object" && !Array.isArray(v) ? v : null;
}

// Strip the service payload down to the fields the UI renders. Recent intent
// log lines can contain signatures — fine to show, but keep the shape stable.
function pickStatus(json) {
  if (!json || typeof json !== "object") return { ok: false, error: "bad status payload" };
  const legs = Array.isArray(json.onchainLegs)
    ? json.onchainLegs
        .filter((l) => l && typeof l === "object")
        .map((l) => ({
          index: Number(l.index),
          assetId: Number(l.assetId ?? 0),
          kind: String(l.kind ?? ""),
          side: String(l.side ?? ""),
          direction: String(l.direction ?? ""),
          triggerUsd: Number(l.triggerUsd ?? 0),
        }))
    : [];
  const perm = asRecord(json.permission);
  return {
    ok: json.ok !== false,
    network: typeof json.network === "string" ? json.network : null,
    session: typeof json.session === "string" ? json.session : null,
    wallet: typeof json.wallet === "string" ? json.wallet : null,
    positions: asRecord(json.positions),
    liveStops: asRecord(json.liveStops),
    tpLive: asRecord(json.tpLive),
    onchainLegs: legs,
    permission: perm
      ? {
          bits: String(perm.bits ?? ""),
          expiresAt: String(perm.expiresAt ?? ""),
          actionsLeft: String(perm.actionsLeft ?? ""),
        }
      : null,
    alerts: Array.isArray(json.alerts) ? json.alerts.slice(-5) : [],
  };
}

async function fetchWithTimeout(url, init, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export const getSignerStatus = createServerFn({ method: "GET" })
  .validator((data) => {
    // Optional wallet scope: the browser passes the connected wallet so the
    // banner shows ITS delegation (open mode). Absent = service default.
    if (data === undefined || data === null) return {};
    if (typeof data !== "object" || Array.isArray(data)) throw new Error("status filter must be an object");
    const { wallet } = data;
    if (wallet !== undefined && typeof wallet !== "string") throw new Error("wallet must be a base58 string");
    return wallet ? { wallet } : {};
  })
  .handler(async ({ data }) => {
    const { baseUrl, token } = serviceConfig();
    if (!baseUrl || !token) return { configured: false };
    const query = data?.wallet ? `?wallet=${encodeURIComponent(data.wallet)}` : "";
    try {
      const res = await fetchWithTimeout(
        `${baseUrl}/status${query}`,
        { headers: { Authorization: `Bearer ${token}` } },
        10_000,
      );
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        const detail = body && typeof body.error === "string" ? `: ${body.error}` : "";
        return { configured: true, ok: false, error: `HTTP ${res.status}${detail}`.slice(0, 200) };
      }
      return { configured: true, ...pickStatus(await res.json()) };
    } catch (e) {
      return { configured: true, ok: false, error: e?.name === "AbortError" ? "timeout" : (e?.message ?? String(e)).slice(0, 160) };
    }
  });

export const postSignerIntent = createServerFn({ method: "POST" })
  .validator((data) => {
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("intent must be an object");
    if (!INTENT_KINDS.has(data.kind)) throw new Error(`unknown intent kind: ${String(data.kind)}`);
    for (const key of Object.keys(data)) {
      if (KEYLIKE.test(key)) throw new Error(`refused key material in intent: ${key}`);
    }
    return data;
  })
  .handler(async ({ data }) => {
    const { baseUrl, token } = serviceConfig();
    if (!baseUrl || !token) return { allowed: false, reason: "signer service not configured" };
    try {
      const res = await fetchWithTimeout(
        `${baseUrl}/intent`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
          body: JSON.stringify(data),
        },
        120_000,
      );
      if (!res.ok) return { allowed: false, reason: `signer HTTP ${res.status}` };
      const json = await res.json();
      return {
        allowed: json.allowed === true,
        reason: String(json.reason ?? "no reason").slice(0, 300),
        ...(typeof json.sig === "string" ? { sig: json.sig } : {}),
        ...(typeof json.detail === "string" ? { detail: json.detail } : {}),
      };
    } catch (e) {
      return {
        allowed: false,
        reason: (e?.name === "AbortError" ? "signer timeout" : (e?.message ?? String(e))).slice(0, 200),
      };
    }
  });
