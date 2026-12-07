import { useEffect, useMemo, useState } from "react";
import { fmtNum, fmtTime, orderBook as mockBook, recentTrades as mockTrades } from "@/data/demo";
import { useMarket } from "@/components/market/MarketContext";
import { useLiveBook, useLiveTrades } from "@/lib/useLive";

function BookRow({ price, qty, depth, side, dp }) {
  return (
    <div className="relative grid grid-cols-3 px-3 py-[3.5px] text-[11px]">
      <div
        className={`absolute inset-y-0 right-0 ${side === "ask" ? "bg-[#ff4d4d]/10" : "bg-[#00c087]/10"}`}
        style={{ width: `${depth}%` }}
      />
      <span
        className={`tnum relative ${side === "ask" ? "text-[#ff6b6b]" : "text-[#00c087]"}`}
      >
        {fmtNum(price, dp)}
      </span>
      <span className="tnum relative text-right text-white/70">{qty.toFixed(4)}</span>
      <span className="tnum relative text-right text-white/40">
        {fmtNum(price * qty, 0)}
      </span>
    </div>
  );
}

export default function OrderBook({ onLive = null }) {
  const { market } = useMarket();
  const [tab, setTab] = useState("book");
  const { book: liveBook, live: bookLive } = useLiveBook(market.base);
  const { trades: liveTrades, live: tradesLive } = useLiveTrades(market.base);

  // Tell the page skeleton when the first live snapshot lands.
  useEffect(() => {
    if (bookLive) onLive?.();
  }, [bookLive, onLive]);

  const { asks, bids } = useMemo(
    () => (bookLive && liveBook ? liveBook : mockBook(market)),
    [bookLive, liveBook, market],
  );
  const trades = useMemo(
    () => (tradesLive && liveTrades.length ? liveTrades : mockTrades(18, market)),
    [tradesLive, liveTrades, market],
  );

  const maxTotal = Math.max(...asks.map((a) => a.total), ...bids.map((b) => b.total));
  const bestAsk = asks[asks.length - 1].price;
  const bestBid = bids[0].price;
  const spread = bestAsk - bestBid;
  const spreadPct = (spread / bestAsk) * 100;

  return (
    <section className="flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#0c0c0c]">
      <div className="flex items-center border-b border-white/[0.06] px-2">
        {[
          { key: "book", label: "Order book" },
          { key: "trades", label: "Trades" },
        ].map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            className={`relative px-2.5 py-2.5 text-[12px] transition-colors ${
              tab === item.key ? "text-white" : "text-white/40 hover:text-white/70"
            }`}
          >
            {item.label}
            {tab === item.key && (
              <span className="absolute inset-x-2 bottom-0 h-px bg-white" />
            )}
          </button>
        ))}
        <span className="ml-auto flex items-center gap-1.5 pr-1 text-[10px] text-white/25">
          {!bookLive && <span className="h-1 w-1 rounded-full bg-[#e2b33c]" title="Delayed book" />}
          0.1
        </span>
      </div>

      <div className="grid grid-cols-3 px-3 pb-1 pt-2 text-[10px] text-white/30">
        <span>Price (USDC)</span>
        <span className="text-right">Qty ({market.base})</span>
        <span className="text-right">Total</span>
      </div>

      {tab === "book" ? (
        <div className="flex flex-1 flex-col">
          <div>
            {asks.map((row) => (
              <BookRow
                key={`ask-${row.price}`}
                price={row.price}
                qty={row.qty}
                side="ask"
                dp={market.dp}
                depth={(row.total / maxTotal) * 100}
              />
            ))}
          </div>

          <div className="my-1 flex items-center gap-2 border-y border-white/[0.06] bg-white/[0.02] px-3 py-1.5">
            <span className="text-[11px] text-white/30">Spread</span>
            <span className="tnum text-[11px] text-white/70">
              {fmtNum(spread, market.dp)}
            </span>
            <span className="tnum text-[10.5px] text-white/30">({spreadPct.toFixed(4)}%)</span>
          </div>

          <div>
            {bids.map((row) => (
              <BookRow
                key={`bid-${row.price}`}
                price={row.price}
                qty={row.qty}
                side="bid"
                dp={market.dp}
                depth={(row.total / maxTotal) * 100}
              />
            ))}
          </div>
        </div>
      ) : (
        <div className="flex-1">
          {trades.map((trade, index) => (
            <div
              key={`${trade.t}-${index}`}
              className="grid grid-cols-3 px-3 py-[3.5px] text-[11px] hover:bg-white/[0.02]"
            >
              <span className={`tnum ${trade.up ? "text-[#00c087]" : "text-[#ff6b6b]"}`}>
                {fmtNum(trade.price, market.dp)}
              </span>
              <span className="tnum text-right text-white/70">{trade.qty.toFixed(4)}</span>
              <span className="tnum text-right text-white/35">{fmtTime(trade.t)}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
