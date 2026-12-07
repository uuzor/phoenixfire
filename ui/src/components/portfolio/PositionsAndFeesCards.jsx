import { fmtNum } from "@/data/demo";
import { MARKETS } from "@/lib/markets";
import { BUILDER_FEE_BPS } from "@/lib/phoenix";
import TokenIcon from "@/components/shared/TokenIcon";
import { VENUE_MAKER_FEE, VENUE_TAKER_FEE } from "@/components/trade/order/FeeBadge";

// Open exposure from the on-chain trader account plus the real venue fee
// schedule. No volume figures: 14-day volume needs per-wallet trade history
// pulls, which are not wired yet — this card shows only what is on chain.
export default function PositionsAndFeesCards({ portfolio = {}, marks = {} }) {
  const entries = Object.entries(portfolio?.positions ?? {}).filter(([, lots]) => lots !== 0);
  const notionals = entries.map(([assetId, lots]) => {
    const m = MARKETS.find((x) => String(x.assetId) === String(assetId));
    const px = marks?.[m?.base]?.price ?? 0;
    const baseUnits = Math.abs(Number(lots)) / 10 ** (m?.baseLotsDecimals ?? 2);
    return { m, lots: Number(lots), notional: baseUnits * px };
  });
  const total = notionals.reduce((sum, r) => sum + r.notional, 0);

  return (
    <div className="min-w-0 space-y-3">
      <section className="rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-4">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[12.5px] text-white/55">Open exposure</h2>
          <span className="tnum text-[13px] font-medium text-white/85">${fmtNum(total)}</span>
        </div>
        <div className="mt-3 space-y-2">
          {!portfolio?.connected ? (
            <p className="text-[11.5px] text-white/35">Connect Solflare to read positions.</p>
          ) : !entries.length ? (
            <p className="text-[11.5px] text-white/35">No open positions.</p>
          ) : (
            notionals.map(({ m, lots, notional }) => (
              <div key={m?.symbol ?? lots} className="flex items-center gap-2">
                <TokenIcon base={m?.base} glyph={m?.icon} tint={m?.iconTint} size={20} />
                <span className="text-[12px] font-medium">{m?.symbol ?? `asset`}</span>
                <span className={`text-[11px] ${lots > 0 ? "text-[#00c087]" : "text-[#ff6b6b]"}`}>
                  {lots > 0 ? "Long" : "Short"}
                </span>
                <span className="tnum ml-auto text-[12px] text-white/70">${fmtNum(notional)}</span>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-4">
        <h2 className="text-[12.5px] text-white/55">Perps fees</h2>
        <div className="mt-3 space-y-2">
          <div className="flex items-baseline justify-between">
            <span className="text-[11.5px] text-white/35">Taker</span>
            <span className="tnum text-[12.5px] text-white/85">{(VENUE_TAKER_FEE * 100).toFixed(3)}%</span>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-[11.5px] text-white/35">Maker / post-only</span>
            <span className="tnum text-[12.5px] text-white/85">{(VENUE_MAKER_FEE * 100).toFixed(3)}%</span>
          </div>
          <div className="flex items-baseline justify-between">
            <span className="text-[11.5px] text-white/35">Builder (Flight)</span>
            <span className="tnum text-[12.5px] text-white/85">{BUILDER_FEE_BPS} bps · T+1 on rests</span>
          </div>
        </div>
      </section>
    </div>
  );
}
