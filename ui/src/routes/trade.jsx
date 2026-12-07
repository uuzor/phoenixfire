import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import AppShell from "@/components/layout/AppShell";
import BottomPanel from "@/components/shared/BottomPanel";
import ChartPanel from "@/components/trade/ChartPanel";
import MarketBar from "@/components/trade/MarketBar";
import OrderBook from "@/components/trade/OrderBook";
import OrderForm from "@/components/trade/OrderForm";
import TradeViewToggle from "@/components/trade/TradeViewToggle";
import TradePageSkeleton, { TRADE_GRID_CLASSES } from "@/components/trade/TradeSkeleton";
import { useMarket } from "@/components/market/MarketContext";
import { usePortfolio, LAMPORTS_PER_SOL } from "@/lib/usePortfolio";
import { fmtNum } from "@/data/demo";

export const Route = createFileRoute("/trade")({
  head: () => ({
    meta: [
      { title: "Trade · Stratium" },
      { name: "description", content: "Trade perpetual futures on Phoenix (Solana mainnet)." },
    ],
  }),
  component: TradePage,
});

function TradePage() {
  const [orders, setOrders] = useState([]);
  const [mobileView, setMobileView] = useState("charts");

  return (
    <AppShell subbar={<MarketBar />}>
      <TradeViewToggle value={mobileView} onChange={setMobileView} />
      <TradeContent orders={orders} setOrders={setOrders} mobileView={mobileView} />
    </AppShell>
  );
}

function TradeContent({ orders, setOrders, mobileView }) {
  const showCharts = mobileView === "charts";
  const showTrade = mobileView === "trade";
  const { market, markets, marks } = useMarket();
  const portfolio = usePortfolio();

  // Page skeleton until the first live feed lands (or a timeout, after which
  // the panels' registry/demo fallbacks render instead of hanging forever).
  const [liveIn, setLiveIn] = useState({ chart: false, book: false });
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setExpired(true), 9000);
    return () => clearTimeout(t);
  }, []);
  const markLive = (key) => setLiveIn((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  const ready = expired || liveIn.chart || liveIn.book;

  const solMark = marks?.SOL?.price ?? markets.find((m) => m.base === "SOL")?.fallbackPrice ?? 0;
  const collateralSol = (portfolio.data?.collateralLamports ?? 0) / LAMPORTS_PER_SOL;
  const buyingPowerUsd = useMemo(
    () => collateralSol * solMark * market.maxLeverage,
    [collateralSol, solMark, market.maxLeverage],
  );

  const placeOrder = (order) => {
    setOrders((prev) => [
      { ...order, id: `${order.side}-${order.type}-${prev.length + 1}`, status: order.sig ? "Confirmed" : order.status },
      ...prev,
    ]);
    if (!order.sig) return;
    toast.success(
      `${order.symbol} · ${order.side === "long" ? "Long" : "Short"} ${fmtNum(order.size)} USDC`,
      { description: `${order.detail ?? order.strategy ?? order.type} · confirmed on mainnet.` },
    );
    portfolio.refetch();
  };

  return (
    <>
      {!ready && <TradePageSkeleton />}
      {/* Panels mount immediately (hooks start fetching) but stay hidden
          until the first live feed lands — no unmount/remount WS churn. */}
      <div className={ready ? "contents" : "hidden"}>
        <div className={TRADE_GRID_CLASSES}>
          <div className={`min-w-0 ${showCharts ? "block" : "hidden lg:block"}`}>
            <ChartPanel onLive={() => markLive("chart")} orders={orders} legs={portfolio.legs} />
          </div>
          <div className={`min-w-0 ${showCharts ? "block" : "hidden lg:block"}`}>
            <OrderBook onLive={() => markLive("book")} />
          </div>
          <div className={`min-w-0 ${showTrade ? "block" : "hidden lg:block"}`}>
            <OrderForm onPlace={placeOrder} buyingPowerUsd={buyingPowerUsd} />
          </div>
        </div>
        <div className={`mt-1 ${showTrade ? "block" : "hidden"} lg:block`}>
          <BottomPanel orders={orders} portfolio={portfolio} marks={marks} buyingPowerUsd={buyingPowerUsd} solMark={solMark} />
        </div>
      </div>
    </>
  );
}
