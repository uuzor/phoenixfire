import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { MARKETS, marketBySymbol, mergeLiveMarkets, setLiveMarkets } from "@/lib/markets";
import { getExchangeMarkets } from "@/lib/market-data";
import { useLiveMarks } from "@/lib/useLive";

const MarketContext = createContext(null);

// Registry identity is static as a fallback (the majors), but the full list
// is fetched live from Phoenix at runtime: getExchangeMarkets returns every
// active perp market, merged with display metadata in markets.js and
// registered module-wide so marketBySymbol works everywhere (order params,
// position display). Live marks stream for the whole list over the shared
// WS; `live === false` means the card is showing a fallback price.
export function MarketProvider({ children }) {
  const [symbol, setSymbol] = useState(MARKETS[0].symbol);
  const [configs, setConfigs] = useState(null);

  useEffect(() => {
    let done = false;
    (async () => {
      try {
        const list = await getExchangeMarkets();
        if (!done && Array.isArray(list) && list.length) setConfigs(list);
      } catch {
        /* offline — static fallback trio stays */
      }
    })();
    return () => {
      done = true;
    };
  }, []);

  const bases = useMemo(
    () => (configs?.length ? configs.map((c) => c.symbol) : MARKETS.map((m) => m.base)),
    [configs],
  );
  const { marks, live } = useLiveMarks(bases);

  const markets = useMemo(
    () => (configs?.length ? mergeLiveMarkets(configs, marks) : MARKETS),
    [configs, marks],
  );

  // Register module-wide (outside render) so marketBySymbol / ticksToUsd
  // resolve every live market, not just the static trio.
  useEffect(() => {
    if (configs?.length) setLiveMarkets(markets);
  }, [configs, markets]);

  const value = useMemo(() => {
    const base = marketBySymbol(symbol);
    const mark = marks?.[base.base]?.price;
    const market = {
      ...base,
      markPrice: Number.isFinite(mark) ? mark : base.fallbackPrice,
      live: Number.isFinite(mark) ? live : false,
    };
    return { market, markets, marks, symbol, setSymbol };
  }, [symbol, marks, markets, live]);

  return <MarketContext.Provider value={value}>{children}</MarketContext.Provider>;
}

export function useMarket() {
  const context = useContext(MarketContext);
  if (!context) throw new Error("useMarket must be used within MarketProvider");
  return context;
}
