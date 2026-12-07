import { useEffect, useRef, useState } from "react";
import { getWsClient } from "@/lib/live";
import { getFlightClient } from "@/lib/phoenix";
import { getMarks } from "@/lib/market-data";
// latest message, and retries with backoff after failures. Returns { data,
// live }. Every consumer renders mock/fallback content while !live.
function useFeed(portName, args, label) {
  const [data, setData] = useState(null);
  const [live, setLive] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([portName, ...args]);

  useEffect(() => {
    const ctrl = new AbortController();
    let timer = null;
    let done = false;
    (async () => {
      try {
        const client = getWsClient();
        const port = client[portName].bind(client);
        for await (const update of port(...args, ctrl.signal)) {
          if (ctrl.signal.aborted || done) return;
          setData(update);
          setLive(true);
        }
      } catch (e) {
        if (ctrl.signal.aborted || done) return;
        setLive(false);
        timer = setTimeout(() => !done && setAttempt((a) => a + 1), 5000);
      }
    })();
    return () => {
      done = true;
      ctrl.abort();
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt, label]);

  return { data, live };
}

const num = (v, fb = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fb;
};

export function useLiveBook(symbol, depth = 11) {
  const { data, live } = useFeed("l2Book", [symbol], "book");
  if (!live || !data) return { book: null, live: false };
  const rows = (levels, side) => {
    const clean = [...(levels ?? [])]
      .map(([price, qty]) => ({ price: num(price), qty: num(qty) }))
      .filter((r) => r.price > 0 && r.qty > 0)
      .sort((a, b) => a.price - b.price);
    // Display mirrors the old mock: best quote adjacent to the spread row —
    // asks descending (best last), bids descending (best first).
    const nearest = side === "ask" ? clean.slice(0, depth).reverse() : clean.slice(-depth).reverse();
    return nearest.map((r) => ({ ...r, total: r.price * r.qty }));
  };
  const asks = rows(data.asks, "ask");
  const bids = rows(data.bids, "bid");
  return { book: { asks, bids }, live: true };
}

export function useLiveTrades(symbol, count = 18) {
  const [trades, setTrades] = useState([]);
  const [live, setLive] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const prevPrice = useRef(null);

  useEffect(() => {
    const ctrl = new AbortController();
    let timer = null;
    let done = false;
    prevPrice.current = null;
    (async () => {
      try {
        const client = getWsClient();
        for await (const u of client.fills(symbol, ctrl.signal)) {
          if (ctrl.signal.aborted || done) return;
          const f = u.fill ?? u;
          const price = num(f.price);
          if (!(price > 0)) continue;
          const up = prevPrice.current == null ? true : price >= prevPrice.current;
          prevPrice.current = price;
          setTrades((prev) =>
            [{ price, qty: num(f.baseQty ?? f.qty), up, t: Number(f.timestamp ?? f.timestampMs ?? Date.now()) }, ...prev].slice(0, count),
          );
          setLive(true);
        }
      } catch (e) {
        if (ctrl.signal.aborted || done) return;
        setLive(false);
        timer = setTimeout(() => !done && setAttempt((a) => a + 1), 5000);
      }
    })();
    return () => {
      done = true;
      ctrl.abort();
      if (timer) clearTimeout(timer);
    };
  }, [symbol, count, attempt]);

  return { trades, live };
}

export const API_TIMEFRAMES = { "5m": "5m", "15m": "15m", "1H": "1h", "4H": "4h", "1D": "1d" };

export function useLiveCandles(symbol, tfKey, limit = 84) {
  const [candles, setCandles] = useState(null);
  const [live, setLive] = useState(false);
  const apiTf = API_TIMEFRAMES[tfKey] ?? "15m";

  useEffect(() => {
    const ctrl = new AbortController();
    let done = false;
    (async () => {
      try {
        const client = getFlightClient();
        const seed = await client.api.candles().getCandles(symbol, { timeframe: apiTf, limit });
        if (ctrl.signal.aborted || done) return;
        const toRow = (c) => ({ t: c.time, o: c.open, h: c.high, l: c.low, c: c.close });
        setCandles(seed.map(toRow));
        setLive(true);
      } catch (e) {
        if (!ctrl.signal.aborted && !done) setLive(false);
        return;
      }
      try {
        const ws = getWsClient();
        for await (const u of ws.candles(symbol, apiTf, ctrl.signal)) {
          if (ctrl.signal.aborted || done) return;
          const c = u.candle ?? u;
          const row = { t: c.time, o: c.open, h: c.high, l: c.low, c: c.close };
          setCandles((prev) => {
            if (!prev || !prev.length) return [row];
            const last = prev[prev.length - 1];
            if (row.t === last.t) return [...prev.slice(0, -1), row];
            if (row.t > last.t) return [...prev.slice(-(limit - 1)), row];
            return prev;
          });
        }
      } catch (e) {
        if (!ctrl.signal.aborted && !done) setLive(false);
      }
    })();
    return () => {
      done = true;
      ctrl.abort();
    };
  }, [symbol, apiTf, limit]);

  return { candles, live };
}

export function useLiveMarks(symbols = ["SOL", "BTC", "ETH"]) {
  const [marks, setMarks] = useState(null);
  const [live, setLive] = useState(false);
  const key = symbols.join(",");

  useEffect(() => {
    const ctrl = new AbortController();
    let restTimer = null;
    let done = false;
    const restFallback = async () => {
      try {
        const m = await getMarks({ data: { symbols } });
        if (!ctrl.signal.aborted && !done) {
          setMarks((prev) => (prev && Object.keys(prev).length ? prev : m));
        }
      } catch {
        /* keep previous */
      }
    };
    (async () => {
      try {
        const client = getWsClient();
        await Promise.all(
          symbols.map(async (symbol) => {
            for await (const u of client.markPrice(symbol, ctrl.signal)) {
              if (ctrl.signal.aborted || done) return;
              const price = Number(u.markPrice);
              if (!Number.isFinite(price)) continue;
              setMarks((prev) => ({ ...(prev ?? {}), [symbol]: { price, slot: Number(u.slot ?? 0) } }));
              setLive(true);
            }
          }),
        );
      } catch (e) {
        if (ctrl.signal.aborted || done) return;
        setLive(false);
        await restFallback();
        restTimer = setInterval(() => !done && restFallback(), 30000);
      }
    })();
    return () => {
      done = true;
      ctrl.abort();
      if (restTimer) clearInterval(restTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return { marks, live };
}

export function useLiveStats(symbol) {
  const { data, live } = useFeed("marketStats", [symbol], "stats");
  if (!live || !data) return { stats: null, live: false };
  const s = data.stats ?? data;
  return {
    stats: {
      openInterest: num(s.openInterest),
      markPrice: num(s.markPrice),
      oraclePrice: num(s.oraclePrice),
      prevDayMarkPrice: num(s.prevDayMarkPrice),
      dayVolumeUsd: num(s.dayVolumeUsd),
      fundingRate: num(s.currentFundingRate ?? s.fundingRate),
    },
    live: true,
  };
}
