import { createFileRoute } from "@tanstack/react-router";
import AppShell from "@/components/layout/AppShell";
import AccountSummaryCard from "@/components/portfolio/AccountSummaryCard";
import AccountValueCard from "@/components/portfolio/AccountValueCard";
import PositionsAndFeesCards from "@/components/portfolio/PositionsAndFeesCards";
import BottomPanel from "@/components/shared/BottomPanel";
import { useMarket } from "@/components/market/MarketContext";
import { usePortfolio, LAMPORTS_PER_SOL } from "@/lib/usePortfolio";
import { MARKETS } from "@/lib/markets";

export const Route = createFileRoute("/portfolio")({
  head: () => ({
    meta: [
      { title: "Portfolio · Stratium" },
      {
        name: "description",
        content: "Your Phoenix perpetuals account: collateral, positions, fees.",
      },
    ],
  }),
  component: PortfolioPage,
});

function PortfolioPage() {
  // Hooks that need MarketProvider live in PortfolioContent below: the
  // provider is mounted by AppShell, so this outer component must stay
  // hook-free (same split as the trade route's TradePage/TradeContent).
  return (
    <AppShell>
      <PortfolioContent />
    </AppShell>
  );
}

function PortfolioContent() {
  const { marks } = useMarket();
  const portfolio = usePortfolio();
  const solEntry = MARKETS.find((m) => m.base === "SOL");
  const solMark = marks?.SOL?.price ?? solEntry?.fallbackPrice ?? 0;
  const collateralSol = (portfolio.data?.collateralLamports ?? 0) / LAMPORTS_PER_SOL;
  const buyingPowerUsd = collateralSol * solMark * (solEntry?.maxLeverage ?? 20);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-heading text-2xl font-semibold tracking-tight md:text-[1.75rem]">
          Portfolio
        </h1>
        <p className="text-[11px] text-white/35">
          Live on-chain state · {portfolio.connected ? (portfolio.exists ? "trader account found" : "no trader account yet") : "wallet not connected"}
        </p>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3">
        <AccountSummaryCard portfolio={portfolio} solMark={solMark} buyingPowerUsd={buyingPowerUsd} />
        <AccountValueCard portfolio={portfolio} solMark={solMark} />
        <PositionsAndFeesCards portfolio={portfolio} marks={marks} />
      </div>

      <div className="mt-3">
        <BottomPanel portfolio={portfolio} marks={marks} buyingPowerUsd={buyingPowerUsd} solMark={solMark} />
      </div>
    </>
  );
}
