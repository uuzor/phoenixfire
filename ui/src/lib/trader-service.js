import { createServerFn } from "@tanstack/react-start";
import { Connection, PublicKey } from "@solana/web3.js";
import { createPhoenixClient, decodeGlobalTraderIndex, decodeTrader } from "@ellipsis-labs/rise";

// Public Phoenix data proxied through same-origin server functions so the
// browser never talks to third-party APIs directly and responses stay
// cacheable in one place. Everything here is public on-chain/indexer data —
// no keys, no auth. Trading intent auth lives in signer-service.js.

// ---------------------------------------------------------------------------
// tiny TTL caches (module scope: per worker isolate, good enough for quotes)
// ---------------------------------------------------------------------------
const ttlCache = new Map();
function cached(key, ttlMs, fn) {
  const hit = ttlCache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = fn().then(
    (v) => {
      ttlCache.set(key, { at: Date.now(), value: Promise.resolve(v) });
      return v;
    },
    (e) => {
      ttlCache.delete(key);
      throw e;
    },
  );
  ttlCache.set(key, { at: Date.now(), value });
  return value;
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

const API = "https://perp-api.phoenix.trade";

async function apiJson(path, params, timeoutMs = 15000) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
  }
  const url = `${API}${path}${qs.size ? `?${qs}` : ""}`;
  const res = await fetchWithTimeout(url, { headers: { Accept: "application/json" } }, timeoutMs);
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`phoenix ${res.status}: ${body.slice(0, 160)}`);
  }
  return res.json();
}

// ---------------------------------------------------------------------------
// market params (decimals) + marks, shared by the aggregator
// ---------------------------------------------------------------------------
const FALLBACK_DECIMALS = { SOL: 2, BTC: 4, ETH: 3 };

async function marketParams() {
  return cached("exchange-params", 5 * 60 * 1000, async () => {
    try {
      const rpcUrl = (typeof process !== "undefined" && process.env?.PHOENIX_RPC_URL) || "https://api.mainnet-beta.solana.com";
      const client = createPhoenixClient({ apiUrl: API, rpcUrl, exchangeMetadata: { stream: false } });
      const snap = await client.exchange.ready();
      const bySymbol = {};
      const byId = {};
      for (const m of snap.markets ?? []) {
        if (m?.symbol && Number.isFinite(Number(m.baseLotsDecimals))) {
          const entry = { dec: Number(m.baseLotsDecimals), tickSize: Number(m.tickSize ?? 1), symbol: m.symbol };
          bySymbol[m.symbol] = entry;
          if (m.assetId !== undefined && m.assetId !== null) byId[String(m.assetId)] = entry;
        }
      }
      return { bySymbol, byId };
    } catch {
      const fbs = {};
      for (const [sym, dec] of Object.entries(FALLBACK_DECIMALS)) fbs[sym] = { dec, tickSize: 100 };
      return { bySymbol: fbs, byId: {} };
    }
  });
}

function getMark(symbol) {
  return cached(`mark:${symbol}`, 20_000, async () => {
    const j = await apiJson(`/v1/market/${encodeURIComponent(symbol)}/mark-price`, null, 10000);
    const raw = j?.markPrice && typeof j.markPrice === "object" ? j.markPrice.price : j?.markPrice;
    const px = Number(raw);
    if (!Number.isFinite(px) || px <= 0) throw new Error(`no mark for ${symbol}`);
    return px;
  }).catch(() => null);
}

function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = new Array(Math.min(size, items.length)).fill(null).map(async () => {
    while (next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i], i);
      } catch (e) {
        out[i] = { __error: String(e?.message ?? e).slice(0, 200) };
      }
    }
  });
  return Promise.all(workers).then(() => out);
}

