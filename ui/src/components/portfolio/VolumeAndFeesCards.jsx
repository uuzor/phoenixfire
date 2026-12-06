import { ArrowUpRight } from "lucide-react";
import { toast } from "sonner";
import { feeRates, fmtNum, volume14d } from "@/data/demo";

export default function VolumeAndFeesCards() {
  return (
    <div className="space-y-3">
      <section className="rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-4">
        <h2 className="text-[12.5px] text-white/55">14-day volume</h2>
        <p className="tnum mt-4 font-heading text-[1.65rem] font-semibold tracking-tight text-white">
          ${fmtNum(volume14d)}
        </p>
        <button
          type="button"
          onClick={() =>
            toast("Demo data", { description: "Trade history opens on the Balances panel below." })
          }
          className="mt-2 inline-flex items-center gap-1 text-[11.5px] text-[#4a9eff] transition-colors hover:text-[#7cb8ff]"
        >
          View trades
          <ArrowUpRight className="h-3 w-3" />
        </button>
      </section>

      <section className="rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-4">
        <h2 className="text-[12.5px] text-white/55">Perps fees</h2>
        <div className="mt-4 space-y-2.5">
          <div className="flex items-baseline justify-between">
            <span className="text-[11.5px] text-white/35">Taker</span>
            <span className="tnum text-[12.5px] text-white/85">{feeRates.taker.toFixed(4)}%</span>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-[11.5px] text-white/35">Maker</span>
            <span className="tnum text-[12.5px] text-white/85">{feeRates.maker.toFixed(4)}%</span>
          </div>
        </div>
      </section>
    </div>
  );
}