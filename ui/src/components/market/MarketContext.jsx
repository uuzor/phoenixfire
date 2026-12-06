import { createContext, useContext, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { MARKETS } from "@/lib/markets";
import { getMarks } from "@/lib/market-data";

const MarketContext = createContext(null);

// Registry identity is static (Phoenix markets don't move); only the mark
// price is live, refreshed every 15s. While the first fetch is in flight (or
// if the quote API is down) the registry fallbackPrice is shown, so SSR and
// offline states still render a coherent terminal.
export function MarketProvider({ children }) {
  const [symbol, setSymbol] = useState(MARKETS[0].symbol);

  const marksQuery = useQuery({
    queryKey: ["marks"],
    queryFn: () => getMarks(),
    refetchInterval: 15_000,
    staleTime: 10_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const value = useMemo(() => {
    const base = MARKETS.find((item) => item.symbol === symbol) || MARKETS[0];
    const live = marksQuery.data?.[base.base]?.price;
    const market = {
      ...base,
      markPrice: Number.isFinite(live) ? live : base.fallbackPrice,
      live: Number.isFinite(live),
    };
    return { market, markets: MARKETS, marks: marksQuery.data ?? {}, symbol, setSymbol };
  }, [symbol, marksQuery.data]);

  return <MarketContext.Provider value={value}>{children}</MarketContext.Provider>;
}

export function useMarket() {
  const context = useContext(MarketContext);
  if (!context) throw new Error("useMarket must be used within MarketProvider");
  return context;
}
