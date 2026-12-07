// Market registry: identity is static for the majors, but the full list is
// LIVE — fetched from Phoenix at runtime (see getExchangeMarkets in
// market-data.js) and merged here. Phoenix lists 100+ active perp markets
// (crypto, equities, FX, metals); hardcoding them would rot on every
// listing, so only display metadata lives in this file. Chain params
// (assetId, market address, tickSize, base-lot decimals, max leverage) always
// come from the venue snapshot, with the trio below as the SSR/offline
// fallback so first paint never hangs on the network.

export const PHOENIX_PROGRAM_ID =
  "EtrnLzgbS7cNMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";

// Display overrides: real names, glyph tiles and tints. Anything not listed
// here renders from the live displayName with an auto glyph + hashed tint.
const DISPLAY = {
  SOL: { name: "Solana", icon: "◎", iconTint: "#14f195" },
  BTC: { name: "Bitcoin", icon: "₿", iconTint: "#f7931a" },
  ETH: { name: "Ethereum", icon: "Ξ", iconTint: "#8c8cf0" },
  XRP: { name: "Ripple", icon: "X", iconTint: "#25a4e8" },
  DOGE: { name: "Dogecoin", icon: "Ð", iconTint: "#c2a633" },
  LINK: { name: "Chainlink", icon: "⬡", iconTint: "#2a5ada" },
  ARB: { name: "Arbitrum", icon: "A", iconTint: "#28a0f0" },
  AVAX: { name: "Avalanche", icon: "A", iconTint: "#e84142" },
  NEAR: { name: "Near", icon: "N", iconTint: "#00ec97" },
  SUI: { name: "Sui", icon: "S", iconTint: "#6fbcf0" },
  TAO: { name: "Bittensor", icon: "T", iconTint: "#e87c2b" },
  WLD: { name: "Worldcoin", icon: "W", iconTint: "#000000" },
  JUP: { name: "Jupiter", icon: "J", iconTint: "#00c2ff" },
  HYPE: { name: "Hyperliquid", icon: "H", iconTint: "#50d2c1" },
  AAVE: { name: "Aave", icon: "A", iconTint: "#b6509e" },
  UNI: { name: "Uniswap", icon: "U", iconTint: "#ff007a" },
  RAY: { name: "Raydium", icon: "R", iconTint: "#c200fb" },
  JTO: { name: "Jito", icon: "J", iconTint: "#6bb388" },
  BNB: { name: "BNB", icon: "B", iconTint: "#f0b90b" },
  ADA: { name: "Cardano", icon: "A", iconTint: "#3468d1" },
  LTC: { name: "Litecoin", icon: "Ł", iconTint: "#838383" },
  TRX: { name: "Tron", icon: "T", iconTint: "#ff0013" },
  XLM: { name: "Stellar", icon: "X", iconTint: "#14b6e7" },
  FIL: { name: "Filecoin", icon: "F", iconTint: "#0090ff" },
  RENDER: { name: "Render", icon: "R", iconTint: "#ff3224" },
  FET: { name: "Fetch.ai", icon: "F", iconTint: "#5f38fb" },
  CRV: { name: "Curve", icon: "C", iconTint: "#40649b" },
  ONDO: { name: "Ondo", icon: "O", iconTint: "#1e3a8a" },
  ORCA: { name: "Orca", icon: "O", iconTint: "#0be2d0" },
  AERO: { name: "Aerodrome", icon: "A", iconTint: "#2e6bff" },
  GOLD: { name: "Gold", icon: "Au", iconTint: "#d4af37" },
  SILVER: { name: "Silver", icon: "Ag", iconTint: "#a8a9ad" },
  COPPER: { name: "Copper", icon: "Cu", iconTint: "#b87333" },
  EURUSD: { name: "Euro / US Dollar", icon: "€", iconTint: "#4a9eff" },
  GBPUSD: { name: "Pound / US Dollar", icon: "£", iconTint: "#7a5af8" },
  USDJPY: { name: "US Dollar / Yen", icon: "¥", iconTint: "#e85d4a" },
  SPY: { name: "S&P 500 ETF", icon: "S", iconTint: "#4a9eff" },
  QQQ: { name: "Nasdaq 100 ETF", icon: "Q", iconTint: "#00c087" },
  TLT: { name: "20Y Treasury ETF", icon: "T", iconTint: "#6b7280" },
};

const TINTS = [
  "#4a9eff", "#00c087", "#c2a633", "#8c8cf0", "#e85d4a",
  "#50d2c1", "#f0b90b", "#b6509e", "#6fbcf0", "#ff007a",
];

