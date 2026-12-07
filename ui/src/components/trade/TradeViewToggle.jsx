import { CandlestickChart, SlidersHorizontal } from "lucide-react";

const OPTIONS = [
  { id: "charts", label: "Chart and order book", Icon: CandlestickChart },
  { id: "trade", label: "Order ticket and balances", Icon: SlidersHorizontal },
];

export default function TradeViewToggle({ value, onChange }) {
  return (
    <div className="ml-auto absolute right-16 translate-y-1/2 flex w-fit items-center gap-0.5 rounded-full border border-white/[0.08] bg-white/[0.04] p-1 lg:hidden">
      {OPTIONS.map(({ id, label, Icon }) => {
        const active = value === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onChange(id)}
            aria-label={label}
            aria-pressed={active}
            title={label}
            className={`grid h-4 w-10 place-items-center rounded-full transition-colors ${
              active ? "bg-white/[0.1] text-white" : "text-white/40 hover:text-white/70"
            }`}
          >
            <Icon className="h-2 w-2" strokeWidth={active ? 2.2 : 1.8} />
          </button>
        );
      })}
    </div>
  );
}