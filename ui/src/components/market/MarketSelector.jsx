import { useEffect, useRef, useState } from "react";
import { Check, CornerDownLeft, Search } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { fmtNum } from "@/data/demo";
import { useMarket } from "@/components/market/MarketContext";

export default function MarketSelector({ open, onOpenChange }) {
  const { market: selected, markets, marks, setSymbol } = useMarket();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const listRef = useRef(null);

  const rows = markets.map((item) => {
    const live = marks?.[item.base]?.price;
    return {
      ...item,
      markPrice: Number.isFinite(live) ? live : item.fallbackPrice,
      change24h: item.change24h ?? 0,
    };
  });
  const filtered = rows.filter((item) =>
    `${item.symbol} ${item.name}`.toLowerCase().includes(query.trim().toLowerCase()),
  );

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const pick = (symbol) => {
    setSymbol(symbol);
    onOpenChange(false);
  };

  const handleKeyDown = (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => Math.min(index + 1, Math.max(filtered.length - 1, 0)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter" && filtered[active]) {
      event.preventDefault();
      pick(filtered[active].symbol);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onKeyDown={handleKeyDown}
        className="max-w-[430px] gap-0 overflow-hidden rounded-2xl border-white/10 bg-[#0c0c0c]/95 p-0 text-white shadow-[0_30px_90px_rgba(0,0,0,0.75)] backdrop-blur-xl sm:rounded-2xl"
      >
        <div className="border-b border-white/[0.07] px-4 pb-3 pt-4">
          <DialogTitle className="text-[14px] font-semibold tracking-tight">Select market</DialogTitle>
          <p className="mt-0.5 pr-8 text-[11px] text-white/35">
            Perpetual futures · settled in USDC
          </p>
          <div className="relative mt-3">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/30" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search markets"
              aria-label="Search markets"
              className="w-full rounded-xl border border-white/10 bg-white/[0.04] py-2.5 pl-9 pr-3 text-[12.5px] text-white outline-none transition-colors placeholder:text-white/30 focus:border-[#00c087]/50 focus:bg-white/[0.06]"
            />
          </div>
        </div>

        <div ref={listRef} className="max-h-[336px] overflow-y-auto p-1.5">
          {filtered.map((item, index) => {
            const isSelected = item.symbol === selected.symbol;
            const isActive = index === active;
            const up = item.change24h >= 0;
            return (
              <button
                key={item.symbol}
                type="button"
                data-active={isActive}
                onMouseEnter={() => setActive(index)}
                onClick={() => pick(item.symbol)}
                className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors ${
                  isActive ? "bg-white/[0.06]" : ""
                }`}
              >
                <span
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[13px] font-semibold"
                  style={{ backgroundColor: `${item.iconTint}22`, color: item.iconTint }}
                >
                  {item.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="text-[12.5px] font-medium">{item.base}</span>
                    <span className="text-[10px] text-white/30">/ USDC</span>
                    <span className="rounded border border-white/10 px-1 py-px text-[9px] text-white/40">
                      {item.leverageLabel}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate text-[10.5px] text-white/35">
                    {item.name}
                  </span>
                </span>
                <span className="text-right">
                  <span className="tnum block text-[12px] text-white/85">
                    {fmtNum(item.markPrice, item.dp)}
                  </span>
                  <span
                    className={`tnum mt-0.5 block text-[10.5px] ${up ? "text-[#00c087]" : "text-[#ff6b6b]"}`}
                  >
                    {up ? "+" : ""}
                    {item.change24h.toFixed(2)}%
                  </span>
                </span>
                <span className="w-4 shrink-0">
                  {isSelected && <Check className="h-3.5 w-3.5 text-[#00c087]" />}
                </span>
              </button>
            );
          })}

          {filtered.length === 0 && (
            <p className="px-2.5 py-8 text-center text-[12px] text-white/35">
              No markets match “{query}”.
            </p>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.07] px-4 py-2.5 text-[10.5px] text-white/30">
          <span>Demo markets · prices are simulated</span>
          <span className="hidden items-center gap-1 sm:flex">
            <CornerDownLeft className="h-3 w-3" />
            to select
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}