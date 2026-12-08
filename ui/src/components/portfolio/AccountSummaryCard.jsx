import { useState } from "react";
import { fmtNum } from "@/data/demo";
import { lamportsToSol } from "@/lib/usePortfolio";
import DepositModal from "@/components/shared/DepositModal";
import WithdrawModal from "@/components/shared/WithdrawModal";

// Real account money: trader collateral (position-backed) + wallet SOL
// (fee-paying). No invented equity or P&L — those need entry prices the
// chain does not store.
export default function AccountSummaryCard({ portfolio = {}, solMark = 0, buyingPowerUsd = 0 }) {
  const connected = portfolio?.connected === true;
  const [depositOpen, setDepositOpen] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  let body;
  if (!connected) {
    body = (
      <p className="mt-4 text-[12px] leading-relaxed text-white/40">
        Connect a wallet to read your on-chain trader account.
      </p>
    );
  } else if (!portfolio?.exists) {
    body = (
      <p className="mt-4 text-[12px] leading-relaxed text-white/40">
        No Phoenix trader account for this wallet yet. Deposit collateral
        above (or place your first order with SOL in your wallet) to create it.
      </p>
    );
  } else {
    const d = portfolio?.data ?? {};
    const collateralSol = lamportsToSol(d.collateralLamports);
    const walletSol = lamportsToSol(d.walletLamports);
    const rows = [
      ["Trader collateral", `${fmtNum(collateralSol, 4)} SOL`, `$${fmtNum(collateralSol * solMark)}`],
      ["Wallet SOL", `${fmtNum(walletSol, 4)} SOL`, `$${fmtNum(walletSol * solMark)}`],
      ["Est. buying power", `$${fmtNum(buyingPowerUsd)}`, "collateral × max leverage"],
    ];
    body = (
      <div className="mt-4 space-y-3">
        {rows.map(([label, value, sub]) => (
          <div key={label} className="flex items-baseline justify-between gap-4">
            <span className="text-[11.5px] text-white/35">{label}</span>
            <span className="text-right">
              <span className="tnum block text-[13px] text-white/85">{value}</span>
              <span className="tnum block text-[10.5px] text-white/35">{sub}</span>
            </span>
          </div>
        ))}
      </div>
    );
  }

  return (
    <section className="min-w-0 rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-[12.5px] text-white/55">Account summary</h2>
        <div className="flex items-center gap-1.5">
          {connected && (
            <>
              <button
                type="button"
                onClick={() => setWithdrawOpen(true)}
                className="rounded-lg border border-white/15 px-2.5 py-1 text-[11px] font-medium text-white/70 transition-colors hover:border-white/30 hover:text-white"
              >
                Withdraw
              </button>
              <button
                type="button"
                onClick={() => setDepositOpen(true)}
                className="rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-black transition-opacity hover:opacity-90"
              >
                Deposit
              </button>
            </>
          )}
          <span className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10.5px] text-white/50">
            Perps
          </span>
        </div>
      </div>
      {body}
      <DepositModal
        open={depositOpen}
        onOpenChange={setDepositOpen}
        onDone={() => portfolio?.refetch?.()}
      />
      <WithdrawModal
        open={withdrawOpen}
        onOpenChange={setWithdrawOpen}
        onDone={() => portfolio?.refetch?.()}
      />
    </section>
  );
}
