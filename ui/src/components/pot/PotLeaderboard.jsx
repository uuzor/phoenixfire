import { useState } from "react";
import { fmtNum, pot } from "@/data/demo";

const TABS = ["Leaderboard", "Past draws", "Proof"];

export default function PotLeaderboard() {
  const [tab, setTab] = useState("Leaderboard");

  return (
    <section className="overflow-hidden rounded-xl border border-white/[0.07] bg-[#0c0c0c]">
      <div className="flex items-center gap-1 border-b border-white/[0.06] px-2">
        {TABS.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setTab(item)}
            className={`relative px-2.5 py-2.5 text-[12px] transition-colors ${
              tab === item ? "text-white" : "text-white/40 hover:text-white/70"
            }`}
          >
            {item}
            {tab === item && <span className="absolute inset-x-2 bottom-0 h-px bg-white" />}
          </button>
        ))}
      </div>

      <p className="border-b border-white/[0.06] px-4 py-2.5 text-[11px] text-white/35">
        {pot.wallets} wallets · ${fmtNum(pot.totalFees)} in fees. Tickets are provisional until a
        wallet qualifies.
      </p>

      {tab === "Leaderboard" ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr className="text-[11px] text-white/35">
                <th className="px-4 py-2.5 text-left font-normal">Rank</th>
                <th className="px-4 py-2.5 text-left font-normal">Wallet</th>
                <th className="px-4 py-2.5 text-right font-normal">Fees paid</th>
                <th className="px-4 py-2.5 text-right font-normal">Into the pot</th>
                <th className="px-4 py-2.5 text-right font-normal">Tickets</th>
                <th className="px-4 py-2.5 text-right font-normal">Days</th>
              </tr>
            </thead>
            <tbody>
              {pot.leaderboard.map((row) => (
                <tr
                  key={row.rank}
                  className="border-t border-white/[0.05] text-[12px] transition-colors hover:bg-white/[0.02]"
                >
                  <td className="tnum px-4 py-3 text-white/45">{row.rank}</td>
                  <td className="mono px-4 py-3 text-[11.5px] text-white/85">{row.wallet}</td>
                  <td className="tnum px-4 py-3 text-right text-white/80">${fmtNum(row.fees)}</td>
                  <td className="tnum px-4 py-3 text-right text-white/60">
                    ${fmtNum(row.intoPot)}
                  </td>
                  <td className="tnum px-4 py-3 text-right text-white/80">{row.tickets}</td>
                  <td className="tnum px-4 py-3 text-right text-white/45">{row.days}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="px-4 py-12 text-center text-[12px] text-white/30">
          {tab === "Past draws"
            ? "No completed draws yet. Period 9 is the first draw."
            : "Proof of the draw is published once the period closes."}
        </p>
      )}
    </section>
  );
}