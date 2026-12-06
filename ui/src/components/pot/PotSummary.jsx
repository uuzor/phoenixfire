import { useEffect, useState } from "react";
import { END_TIME, fmtNum, pot } from "@/data/demo";

function formatCountdown(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${days}d ${hours}h ${minutes}m ${seconds}s`;
}

export default function PotSummary() {
  const [remaining, setRemaining] = useState(pot.closesAt - END_TIME);

  useEffect(() => {
    const tick = () => setRemaining(pot.closesAt - Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  const progress = Math.min(100, (pot.prizePool / pot.threshold) * 100);

  return (
    <div className="grid divide-y divide-white/[0.07] rounded-xl border border-white/[0.07] bg-[#0c0c0c] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      <div className="p-4">
        <p className="text-[11.5px] text-white/35">Prize pool</p>
        <p className="tnum mt-2 font-heading text-[1.5rem] font-semibold tracking-tight text-white">
          ${fmtNum(pot.prizePool)}
        </p>
        <p className="mt-1 text-[11px] text-white/30">Funded by 80% of builder fees</p>
      </div>

      <div className="p-4">
        <p className="text-[11.5px] text-white/35">Time to close</p>
        <p className="tnum mt-2 font-heading text-[1.5rem] font-semibold tracking-tight text-white">
          {formatCountdown(remaining)}
        </p>
        <p className="mt-1 text-[11px] text-white/30">Dec 16, 2026 · 17:00 UTC</p>
      </div>

      <div className="p-4">
        <div className="flex items-baseline justify-between">
          <p className="text-[11.5px] text-white/35">Draw threshold</p>
          <p className="tnum text-[12.5px] text-white/80">${pot.threshold}</p>
        </div>
        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
          <div
            className="h-full rounded-full bg-[#00c087] transition-all duration-700"
            style={{ width: `${progress}%` }}
          />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-white/30">
          ${fmtNum(pot.toGo)} to go. Funds and tickets roll over if the pool closes below $
          {pot.threshold}
        </p>
      </div>
    </div>
  );
}