function autoTint(base) {
  let h = 0;
  for (const ch of String(base)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TINTS[h % TINTS.length];
}

// dp from price magnitude: enough decimals to show 3 significant figures
// past the leading digit without noise.
export function dpForPrice(px) {
  if (!Number.isFinite(px) || px <= 0) return 2;
  if (px >= 1000) return 1;
  if (px >= 10) return 2;
  if (px >= 1) return 3;
  if (px >= 0.01) return 4;
  return 6;
}

// Offline/SSR fallback: the three majors, exactly as before. Chain params
// here are replaced by the live snapshot whenever it loads.
export const MARKETS = [
  {
    symbol: "SOL",
    base: "SOL",
    name: "Solana",
    assetId: 0,
    market: "71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2",
    tickSize: 100,
    baseLotsDecimals: 2,
    icon: "◎",
    iconTint: "#14f195",
    dp: 2,
    step: 0.01,
    maxLeverage: 20,
    leverageLabel: "20x",
    fallbackPrice: 59.55,
  },
  {
    symbol: "BTC",
    base: "BTC",
    name: "Bitcoin",
    assetId: 1,
    market: "AXFz1MuzMUBHi5UKJuK3FDCQ73o3rSzubGU2mPr4LLU7",
    tickSize: 100,
    baseLotsDecimals: 4,
    icon: "₿",
    iconTint: "#f7931a",
    dp: 1,
    step: 1,
    maxLeverage: 40,
    leverageLabel: "40x",
    fallbackPrice: 44748.0,
  },
  {
    symbol: "ETH",
    base: "ETH",
    name: "Ethereum",
    assetId: 2,
    market: "9u7aqptdRFbsnnoHtjK13E5JkeM14EW5fAKTRPidVF88",
    tickSize: 100,
    baseLotsDecimals: 3,
    icon: "Ξ",
    iconTint: "#8c8cf0",
    dp: 2,
    step: 0.1,
    maxLeverage: 25,
    leverageLabel: "25x",
    fallbackPrice: 1409.9,
  },
];

// Live registry, populated by mergeLiveMarkets(). Module state is only ever
// written inside effects (MarketContext), so SSR and first render stay pure.
let liveMarkets = null;

export function setLiveMarkets(list) {
  liveMarkets = Array.isArray(list) && list.length ? list : null;
}

export function getLiveMarkets() {
  return liveMarkets ?? MARKETS;
}

// configs: [{ symbol, displayName, assetId, marketPubkey, tickSize,
//   baseLotsDecimals, maxLeverage }] from getExchangeMarkets.
// marks: { BASE: { price } } — used for dp + fallbackPrice only.
export function mergeLiveMarkets(configs, marks = {}) {
  const seen = new Set();
  const out = [];
  const push = (cfg) => {
    if (!cfg?.symbol || seen.has(cfg.symbol)) return;
    seen.add(cfg.symbol);
    const base = cfg.symbol;
    const d = DISPLAY[base] ?? {};
    const px = marks?.[base]?.price;
    const dp = d.dp ?? (Number.isFinite(px) ? dpForPrice(px) : 2);
    const lev = Number.isFinite(Number(cfg.maxLeverage)) && Number(cfg.maxLeverage) > 0
      ? Math.floor(Number(cfg.maxLeverage))
      : 5;
    out.push({
      symbol: base,
      base,
      name: d.name ?? cfg.displayName ?? base,
      assetId: cfg.assetId,
      market: cfg.marketPubkey,
      tickSize: Number(cfg.tickSize ?? 10),
      baseLotsDecimals: Number(cfg.baseLotsDecimals ?? 0),
      icon: d.icon ?? base.slice(0, base.startsWith("k") ? 2 : 2),
      iconTint: d.iconTint ?? autoTint(base),
      dp,
      step: 10 ** -Math.min(dp, 6),
      maxLeverage: lev,
      leverageLabel: `${lev}x`,
      fallbackPrice: Number.isFinite(px) && px > 0 ? px : 1,
    });
  };
  // Majors first, in the classic order; then everything else in venue order.
  for (const s of ["SOL", "BTC", "ETH"]) {
    const cfg = (configs ?? []).find((c) => c.symbol === s);
    if (cfg) push(cfg);
  }
  for (const cfg of configs ?? []) push(cfg);
  return out.length ? out : [...MARKETS];
}

const normSymbol = (s) => String(s ?? "").replace(/-PERP$/i, "");

export function marketBySymbol(symbol) {
  const want = normSymbol(symbol);
  return (
    getLiveMarkets().find((m) => m.symbol === want) ||
    MARKETS.find((m) => m.symbol === want) ||
    MARKETS[0]
  );
}

export function marketByAssetId(assetId) {
  const want = String(assetId);
  return (
    getLiveMarkets().find((x) => String(x.assetId) === want) ??
    MARKETS.find((x) => String(x.assetId) === want) ??
    null
  );
}
