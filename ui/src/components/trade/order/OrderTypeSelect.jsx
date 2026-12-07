import { useEffect, useRef, useState } from "react";
import { Zap, Target, ArrowDownToLine, ArrowUpFromLine, TrendingUp, Layers, Crosshair, ChevronDown, Check } from "lucide-react";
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

const FEE_TAG = {
  direct: "direct fee",
  t1: "T+1 fee",
  none: "no fee",
  partial: "partial fee",
};

function OptionRow({ typeKey, active, onPick }) {
  const meta = STRATEGIES[typeKey];
  const Icon = ICONS[typeKey];
  return (
    <button
      type="button"
      role="option"
      aria-selected={active}
      onClick={() => onPick(typeKey)}
      title={meta.hint}
      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors ${
        active ? "bg-white/[0.08]" : "hover:bg-white/[0.04]"
      }`}
    >
      <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md ${active ? "bg-white/[0.08] text-white" : "bg-white/[0.04] text-white/50"}`}>
        <Icon className="h-3.5 w-3.5" strokeWidth={active ? 2.2 : 1.8} />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`flex items-center gap-1.5 text-[12px] font-medium ${active ? "text-white" : "text-white/75"}`}>
          {meta.label}
          {meta.needsSession && (
            <span className="rounded border border-[#e2b33c]/30 bg-[#e2b33c]/10 px-1 py-px text-[9px] font-normal text-[#e2b33c]">
              session
            </span>
          )}
        </span>
        <span className="block truncate text-[10.5px] text-white/35">
          {meta.hint}
        </span>
      </span>
      <span className="tnum shrink-0 text-[10px] text-white/30">{FEE_TAG[meta.fee] ?? meta.fee}</span>
      {active && <Check className="h-3.5 w-3.5 shrink-0 text-[#00c087]" />}
    </button>
  );
}

// Trading-mode dropdown: the 7 strategies no longer fit as tabs next to the
// side switch, so the card offers them in a select. Same { value, onChange }
// contract as the tabs it replaces; no form logic changes.
export default function OrderTypeSelect({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef(null);
  const meta = STRATEGIES[value] ?? STRATEGIES.market;
  const Icon = ICONS[value] ?? ICONS.market;

  // Close on Escape and hand focus back to the trigger.
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open ]);

  const pick = (key) => {
    onChange(key);
    setOpen(false);
    triggerRef.current?.focus();
  };

  return (
    <div>
      <div className="relative">
        <button
          ref={triggerRef}
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label="Trading mode"
          onClick={() => setOpen((o) => !o)}
          className={`flex w-full items-center gap-2.5 rounded-xl border bg-white/[0.04] px-2.5 py-2 text-left transition-colors ${
            open ? "border-white/25" : "border-white/10 hover:border-white/20"
          }`}
        >
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-white/[0.07] text-white">
            <Icon className="h-3.5 w-3.5" strokeWidth={2} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-white">
              {meta.label}
              <span className="tnum text-[10px] font-normal text-white/30">Class {meta.class}</span>
              {meta.needsSession && (
                <span className="rounded border border-[#e2b33c]/30 bg-[#e2b33c]/10 px-1 py-px text-[9px] font-normal text-[#e2b33c]">
                  session
                </span>
              )}
            </span>
            <span className="block truncate text-[10.5px] text-white/35">
              {meta.hint}
            </span>
          </span>
          <span className="tnum shrink-0 text-[10px] text-white/30">{FEE_TAG[meta.fee] ?? meta.fee}</span>
          <ChevronDown className={`h-4 w-4 shrink-0 text-white/40 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>

        {open && (
          <>
            <button
              type="button"
              aria-label="Close trading mode menu"
              tabIndex={-1}
              onClick={() => setOpen(false)}
              className="fixed inset-0 z-30 cursor-default bg-transparent"
            />
            <div
              role="listbox"
              aria-label="Trading mode"
              className="absolute inset-x-0 top-full z-40 mt-1.5 max-h-[320px] space-y-0.5 overflow-y-auto rounded-xl border border-white/10 bg-[#121212] p-1.5 shadow-[0_8px_30px_rgba(0,0,0,0.55)]"
            >
              {ORDER_TYPES.map((key) => (
                <OptionRow key={key} typeKey={key} active={key === value} onPick={pick} />
              ))}
            </div>
          </>
        )}
      </div>
      <p className="mt-1.5 text-[10.5px] leading-relaxed text-white/35">
        {meta.hint}
        {meta.needsSession && (
          <span className="text-[#e2b33c]"> Session key required.</span>
        )}
      </p>
    </div>
  );
}
