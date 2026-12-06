import { fmtNum } from "@/data/demo";

const QUICK = [25, 50, 75, 100];

export default function SizeField({ value, onChange, max, price, market }) {
  const notional = Number(value) || 0;
  const percent = max > 0 ? Math.min(100, Math.round((notional / max) * 100)) : 0;
  const baseQty = price > 0 ? notional / price : 0;

  const fill = `linear-gradient(to right, #00c087 0%, #00c087 ${percent}%, rgba(255,255,255,0.12) ${percent}%, rgba(255,255,255,0.12) 100%)`;

  return (
    <div>
      <div className="flex items-center justify-between">
        <label className="text-[11px] text-white/40" htmlFor="order-size">
          Order size
        </label>
        <span className="tnum text-[11px] text-white/40">
          {fmtNum(baseQty, 4)} {market.base}
        </span>
      </div>

      <div className="relative mt-1.5">
        <input
          id="order-size"
          inputMode="decimal"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="tnum w-full rounded-lg border border-white/10 bg-white/[0.03] py-2.5 pl-3 pr-14 text-[13px] text-white outline-none transition-colors focus:border-white/25"
        />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-white/35">
          USDC
        </span>
      </div>

      <input
        type="range"
        min={100}
        max={Math.max(100, max)}
        step={100}
        value={Math.min(notional, max)}
        onChange={(event) => onChange(Number(event.target.value))}
        aria-label="Order size percentage"
        className="pf-range mt-3.5 w-full cursor-pointer"
        style={{ background: fill }}
      />

      <div className="mt-2 flex gap-1.5">
        {QUICK.map((option) => (
          <button
            key={option}
            type="button"
            onClick={() => onChange(Math.floor((max * option) / 100))}
            className={`flex-1 rounded-md border py-1 text-[10.5px] transition-colors ${
              percent === option
                ? "border-white/25 bg-white/[0.08] text-white"
                : "border-white/10 text-white/40 hover:text-white/70"
            }`}
          >
            {option === 100 ? "Max" : `${option}%`}
          </button>
        ))}
      </div>
    </div>
  );
}