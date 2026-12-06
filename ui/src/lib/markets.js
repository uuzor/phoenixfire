// Market registry: the only perps this app trades. Source of truth for static
// market identity is the on-chain perp asset map (see tests/phoenix_fork.py
// `markets()` in the backend repo); live prices come from
// perp-api.phoenix.trade via the getMarks server function.
//
// Only SOL/BTC/ETH are listed: they are the fork-proven books. ARB/DOGE/LINK
// tickers from the old paper demo do not exist on Phoenix.

export const PHOENIX_PROGRAM_ID =
  "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";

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
    market: "AXFz1MuzMUBHi5UKJuK3FDCQz73o3rSzubGU2mPr4LLU7",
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

export function marketBySymbol(symbol) {
  return MARKETS.find((m) => m.symbol === symbol) || MARKETS[0];
}
