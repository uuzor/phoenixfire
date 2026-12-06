import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import { account, fmtNum, markets } from "@/data/demo";

export default function MarketPreview() {
  return (
    <Link
      to="/trade"
      aria-label="Open the Stratium trading terminal"
      className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-white/10 bg-[#0c0c0c]/90 p-4 shadow-[0_24px_70px_rgba(0,0,0,0.6)] transition-colors hover:border-white/20 md:p-5"
    >
      <div>
        <div className="flex items-center justify-between">
          <span className="inline-flex items-center gap-1.5 text-[10.5px] uppercase tracking-[0.12em] text-white/40">
            <span className="h-1.5 w-1.5 rounded-full bg-[#00c087]" />
            Live demo
          </span>
          <span className="rounded border border-white/10 px-1.5 py-0.5 text-[9px] uppercase tracking-[0.1em] text-white/35">
            Paper
          </span>
        </div>

        <div className="mt-4 flex items-end justify-between gap-3">
          <div>
            <p className="text-[10px] uppercase tracking-[0.12em] text-white/35">Account equity</p>
            <p className="tnum mt-1 text-[26px] font-semibold leading-none tracking-tight">
              ${fmtNum(account.equity)}
            </p>
          </div>
          <div className="text-right">
            <p className="tnum text-[12px] text-[#ff6b6b]">{fmtNum(account.pnl)}</p>
            <p className="mt-0.5 text-[9px] uppercase tracking-[0.1em] text-white/30">Unrealised P&amp;L</p>
          </div>
        </div>

        <div className="mt-4 border-t border-white/[0.07] pt-1.5">
          {markets.slice(0, 3).map((item) => {
            const up = item.change24h >= 0;
            return (
              <div key={item.symbol} className="flex items-center gap-2.5 py-1.5">
                <span
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-[12px] font-semibold"
                  style={{ backgroundColor: `${item.iconTint}22`, color: item.iconTint }}
                >
                  {item.icon}
                </span>
                <span className="min-w-0 flex-1 text-[12px] font-medium">
                  {item.base}
                  <span className="text-white/25"> / USDC</span>
                </span>
                <span className="tnum text-[12px] text-white/85">
                  {fmtNum(item.markPrice, item.dp)}
                </span>
                <span
                  className={`tnum w-[52px] text-right text-[11px] ${up ? "text-[#00c087]" : "text-[#ff6b6b]"}`}
                >
                  {up ? "+" : ""}
                  {item.change24h.toFixed(2)}%
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-white/[0.07] pt-3 text-[11px] text-white/40">
        <span>{markets.length} markets · 50x max</span>
        <span className="inline-flex items-center gap-1 text-white/70 transition-colors group-hover:text-white">
          Open terminal
          <ArrowUpRight className="h-3.5 w-3.5" />
        </span>
      </div>
    </Link>
  );
}