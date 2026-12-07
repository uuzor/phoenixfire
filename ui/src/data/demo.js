// Deterministic sample data for the Stratium paper-trading demo.

export const walletLabel = "0x7a31...8214";

export const markets = [
  {
    symbol: "BTC-USDC",
    base: "BTC",
    name: "Bitcoin",
    icon: "₿",
    iconTint: "#f7931a",
    leverageLabel: "40x",
    maxLeverage: 50,
    markPrice: 60050,
    change24h: 1.52,
    oraclePrice: 60058,
    volume24h: "$3.93B",
    openInterest: "$2.15B",
    funding: "0.0013%",
    step: 1,
    dp: 0,
  },
  {
    symbol: "ETH-USDC",
    base: "ETH",
    name: "Ethereum",
    icon: "Ξ",
    iconTint: "#8c8cf0",
    leverageLabel: "25x",
    maxLeverage: 50,
    markPrice: 3120.44,
    change24h: -0.84,
    oraclePrice: 3121.05,
    volume24h: "$1.72B",
    openInterest: "$984.4M",
    funding: "0.0091%",
    step: 0.1,
    dp: 2,
  },
  {
    symbol: "SOL-USDC",
    base: "SOL",
    name: "Solana",
    icon: "◎",
    iconTint: "#14f195",
    leverageLabel: "20x",
    maxLeverage: 50,
    markPrice: 178.32,
    change24h: 3.18,
    oraclePrice: 178.4,
    volume24h: "$842.1M",
    openInterest: "$412.7M",
    funding: "0.0044%",
    step: 0.01,
    dp: 2,
  },
  {
    symbol: "ARB-USDC",
    base: "ARB",
    name: "Arbitrum",
    icon: "A",
    iconTint: "#28a0f0",
    leverageLabel: "10x",
    maxLeverage: 25,
    markPrice: 0.7421,
    change24h: -2.41,
    oraclePrice: 0.7428,
    volume24h: "$96.4M",
    openInterest: "$38.2M",
    funding: "0.0122%",
    step: 0.0001,
    dp: 4,
  },
  {
    symbol: "DOGE-USDC",
    base: "DOGE",
    name: "Dogecoin",
    icon: "Ð",
    iconTint: "#c2a633",
    leverageLabel: "10x",
    maxLeverage: 25,
    markPrice: 0.14832,
    change24h: 4.07,
    oraclePrice: 0.1484,
    volume24h: "$214.8M",
    openInterest: "$71.9M",
    funding: "0.0068%",
    step: 0.00001,
    dp: 5,
  },
  {
    symbol: "LINK-USDC",
    base: "LINK",
    name: "Chainlink",
    icon: "⬡",
    iconTint: "#2a5ada",
    leverageLabel: "10x",
    maxLeverage: 25,
    markPrice: 14.268,
    change24h: 0.63,
    oraclePrice: 14.271,
    volume24h: "$64.2M",
    openInterest: "$24.5M",
    funding: "0.0031%",
    step: 0.001,
    dp: 3,
  },
];

export const market = markets[0];

export function roundTo(value, dp = 2) {
  const factor = 10 ** dp;
  return Math.round(value * factor) / factor;
}

export const account = {
  equity: 113854.02,
  available: 68044.3,
  marginUsed: 45809.71,
  pnl: -1700.98,
};

export const feeRates = { taker: 0.045, maker: 0.015 };

export const volume14d = 4222786.11;

export const balances = [
  {
    asset: "USDC",
    label: "USDC (Perps)",
    total: 113854.02,
    available: 68044.3,
    usd: 113854.02,
  },
];

function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function fmtNum(value, dp = 2) {
  // Chain values can arrive as bigint (lamports, lots); Math.abs/toFixed
  // throw on bigint, so normalize to Number first.
  const n = typeof value === "bigint" ? Number(value) : value;
  if (!isFinite(n)) return (0).toFixed(dp);
  const abs = Math.abs(n);
  const parts = abs.toFixed(dp).split(".");
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const body = parts.join(".");
  const isZero = Number(abs.toFixed(dp)) === 0;
  return n < 0 && !isZero ? `-${body}` : body;
}

