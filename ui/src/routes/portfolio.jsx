import { createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";
import AppShell from "@/components/layout/AppShell";
import AccountSummaryCard from "@/components/portfolio/AccountSummaryCard";
import AccountValueCard from "@/components/portfolio/AccountValueCard";
import VolumeAndFeesCards from "@/components/portfolio/VolumeAndFeesCards";
import BottomPanel from "@/components/shared/BottomPanel";

export const Route = createFileRoute("/portfolio")({
  head: () => ({
    meta: [
      { title: "Portfolio · Stratium" },
      {
        name: "description",
        content: "Your paper wallet: account equity, margin, volume and P&L over time.",
      },
    ],
  }),
  component: PortfolioPage,
});

function PortfolioPage() {
  return (
    <AppShell>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="font-heading text-2xl font-semibold tracking-tight md:text-[1.75rem]">
          Portfolio
        </h1>
        <button
          type="button"
          onClick={() => toast("Paper wallet", { description: "Deposits are disabled in this demo." })}
          className="rounded-full bg-white px-4 py-2 text-[12.5px] font-medium text-black transition-colors hover:bg-white/90"
        >
          Deposit
        </button>
      </div>

      <div className="mt-4 grid gap-3 lg:grid-cols-3">
        <VolumeAndFeesCards />
        <AccountSummaryCard />
        <AccountValueCard />
      </div>

      <div className="mt-3">
        <BottomPanel exportable />
      </div>
    </AppShell>
  );
}