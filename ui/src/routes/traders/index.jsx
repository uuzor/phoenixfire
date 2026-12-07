import { useMemo, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowUpRight, Copy, Search } from "lucide-react";
import { toast } from "sonner";
import AppShell from "@/components/layout/AppShell";
import TokenIcon from "@/components/shared/TokenIcon";
import { FEATURED_TRADERS } from "@/data/featuredTraders";
import { rankRows, shortWallet, useWatchedTraders } from "@/lib/useTraders";
import { scanChainTraders } from "@/lib/trader-service";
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

function OpenCell({ row }) {
  if (!row.positions.length) return <span className="text-white/25">—</span>;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="flex -space-x-1">
        {row.positions.slice(0, 4).map((p) => (
          <TokenIcon key={p.symbol} base={p.symbol} size={18} className="ring-1 ring-[#0c0c0c]" />
        ))}
      </span>
      <span className="text-[12px] text-white/70">
        {row.positions.length} open{row.positions.length === 1 ? "" : "s"}
      </span>
    </span>
  );
}

function TradersTable({ rows }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-white/[0.07] bg-[#0c0c0c]">
      <table className="w-full min-w-[640px] border-collapse text-left">
        <thead>
          <tr className="border-b border-white/[0.06] text-[11px] text-white/35">
            <th className="px-4 py-2.5 font-normal">#</th>
            <th className="px-4 py-2.5 font-normal">Trader</th>
            <th className="px-4 py-2.5 font-normal">Open positions</th>
            <th className="px-4 py-2.5 text-right font-normal">Notional</th>
            <th className="px-4 py-2.5 text-right font-normal">Open PnL</th>
            <th className="px-4 py-2.5 text-right font-normal"><span className="sr-only">Open</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const hasPnl = row.positions.some((p) => p.pnlUsd !== null && p.pnlUsd !== undefined);
            const totalPnl = row.positions.reduce((s, p) => s + (p.pnlUsd ?? 0), 0);
            const flat = !row.positions.length;
            return (
              <tr key={row.wallet} className={`border-t border-white/[0.04] transition-colors hover:bg-white/[0.02] ${flat ? "opacity-45" : ""}`}>
                <td className="tnum px-4 py-2.5 text-[12px] text-white/35">{i + 1}</td>
                <td className="px-4 py-2.5">
                  <span className="flex items-center gap-2">
                    <span className="mono text-[12px] font-medium text-white/85">{shortWallet(row.wallet)}</span>
                    <button
                      type="button"
                      aria-label="Copy wallet address"
                      onClick={() => copyWallet(row.wallet)}
                      className="grid h-6 w-6 place-items-center rounded text-white/30 transition-colors hover:bg-white/[0.06] hover:text-white"
                    >
                      <Copy className="h-3 w-3" />
                    </button>
                  </span>
                </td>
                <td className="px-4 py-2.5">
                  <OpenCell row={row} />
                </td>
                <td className="tnum px-4 py-2.5 text-right text-[12px] text-white/80">${fmtNum(row.totalNotionalUsd)}</td>
                <td className="px-4 py-2.5 text-right">
                  <PnlBadge value={hasPnl ? totalPnl : null} />
                </td>
                <td className="px-4 py-2.5 text-right">
                  <Link
                    to="/traders/$wallet"
                    params={{ wallet: row.wallet }}
                    aria-label={`Open ${shortWallet(row.wallet)}`}
                    className="inline-grid h-7 w-7 place-items-center rounded-md text-white/30 transition-colors hover:bg-white/[0.06] hover:text-white"
                  >
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ListSkeleton() {
  return (
    <div aria-hidden aria-label="Loading traders" className="overflow-hidden rounded-xl border border-white/[0.07] bg-[#0c0c0c]">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="flex items-center gap-3 border-t border-white/[0.04] px-4 py-3 first:border-t-0">
          <div className={`h-4 w-6 rounded ${SHIMMER}`} />
          <div className={`h-4 w-32 rounded ${SHIMMER}`} />
          <div className={`hidden h-4 w-40 rounded sm:block ${SHIMMER}`} />
          <div className={`ml-auto h-4 w-20 rounded ${SHIMMER}`} />
          <div className={`h-4 w-16 rounded ${SHIMMER}`} />
        </div>
      ))}
    </div>
  );
}

function TradersPage() {
  const [extra, setExtra] = useState([]);
  const [scanning, setScanning] = useState(false);
  const [scanInfo, setScanInfo] = useState(null);
  const wallets = useMemo(() => [...FEATURED_TRADERS, ...extra], [extra]);
  const { rows, error, updatedAt, loading } = useWatchedTraders({ wallets });
  const [sort, setSort] = useState("pnl");
  const [query, setQuery] = useState("");
  const [paste, setPaste] = useState("");

  const scanMore = async () => {
    if (scanning) return;
    setScanning(true);
    try {
      const res = await scanChainTraders({ data: { limit: 12, exclude: wallets } });
      const fresh = (res?.traders ?? [])
        .map((t) => t.wallet)
        .filter((w) => typeof w === "string" && !wallets.includes(w));
      if (fresh.length) setExtra((prev) => [...prev, ...fresh.filter((w) => !prev.includes(w))]);
      setScanInfo({ added: fresh.length, scanned: res?.scanned ?? null });
      if (!fresh.length) toast("No new traders", { description: "The biggest open books are already listed." });
    } catch (e) {
      toast.error("Discovery failed", { description: String(e?.message ?? e).slice(0, 160) });
    } finally {
      setScanning(false);
    }
  };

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
          <span className="shrink-0 text-[11px] text-white/25">{wallets.length} tracked</span>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={scanMore}
          disabled={scanning || loading}
          className="rounded-lg border border-white/15 px-3 py-1.5 text-[12px] text-white/70 transition-colors hover:border-white/30 hover:text-white disabled:opacity-40"
        >
          {scanning ? "Scanning chain…" : "Discover more on-chain"}
        </button>
        <span className="text-[11px] text-white/30">
          {scanInfo
            ? scanInfo.added
              ? `+${scanInfo.added} new book${scanInfo.added === 1 ? "" : "s"}${scanInfo.scanned ? ` (${scanInfo.scanned} active traders scanned)` : ""}`
              : "Already tracking the biggest books."
            : "Scans live open interest beyond the seeded list."}
        </span>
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
          <TradersTable rows={visible} />
        )}
      </div>
    </AppShell>
  );
}

export default TradersPage;
