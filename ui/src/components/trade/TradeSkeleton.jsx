// Loading skeletons shaped like the trade layout. Shown by the trade page
// until the first live data (or a timeout) lands, and by ChartPanel before
// its first candle seed. All shapes are deterministic — no Math.random, so
// server and first client render match.
const SHIMMER = "motion-safe:animate-pulse bg-white/[0.05]";

// Fixed bar heights: deterministic stand-ins for candles.
const BARS = [38, 55, 44, 62, 50, 70, 58, 76, 64, 48, 60, 72, 54, 66, 78, 60, 46, 68, 56, 74, 62, 50, 58, 42];

function ChartSkeleton() {
  return (
    <section aria-hidden className="flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#0c0c0c]">
      <div className="flex items-center gap-1.5 border-b border-white/[0.06] px-2 py-1.5">
        {[64, 52, 58, 46, 52].map((w, i) => (
          <div key={i} className={`h-6 rounded-md ${SHIMMER}`} style={{ width: w }} />
        ))}
        <div className={`ml-auto h-6 w-7 rounded-md ${SHIMMER}`} />
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="flex w-9 shrink-0 flex-col items-center gap-1.5 border-r border-white/[0.06] py-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className={`h-7 w-7 rounded-md ${SHIMMER}`} />
          ))}
        </div>
        <div className="h-[320px] min-w-0 flex-1 px-3 pb-2 pt-4 md:h-[400px]">
          <div className="flex h-full items-end gap-[4px]">
            {BARS.map((h, i) => (
              <div key={i} className="flex-1" style={{ height: `${h}%` }}>
                <div className={`mx-auto h-full w-3/5 rounded-[2px] ${SHIMMER}`} />
              </div>
            ))}
          </div>
        </div>
        <div className="flex w-[64px] shrink-0 flex-col justify-between border-l border-white/[0.06] py-3 pr-1.5">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className={`h-3 w-full rounded ${SHIMMER}`} />
          ))}
        </div>
      </div>
      <div className="flex items-center gap-1 border-t border-white/[0.06] px-2 py-1.5">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`h-6 w-10 rounded-md ${SHIMMER}`} />
        ))}
        <div className={`ml-auto h-3 w-28 rounded ${SHIMMER}`} />
      </div>
    </section>
  );
}

function BookSkeleton() {
  const rows = (n, tint) => (
    <>
      {Array.from({ length: n }).map((_, i) => (
        <div key={i} className="grid grid-cols-3 gap-2 px-3 py-[5px]">
          <div className={`h-3 rounded ${tint}`} />
          <div className={`h-3 rounded ${SHIMMER}`} />
          <div className={`h-3 rounded ${SHIMMER}`} />
        </div>
      ))}
    </>
  );
  return (
    <section aria-hidden className="flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#0c0c0c]">
      <div className="flex items-center gap-1 border-b border-white/[0.06] px-2 py-1">
        <div className="h-9 w-24 rounded-md bg-white/[0.06]" />
        <div className={`h-6 w-16 rounded-md ${SHIMMER}`} />
      </div>
      <div className="grid grid-cols-3 gap-2 px-3 pb-1 pt-2">
        <div className={`h-3 rounded ${SHIMMER}`} />
        <div className={`h-3 rounded ${SHIMMER}`} />
        <div className={`h-3 rounded ${SHIMMER}`} />
      </div>
      {rows(6, "bg-[#ff4d4d]/10 motion-safe:animate-pulse")}
      <div className="mx-3 my-1 h-8 rounded-md bg-white/[0.03]" />
      {rows(6, "bg-[#00c087]/10 motion-safe:animate-pulse")}
    </section>
  );
}

function CardSkeleton() {
  return (
    <section aria-hidden className="flex flex-col gap-2.5 overflow-hidden rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-3">
      <div className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.04] px-2.5 py-2">
        <div className={`h-7 w-7 shrink-0 rounded-md ${SHIMMER}`} />
        <div className="flex-1">
          <div className={`h-4 w-2/5 rounded ${SHIMMER}`} />
          <div className={`mt-1 h-3 w-4/5 rounded ${SHIMMER}`} />
        </div>
        <div className={`h-4 w-4 shrink-0 rounded ${SHIMMER}`} />
      </div>
      <div className={`h-4 w-2/3 rounded ${SHIMMER}`} />
      <div className={`h-12 rounded-lg ${SHIMMER}`} />
      <div className={`h-4 w-1/2 rounded ${SHIMMER}`} />
      <div className={`h-12 rounded-lg ${SHIMMER}`} />
      <div className="flex gap-2">
        <div className={`h-10 flex-1 rounded-lg ${SHIMMER}`} />
        <div className={`h-10 flex-1 rounded-lg ${SHIMMER}`} />
      </div>
      <div className={`h-10 rounded-lg ${SHIMMER}`} />
      <div className="flex flex-col gap-1.5 pt-1">
        {[0, 1, 2].map((i) => (
          <div key={i} className={`h-3 rounded ${SHIMMER}`} />
        ))}
      </div>
    </section>
  );
}

function MarketBarSkeleton() {
  return (
    <div aria-hidden className="flex items-center gap-2 overflow-hidden rounded-xl border border-white/[0.07] bg-[#0c0c0c] px-3 py-2.5">
      <div className="h-8 w-8 rounded-full bg-white/[0.06]" />
      <div className={`h-5 w-32 rounded ${SHIMMER}`} />
      <div className={`h-5 w-24 rounded ${SHIMMER}`} />
      <div className={`ml-auto h-5 w-20 rounded ${SHIMMER}`} />
    </div>
  );
}

function BottomStripSkeleton() {
  return (
    <div aria-hidden className="overflow-hidden rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-3">
      <div className="flex gap-1.5 pb-2">
        {[96, 80, 88].map((w, i) => (
          <div key={i} className={`h-7 rounded-md ${SHIMMER}`} style={{ width: w }} />
        ))}
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="grid grid-cols-6 gap-2 border-t border-white/[0.05] py-2.5">
          {[0, 1, 2, 3, 4, 5].map((j) => (
            <div key={j} className={`h-3 rounded ${SHIMMER}`} />
          ))}
        </div>
      ))}
    </div>
  );
}

// Mirrors TradeContent's grid (same template string) so the swap from
// skeleton to content does not shift layout. grid-cols-1 (minmax(0,1fr))
// is load-bearing on mobile: without an explicit template the implicit
// auto column sizes to max-content and the card blows out of the viewport.
export const TRADE_GRID_CLASSES =
  "mt-1 grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_260px_300px] xl:grid-cols-[minmax(0,1fr)_300px_336px]";

export default function TradePageSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading market data" role="status" className="contents">
      <MarketBarSkeleton />
      <div className={TRADE_GRID_CLASSES}>
        <ChartSkeleton />
        <BookSkeleton />
        <CardSkeleton />
      </div>
      <div className="mt-3">
        <BottomStripSkeleton />
      </div>
    </div>
  );
}

export { ChartSkeleton, BookSkeleton, CardSkeleton };
