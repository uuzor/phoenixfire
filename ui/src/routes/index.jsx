import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import BrandMark from "@/components/layout/BrandMark";
import FeatureGrid from "@/components/landing/FeatureGrid";
import Hero from "@/components/landing/Hero";
import HowItWorks from "@/components/landing/HowItWorks";
import LandingNav from "@/components/landing/LandingNav";
import StrategiesShowcase from "@/components/landing/StrategiesShowcase";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Stratium — Automated perps on Phoenix" },
      {
        name: "description",
        content:
          "Stratium is a non-custodial terminal for Phoenix perpetuals: session-key automation across 115+ crypto, equity, FX and metals markets, real deposits and pre-sign review on every order.",
      },
    ],
  }),
  component: LandingPage,
});

function LandingPage() {
  return (
    <div className="min-h-screen bg-[#0a0a0a] text-white">
      <LandingNav />
      <Hero />
      <StrategiesShowcase />
      <HowItWorks />
      <FeatureGrid />

      <section className="border-b border-white/[0.06]">
        <div className="mx-auto w-full max-w-[1200px] px-5 py-16 md:px-8 md:py-20">
          <div className="flex flex-col items-start justify-between gap-6 rounded-2xl border border-white/[0.08] bg-[#0c0c0c] p-6 md:flex-row md:items-center md:p-10">
            <div>
              <h2 className="text-[clamp(1.6rem,3.4vw,2.2rem)] font-semibold leading-tight tracking-tight">
                Put your first strategy to work.
              </h2>
              <p className="mt-2 max-w-[46ch] text-[13.5px] leading-relaxed text-white/45">
                Connect a wallet, fund your trader account, and authorize a scoped
                session key — or place a manual order in seconds. Start small.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <Link
                to="/trade"
                className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-3 text-[12.5px] font-semibold text-black transition-colors hover:bg-white/90"
              >
                Launch terminal
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/traders"
                className="inline-flex items-center rounded-full border border-white/15 px-5 py-3 text-[12.5px] text-white/80 transition-colors hover:border-white/30 hover:text-white"
              >
                Explore traders
              </Link>
            </div>
          </div>
        </div>
      </section>

      <footer className="mx-auto flex w-full max-w-[1200px] flex-col gap-3 px-5 py-8 text-[11.5px] text-white/30 sm:flex-row sm:items-center sm:justify-between md:px-8">
        <div className="flex items-center gap-2">
          <BrandMark className="h-4 w-4" />
          <span>Stratium · built on Phoenix</span>
        </div>
        <p>Live on Solana mainnet. Perpetuals are risky — never trade more than you can afford to lose.</p>
      </footer>
    </div>
  );
}
