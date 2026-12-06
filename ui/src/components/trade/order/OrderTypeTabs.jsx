import { Zap, Target, ArrowDownToLine, ArrowUpFromLine, TrendingUp, Layers, Crosshair } from "lucide-react";
import { ORDER_TYPES, STRATEGIES } from "@/lib/strategies";

const ICONS = {
  market: Zap,
  limit: Target,
  stop: ArrowDownToLine,
  "take-profit": ArrowUpFromLine,
  trailing: TrendingUp,
  iceberg: Layers,
  chase: Crosshair,
};

export default function OrderTypeTabs({ value, onChange }) {
  const index = Math.max(0, ORDER_TYPES.indexOf(value));

  return (
    <div>
      <div className="relative grid grid-cols-4 gap-1 rounded-xl bg-white/[0.04] p-1" role="group" aria-label="Order type">
        {ORDER_TYPES.map((key) => {
          const meta = STRATEGIES[key];
          const Icon = ICONS[key];
          const active = value === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => onChange(key)}
              aria-pressed={active}
              title={meta.hint}
              className={`relative z-10 flex flex-col items-center justify-center gap-1 rounded-lg py-2 text-[10.5px] font-medium transition-colors ${
                active ? "bg-white/[0.09] text-white shadow-[0_1px_6px_rgba(0,0,0,0.35)]" : "text-white/40 hover:text-white/70"
              }`}
            >
              <Icon className="h-3.5 w-3.5" strokeWidth={active ? 2.2 : 1.8} />
              {meta.label}
            </button>
          );
        })}
      </div>
      <p className="mt-1.5 text-[10.5px] leading-relaxed text-white/35">
        {STRATEGIES[value]?.hint ?? ""}
        {STRATEGIES[value]?.needsSession && (
          <span className="text-[#e2b33c]"> Session key required.</span>
        )}
      </p>
    </div>
  );
}
