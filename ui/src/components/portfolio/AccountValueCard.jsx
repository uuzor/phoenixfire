import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { fmtNum } from "@/data/demo";
import { LAMPORTS_PER_SOL } from "@/lib/usePortfolio";
import ValueChart from "@/components/portfolio/ValueChart";

const KEY = "stratium.equity.v1";
const PERIOD_DAYS = { "7 days": 7, "30 days": 30, "90 days": 90 };
const HOUR = 3600_000;
const MAX_AGE = 120 * 24 * HOUR;

function loadSnapshots() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((s) => s && Number.isFinite(s.t) && Number.isFinite(s.usd)).slice(-2000);
  } catch {
    return [];
  }
}

// Account value over time, recorded locally: the chain stores collateral but
// no history, so the app snapshots trader-collateral USD (hourly at most)
// and draws the series from those snapshots. Honest from the second visit;
// before that it says so instead of inventing a curve.
export default function AccountValueCard({ portfolio = {}, solMark = 0 }) {
  const [mode, setMode] = useState("value");
  const [period, setPeriod] = useState("7 days");
  const [snaps, setSnaps] = useState([]);

  const hasAccount = portfolio?.connected === true && portfolio?.exists === true;
  const equityUsd = hasAccount ? ((portfolio?.data?.collateralLamports ?? 0) / LAMPORTS_PER_SOL) * solMark : 0;

  useEffect(() => {
    setSnaps(loadSnapshots());
  }, []);

  useEffect(() => {
    if (!hasAccount || !(equityUsd > 0)) return;
    setSnaps((prev) => {
      const now = Date.now();
      if (prev.length && now - prev[prev.length - 1].t < HOUR) return prev;
      const next = [...prev.slice(-1999), { t: now, usd: Math.round(equityUsd * 100) / 100 }];
      try {
        localStorage.setItem(KEY, JSON.stringify(next.filter((s) => now - s.t < MAX_AGE)));
      } catch {
        /* storage full or blocked — chart simply stays sparse */
      }
      return next;
    });
  }, [hasAccount, equityUsd]);

  const days = PERIOD_DAYS[period] ?? 7;
  const cutoff = Date.now() - days * 24 * HOUR;
  const inRange = snaps.filter((s) => s.t >= cutoff);
  const basis = inRange.length ? inRange[0].usd : 0;
  const values = inRange.map((s) => (mode === "value" ? s.usd : s.usd - basis));
  const headline = mode === "value" ? equityUsd : equityUsd - basis;
  const down = mode === "pnl" ? headline < 0 : values.length > 1 && values[values.length - 1] < values[0];

  return (
    <section className="flex min-w-0 flex-col rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-4">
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
            {Object.keys(PERIOD_DAYS).map((item) => (
              <option key={item} value={item} className="bg-[#121212]">
                {item}
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-1.5 h-3 w-3 text-white/35" />
        </div>
      </div>

      <p className={`tnum mt-4 font-heading text-[1.75rem] font-semibold tracking-tight ${down ? "text-[#ff6b6b]" : "text-white"}`}>
        {!hasAccount ? "—" : mode === "value" ? `$${fmtNum(headline)}` : `${headline < 0 ? "-" : ""}$${fmtNum(Math.abs(headline))}`}
      </p>

      <div className="mt-2 flex-1">
        {!hasAccount ? (
          <p className="mt-3 text-[11.5px] leading-relaxed text-white/35">
            Connect a funded wallet to start tracking account value.
          </p>
        ) : values.length < 2 ? (
          <p className="mt-3 text-[11.5px] leading-relaxed text-white/35">
            Tracking from this visit — history builds as you use the app.
          </p>
        ) : (
          <ValueChart values={values} tone={down ? "down" : "up"} />
        )}
      </div>

      <div className="mt-2 flex items-center justify-between text-[10.5px] text-white/30">
        <span>{period} ago</span>
        <span>Now · collateral value{mode === "pnl" ? ", since tracking began" : ""}</span>
      </div>
    </section>
  );
}
