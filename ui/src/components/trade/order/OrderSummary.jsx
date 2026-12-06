import { fmtNum } from "@/data/demo";

export default function OrderSummary({ notional, margin, venueFee, venueFeeLabel, builderFee, feeKind, routeLabel }) {
  const builderValue = feeKind === "none"
    ? "—"
    : feeKind === "t1"
      ? `~$${fmtNum(builderFee)} · T+1`
      : feeKind === "partial"
        ? `~$${fmtNum(builderFee)} · crossing only`
        : `~$${fmtNum(builderFee)}`;
  const rows = [
    ["Order value", `$${fmtNum(notional)}`],
    ["Required margin", `$${fmtNum(margin)}`],
    [venueFeeLabel ?? "Est. venue fee", `$${fmtNum(venueFee)}`],
    ["Builder fee", builderValue],
    ["Route", routeLabel ?? "—"],
  ];

  return (
    <div className="mt-3 space-y-1.5 border-t border-white/[0.06] pt-3 text-[11.5px]">
      {rows.map(([label, value]) => (
        <div key={label} className="flex items-center justify-between">
          <span className="text-white/35">{label}</span>
          <span className="tnum text-white/70">{value}</span>
        </div>
      ))}
    </div>
  );
}
