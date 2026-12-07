import { useMemo, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowUpRight, Copy, Search } from "lucide-react";
import { toast } from "sonner";
import AppShell from "@/components/layout/AppShell";
import TokenIcon from "@/components/shared/TokenIcon";
import { FEATURED_TRADERS } from "@/data/featuredTraders";
import { rankRows, shortWallet, useWatchedTraders } from "@/lib/useTraders";
import { fmtNum } from "@/data/demo";

export const Route = createFileRoute("/traders/")({
  head: () => ({
    meta: [
      { title: "Top traders · Stratium" },
      { name: "description", content: "Follow top Phoenix perpetuals traders: live open positions and per-trade PnL." },
    ],
  }),
  component: TradersPage,
});

const SHIMMER = "motion-safe:animate-pulse bg-white/[0.05]";

function PnlBadge({ value, suffix = "" }) {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return <span className="tnum text-[12px] text-white/30">—</span>;
  }
  const up = value >= 0;
  return (
    <span className={`tnum text-[12px] font-medium ${up ? "text-[#00c087]" : "text-[#ff4d4d]"}`}>
      {up ? "+" : "-"}${fmtNum(Math.abs(value))}{suffix}
    </span>
  );
}

function copyWallet(wallet) {
  const done = () => toast.success("Wallet copied", { description: `${wallet.slice(0, 6)}…${wallet.slice(-4)}` });
  try {
    const r = navigator.clipboard?.writeText(wallet);
    if (r && typeof r.then === "function") r.then(done).catch(() => toast.error("Copy failed"));
    else done();
  } catch {
    toast.error("Copy failed");
  }
}

function TraderCard({ rank, row }) {
  const totalPnl = row.positions.reduce((s, p) => s + (p.pnlUsd ?? 0), 0);
  const hasPnl = row.positions.some((p) => p.pnlUsd !== null && p.pnlUsd !== undefined);
  return (
    <Link
      to="/traders/$wallet"
      params={{ wallet: row.wallet }}
      className="group block min-w-0 rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-3.5 transition-colors hover:border-white/20"
    >
      <div className="flex items-center gap-2.5">
        <span className="tnum grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-white/[0.05] text-[12px] font-semibold text-white/60">
          {rank}
        </span>
        <span className="min-w-0 flex-1">
          <span className="mono block truncate text-[13px] font-medium text-white/90">
            {shortWallet(row.wallet)}
          </span>
          <span className="text-[10.5px] text-white/35">
            {row.positions.length} open{row.positions.length === 1 ? "" : "s"} · ${fmtNum(row.totalNotionalUsd)} notional
          </span>
        </span>
        <button
          type="button"
          aria-label="Copy wallet address"
          onClick={(e) => {
            e.preventDefault();
            copyWallet(row.wallet);
          }}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-md text-white/35 transition-colors hover:bg-white/[0.06] hover:text-white"
        >
          <Copy className="h-3.5 w-3.5" />
        </button>
        <ArrowUpRight className="h-4 w-4 shrink-0 text-white/25 transition-all group-hover:translate-x-px group-hover:text-white/60" />
      </div>

      <div className="mt-2.5 space-y-1.5 border-t border-white/[0.05] pt-2.5">
        {row.positions.slice(0, 4).map((p) => (
          <div key={p.symbol} className="flex items-center gap-2 text-[12px]">
            <TokenIcon base={p.symbol} size={18} />
            <span className="font-medium">{p.symbol}</span>
            <span className={p.side === "long" ? "text-[#00c087]" : "text-[#ff4d4d]"}>
              {p.side === "long" ? "Long" : "Short"}
            </span>
            <span className="tnum ml-auto text-white/70">${fmtNum(p.notionalUsd)}</span>
            <PnlBadge value={p.pnlUsd} />
          </div>
        ))}
        {row.positions.length > 4 && (
          <p className="text-[11px] text-white/30">+{row.positions.length - 4} more positions</p>
        )}
      </div>

      <div className="mt-2.5 flex items-center justify-between border-t border-white/[0.05] pt-2.5 text-[11.5px]">
        <span className="text-white/35">Open PnL {hasPnl ? "" : "(entries older than history)"}</span>
        <PnlBadge value={hasPnl ? totalPnl : null} />
      </div>
    </Link>
  );
}

