import { account, fmtNum } from "@/data/demo";

const ROWS = [
  { label: "Account equity", value: account.equity },
  { label: "Available balance", value: account.available },
  { label: "Margin in use", value: account.marginUsed },
  { label: "Net P&L", value: account.pnl, negative: true },
];

export default function AccountSummaryCard() {
  return (
    <section className="rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-[12.5px] text-white/55">Account summary</h2>
        <span className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10.5px] text-white/50">
          Perps
        </span>
      </div>

      <div className="mt-4 space-y-3">
        {ROWS.map((row) => (
          <div key={row.label} className="flex items-baseline justify-between gap-4">
            <span className="text-[11.5px] text-white/35">{row.label}</span>
            <span
              className={`tnum text-[13px] ${
                row.negative ? "text-[#ff6b6b]" : "text-white/85"
              }`}
            >
              {row.value < 0 ? "-" : ""}${fmtNum(Math.abs(row.value))}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}