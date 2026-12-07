import { Link, createFileRoute, useParams } from "@tanstack/react-router";
import { ArrowLeft, Copy, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import AppShell from "@/components/layout/AppShell";
import TokenIcon from "@/components/shared/TokenIcon";
import ValueChart from "@/components/portfolio/ValueChart";
import { shortWallet, useTraderDetail } from "@/lib/useTraders";
import { fmtNum } from "@/data/demo";

export const Route = createFileRoute("/traders/$wallet")({
  head: ({ params }) => ({
    meta: [
      { title: `Trader ${String(params.wallet ?? "").slice(0, 6)}… · Stratium` },
      { name: "description", content: "Open positions, trade history and performance for a Phoenix trader." },
    ],
  }),
  component: TraderDetailPage,
});

const SHIMMER = "motion-safe:animate-pulse bg-white/[0.05]";

const isWallet = (v) => typeof v === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(v);

function Pnl({ value, suffix = "" }) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return <span className="tnum text-white/30">—</span>;
  }
  const up = Number(value) >= 0;
  return (
    <span className={`tnum font-medium ${up ? "text-[#00c087]" : "text-[#ff4d4d]"}`}>
      {up ? "+" : "-"}${fmtNum(Math.abs(Number(value)))}{suffix}
    </span>
  );
}

function Stat({ label, children }) {
  return (
    <div className="min-w-0 rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-3">
      <p className="text-[11px] text-white/35">{label}</p>
      <p className="tnum mt-1 truncate text-[15px] text-white/90">{children}</p>
    </div>
  );
}

function copyWallet(wallet) {
  try {
    const r = navigator.clipboard?.writeText(wallet);
    if (r && typeof r.then === "function") r.then(() => toast.success("Wallet copied")).catch(() => toast.error("Copy failed"));
    else toast.success("Wallet copied");
  } catch {
    toast.error("Copy failed");
  }
}

function DetailSkeleton() {
  return (
    <div aria-label="Loading trader" className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-4">
        <div className={`h-5 w-48 rounded ${SHIMMER}`} />
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="mt-3 flex items-center gap-2">
            <div className={`h-6 w-6 rounded-full ${SHIMMER}`} />
            <div className={`h-3 flex-1 rounded ${SHIMMER}`} />
          </div>
        ))}
      </div>
      <div className="space-y-3">
        {[0, 1].map((i) => (
          <div key={i} className="rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-4">
            <div className={`h-4 w-24 rounded ${SHIMMER}`} />
            <div className={`mt-3 h-8 w-32 rounded ${SHIMMER}`} />
          </div>
        ))}
      </div>
    </div>
  );
}

