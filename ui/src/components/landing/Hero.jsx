import { Link } from "@tanstack/react-router";
import { ArrowRight, KeyRound } from "lucide-react";
import MarketPreview from "@/components/landing/MarketPreview";

const STATS = [
  { value: "115+", label: "live perp markets" },
  { value: "3", label: "autonomous strategies" },
  { value: "100x", label: "max leverage" },
];

export default function Hero() {
  return (
    <section aria-label="Stratium overview" className="relative overflow-hidden border-b border-white/[0.06]">
      <div aria-hidden="true" className="landing-glow pointer-events-none absolute inset-0" />

      <div className="relative mx-auto w-full max-w-[1200px] px-5 py-14 md:px-8 md:py-20">
        <div className="flex flex-col gap-10 lg:grid lg:grid-cols-[minmax(0,1fr)_47%] lg:items-stretch lg:gap-12">
          <div className="flex flex-col justify-between gap-10">
            <div>
              <p className="inline-flex items-center gap-1.5 rounded-full border border-[#00c087]/30 bg-[#00c087]/[0.07] px-3 py-1 text-[10.5px] font-medium uppercase tracking-[0.12em] text-[#00c087]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#00c087]" />
                Session-key automation · Solana mainnet
              </p>
              <h1 className="mt-4 text-[clamp(2.5rem,7.2vw,4.5rem)] font-semibold leading-[0.95] tracking-[-0.035em]">
                Set the trade.
                <br className="hidden sm:block" /> Walk away.
              </h1>
            </div>

            <div className="flex flex-col items-start gap-6">
              <p className="max-w-[40ch] text-[15px] leading-relaxed text-white/60 md:max-w-[38ch] md:text-[16.5px]">
                Stratium runs your trailing, iceberg and chase strategies around the
                clock on scoped session keys — across 115+ Phoenix perps. You approve
                once; it executes for days.
              </p>

              <div className="flex flex-wrap gap-1.5" aria-label="Asset classes">
                {["Crypto", "Equities", "FX", "Metals"].map((c) => (
                  <span
                    key={c}
                    className="rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[10px] uppercase tracking-[0.12em] text-white/45"
                  >
                    {c}
                  </span>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Link
                  to="/trade"
                  className="group inline-flex items-center gap-3 rounded-full bg-white px-6 py-3.5 text-[12px] font-semibold uppercase tracking-[0.14em] text-black transition-colors hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
                >
                  Automate a trade
                  <ArrowRight
                    className="h-4 w-4 transition-transform group-hover:translate-x-1"
                    strokeWidth={1.6}
                  />
                </Link>
                <Link
                  to="/traders"
                  className="inline-flex items-center gap-2 rounded-full border border-white/15 px-6 py-3.5 text-[12px] font-medium uppercase tracking-[0.14em] text-white/80 transition-colors hover:border-white/30 hover:text-white"
                >
                  Explore traders
                </Link>
              </div>

              <span className="inline-flex items-center gap-1.5 text-[11px] text-white/35">
                <KeyRound className="h-3.5 w-3.5 text-[#00c087]" />
                Scoped keys only — expiry + action budget · you sign everything
              </span>

              <dl className="flex gap-8 border-t border-white/[0.07] pt-5">
                {STATS.map((s) => (
                  <div key={s.label}>
                    <dt className="sr-only">{s.label}</dt>
                    <dd className="tnum text-[22px] font-semibold tracking-tight">{s.value}</dd>
                    <dd className="mt-0.5 text-[10.5px] uppercase tracking-[0.1em] text-white/35">{s.label}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>

          <MarketPreview />
        </div>
      </div>
    </section>
  );
}