// ---------------------------------------------------------------------------
// position math (venue numbers only — entry comes from the position row)
// normalizePosition(row, mark, dec) -> null when empty/non-numeric.
export function normalizePosition(row, mark, dec) {
  const lots = Number(row?.basePositionLots ?? 0);
  if (!Number.isFinite(lots) || lots === 0) return null;
  const side = lots > 0 ? "long" : "short";
  const units = lots / 10 ** dec;
  const notional = Math.abs(units) * mark;
  const entry = Number(row?.entryPriceUsd);
  const hasEntry = Number.isFinite(entry) && entry > 0 && mark > 0;
  const pnl = hasEntry ? (mark - entry) * (side === "long" ? 1 : -1) * Math.abs(units) : null;
  return {
    symbol: String(row?.symbol ?? ""),
    side,
    sizeLots: String(row?.basePositionLots ?? "0"),
    units,
    notionalUsd: notional,
    entryUsd: hasEntry ? entry : null,
    markUsd: mark,
    pnlUsd: pnl,
    pnlPct: pnl === null || !entry ? null : (pnl / (entry * Math.abs(units))) * 100,
  };
}

// Normalize one trader-state snapshot into UI-ready positions + collateral.
// Shared by the list aggregator and the detail endpoint so both compute
// identical numbers from identical inputs.
export async function snapshotPositions(snap, marks, params) {
  const positions = [];
  let collateralUsd = 0;
  for (const sub of snap?.subaccounts ?? []) {
    collateralUsd += Number(sub?.collateral ?? 0) / 1_000_000;
    for (const row of sub?.positions ?? []) {
      if (!row?.symbol || !(marks[row.symbol] > 0)) continue;
      const dec = params?.bySymbol?.[row.symbol]?.dec ?? FALLBACK_DECIMALS[row.symbol] ?? 2;
      const norm = normalizePosition(row, marks[row.symbol], dec);
      if (norm) positions.push(norm);
    }
  }
  return { positions, collateralUsd };
}

async function marksFor(symbols) {
  const unique = [...new Set(symbols.filter(Boolean))];
  const pairs = await pool(unique, 6, async (s) => [s, await getMark(s)]);
  return Object.fromEntries(pairs);
}

const isWallet = (v) => typeof v === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v);

const PNL_RESOLUTIONS = ["1m", "5m", "15m", "1h", "4h", "1d", "1w", "1M"];

// ---------------------------------------------------------------------------
// server functions
// ---------------------------------------------------------------------------

/** One call for the whole list page: opens + marks per wallet, cached 45s. */
export const getWatchedTraders = createServerFn({ method: "POST" })
  .validator((data) => {
    const wallets = data?.wallets;
    if (!Array.isArray(wallets) || !wallets.length || wallets.length > 80) {
      throw new Error("wallets must be a non-empty array (max 80)");
    }
    if (!wallets.every(isWallet)) throw new Error("wallets must be base58 addresses");
    return { wallets };
  })
  .handler(async ({ data }) => {
    const key = `watched:${data.wallets.join(",")}`;
    return cached(key, 45_000, async () => {
      const params = await marketParams();
      const rows = await pool(data.wallets, 6, async (wallet) => {
        try {
          const snap = await apiJson(`/v1/trader/state/${encodeURIComponent(wallet)}`, { traderPdaIndex: 0 }, 15000);
          return { wallet, snap: snap?.snapshot ?? snap };
        } catch (e) {
          return { wallet, error: String(e?.message ?? e).slice(0, 160) };
        }
      });
      const symbols = [
        ...new Set(
          rows.flatMap((r) =>
            (r.snap?.subaccounts ?? []).flatMap((s) => (s.positions ?? []).map((p) => p?.symbol).filter(Boolean)),
          ),
        ),
      ];
      const marks = await marksFor(symbols);
      return pool(rows, 1, async (r) => {
        if (r.error || !r.snap) {
          return { wallet: r.wallet, ok: false, error: r.error ?? "no snapshot", positions: [], collateralUsd: 0 };
        }
        const { positions, collateralUsd } = await snapshotPositions(r.snap, marks, params);
        return { wallet: r.wallet, ok: true, positions, collateralUsd };
      });
    });
  });

