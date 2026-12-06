import SessionBanner from "@/components/trade/order/SessionBanner";

// Chase: a limit that follows the touch up to a max distance, cancelling and
// replacing by order id. Client-executed; the session loop owns the cancels.
export default function ChaseFields({
  maxDistanceBps, onMaxDistanceBps, stepBps, onStepBps,
  session, onAuthorize, authorizing, authError,
}) {
  return (
    <div className="space-y-2.5">
      <SessionBanner onAuthorize={onAuthorize} authorizing={authorizing} error={authError} />
      <div>
        <div className="flex items-center justify-between">
          <label className="text-[11px] text-white/40" htmlFor="chase-max">
            Max chase distance
          </label>
          <span className="tnum text-[11px] text-white/40">{maxDistanceBps} bps</span>
        </div>
        <input
          id="chase-max"
          type="range"
          min={10}
          max={500}
          step={10}
          value={maxDistanceBps}
          onChange={(event) => onMaxDistanceBps(Number(event.target.value))}
          className="pf-range mt-2 w-full cursor-pointer"
          aria-label="Max chase distance in basis points"
        />
      </div>
      <div>
        <div className="flex items-center justify-between">
          <label className="text-[11px] text-white/40" htmlFor="chase-step">
            Reprice step
          </label>
          <span className="tnum text-[11px] text-white/40">{stepBps} bps</span>
        </div>
        <input
          id="chase-step"
          type="range"
          min={5}
          max={100}
          step={5}
          value={stepBps}
          onChange={(event) => onStepBps(Number(event.target.value))}
          className="pf-range mt-2 w-full cursor-pointer"
          aria-label="Reprice step in basis points"
        />
      </div>
      <p className="text-[10.5px] leading-relaxed text-white/30">
        Starts at the touch and reprices every {stepBps} bps of drift, up to {maxDistanceBps} bps
        away. Only crossing reprices wrap Flight and accrue fees.
      </p>
    </div>
  );
}