export function fmtSigned(value, dp = 2) {
  return `${value >= 0 ? "+" : "-"}${fmtNum(Math.abs(value), dp)}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function fmtTime(ms, withDay = false) {
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  if (!withDay) return `${hh}:${mm}`;
  return `${String(d.getUTCDate()).padStart(2, "0")} ${MONTHS[d.getUTCMonth()]}`;
}

export const END_TIME = Date.UTC(2026, 11, 4, 12, 0, 0);

export const TIMEFRAMES = [
  { key: "5m", stepMs: 5 * 60 * 1000, count: 96, seed: 12, volatility: 0.0022 },
  { key: "15m", stepMs: 15 * 60 * 1000, count: 84, seed: 27, volatility: 0.0035 },
  { key: "1H", stepMs: 60 * 60 * 1000, count: 80, seed: 34, volatility: 0.0055 },
  { key: "4H", stepMs: 4 * 60 * 60 * 1000, count: 72, seed: 48, volatility: 0.008 },
  { key: "1D", stepMs: 24 * 60 * 60 * 1000, count: 64, seed: 56, volatility: 0.012 },
];

function buildCandles({ count, stepMs, seed, volatility, startPrice, endPrice }) {
  const rnd = mulberry32(seed);
  const start = startPrice;
  const end = endPrice;
  const drift = (end - start) / count;
  const out = [];
  let price = start;
  for (let i = 0; i < count; i += 1) {
    const open = price;
    const close = open + drift + (rnd() - 0.5) * start * volatility;
    const high = Math.max(open, close) + rnd() * start * volatility * 0.5;
    const low = Math.min(open, close) - rnd() * start * volatility * 0.5;
    out.push({ t: END_TIME - (count - 1 - i) * stepMs, o: open, h: high, l: low, c: close });
    price = close;
  }
  const k = end / out[out.length - 1].c;
  return out.map((c) => ({ t: c.t, o: c.o * k, h: c.h * k, l: c.l * k, c: c.c * k }));
}

export function candlesFor(tfKey, m = market) {
  const tf = TIMEFRAMES.find((item) => item.key === tfKey) || TIMEFRAMES[1];
  return buildCandles({
    ...tf,
    startPrice: m.markPrice * 0.936,
    endPrice: m.markPrice,
  });
}

export function orderBook(m = market) {
  const rnd = mulberry32(9091 + m.base.length * 7);
  const step = m.step || 1;
  const asks = [];
  const bids = [];
  let ask = roundTo(m.markPrice + step, m.dp);
  let bid = roundTo(m.markPrice - step, m.dp);
  for (let i = 0; i < 11; i += 1) {
    const askQty = 0.012 + rnd() * 0.78;
    asks.push({ price: ask, qty: askQty, total: askQty * ask });
    ask = roundTo(ask + step * (1 + Math.floor(rnd() * 4)), m.dp);
    const bidQty = 0.012 + rnd() * 0.78;
    bids.push({ price: bid, qty: bidQty, total: bidQty * bid });
    bid = roundTo(bid - step * (1 + Math.floor(rnd() * 4)), m.dp);
  }
  return { asks: [...asks].reverse(), bids };
}

export function recentTrades(count = 20, m = market) {
  const rnd = mulberry32(4242);
  const step = m.step || 1;
  const out = [];
  for (let i = 0; i < count; i += 1) {
    out.push({
      price: roundTo(m.markPrice + Math.round((rnd() - 0.5) * 8) * step, m.dp),
      qty: 0.004 + rnd() * 0.42,
      up: rnd() > 0.48,
      t: END_TIME - i * 7000,
    });
  }
  return out;
}

export function accountSeries(period = "7 days") {
  const points = period === "30 days" ? 60 : period === "90 days" ? 72 : 36;
  const rnd = mulberry32(771);
  const out = [];
  let value = account.equity + 2450;
  for (let i = 0; i < points; i += 1) {
    value += (rnd() - 0.51) * 1150;
    out.push(value);
  }
  const diff = account.equity - out[out.length - 1];
  return out.map((v, i) => v + (diff * (i + 1)) / out.length);
}

export function pnlSeries() {
  const rnd = mulberry32(818);
  const out = [];
  let value = 640;
  for (let i = 0; i < 36; i += 1) {
    value += (rnd() - 0.58) * 420;
    out.push(value);
  }
  const diff = account.pnl - out[out.length - 1];
  return out.map((v, i) => v + (diff * (i + 1)) / out.length);
}

export const pot = {
  period: "Period 9",
  snapshot: "Dec 3, 2026",
  prizePool: 13.81,
  closesAt: Date.UTC(2026, 11, 16, 17, 0, 0),
  threshold: 100,
  toGo: 86.19,
  wallets: 4,
  totalFees: 17.27,
  leaderboard: [
    { rank: 1, wallet: "0xb2bd...c9be", fees: 15.41, intoPot: 12.33, tickets: 12, days: 2 },
    { rank: 2, wallet: "0xf592...cd63", fees: 1.85, intoPot: 1.48, tickets: 1, days: 2 },
    { rank: 3, wallet: "0x5530...1f6f", fees: 0.01, intoPot: 0, tickets: 0, days: 1 },
    { rank: 4, wallet: "0xa7bd...2493", fees: 0.01, intoPot: 0, tickets: 0, days: 1 },
  ],
  distribution: [
    { label: "Jackpot", note: "40% · 1 winner", amount: 5.53 },
    { label: "2nd-5th", note: "7.5% each", amount: 1.04 },
    { label: "6th-20th", note: "2% each", amount: 0.28 },
  ],
  requirements: [
    "Paper trades do not earn tickets for the live draw.",
    "Trading days: 7 distinct UTC days.",
    "Net builder fees: $5 minimum.",
  ],
  howItWorks: [
    {
      title: "Earn tickets",
      body: "Every $5 of net builder fees earns one ticket. Tickets are provisional until a wallet meets every entry requirement at the snapshot.",
    },
    {
      title: "Multipliers up to 3x",
      body: "Trading on 7 or more distinct UTC days lifts your ticket multiplier, up to 3x for a full period of activity.",
    },
    {
      title: "Winners and claims",
      body: "The pool draws 20 ranks when it closes above the draw threshold. Unclaimed prizes roll into the next period's pool.",
    },
  ],
};