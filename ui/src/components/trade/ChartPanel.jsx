import { useEffect, useMemo, useState } from "react";
import { Crosshair, Eraser, LineChart, Magnet, Maximize2, PenLine, Ruler } from "lucide-react";
import CandleChart from "@/components/trade/CandleChart";
import { useMarket } from "@/components/market/MarketContext";
import { TIMEFRAMES, candlesFor, fmtNum } from "@/data/demo";
import { useLiveCandles } from "@/lib/useLive";

const RANGES = ["1D", "7D", "30D", "All"];
const RANGE_SLICE = { "1D": 0.25, "7D": 0.45, "30D": 0.7, All: 1 };

const TOOLS = [
  { Icon: Crosshair, label: "Crosshair" },
  { Icon: PenLine, label: "Trend line" },
  { Icon: Ruler, label: "Measure" },
  { Icon: Magnet, label: "Magnet" },
  { Icon: Eraser, label: "Clear drawings" },
];

export default function ChartPanel({ onLive = null, orders = [], legs = [] }) {
  const { market } = useMarket();
  const [timeframe, setTimeframe] = useState("15m");
  const [range, setRange] = useState("All");
  const { candles: liveCandles, live } = useLiveCandles(market.base, timeframe);

  // Tell the page skeleton when the first live seed lands.
  useEffect(() => {
    if (live && liveCandles?.length) onLive?.();
  }, [live, liveCandles, onLive]);

  const all = live && liveCandles?.length ? liveCandles : candlesFor(timeframe, market);
  const slice = RANGE_SLICE[range] ?? 1;
  const candles = all.slice(Math.floor(all.length * (1 - slice)));

  // Own session fills as tags, own conditional legs as SL/TP lines. Times are
  // mixed units (feed seconds vs Date.now() ms) — CandleChart normalizes.
  const markers = useMemo(
    () =>
      (orders ?? [])
        .filter((o) => o?.symbol === market.symbol && Number(o?.price) > 0 && Number(o?.ts) > 0)
        .map((o) => ({
          t: o.ts,
          price: Number(o.price),
          side: o.side,
          label: `${o.side === "long" ? "Long" : "Short"} ${o.strategy ?? o.type} @ ${o.price}${o.sig ? ` · ${o.sig.slice(0, 6)}…` : ""}`,
        })),
    [orders, market.symbol],
  );
  const levels = useMemo(
    () =>
      (legs ?? [])
        .filter((l) => Number(l?.assetId) === market.assetId)
        .map((l) => ({
          price: Number(l.triggerUsd),
          label: `${l.kind === "stop" ? "SL" : "TP"} ${fmtNum(Number(l.triggerUsd), market.dp ?? 2)}`,
          color: l.kind === "stop" ? "#ff4d4d" : "#00c087",
        }))
        .filter((l) => Number.isFinite(l.price) && l.price > 0),
    [legs, market.assetId, market.dp],
  );

  return (
    <section className="flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#0c0c0c]">
      <div className="flex items-center gap-0.5 border-b border-white/[0.06] px-2 py-1.5">
        {TIMEFRAMES.map((tf) => (
          <button
            key={tf.key}
            type="button"
            onClick={() => setTimeframe(tf.key)}
            className={`rounded-md px-2.5 py-1 text-[11.5px] transition-colors ${
              timeframe === tf.key ? "bg-white/[0.08] text-white" : "text-white/45 hover:text-white"
            }`}
          >
            {tf.key}
          </button>
        ))}
        {!live && (
          <span className="ml-1 flex items-center gap-1 text-[10px] text-white/25" title="Delayed candles">
            <span className="h-1 w-1 rounded-full bg-[#e2b33c]" />
          </span>
        )}
        <div className="ml-auto flex items-center gap-0.5 text-white/35">
          <button
            type="button"
            aria-label="Indicators"
            className="grid h-7 w-7 place-items-center rounded-md hover:bg-white/[0.06] hover:text-white"
          >
            <LineChart className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="Expand chart"
            className="grid h-7 w-7 place-items-center rounded-md hover:bg-white/[0.06] hover:text-white"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1">
        <div className="flex w-9 shrink-0 flex-col items-center gap-0.5 border-r border-white/[0.06] py-2">
          {TOOLS.map(({ Icon, label }) => (
            <button
              key={label}
              type="button"
              aria-label={label}
              className="grid h-7 w-7 place-items-center rounded-md text-white/35 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <Icon className="h-3.5 w-3.5" />
            </button>
          ))}
        </div>

        <div className="h-[320px] min-w-0 flex-1 px-1 pt-2 md:h-[400px]">
          <CandleChart candles={candles} dp={market.dp} markers={markers} levels={levels} />
        </div>
      </div>

      <div className="flex items-center gap-1 border-t border-white/[0.06] px-2 py-1.5">
        {RANGES.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setRange(item)}
            className={`rounded-md px-2.5 py-1 text-[11px] transition-colors ${
              range === item ? "bg-white/[0.08] text-white" : "text-white/40 hover:text-white"
            }`}
          >
            {item}
          </button>
        ))}
        <span className="tnum ml-auto text-[10.5px] text-white/30">
          {levels.length > 0 && (
            <span className="mr-2">
              {levels.some((l) => l.label.startsWith("SL")) && <span className="mr-1.5 text-[#ff4d4d]/80">- - SL</span>}
              {levels.some((l) => l.label.startsWith("TP")) && <span className="mr-1.5 text-[#00c087]/80">- - TP</span>}
            </span>
          )}
          {markers.length > 0 && <span className="mr-2 text-white/40">◆ {markers.length} fill{markers.length === 1 ? "" : "s"}</span>}
          {market.symbol} · Perpetual
        </span>
      </div>
    </section>
  );
}
