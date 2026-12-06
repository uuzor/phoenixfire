import { useState } from "react";
import BalancesPanel from "@/components/shared/panels/BalancesPanel";
import EmptyPanel from "@/components/shared/panels/EmptyPanel";
import OrdersPanel from "@/components/shared/panels/OrdersPanel";
import PositionsPanel from "@/components/shared/panels/PositionsPanel";

const TABS = [
  "Balances",
  "Positions",
  "Open orders",
  "Trade history",
  "Funding history",
  "Order history",
  "Activity",
];

const EMPTY = {
  "Trade history": "No fills yet in this period.",
  "Funding history": "No funding payments yet.",
  "Order history": "No past orders.",
  Activity: "No account activity yet.",
};

export default function BottomPanel({ defaultTab = "Balances", orders = [], portfolio = null, marks = {}, buyingPowerUsd = 0, solMark = 0 }) {
  const [tab, setTab] = useState(defaultTab);

  return (
    <section className="overflow-hidden rounded-xl border border-white/[0.07] bg-[#0c0c0c]">
      <div className="no-scrollbar flex items-center gap-1 overflow-x-auto border-b border-white/[0.06] px-2">
        {TABS.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setTab(item)}
            className={`relative shrink-0 px-2.5 py-2.5 text-[12px] transition-colors ${
              tab === item ? "text-white" : "text-white/40 hover:text-white/70"
            }`}
          >
            {item}
            {tab === item && <span className="absolute inset-x-2 bottom-0 h-px bg-white" />}
          </button>
        ))}
      </div>

      <div className="min-h-[120px] overflow-x-auto">
        {tab === "Balances" && <BalancesPanel portfolio={portfolio} buyingPowerUsd={buyingPowerUsd} solMark={solMark} />}
        {tab === "Positions" && <PositionsPanel positions={portfolio?.positions} marks={marks} />}
        {tab === "Open orders" && <OrdersPanel orders={orders} legs={portfolio?.legs ?? []} />}
        {tab !== "Balances" && tab !== "Positions" && tab !== "Open orders" && (
          <EmptyPanel message={EMPTY[tab]} />
        )}
      </div>
    </section>
  );
}