function TraderDetailPage() {
  const { wallet } = useParams({ strict: false });
  const valid = isWallet(wallet);
  const { state, trades, stats, pnl, funding, liquidations, error, hasMore, loadingMore, loadMore, loading } = useTraderDetail(valid ? wallet : null);

  const positions = state?.positions ?? [];
  const totalNotional = positions.reduce((s, p) => s + (Number(p.notionalUsd) || 0), 0);
  const totalUnreal = positions.reduce((s, p) => s + (Number(p.pnlUsd) || 0), 0);
  const hasUnreal = positions.some((p) => p.pnlUsd !== null && p.pnlUsd !== undefined);

  return (
    <AppShell>
      <Link to="/traders" className="inline-flex items-center gap-1.5 text-[12px] text-white/40 transition-colors hover:text-white">
        <ArrowLeft className="h-3.5 w-3.5" /> All traders
      </Link>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <h1 className="mono font-heading text-xl font-semibold tracking-tight md:text-2xl">
          {valid ? shortWallet(wallet) : "Invalid wallet"}
        </h1>
        {valid && (
          <>
            <button
              type="button"
              aria-label="Copy wallet address"
              onClick={() => copyWallet(wallet)}
              className="grid h-7 w-7 place-items-center rounded-md text-white/40 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
            <a
              href={`https://solscan.io/account/${wallet}`}
              target="_blank"
              rel="noreferrer"
              aria-label="View on Solscan"
              className="grid h-7 w-7 place-items-center rounded-md text-white/40 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </>
        )}
      </div>

      {!valid ? (
        <p className="mt-4 rounded-xl border border-white/[0.07] bg-[#0c0c0c] px-4 py-10 text-center text-[12px] text-white/30">
          That doesn&apos;t look like a Solana wallet address.
        </p>
      ) : error ? (
        <div className="mt-4 rounded-xl border border-[#ff4d4d]/20 bg-[#ff4d4d]/[0.04] p-6 text-center">
          <p className="text-[13px] text-white/70">Couldn&apos;t load this trader</p>
          <p className="mx-auto mt-1 max-w-md text-[12px] text-white/40">{String(error).slice(0, 220)}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-3 rounded-lg border border-white/15 px-4 py-1.5 text-[12px] text-white/70 transition-colors hover:border-white/30 hover:text-white"
          >
            Retry
          </button>
        </div>
      ) : loading ? (
        <div className="mt-3">
          <DetailSkeleton />
        </div>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
            <Stat label="Open positions">{positions.length || "—"}</Stat>
            <Stat label="Open notional">${fmtNum(totalNotional)}</Stat>
            <Stat label="Open PnL">
              <Pnl value={hasUnreal ? totalUnreal : null} />
            </Stat>
            <Stat label="Realized (trailing)"><Pnl value={stats.realized} /></Stat>
            <Stat label="Win rate">{stats.winRate === null ? "—" : `${Math.round(stats.winRate * 100)}%`}</Stat>
            <Stat label="Fees paid">${fmtNum(stats.fees)}</Stat>
          </div>

          <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
            <section className="min-w-0 overflow-hidden rounded-xl border border-white/[0.07] bg-[#0c0c0c]">
              <h2 className="border-b border-white/[0.06] px-4 py-2.5 text-[12.5px] font-medium text-white/80">Open positions</h2>
              {positions.length === 0 ? (
                <p className="px-4 py-10 text-center text-[12px] text-white/30">No open positions right now.</p>
              ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] border-collapse">
                  <thead>
                    <tr className="text-[11px] text-white/35">
                      <th className="px-4 py-2.5 text-left font-normal">Market</th>
                      <th className="px-4 py-2.5 text-left font-normal">Side</th>
                      <th className="px-4 py-2.5 text-right font-normal">Size</th>
                      <th className="px-4 py-2.5 text-right font-normal">Entry</th>
                      <th className="px-4 py-2.5 text-right font-normal">Mark</th>
                      <th className="px-4 py-2.5 text-right font-normal">uPnL</th>
                    </tr>
                  </thead>
                  <tbody>
                    {positions.map((p) => (
                      <tr key={p.symbol} className="border-t border-white/[0.05] text-[12px]">
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-1.5 text-white/85">
                            <TokenIcon base={p.symbol} size={18} />
                            {p.symbol}
                          </span>
                        </td>
                        <td className={`px-4 py-3 capitalize ${p.side === "long" ? "text-[#00c087]" : "text-[#ff4d4d]"}`}>
                          {p.side}
                        </td>
                        <td className="tnum px-4 py-3 text-right text-white/70">
                          {fmtNum(Math.abs(Number(p.units ?? 0)), 4)}
                        </td>
                        <td className="tnum px-4 py-3 text-right text-white/60">
                          {p.entryUsd ? `$${fmtNum(p.entryUsd, 2)}` : <span className="text-white/25" title="Position predates visible history">—</span>}
                        </td>
                        <td className="tnum px-4 py-3 text-right text-white/70">${fmtNum(Number(p.markUsd) || 0, 2)}</td>
                        <td className="tnum px-4 py-3 text-right">
                          <Pnl value={p.pnlUsd} />
                          {p.pnlPct !== null && p.pnlPct !== undefined && (
                            <span className="text-white/30"> ({Number(p.pnlPct) >= 0 ? "+" : ""}{Number(p.pnlPct).toFixed(1)}%)</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              )}
            </section>

            <div className="min-w-0 space-y-3">
              <section className="rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-4">
                <h2 className="text-[12.5px] text-white/55">Realized PnL · trailing fills</h2>
                {pnl?.points?.length > 1 ? (
                  <ValueChart values={pnl.points.map((p) => p.cumulative)} tone={pnl.points[pnl.points.length - 1].cumulative >= pnl.points[0].cumulative ? "up" : "down"} />
                ) : (
                  <p className="tnum mt-3 text-[22px] font-semibold">
                    <Pnl value={stats.realized} />
                  </p>
                )}
                <p className="mt-2 text-[11px] text-white/35">
                  {stats.fills} fills · best <Pnl value={stats.best} /> / worst <Pnl value={stats.worst} />
                </p>
              </section>

              <section className="rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-4">
                <h2 className="text-[12.5px] text-white/55">Funding & liquidations</h2>
                <div className="mt-2 space-y-1.5 text-[12px]">
                  <div className="flex items-center justify-between">
                    <span className="text-white/35">Funding paid</span>
                    <span className="tnum text-white/75">${fmtNum(Math.abs(Number(funding?.paidUsd ?? 0)))} <span className="text-white/30">({funding?.count ?? 0} payments)</span></span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-white/35">Liquidations</span>
                    <span className="tnum text-white/75">
                      {liquidations?.count ? `${liquidations.count} on record` : "none on record"}
                    </span>
                  </div>
                </div>
              </section>
            </div>
          </div>

          <section className="mt-3 overflow-hidden rounded-xl border border-white/[0.07] bg-[#0c0c0c]">
            <h2 className="border-b border-white/[0.06] px-4 py-2.5 text-[12.5px] font-medium text-white/80">
              Recent fills <span className="text-white/30">· newest first</span>
            </h2>
            {trades.length === 0 ? (
              <p className="px-4 py-10 text-center text-[12px] text-white/30">No recent fills found for this wallet.</p>
            ) : (
              <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] border-collapse">
                  <thead>
                    <tr className="text-[11px] text-white/35">
                      <th className="px-4 py-2.5 text-left font-normal">Market</th>
                      <th className="px-4 py-2.5 text-right font-normal">Price</th>
                      <th className="px-4 py-2.5 text-right font-normal">Size</th>
                      <th className="px-4 py-2.5 text-right font-normal">Realized</th>
                      <th className="px-4 py-2.5 text-right font-normal">Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trades.map((t, i) => (
                      <tr key={`${t.signature ?? i}-${i}`} className="border-t border-white/[0.05] text-[12px] hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5 text-white/85">{t.marketSymbol || "—"}</td>
                        <td className="tnum px-4 py-2.5 text-right text-white/70">${fmtNum(Number(t.price) || 0, 2)}</td>
                        <td className={`tnum px-4 py-2.5 text-right ${Number(t.baseDelta) >= 0 ? "text-[#00c087]" : "text-[#ff4d4d]"}`}>
                          {Number(t.baseDelta) >= 0 ? "+" : ""}{fmtNum(Number(t.baseDelta) || 0, 4)}
                        </td>
                        <td className="tnum px-4 py-2.5 text-right">
                          <Pnl value={Number(t.realizedPnl) || 0} />
                        </td>
                        <td className="tnum px-4 py-2.5 text-right text-white/40">
                          {t.timestamp ? new Date(t.timestamp).toLocaleString() : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {hasMore && (
                <div className="border-t border-white/[0.06] p-3 text-center">
                  <button
                    type="button"
                    onClick={loadMore}
                    disabled={loadingMore}
                    className="rounded-lg border border-white/15 px-4 py-1.5 text-[12px] text-white/70 transition-colors hover:border-white/30 hover:text-white disabled:opacity-40"
                  >
                    {loadingMore ? "Loading…" : "Load more"}
                  </button>
                </div>
              )}
              </>
            )}
          </section>
        </>
      )}
    </AppShell>
  );
}

export default TraderDetailPage;
