import SessionBanner from "@/components/trade/order/SessionBanner";

// Trailing stop / trailing take-profit form. Mirrors the trailing engines:
// distance trails the extreme, TP mode arms at activation and floors profit.
// Ratchets are cancel+replace in one transaction, executed by the session
// service after authorization.
const MODES = [
  { key: "stop", label: "Trailing stop" },
  { key: "take-profit", label: "Trailing TP" },
];

export default function TrailingFields({
  mode, onMode, distanceBps, onDistanceBps, activation, onActivation,
  session, onAuthorize, authorizing, authError,
}) {
  return (
    <div className="space-y-2.5">
      <SessionBanner onAuthorize={onAuthorize} authorizing={authorizing} error={authError} />
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/[0.04] p-1" role="group" aria-label="Trailing mode">
        {MODES.map((m) => (
          <button
            key={m.key}
            type="button"
            onClick={() => onMode(m.key)}
            aria-pressed={mode === m.key}
            className={`rounded-lg py-2 text-[11.5px] font-medium transition-colors ${
              mode === m.key ? "bg-white/[0.09] text-white" : "text-white/40 hover:text-white/70"
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>
      <div>
        <div className="flex items-center justify-between">
          <label className="text-[11px] text-white/40" htmlFor="trail-distance">
            Trail distance
          </label>
          <span className="tnum text-[11px] text-white/40">{distanceBps} bps</span>
        </div>
        <input
          id="trail-distance"
          type="range"
          min={10}
          max={1000}
          step={10}
          value={distanceBps}
          onChange={(event) => onDistanceBps(Number(event.target.value))}
          className="pf-range mt-2 w-full cursor-pointer"
          aria-label="Trail distance in basis points"
        />
      </div>
      {mode === "take-profit" && (
        <div>
          <label className="text-[11px] text-white/40" htmlFor="trail-activation">
            Activation price <span className="text-white/25">(arms the trail)</span>
          </label>
          <div className="relative mt-1">
            <input
              id="trail-activation"
              inputMode="decimal"
              value={activation}
              onChange={(event) => onActivation(event.target.value)}
              placeholder="Entry price by default"
              className="tnum w-full rounded-lg border border-white/10 bg-white/[0.03] py-2 pl-3 pr-14 text-[12.5px] text-white outline-none transition-colors placeholder:text-white/25 focus:border-white/25"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10.5px] text-white/35">
              USDC
            </span>
          </div>
        </div>
      )}
      {!session && (
        <p className="text-[10.5px] leading-relaxed text-white/30">
          Preview only until the session is authorized. The service replaces the
          native order on every ratchet — execution stays venue-native per rung.
        </p>
      )}
    </div>
  );
}
