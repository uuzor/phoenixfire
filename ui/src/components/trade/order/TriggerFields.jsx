import { fmtNum } from "@/data/demo";

// Trigger price field for stop / take-profit, with the side-aware placement
// rule stated explicitly (mirrors the signer policy: stops sit on the correct
// side of the mark, TPs on the profit side).
export default function TriggerFields({ kind, side, mark, trigger, onTrigger }) {
  const isLong = side === "long";
  const trig = Number(trigger);
  const markNum = Number(mark) || 0;

  let problem = null;
  if (trigger !== "" && !(trig > 0)) problem = "Enter a trigger price above zero.";
  else if (trigger !== "" && markNum > 0) {
    const below = trig < markNum;
    if (kind === "stop" && (isLong ? !below : below))
      problem = isLong ? "Long stop must sit below the mark." : "Short stop must sit above the mark.";
    if (kind === "take-profit" && (isLong ? below : !below))
      problem = isLong ? "Long take-profit must sit above the mark." : "Short take-profit must sit below the mark.";
  }

  return (
    <div>
      <div className="flex items-center justify-between">
        <label className="text-[11px] text-white/40" htmlFor="trigger-price">
          {kind === "stop" ? "Stop trigger" : "Take-profit trigger"}
        </label>
        <button
          type="button"
          onClick={() => onTrigger(String(markNum || ""))}
          className="text-[10.5px] text-white/40 transition-colors hover:text-white/70"
        >
          Use mark ({markNum ? fmtNum(markNum, 2) : "—"})
        </button>
      </div>
      <div className="relative mt-1">
        <input
          id="trigger-price"
          inputMode="decimal"
          value={trigger}
          onChange={(event) => onTrigger(event.target.value)}
          placeholder="Not set"
          className={`tnum w-full rounded-lg border bg-white/[0.03] py-1.5 pl-3 pr-14 text-[12.5px] text-white outline-none transition-colors placeholder:text-white/25 ${
            problem ? "border-[#ff4d4d]/50" : "border-white/10 focus:border-white/25"
          }`}
        />
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10.5px] text-white/35">
          USDC
        </span>
      </div>
      {problem ? (
        <p className="mt-1 text-[10.5px] text-[#ff6b6b]">{problem}</p>
      ) : (
        <p className="mt-1 text-[10.5px] text-white/30">
          Fires as a market order when the mark crosses. Venue-cranked; settles T+1.
        </p>
      )}
    </div>
  );
}
