import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import AppShell from "@/components/layout/AppShell";
import BottomPanel from "@/components/shared/BottomPanel";
import ChartPanel from "@/components/trade/ChartPanel";
import MarketBar from "@/components/trade/MarketBar";
import OrderBook from "@/components/trade/OrderBook";
import OrderForm from "@/components/trade/OrderForm";
import TradeViewToggle from "@/components/trade/TradeViewToggle";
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
      <div className="mt-3 grid gap-3 lg:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_300px_336px]">
        <div className={`lg:col-span-2 xl:col-span-1 ${showCharts ? "block" : "hidden lg:block"}`}>
          <ChartPanel />
        </div>
        <div className={showCharts ? "block" : "hidden lg:block"}>
          <OrderBook />
        </div>
        <div className={showTrade ? "block" : "hidden lg:block"}>
          <OrderForm onPlace={placeOrder} buyingPowerUsd={buyingPowerUsd} />
        </div>
      </div>
      <div className={`mt-3 ${showTrade ? "block" : "hidden"} lg:block`}>
        <BottomPanel orders={orders} portfolio={portfolio} marks={marks} buyingPowerUsd={buyingPowerUsd} solMark={solMark} />
      </div>
    </>
  );
}
