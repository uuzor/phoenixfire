import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { toast } from "sonner";
import AppShell from "@/components/layout/AppShell";
import PotLeaderboard from "@/components/pot/PotLeaderboard";
import PotSidebar from "@/components/pot/PotSidebar";
import PotSummary from "@/components/pot/PotSummary";
import { pot } from "@/data/demo";

export const Route = createFileRoute("/pot")({
  head: () => ({
    meta: [
      { title: "The Pot · Stratium" },
      { name: "description", content: "Period prize pool, leaderboard and draw rules for The Pot." },
    ],
  }),
  component: PotPage,
});

function PotPage() {
  return (
    <AppShell>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-tight md:text-[1.75rem]">
            The Pot
          </h1>
          <p className="mt-1 text-[12px] text-white/35">
            {pot.period} - {pot.snapshot} snapshot
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              toast("Live draw", { description: "The draw opens when Period 9 closes on Dec 16." })
            }
            className="inline-flex items-center gap-1 rounded-full border border-white/15 px-4 py-2 text-[12.5px] text-white/85 transition-colors hover:border-white/30 hover:text-white"
          >
            View live draw
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
          <Link
            to="/trade"
            className="rounded-full bg-white px-4 py-2 text-[12.5px] font-medium text-black transition-colors hover:bg-white/90"
          >
            Trade perps
          </Link>
        </div>
      </div>

      <div className="mt-4">
        <PotSummary />
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,1fr)_340px]">
        <PotLeaderboard />
        <PotSidebar />
      </div>
    </AppShell>
  );
}