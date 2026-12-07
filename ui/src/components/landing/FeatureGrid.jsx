import { Activity, Eye, KeyRound, Layers, Search, Wallet } from "lucide-react";

const FEATURES = [
  {
    Icon: KeyRound,
    title: "Automation without custody",
    body: "Delegate a scoped session key — stop-loss and position authority only, with expiry and an action budget — plus a SOL fee float, and your trailing, iceberg and chase strategies run while your browser is closed.",
  },
  {
    Icon: Layers,
    title: "115+ live perps",
    body: "The full venue list — crypto, equities, FX and metals — pulled from Phoenix at runtime, each with live marks, funding and leverage tiers.",
  },
  {
    Icon: Wallet,
    title: "Real deposits",
    body: "Fund your trader account with 7 whitelisted collaterals — SOL, USDC, cbBTC, wETH and more — in one owner-signed transaction.",
  },
  {
    Icon: Search,
    title: "Trader discovery",
    body: "Rank the venue's traders on-chain — positions, trade history, realized PnL, funding — and learn from wallets that perform.",
  },
  {
    Icon: Eye,
    title: "Pre-sign review",
    body: "Every order shows notional, margin, venue and builder fees before anything is signed. Minimums and balances are checked first.",
  },
  {
    Icon: Activity,
    title: "A book that moves",
    body: "Eleven levels deep on each side, with a live tape of recent fills, spread at a glance and TradingView-grade charts.",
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

        <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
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
