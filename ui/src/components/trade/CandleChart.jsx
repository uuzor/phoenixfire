import { fmtNum, fmtTime } from "@/data/demo";

const toMs = (t) => {
  const n = Number(t);
  if (!Number.isFinite(n)) return 0;
  return n < 1e12 ? n * 1000 : n; // Phoenix feeds seconds; session records ms
};

const clampY = (y) => Math.min(394, Math.max(6, y));

export default function CandleChart({ candles, dp = 0, markers = [], levels = [] }) {
  const highs = candles.map((c) => c.h);
  const lows = candles.map((c) => c.l);
  const max = Math.max(...highs);
  const min = Math.min(...lows);
  const span = max - min || 1;
  const yOf = (price) => 8 + ((max - price) / span) * 384;

  const step = 1000 / candles.length;
  const bodyW = Math.max(3, step * 0.6);
  const last = candles[candles.length - 1];
  const lastUp = last.c >= last.o;
  const color = lastUp ? "#00c087" : "#ff4d4d";

  const priceTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({
    price: max - f * span,
    top: f * 100,
  }));

  const timeTicks = [0, 0.25, 0.5, 0.75, 1].map(
    (f) => candles[Math.round(f * (candles.length - 1))].t,
  );

  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          <svg viewBox="0 0 1000 400" preserveAspectRatio="none" className="h-full w-full">
            {priceTicks.map((tick) => (
              <line
                key={`h-${tick.top}`}
                x1="0"
                x2="1000"
                y1={(tick.top / 100) * 400}
                y2={(tick.top / 100) * 400}
                stroke="#ffffff"
                strokeOpacity="0.05"
                strokeDasharray="3 5"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {[0.25, 0.5, 0.75].map((f) => (
              <line
                key={`v-${f}`}
                y1="0"
                y2="400"
                x1={f * 1000}
                x2={f * 1000}
                stroke="#ffffff"
                strokeOpacity="0.04"
                strokeDasharray="3 5"
                vectorEffect="non-scaling-stroke"
              />
            ))}

            {candles.map((c, i) => {
              const x = i * step + step / 2;
              const up = c.c >= c.o;
              const fill = up ? "#00c087" : "#ff4d4d";
              const yOpen = yOf(c.o);
              const yClose = yOf(c.c);
              return (
                <g key={c.t}>
                  <line
                    x1={x}
                    x2={x}
                    y1={yOf(c.h)}
                    y2={yOf(c.l)}
                    stroke={fill}
                    strokeWidth="1"
                    strokeOpacity="0.85"
                    vectorEffect="non-scaling-stroke"
                  />
                  <rect
                    x={x - bodyW / 2}
                    y={Math.min(yOpen, yClose)}
                    width={bodyW}
                    height={Math.max(1.5, Math.abs(yClose - yOpen))}
                    fill={fill}
                    fillOpacity="0.9"
                  />
                </g>
              );
            })}

            <line
              x1="0"
              x2="1000"
              y1={yOf(last.c)}
              y2={yOf(last.c)}
              stroke={color}
              strokeOpacity="0.45"
              strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke"
            />

            {levels.map((lv, i) => {
              const y = clampY(yOf(lv.price));
              return (
                <g key={`lv-${i}`}>
                  <line
                    x1="0"
                    x2="1000"
                    y1={y}
                    y2={y}
                    stroke={lv.color}
                    strokeOpacity="0.75"
                    strokeDasharray="6 4"
                    strokeWidth="1.2"
                    vectorEffect="non-scaling-stroke"
                  />
                  <text
                    x={996}
                    y={y - 5}
                    textAnchor="end"
                    fontSize="11"
                    fill={lv.color}
                    stroke="#0c0c0c"
                    strokeWidth={3}
                    paintOrder="stroke"
                  >
                    {lv.label}
                  </text>
                </g>
              );
            })}

            {markers.map((mk, i) => {
              // Nearest candle by time; clamp to the visible range.
              let bi = 0;
              let best = Infinity;
              const mt = toMs(mk.t);
              candles.forEach((c, ci) => {
                const d = Math.abs(toMs(c.t) - mt);
                if (d < best) {
                  best = d;
                  bi = ci;
                }
              });
              const x = bi * step + step / 2;
              const y = clampY(yOf(mk.price));
              const up = mk.side === "long";
              const fill = up ? "#00c087" : "#ff4d4d";
              const pts = up
                ? `${x},${y - 6} ${x - 5},${y + 4} ${x + 5},${y + 4}`
                : `${x},${y + 6} ${x - 5},${y - 4} ${x + 5},${y - 4}`;
              return (
                <g key={`mk-${i}`}>
                  <circle cx={x} cy={y} r={2.2} fill={fill} stroke="#0c0c0c" strokeWidth={1} />
                  <polygon points={pts} fill={fill} stroke="#0c0c0c" strokeWidth={0.8} />
                  <title>{mk.label}</title>
                </g>
              );
            })}
          </svg>
        </div>

        <div className="relative w-[64px] shrink-0 border-l border-white/[0.06]">
          {priceTicks.map((tick) => (
            <div
              key={`label-${tick.price}`}
              style={{ top: `${tick.top}%` }}
              className="tnum absolute right-0 w-full -translate-y-1/2 px-1.5 text-right text-[10px] text-white/35"
            >
              {fmtNum(tick.price, dp)}
            </div>
          ))}
          <div
            style={{ top: `${(yOf(last.c) / 400) * 100}%` }}
            className={`tnum absolute inset-x-0 -translate-y-1/2 border-y px-1 py-0.5 text-right text-[10px] font-medium ${
              lastUp
                ? "border-[#00c087]/30 bg-[#00c087]/15 text-[#00c087]"
                : "border-[#ff4d4d]/30 bg-[#ff4d4d]/15 text-[#ff4d4d]"
            }`}
          >
            {fmtNum(last.c, dp)}
          </div>
        </div>
      </div>

      <div className="flex h-6 shrink-0">
        <div className="relative flex-1">
          {timeTicks.map((t, i) => (
            <span
              key={t}
              style={{ left: `${(i / (timeTicks.length - 1)) * 100}%` }}
              className="tnum absolute -translate-x-1/2 text-[10px] text-white/30"
            >
              {fmtTime(t, true)}
            </span>
          ))}
        </div>
        <div className="w-[64px] shrink-0" />
      </div>
    </div>
  );
}