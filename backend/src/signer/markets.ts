/** Market registry for the signer service (standalone copy; the UI keeps its
 * own in ui/src/lib/markets.js). Source of truth on chain is the perp asset
 * map; tick params below are fallbacks until the exchange snapshot loads. */
export interface ServiceMarket {
  symbol: string;
  assetId: number;
  market: string;
  tickSize: number;
  baseLotsDecimals: number;
  maxLeverage: number;
}

export const SERVICE_MARKETS: ServiceMarket[] = [
  { symbol: "SOL", assetId: 0, market: "71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2", tickSize: 100, baseLotsDecimals: 2, maxLeverage: 20 },
  { symbol: "BTC", assetId: 1, market: "AXFz1MuzMUBHi5UKJuK3FDCQz73o3rSzubGU2mPr4LLU7", tickSize: 100, baseLotsDecimals: 4, maxLeverage: 40 },
  { symbol: "ETH", assetId: 2, market: "9u7aqptdRFbsnnoHtjK13E5JkeM14EW5fAKTRPidVF88", tickSize: 100, baseLotsDecimals: 3, maxLeverage: 25 },
];

export function serviceMarket(symbol: string): ServiceMarket {
  const m = SERVICE_MARKETS.find((x) => x.symbol === symbol) ?? SERVICE_MARKETS[0];
  if (!m) throw new Error(`unknown market ${symbol}`);
  return m;
}
