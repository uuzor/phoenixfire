import { Link } from "@tanstack/react-router";
import { ArrowRight, ShieldCheck } from "lucide-react";
import MarketPreview from "@/components/landing/MarketPreview";

export default function Hero() {
  return (
    <section aria-label="Stratium overview" className="relative overflow-hidden border-b border-white/[0.06]">
      <div aria-hidden="true" className="landing-glow pointer-events-none absolute inset-0" />

      <div className="relative mx-auto w-full max-w-[1200px] px-5 py-14 md:px-8 md:py-20">
        <div className="flex flex-col gap-10 lg:grid lg:grid-cols-[minmax(0,1fr)_47%] lg:items-stretch lg:gap-12">
          <div className="flex flex-col justify-between gap-10">
            <h1 className="text-[clamp(2.5rem,7.2vw,4.5rem)] font-semibold leading-[0.95] tracking-[-0.035em]">
              Perps without
              <br className="hidden sm:block" /> the noise.
            </h1>

            <div className="flex flex-col items-start gap-6">
              <p className="max-w-[40ch] text-[15px] leading-relaxed text-white/60 md:max-w-[34ch] md:text-[16.5px]">
                A perpetual futures terminal for six crypto markets. A live order book, one-tap
                leverage and a paper USDC wallet. No sign-up, no real risk.
              </p>

              <Link
                to="/trade"
                className="group inline-flex items-center gap-3 rounded-full border border-white/50 px-6 py-3.5 text-[12px] font-medium uppercase tracking-[0.14em] text-white transition-colors hover:border-white hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40"
              >
                Continue to app
                <ArrowRight
                  className="h-4 w-4 transition-transform group-hover:translate-x-1"
                  strokeWidth={1.6}
                />
              </Link>

              <span className="inline-flex items-center gap-1.5 text-[11px] text-white/35">
                <ShieldCheck className="h-3.5 w-3.5 text-[#00c087]" />
                Paper funds only · no account needed
              </span>
            </div>
          </div>

          <MarketPreview />
        </div>
      </div>
    </section>
  );
}