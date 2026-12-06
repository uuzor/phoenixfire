import { createContext, useContext, useMemo, useState } from "react";
import { MARKETS, marketBySymbol } from "@/lib/markets";
import { useLiveMarks } from "@/lib/useLive";

const MarketContext = createContext(null);

// Registry identity is static (Phoenix markets don't move); marks stream over
// WS with the REST fallback inside useLiveMarks. `live === false` means the
// card is showing the registry fallback price.
export function MarketProvider({ children }) {
  const [symbol, setSymbol] = useState(MARKETS[0].symbol);
  const { marks, live } = useLiveMarks(["SOL", "BTC", "ETH"]);

  const value = useMemo(() => {
    const base = marketBySymbol(symbol);
    const mark = marks?.[base.base]?.price;
    const market = {
      ...base,
      markPrice: Number.isFinite(mark) ? mark : base.fallbackPrice,
      live: Number.isFinite(mark) ? live : false,
    };
    return { market, markets: MARKETS, marks, symbol, setSymbol };
  }, [symbol, marks, live]);

  return <MarketContext.Provider value={value}>{children}</MarketContext.Provider>;
}

export function useMarket() {
  const context = useContext(MarketContext);
  if (!context) throw new Error("useMarket must be used within MarketProvider");
  return context;
}
