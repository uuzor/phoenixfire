import { createServerFn } from "@tanstack/react-start";
import { createPhoenixClient } from "@ellipsis-labs/rise";

// Live venue data from perp-api.phoenix.trade. Runs on the server so the
// browser never needs direct API access and responses stay cacheable. No
// secret involved: these are public market configs and quotes.
//
// getExchangeMarkets: the full active perp list (symbol, displayName,
// assetId, market address, tickSize, base-lot decimals, max leverage) —
// cached 5 minutes. getMarks: mark prices for the requested symbols —
// cached 15 seconds.

const EXCHANGE_API = "https://perp-api.phoenix.trade";
const MARK_API = "https://perp-api.phoenix.trade/v1/market";
const DEFAULT_SYMBOLS = ["SOL", "BTC", "ETH"];

let exchangeCache = { at: 0, data: null };
const EXCHANGE_TTL = 5 * 60 * 1000;

let marksCache = { at: 0, key: "", data: null };
const MARKS_TTL = 15 * 1000;

let collateralCache = { at: 0, data: null };
const COLLATERAL_TTL = 60 * 60 * 1000;

// Whitelisted spot collateral registry (symbol, venue asset index,
// decimals), fetched live from Phoenix. Maps trader spotCollaterals entries
// (keyed by asset index) back to symbols. Cached 1 hour; these change only
// on venue listings.
export const getCollateralAssets = createServerFn({ method: "GET" }).handler(async () => {
  if (collateralCache.data && Date.now() - collateralCache.at < COLLATERAL_TTL) {
    return collateralCache.data;
  }
  const res = await fetch(`${EXCHANGE_API}/v1/collateral/assets`);
  if (!res.ok) throw new Error(`collateral assets HTTP ${res.status}`);
  const json = await res.json();
  const data = (json?.assets ?? [])
    .filter((a) => a?.symbol)
    .map((a) => ({ symbol: a.symbol, assetIndex: a.assetIndex, decimals: a.decimals }));
  if (data.length) collateralCache = { at: Date.now(), data };
  return collateralCache.data ?? [];
});

export const getExchangeMarkets = createServerFn({ method: "GET" }).handler(async () => {
  if (exchangeCache.data && Date.now() - exchangeCache.at < EXCHANGE_TTL) {
    return exchangeCache.data;
  }
  const client = createPhoenixClient({
    apiUrl: EXCHANGE_API,
    rpcUrl: "https://api.mainnet-beta.solana.com",
    exchangeMetadata: { stream: false },
  });
  const snap = await client.exchange.ready();
  const data = (snap.markets ?? [])
    .filter((m) => m?.symbol && String(m.marketStatus ?? "active").toLowerCase() === "active")
    .map((m) => {
      const tiers = m.leverageTiers ?? [];
      const maxLeverage = tiers.length
        ? Math.max(...tiers.map((t) => Number(t.maxLeverage) || 0))
        : 5;
      return {
        symbol: m.symbol,
        displayName: m.displayName ?? null,
        assetId: m.assetId,
        marketPubkey: m.marketPubkey,
        tickSize: Number(m.tickSize ?? 10),
        baseLotsDecimals: Number(m.baseLotsDecimals ?? 0),
        maxLeverage,
      };
    });
  if (data.length) exchangeCache = { at: Date.now(), data };
  return exchangeCache.data ?? [];
});

export const getMarks = createServerFn({ method: "GET" })
  .validator((data) =>
    Array.isArray(data?.symbols)
      ? { symbols: data.symbols.filter((s) => typeof s === "string").slice(0, 200) }
      : { symbols: [...DEFAULT_SYMBOLS] },
  )
  .handler(async ({ data }) => {
    const symbols = data.symbols.length ? data.symbols : [...DEFAULT_SYMBOLS];
    const key = symbols.join(",");
    if (marksCache.data && marksCache.key === key && Date.now() - marksCache.at < MARKS_TTL) {
      return marksCache.data;
    }
    const out = {};
    await Promise.all(
      symbols.map(async (symbol) => {
        try {
          const res = await fetch(`${MARK_API}/${encodeURIComponent(symbol)}/mark-price`);
          if (!res.ok) return;
          const json = await res.json();
          const raw =
            json?.markPrice && typeof json.markPrice === "object"
              ? json.markPrice.price
              : json?.markPrice;
          const price = Number(raw);
          if (Number.isFinite(price)) {
            out[symbol] = { price, slot: json?.slot ?? null };
          }
        } catch {
          // Keep the client on its fallback price; a single failed quote must
          // not fail the whole batch.
        }
      }),
    );
    marksCache = { at: Date.now(), key, data: out };
    return out;
  });
