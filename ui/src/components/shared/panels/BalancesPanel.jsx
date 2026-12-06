import { fmtNum } from "@/data/demo";
import { LAMPORTS_PER_SOL } from "@/lib/usePortfolio";

// Real balances: wallet SOL (fee-paying) + trader collateral (position-backed).
// Buying power is an estimate: collateral value x market max leverage.
export default function BalancesPanel({ portfolio, buyingPowerUsd, solMark }) {
  if (!portfolio?.connected) {
    return (
      <p className="px-4 py-10 text-center text-[12px] text-white/30">
        Connect Solflare to see on-chain balances.
      </p>
    );
  }
  if (!portfolio?.exists) {
    return (
      <p className="px-4 py-10 text-center text-[12px] text-white/30">
        No Phoenix trader account for this wallet yet. Your first order creates it.
      </p>
    );
  }
  const d = portfolio.data ?? {};
  const walletSol = (d.walletLamports ?? 0) / LAMPORTS_PER_SOL;
  const collateralSol = (d.collateralLamports ?? 0) / LAMPORTS_PER_SOL;
  const rows = [
    ["Wallet SOL", walletSol, walletSol, walletSol * solMark],
    ["Trader collateral", collateralSol, collateralSol, collateralSol * solMark],
  ];

  return (
    <div>
      <table className="w-full border-collapse">
        <thead>
          <tr className="text-[11px] text-white/35">
            <th className="px-4 py-2.5 text-left font-normal">Asset</th>
            <th className="px-4 py-2.5 text-right font-normal">Balance</th>
            <th className="px-4 py-2.5 text-right font-normal">USD value</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, amount, , usd]) => (
            <tr key={label} className="border-t border-white/[0.05] text-[12px] hover:bg-white/[0.02]">
              <td className="px-4 py-3 text-white/85">{label}</td>
              <td className="tnum px-4 py-3 text-right text-white/85">
                {fmtNum(amount, 4)} SOL
              </td>
              <td className="tnum px-4 py-3 text-right text-white/85">${fmtNum(usd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-4 py-2 text-[11px] text-white/35">
        Est. buying power: <span className="tnum text-white/70">${fmtNum(buyingPowerUsd)}</span>
        <span className="text-white/25"> (collateral x max leverage)</span>
      </p>
    </div>
  );
}
