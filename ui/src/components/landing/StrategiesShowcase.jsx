import { Link } from "@tanstack/react-router";
import { ArrowRight, Layers, Snowflake, TrendingUp } from "lucide-react";

const STRATEGIES = [
  {
    Icon: TrendingUp,
    name: "Trailing",
    tag: "Stop & take-profit that follow",
    body: "Set a distance in basis points. The session service ratchets your stop up (or take-profit down) as the mark moves — locking gains while you sleep.",
  },
  {
    Icon: Layers,
    name: "Iceberg",
    tag: "Size without the footprint",
    body: "Split a large order into small post-only slices. Only one slice rests on the book at a time, so you never advertise your full size.",
  },
  {
    Icon: Snowflake,
    name: "Chase",
    tag: "Bids and offers that follow",
    body: "Post passive quotes that re-peg inside your max distance as the market drifts. Earn maker fills instead of crossing the spread.",
  },
];

export default function StrategiesShowcase() {
  return (
    <section aria-label="Autonomous strategies" className="border-b border-white/[0.06] bg-white/[0.015]">
      <div className="mx-auto w-full max-w-[1200px] px-5 py-16 md:px-8 md:py-20">
        <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div className="max-w-[54ch]">
            <p className="text-[11px] uppercase tracking-[0.14em] text-[#00c087]">The wedge</p>
            <h2 className="mt-3 text-[clamp(1.7rem,3.6vw,2.4rem)] font-semibold leading-tight tracking-tight">
              Three strategies, zero screen time.
            </h2>
            <p className="mt-3 max-w-[52ch] text-[13.5px] leading-relaxed text-white/45">
              Authorize a scoped session key once — stop-loss and position authority
              only, with an expiry and an action budget — and the session engine
              works your orders around the clock. Revoke anytime.
            </p>
          </div>
          <Link
            to="/trade"
            className="group inline-flex shrink-0 items-center gap-2 text-[12px] font-medium uppercase tracking-[0.14em] text-white/70 transition-colors hover:text-white"
          >
            Try one live
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
          </Link>
        </div>

        <div className="mt-8 grid gap-3 md:grid-cols-3">
          {STRATEGIES.map(({ Icon, name, tag, body }) => (
            <div
              key={name}
              className="flex flex-col rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-5 transition-colors hover:border-[#00c087]/30"
            >
              <span className="grid h-9 w-9 place-items-center rounded-lg bg-[#00c087]/10 text-[#00c087]">
                <Icon className="h-4 w-4" strokeWidth={1.9} />
              </span>
              <h3 className="mt-4 text-[15px] font-semibold tracking-tight">{name}</h3>
              <p className="mt-0.5 text-[11px] uppercase tracking-[0.1em] text-[#00c087]/80">{tag}</p>
              <p className="mt-2.5 text-[12.5px] leading-relaxed text-white/45">{body}</p>
              <p className="mt-auto pt-4 text-[10.5px] uppercase tracking-[0.1em] text-white/25">
                Runs on session key
              </p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
