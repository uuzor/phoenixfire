import { fmtNum, roundTo } from "@/data/demo";

const OFFSETS = [2, 5, 10];

function pnlFor(target, { entry, notional, isLong }) {
  const price = Number(target);
  if (!price || !notional || !entry) return null;
  const move = (price - entry) / entry;
  return notional * (isLong ? move : -move);
}

function Field({ name, label, tone, value, onChange, onOffset, entry, notional, margin, isLong }) {
  const pnl = pnlFor(value, { entry, notional, isLong });
  const roi = pnl !== null && margin > 0 ? (pnl / margin) * 100 : null;
  const positive = pnl !== null && pnl >= 0;

  return (
    <div>
      <div className="flex items-center justify-between">
        <label className="text-[11px] text-white/40" htmlFor={`tpsl-${name}`}>
          {label}
        </label>
        <div className="flex gap-1">
          {OFFSETS.map((offset) => (
            <button
              key={offset}
              type="button"
              onClick={() => onOffset(offset)}
              className="rounded border border-white/10 px-1.5 py-0.5 text-[10px] text-white/40 transition-colors hover:border-white/25 hover:text-white/70"
            >
              {offset}%
            </button>
          ))}
        </div>
      </div>
      <div className="relative mt-1">
        <input
          id={`tpsl-${name}`}
          inputMode="decimal"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Not set"
          className={`tnum w-full rounded-lg border bg-white/[0.03] py-1.5 pl-3 pr-14 text-[12.5px] text-white outline-none transition-colors placeholder:text-white/25 focus:border-white/25 ${tone}`}
        />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10.5px] text-white/35">
          USDC
        </span>
      </div>
      <p className="mt-1 text-[10.5px] text-white/30">
        {pnl === null ? (
          "No trigger set"
        ) : (
          <>
            Est. P&amp;L{" "}
            <span className={positive ? "text-[#00c087]" : "text-[#ff6b6b]"}>
              {positive ? "+" : "-"}${fmtNum(Math.abs(pnl))}
            </span>
            {roi !== null && ` · ${roi >= 0 ? "+" : ""}${roi.toFixed(1)}% ROI`}
          </>
        )}
      </p>
    </div>
  );
}

export default function TpSlFields({ side, entry, notional, margin, tp, sl, onTp, onSl, market }) {
  const isLong = side === "long";

  const offsetPrice = (offset, target) => {
    const up = target === "tp" ? isLong : !isLong;
    const factor = up ? 1 + offset / 100 : 1 - offset / 100;
    return String(roundTo(entry * factor, market.dp));
  };

  return (
    <div className="mt-2 space-y-2.5 rounded-lg border border-white/[0.07] bg-white/[0.02] p-2.5">
      <Field
        name="tp"
        label="Take profit"
        tone="focus:border-[#00c087]/40"
        value={tp}
        onChange={onTp}
        onOffset={(offset) => onTp(offsetPrice(offset, "tp"))}
        entry={entry}
        notional={notional}
        margin={margin}
        isLong={isLong}
      />
      <Field
        name="sl"
        label="Stop loss"
        tone="focus:border-[#ff4d4d]/40"
        value={sl}
        onChange={onSl}
        onOffset={(offset) => onSl(offsetPrice(offset, "sl"))}
        entry={entry}
        notional={notional}
        margin={margin}
        isLong={isLong}
      />
    </div>
  );
}