export const getTraderState = createServerFn({ method: "GET" })
  .validator((data) => {
    if (!isWallet(data?.wallet)) throw new Error("wallet must be a base58 address");
    return { wallet: data.wallet };
  })
  .handler(async ({ data }) => {
    const snap = await apiJson(`/v1/trader/state/${encodeURIComponent(data.wallet)}`, { traderPdaIndex: 0 });
    const raw = snap?.snapshot ?? snap;
    const symbols = [...new Set((raw?.subaccounts ?? []).flatMap((s) => (s.positions ?? []).map((p) => p?.symbol).filter(Boolean)))];
    const [marks, params] = await Promise.all([marksFor(symbols), marketParams()]);
    const { positions, collateralUsd } = await snapshotPositions(raw, marks, params);
    return { ok: true, positions, collateralUsd };
  });

/**
 * On-chain discovery: read the GlobalTraderIndex, decode every active
 * trader, and return the largest open books not already tracked. This is the
 * client-callable version of the one-off GTI sweep — same source of truth,
 * cached 10 minutes, safe to call from the list page's "Discover" button.
 */
export const scanChainTraders = createServerFn({ method: "POST" })
  .validator((data) => {
    const limit = data?.limit === undefined ? 12 : Number(data.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 25) throw new Error("limit must be 1..25");
    const exclude = Array.isArray(data?.exclude) ? data.exclude.filter(isWallet).slice(0, 200) : [];
    return { limit, exclude };
  })
  .handler(async ({ data }) => {
    return cached(`scan:${data.limit}:${data.exclude.length}`, 10 * 60 * 1000, async () => {
      const rpcUrl = (typeof process !== "undefined" && process.env?.PHOENIX_RPC_URL) || "https://api.mainnet-beta.solana.com";
      const conn = new Connection(rpcUrl, "confirmed");
      const client = createPhoenixClient({ apiUrl: API, rpcUrl, exchangeMetadata: { stream: false } });
      const [snap, params] = await Promise.all([client.exchange.ready().catch(() => null), marketParams()]);
      const addrs = snap?.exchange?.globalTraderIndex ?? [];
      if (!addrs.length) throw new Error("exchange snapshot has no trader index");
      const infos = await conn.getMultipleAccountsInfo(addrs.map((a) => new PublicKey(String(a))), "confirmed");
      const bufs = infos.filter(Boolean).map((i) => i.data);
      if (!bufs.length) throw new Error("trader index accounts unreadable");
      const gti = decodeGlobalTraderIndex(bufs);
      const pdas = gti.entries.map((e) => String(e.trader));
      // wallet -> assetId -> signed base lots (merge multi-PDA wallets).
      const books = new Map();
      for (let i = 0; i < pdas.length; i += 100) {
        const accs = await conn.getMultipleAccountsInfo(
          pdas.slice(i, i + 100).map((a) => new PublicKey(a)),
          "confirmed",
        );
        for (const info of accs) {
          if (!info) continue;
          try {
            const t = decodeTrader(info.data);
            const wallet = String(t.authority);
            if (data.exclude.includes(wallet)) continue;
            const entries = t.positions?.entries ?? [];
            for (const e of entries) {
              let lots = 0n;
              try {
                lots = BigInt(e?.value?.baseLotPosition ?? 0);
              } catch {
                continue;
              }
              if (lots === 0n) continue;
              const key = `${wallet}`;
              if (!books.has(key)) books.set(key, { wallet, lots: new Map() });
              const book = books.get(key);
              const aid = String(e?.key ?? e?.assetId ?? "");
              book.lots.set(aid, (book.lots.get(aid) ?? 0n) + lots);
            }
          } catch {
            /* skip undecodable accounts */
          }
        }
      }
      // Notional-rank with live marks so the biggest books surface first.
      const aids = [...new Set([...books.values()].flatMap((b) => [...b.lots.keys()]))];
      const symById = {};
      for (const aid of aids) {
        const m = params.byId?.[aid];
        if (m) symById[aid] = m.symbol;
      }
      const marks = await marksFor(Object.values(symById));
      const scored = [];
      for (const b of books.values()) {
        let notional = 0;
        let openCount = 0;
        for (const [aid, lots] of b.lots) {
          if (lots === 0n) continue;
          const sym = symById[aid];
          const px = sym ? marks[sym] : undefined;
          const dec = sym ? params.bySymbol?.[sym]?.dec ?? FALLBACK_DECIMALS[sym] : undefined;
          if (px === undefined || dec === undefined) continue;
          notional += (Math.abs(Number(lots)) / 10 ** dec) * px;
          openCount += 1;
        }
        if (openCount > 0) scored.push({ wallet: b.wallet, totalNotionalUsd: notional, openCount });
      }
      scored.sort((a, b) => b.totalNotionalUsd - a.totalNotionalUsd);
      return { ok: true, traders: scored.slice(0, data.limit), scanned: books.size };
    });
  });

