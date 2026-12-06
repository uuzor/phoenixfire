import { useState } from "react";
import { ChevronDown } from "lucide-react";
import { account, accountSeries, fmtNum, pnlSeries } from "@/data/demo";
import ValueChart from "@/components/portfolio/ValueChart";

const PERIODS = ["7 days", "30 days", "90 days"];

export default function AccountValueCard() {
  const [mode, setMode] = useState("value");
  const [period, setPeriod] = useState("7 days");

  const isValue = mode === "value";
  const values = isValue ? accountSeries(period) : pnlSeries();
  const display = isValue ? account.equity : account.pnl;

  return (
    <section className="flex flex-col rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1">
          {[
            { key: "value", label: "Account value" },
            { key: "pnl", label: "P&L" },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setMode(item.key)}
              className={`rounded-md px-2.5 py-1 text-[11.5px] transition-colors ${
                mode === item.key ? "bg-white/[0.08] text-white" : "text-white/40 hover:text-white"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="relative flex items-center">
          <select
            value={period}
            onChange={(event) => setPeriod(event.target.value)}
            className="cursor-pointer appearance-none rounded-md border border-white/10 bg-white/[0.04] py-1 pl-2 pr-6 text-[11px] text-white/65 outline-none"
          >
            {PERIODS.map((item) => (
              <option key={item} value={item} className="bg-[#121212]">
                {item}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-1.5 h-3 w-3 text-white/35" />
        </div>
      </div>

      <p
        className={`tnum mt-4 font-heading text-[1.75rem] font-semibold tracking-tight ${
          isValue ? "text-white" : "text-[#ff6b6b]"
        }`}
      >
        {isValue ? `$${fmtNum(display)}` : `-$${fmtNum(Math.abs(display))}`}
      </p>

      <div className="mt-2 flex-1">
        <ValueChart values={values} tone={isValue ? "up" : "down"} />
      </div>

      <div className="mt-2 flex items-center justify-between text-[10.5px] text-white/30">
        <span>{period} ago</span>
        <span>Now</span>
      </div>
    </section>
  );
}