function ListSkeleton() {
  return (
    <div aria-hidden className="grid grid-cols-1 gap-3 md:grid-cols-2" aria-label="Loading traders">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-3.5">
          <div className="flex items-center gap-2.5">
            <div className={`h-7 w-7 rounded-lg ${SHIMMER}`} />
            <div className="flex-1">
              <div className={`h-4 w-32 rounded ${SHIMMER}`} />
              <div className={`mt-1.5 h-3 w-44 rounded ${SHIMMER}`} />
            </div>
          </div>
          {[0, 1, 2].map((j) => (
            <div key={j} className="mt-2 flex items-center gap-2">
              <div className={`h-[18px] w-[18px] rounded-full ${SHIMMER}`} />
              <div className={`h-3 flex-1 rounded ${SHIMMER}`} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function TradersPage() {
  const { rows, error, updatedAt, loading } = useWatchedTraders();
  const [sort, setSort] = useState("pnl");
  const [query, setQuery] = useState("");
  const [paste, setPaste] = useState("");

  const ranked = useMemo(() => {
    if (!rows) return null;
    const base = rankRows(rows);
    if (sort === "notional") {
      const withOpens = base.filter((r) => r.positions.length);
      const flat = base.filter((r) => !r.positions.length);
      withOpens.sort((a, b) => b.totalNotionalUsd - a.totalNotionalUsd);
      return [...withOpens, ...flat];
    }
    return base;
  }, [rows, sort]);

  const q = query.trim().toLowerCase();
  const visible = ranked?.filter((r) => !q || r.wallet.toLowerCase().includes(q)) ?? null;
  const pasted = paste.trim();
  const pastedValid = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pasted);

  return (
    <AppShell>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-tight md:text-[1.75rem]">
            Top traders
          </h1>
          <p className="mt-1 text-[12px] text-white/40">
            Live open interest across Phoenix · ranked by open-trade PnL
            {updatedAt ? <span className="text-white/25"> · updated {new Date(updatedAt).toLocaleTimeString()}</span> : null}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/30" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter wallets…"
              spellCheck={false}
              className="w-44 rounded-lg border border-white/10 bg-white/[0.03] py-1.5 pl-8 pr-2.5 text-[12px] text-white outline-none placeholder:text-white/25 focus:border-white/25"
            />
          </div>
          <div className="relative flex items-center">
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value)}
              aria-label="Sort traders"
              className="cursor-pointer appearance-none rounded-lg border border-white/10 bg-white/[0.04] py-1.5 pl-2.5 pr-7 text-[12px] text-white/70 outline-none"
            >
              <option value="pnl" className="bg-[#121212]">Top PnL</option>
              <option value="notional" className="bg-[#121212]">Largest size</option>
            </select>
          </div>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-2 rounded-xl border border-white/[0.07] bg-[#0c0c0c] px-3 py-2">
        <input
          value={paste}
          onChange={(e) => setPaste(e.target.value.trimStart())}
          placeholder="Paste any wallet to inspect it…"
          spellCheck={false}
          className="tnum min-w-0 flex-1 bg-transparent text-[12px] text-white outline-none placeholder:text-white/25"
        />
        {pastedValid ? (
          <Link
            to="/traders/$wallet"
            params={{ wallet: pasted }}
            className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-[12px] font-semibold text-black transition-opacity hover:opacity-90"
          >
            View trader
          </Link>
        ) : (
          <span className="shrink-0 text-[11px] text-white/25">{FEATURED_TRADERS.length} tracked</span>
        )}
      </div>

      <div className="mt-3">
        {error ? (
          <div className="rounded-xl border border-[#ff4d4d]/20 bg-[#ff4d4d]/[0.04] p-6 text-center">
            <p className="text-[13px] text-white/70">Couldn&apos;t load traders</p>
            <p className="mx-auto mt-1 max-w-md text-[12px] text-white/40">{String(error).slice(0, 220)}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-3 rounded-lg border border-white/15 px-4 py-1.5 text-[12px] text-white/70 transition-colors hover:border-white/30 hover:text-white"
            >
              Retry
            </button>
          </div>
        ) : !visible ? (
          <ListSkeleton />
        ) : visible.length === 0 ? (
          <p className="rounded-xl border border-white/[0.07] bg-[#0c0c0c] px-4 py-10 text-center text-[12px] text-white/30">
            No traders match “{query}”.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {visible.map((row, i) => (
              <TraderCard key={row.wallet} rank={i + 1} row={row} />
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}

export default TradersPage;