export const getTraderTrades = createServerFn({ method: "GET" })
  .validator((data) => {
    if (!isWallet(data?.wallet)) throw new Error("wallet must be a base58 address");
    const out = { wallet: data.wallet };
    if (data.cursor !== undefined) {
      if (typeof data.cursor !== "string") throw new Error("cursor must be a string");
      out.cursor = data.cursor;
    }
    if (data.limit !== undefined) {
      const n = Number(data.limit);
      if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error("limit must be 1..100");
      out.limit = n;
    }
    return out;
  })
  .handler(async ({ data }) => {
    const j = await apiJson(`/v1/trader/${encodeURIComponent(data.wallet)}/trades-history`, {
      limit: data.limit ?? 50,
      ...(data.cursor ? { cursor: data.cursor } : {}),
    });
    const items = Array.isArray(j?.data) ? j.data : [];
    return {
      ok: true,
      trades: items.map((t) => ({
        marketSymbol: String(t?.marketSymbol ?? ""),
        price: Number(t?.price ?? 0),
        baseDelta: Number(t?.baseLotsDelta ?? 0),
        realizedPnl: Number(t?.realizedPnl ?? 0),
        fees: Number(t?.fees ?? 0),
        timestamp: t?.timestamp ?? null,
        slot: Number(t?.slot ?? 0),
        signature: typeof t?.signature === "string" ? t.signature : null,
        instruction: String(t?.instructionType ?? ""),
        liquidity: t?.liquidity ?? null,
      })),
      nextCursor: j?.nextCursor ?? null,
      hasMore: j?.hasMore === true,
    };
  });

export const getTraderPnl = createServerFn({ method: "GET" })
  .validator((data) => {
    if (!isWallet(data?.wallet)) throw new Error("wallet must be a base58 address");
    const resolution = PNL_RESOLUTIONS.includes(data?.resolution) ? data.resolution : "1d";
    const limit = data?.limit === undefined ? 90 : Number(data.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("limit must be 1..500");
    return { wallet: data.wallet, resolution, limit };
  })
  .handler(async ({ data }) => {
    const j = await apiJson(`/v1/users/${encodeURIComponent(data.wallet)}/pnl`, {
      resolution: data.resolution,
      limit: data.limit,
    });
    const points = (Array.isArray(j) ? j : []).map((p) => ({
      t: Number(p?.timestamp ?? 0),
      cumulative: Number(p?.cumulativePnl ?? 0),
      unrealized: Number(p?.unrealizedPnl ?? 0),
    }));
    return { ok: true, points };
  });

export const getTraderFunding = createServerFn({ method: "GET" })
  .validator((data) => {
    if (!isWallet(data?.wallet)) throw new Error("wallet must be a base58 address");
    return { wallet: data.wallet };
  })
  .handler(async ({ data }) => {
    const j = await apiJson(`/v1/trader/${encodeURIComponent(data.wallet)}/funding-history`, { limit: 100 });
    const items = Array.isArray(j?.events) ? j.events : Array.isArray(j?.data) ? j.data : Array.isArray(j) ? j : [];
    let paid = 0;
    for (const it of items) paid += Number(it?.fundingPayment ?? it?.payment ?? it?.amount ?? 0);
    return { ok: true, count: items.length, paidUsd: paid };
  });

export const getTraderLiquidations = createServerFn({ method: "GET" })
  .validator((data) => {
    if (!isWallet(data?.wallet)) throw new Error("wallet must be a base58 address");
    return { wallet: data.wallet };
  })
  .handler(async ({ data }) => {
    const j = await apiJson(`/v1/users/${encodeURIComponent(data.wallet)}/liquidation-history`, { limit: 20 });
    const items = Array.isArray(j?.data) ? j.data : [];
    return { ok: true, count: items.length, items: items.slice(0, 5) };
  });
