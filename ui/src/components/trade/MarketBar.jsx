import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { fmtNum } from "@/data/demo";
import { useMarket } from "@/components/market/MarketContext";
import MarketSelector from "@/components/market/MarketSelector";

export default function MarketBar() {
  const { market } = useMarket();
  const [open, setOpen] = useState(false);
  const up = market.change24h >= 0;

  const stats = [
    { label: "Oracle", value: `$${fmtNum(market.oraclePrice, market.dp)}` },
    { label: "24h volume", value: market.volume24h },
    { label: "Open interest", value: market.openInterest },
    { label: "Funding / 1h", value: market.funding },
  ];

  return (
    <>
      <div className="border-b border-white/[0.06] bg-[#0a0a0a]">
        <div className="no-scrollbar mx-auto flex max-w-[1600px] items-center gap-3 overflow-x-auto px-3 py-2 md:gap-5 md:px-6">
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="group flex shrink-0 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] py-1.5 pl-1.5 pr-2 transition-colors hover:border-white/20 hover:bg-white/[0.06]"
            aria-label={`Change market, currently ${market.symbol}`}
          >
            <span
              className="grid h-6 w-6 place-items-center rounded-full text-[12px] font-semibold"
              style={{ backgroundColor: `${market.iconTint}22`, color: market.iconTint }}
            >
              {market.icon}
            </span>
            <span className="font-heading text-[13px] font-semibold tracking-tight">
              {market.symbol}
            </span>
            <span className="rounded border border-[#00c087]/30 bg-[#00c087]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#00c087]">
              {market.leverageLabel}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-white/40" />
          </button>

          <div className="flex shrink-0 items-baseline gap-1.5">
            <span className="tnum text-[13px] font-semibold">
              {fmtNum(market.markPrice, market.dp)}
            </span>
            <span className={`tnum text-[11px] ${up ? "text-[#00c087]" : "text-[#ff6b6b]"}`}>
              {up ? "+" : ""}
              {market.change24h.toFixed(2)}%
            </span>
          </div>

          <span className="h-4 w-px shrink-0 bg-white/10" />

          {stats.map((stat) => (
            <div key={stat.label} className="flex shrink-0 items-baseline gap-1.5">
              <span className="text-[11px] text-white/35">{stat.label}</span>
              <span className="tnum text-[12px] text-white/80">{stat.value}</span>
            </div>
          ))}
        </div>
      </div>

      <MarketSelector open={open} onOpenChange={setOpen} />
    </>
  );
}