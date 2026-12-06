import { useState } from "react";
import { ChevronDown, Zap } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Slider } from "@/components/ui/slider";

const PRESETS = [1, 2, 5, 10, 20, 25, 40, 50];

export default function LeveragePicker({ value, onChange, maxLeverage = 50 }) {
  const [open, setOpen] = useState(false);

  const apply = (next) => onChange(Math.min(Math.max(Math.round(next), 1), maxLeverage));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.05] px-2.5 py-1.5 text-[12px] font-medium text-white transition-colors hover:border-white/25 hover:bg-white/[0.08] active:scale-[0.98]"
        >
          <Zap className="h-3 w-3 text-[#00c087]" />
          {value}x
          <ChevronDown className="h-3 w-3 text-white/40" />
        </button>
      </DialogTrigger>

      <DialogContent className="max-w-[360px] gap-0 rounded-2xl border-white/10 bg-[#0c0c0c] p-5 text-white sm:rounded-2xl max-sm:bottom-0 max-sm:left-0 max-sm:top-auto max-sm:w-full max-sm:max-w-full max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:rounded-t-2xl max-sm:pb-6">
        <DialogTitle className="text-[11px] font-medium uppercase tracking-[0.14em] text-white/40">
          Leverage
        </DialogTitle>

        <div className="mt-2 flex items-end justify-between">
          <span className="tnum text-[40px] font-semibold leading-none tracking-tight">
            {value}
            <span className="text-[24px] text-white/40">x</span>
          </span>
          <button
            type="button"
            onClick={() => apply(maxLeverage)}
            className="rounded-full border border-white/10 px-2.5 py-1 text-[10.5px] text-white/50 transition-colors hover:border-[#00c087]/40 hover:text-[#00c087]"
          >
            Max {maxLeverage}x
          </button>
        </div>

        <Slider
          value={[value]}
          min={1}
          max={maxLeverage}
          step={1}
          onValueChange={([next]) => apply(next)}
          className="mt-5 [&_[role=slider]]:border-[#00c087]"
          aria-label="Leverage"
        />

        <div className="mt-1.5 flex justify-between text-[10px] text-white/25">
          <span>1x</span>
          <span>{maxLeverage}x</span>
        </div>

        <div className="mt-4 grid grid-cols-4 gap-1.5">
          {PRESETS.filter((preset) => preset <= maxLeverage).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => apply(preset)}
              aria-pressed={value === preset}
              className={`rounded-lg border py-2 text-[11.5px] font-medium transition-colors ${
                value === preset
                  ? "border-[#00c087]/50 bg-[#00c087]/10 text-[#00c087]"
                  : "border-white/10 text-white/50 hover:border-white/25 hover:text-white"
              }`}
            >
              {preset}x
            </button>
          ))}
        </div>

        <p
          className={`mt-4 text-[11px] leading-relaxed ${
            value >= 25 ? "text-[#e2b33c]" : "text-white/35"
          }`}
        >
          {value >= 25
            ? "High leverage: small moves in price can liquidate the position."
            : "Higher leverage lowers the margin required and moves liquidation closer to the mark."}
        </p>

        <button
          type="button"
          onClick={() => setOpen(false)}
          className="mt-4 w-full rounded-xl bg-white py-3 text-[13px] font-semibold text-black transition-opacity hover:opacity-90 active:scale-[0.995]"
        >
          Done
        </button>
      </DialogContent>
    </Dialog>
  );
}