import { useCallback, useEffect, useMemo, useState } from "react";
import { FEATURED_TRADERS } from "@/data/featuredTraders";
import { getWatchedTraders, getTraderState, getTraderTrades, getTraderPnl, getTraderFunding, getTraderLiquidations } from "@/lib/trader-service";

export const shortWallet = (w) => (w && w.length > 12 ? `${w.slice(0, 4)}…${w.slice(-4)}` : w ?? "");

// Ranking: wallets WITH open positions first, ordered by open-trade PnL
// (unrealized, venue entry vs live mark); positions whose entry predates
// visible history contribute 0 rather than a fabricated number, and notional
// breaks ties. No opens → bottom, in original seed order.
export function rankRows(rows) {
  const withOpens = [];
  const flat = [];
  for (const r of rows) {
    (r.positions?.length ? withOpens : flat).push(r);
  }
  withOpens.sort((a, b) => {
    const pa = a.positions.reduce((s, p) => s + (p.pnlUsd ?? 0), 0);
    const pb = b.positions.reduce((s, p) => s + (p.pnlUsd ?? 0), 0);
    if (pb !== pa) return pb - pa;
    return (b.totalNotionalUsd ?? 0) - (a.totalNotionalUsd ?? 0);
  });
  return [...withOpens, ...flat];
}

export function summarizeFills(trades) {
  let realized = 0;
  let fees = 0;
  let wins = 0;
  let n = 0;
  let best = null;
  let worst = null;
  for (const t of trades) {
    const rp = Number(t.realizedPnl ?? 0);
    realized += rp;
    fees += Number(t.fees ?? 0);
    if (rp !== 0) {
      n++;
      if (rp > 0) wins++;
      if (best === null || rp > best) best = rp;
      if (worst === null || rp < worst) worst = rp;
    }
  }
  return { realized, fees, fills: trades.length, winRate: n ? wins / n : null, best, worst };
}

// List view: one aggregated call for the whole board (server fans out with
// caching + concurrency limits), ranked client-side. Polls for liveness.
export function useWatchedTraders({ wallets = FEATURED_TRADERS, intervalMs = 45_000 } = {}) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const [updatedAt, setUpdatedAt] = useState(null);

  const load = useCallback(async (signal) => {
    const res = await getWatchedTraders({ data: { wallets } });
    if (signal?.aborted) return;
    const list = Array.isArray(res) ? res : [];
    const enriched = list.map((r) => ({
      wallet: r.wallet,
      ok: r.ok !== false,
      error: r.error,
      positions: Array.isArray(r.positions) ? r.positions : [],
      collateralUsd: Number(r.collateralUsd ?? 0),
      totalNotionalUsd: (Array.isArray(r.positions) ? r.positions : []).reduce((s, p) => s + (Number(p.notionalUsd) || 0), 0),
    }));
    setRows(enriched);
    setUpdatedAt(Date.now());
  }, [wallets.join(",")]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const ctrl = new AbortController();
    let timer = null;
    (async () => {
      try {
        await load(ctrl.signal);
        setError(null);
      } catch (e) {
        if (!ctrl.signal.aborted) setError(e?.message ?? String(e));
      }
      if (!ctrl.signal.aborted) timer = setInterval(() => load(ctrl.signal).catch(() => {}), intervalMs);
    })();
    return () => {
      ctrl.abort();
      if (timer) clearInterval(timer);
    };
  }, [load, intervalMs]);

  const ranked = useMemo(() => (rows ? rankRows(rows) : null), [rows]);
  return { rows: ranked, error, updatedAt, loading: rows === null && !error };
}

// Detail view: opens (polled), paged history, PnL series, funding, liquidations.
export function useTraderDetail(wallet) {
  const [state, setState] = useState(null);
  const [trades, setTrades] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [pnl, setPnl] = useState(null);
  const [funding, setFunding] = useState(null);
  const [liquidations, setLiquidations] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!wallet) return undefined;
    const ctrl = new AbortController();
    let timer = null;
    setState(null);
    setTrades([]);
    setCursor(null);
    (async () => {
      try {
        const [st, tr, pn, fu, li] = await Promise.all([
          getTraderState({ data: { wallet } }),
          getTraderTrades({ data: { wallet, limit: 50 } }),
          getTraderPnl({ data: { wallet, resolution: "1d", limit: 90 } }).catch(() => null),
          getTraderFunding({ data: { wallet } }).catch(() => null),
          getTraderLiquidations({ data: { wallet } }).catch(() => null),
        ]);
        if (ctrl.signal.aborted) return;
        setState(st);
        setTrades(tr?.trades ?? []);
        setCursor(tr?.nextCursor ?? null);
        setHasMore(tr?.hasMore === true);
        setPnl(pn);
        setFunding(fu);
        setLiquidations(li);
        setError(null);
        timer = setInterval(async () => {
          try {
            const fresh = await getTraderState({ data: { wallet } });
            if (!ctrl.signal.aborted) setState(fresh);
          } catch {
            /* keep stale snapshot on poll failure */
          }
        }, 20000);
      } catch (e) {
        if (!ctrl.signal.aborted) setError(e?.message ?? String(e));
      }
    })();
    return () => {
      ctrl.abort();
      if (timer) clearInterval(timer);
    };
  }, [wallet]);

  const loadMore = useCallback(async () => {
    if (!wallet || !hasMore || loadingMore) return;
    setLoadingMore(true);
    try {
      const tr = await getTraderTrades({ data: { wallet, limit: 50, ...(cursor ? { cursor } : {}) } });
      setTrades((prev) => [...prev, ...(tr?.trades ?? [])]);
      setCursor(tr?.nextCursor ?? null);
      setHasMore(tr?.hasMore === true);
    } finally {
      setLoadingMore(false);
    }
  }, [wallet, hasMore, cursor, loadingMore]);

  const stats = useMemo(() => summarizeFills(trades), [trades]);
  return { state, trades, stats, pnl, funding, liquidations, error, hasMore, loadingMore, loadMore, loading: state === null && !error };
}
