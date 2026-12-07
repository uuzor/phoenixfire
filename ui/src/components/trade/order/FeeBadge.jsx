import { fmtNum } from "@/data/demo";
import { BUILDER_FEE_BPS, feeInfo } from "@/lib/phoenix";

export const VENUE_TAKER_FEE = 0.00035;
export const VENUE_MAKER_FEE = 0.00005;

// Fee + Flight badge for the order card. Three settlement realities, never
// blurred: direct (same-day builder fee), T+1 (pending, claimed next day),
// none (unwrapped path). Post-only and cancels always render the native badge.
export default function FeeBadge({ feeKind, wrapped, notional }) {
  const info = feeInfo(feeKind);
  const builderFee = feeKind === "none" ? 0 : (Number(notional) || 0) * (BUILDER_FEE_BPS / 10_000);
  return (
    <div className="space-y-0.5 rounded-lg border border-white/[0.07] bg-white/[0.02] p-2 text-[10.5px]">
      <div className="flex items-center justify-between">
        <span className="text-white/35">{info.label}</span>
        <span className="tnum text-white/80">
          {builderFee > 0 ? `~$${fmtNum(builderFee)}` : "—"}
        </span>
      </div>
      <div className="flex items-center justify-between">
        <span className="text-white/35">Route</span>
        <span className={wrapped ? "text-[#00c087]" : "text-white/50"}>
          {wrapped ? "Flight-wrapped" : "Native (unwrapped)"}
        </span>
      </div>
      <p className="text-[10px] leading-relaxed text-white/30">{info.detail}</p>
    </div>
  );
}
