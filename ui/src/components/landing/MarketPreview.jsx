import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { fmtNum } from "@/data/demo";
import { marketBySymbol } from "@/lib/markets";
import { getMarks } from "@/lib/market-data";
import TokenIcon from "@/components/shared/TokenIcon";

const SPOTLIGHT = [
  { base: "SOL", tint: "#14f195" },
  { base: "BTC", tint: "#f7931a" },
  { base: "ETH", tint: "#8c8cf0" },
  { base: "XRP", tint: "#25a4e8" },
  { base: "HYPE", tint: "#50d2c1" },
  { base: "NVDA", tint: "#76b900" },
];

// Live venue snapshot card. Prices stream from Phoenix on mount (SSR-safe:
// effects only); registry fallbacks hold the layout until the first quote.
export default function MarketPreview() {
  const [marks, setMarks] = useState(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    let done = false;
    (async () => {
      try {
        const m = await getMarks({ data: { symbols: SPOTLIGHT.map((s) => s.base) } });
        if (!done && m && Object.keys(m).length) {
          setMarks(m);
          setLive(true);
        }
      } catch {
        /* fallbacks hold */
      }
    })();
    return () => {
      done = true;
    };
  }, []);

  return (
    <Link
      to="/trade"
      aria-label="Open the Stratium trading terminal"
      className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-white/10 bg-[#0c0c0c]/90 p-4 shadow-[0_24px_70px_rgba(0,0,0,0.6)] transition-colors hover:border-white/20 md:p-5"
    >
      <div>
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[10.5px] uppercase tracking-[0.12em] text-white/40">
            <span className={`h-1.5 w-1.5 rounded-full ${live ? "bg-[#00c087]" : "bg-white/25"}`} />
            {live ? "Live on Phoenix" : "Connecting…"}
          </span>
          <span className="rounded border border-white/10 px-1.5 py-0.5 text-[9px] uppercase tracking-[0.1em] text-white/35">
            Mainnet
          </span>
        </div>

        <div className="mt-4 border-t border-white/[0.07] pt-1.5">
          {SPOTLIGHT.map(({ base, tint }) => {
            const meta = marketBySymbol(base);
            const px = marks?.[base]?.price;
            const price = Number.isFinite(px) ? px : meta.fallbackPrice;
            return (
              <div key={base} className="flex items-center gap-2.5 py-1.5">
                <TokenIcon base={base} glyph={meta.icon} tint={meta.iconTint ?? tint} size={28} />
                <span className="min-w-0 flex-1 text-[12px] font-medium">
                  {base}
                  <span className="text-white/25"> / USDC</span>
                </span>
                <span className="tnum text-[12px] text-white/85">
                  {fmtNum(price, meta.dp)}
                </span>
                <span className="tnum w-[64px] text-right text-[10px] text-white/30">
                  {meta.leverageLabel}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-white/[0.07] pt-3 text-[11px] text-white/40">
        <span>115+ markets · up to 100x</span>
        <span className="inline-flex items-center gap-1 text-white/70 transition-colors group-hover:text-white">
          Open terminal
          <ArrowUpRight className="h-3.5 w-3.5" />
        </span>
      </div>
    </Link>
  );
}
