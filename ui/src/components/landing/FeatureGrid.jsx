import { Activity, Layers, Wallet, Zap } from "lucide-react";

const FEATURES = [
  {
    Icon: Layers,
    title: "Every Phoenix perp",
    body: "The full live venue list — crypto, equities, FX and metals — each with its own price, funding and max leverage.",
  },
  {
    Icon: Zap,
    title: "One-tap leverage",
    body: "Slide from 1x to 50x. Presets apply instantly, so the ticket never makes you confirm twice.",
  },
  {
    Icon: Activity,
    title: "A book that moves",
    body: "Eleven levels deep on each side, with a live tape of recent fills and spread at a glance.",
  },
  {
    Icon: Wallet,
    title: "Paper wallet, real flow",
    body: "Long or short with market, limit and TP/SL orders, then track margin and fills in the portfolio.",
  },
];

export default function FeatureGrid() {
  return (
    <section className="border-b border-white/[0.06]">
      <div className="mx-auto w-full max-w-[1200px] px-5 py-16 md:px-8 md:py-20">
        <div className="max-w-[54ch]">
          <p className="text-[11px] uppercase tracking-[0.14em] text-[#00c087]">The terminal</p>
          <h2 className="mt-3 text-[clamp(1.7rem,3.6vw,2.4rem)] font-semibold leading-tight tracking-tight">
            Everything you need to trade, nothing you don&apos;t.
          </h2>
        </div>

        <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map(({ Icon, title, body }) => (
            <div
              key={title}
              className="rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-4 transition-colors hover:border-white/15"
            >
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-[#00c087]/10 text-[#00c087]">
                <Icon className="h-4 w-4" strokeWidth={1.9} />
              </span>
              <h3 className="mt-3 text-[13px] font-semibold tracking-tight">{title}</h3>
              <p className="mt-1.5 text-[12px] leading-relaxed text-white/45">{body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}