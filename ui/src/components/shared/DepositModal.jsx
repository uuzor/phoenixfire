import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import TokenIcon from "@/components/shared/TokenIcon";
import { COLLATERAL, baseUnitsToUi, useCollateralBalances } from "@/lib/collateral";
import { buildDeposit, friendlySendError, sendWithWallet } from "@/lib/phoenix";
import { useMountedWallet } from "@/lib/useMountedWallet";
import { usePortfolio } from "@/lib/usePortfolio";
import { fmtNum } from "@/data/demo";

// First deposits also create the trader account, and its rent comes out of
// the wallet on top of the deposit: measured 0.0279 SOL for a live 5360-byte
// account, so the gate reserves a 0.05 SOL buffer (headroom for size drift;
// leftover stays in the wallet, the venue enforces the exact figure).
// Without this the deposit passes the balance check and dies on-chain with
// system-program 0x1 (insufficient funds).
const FIRST_DEPOSIT_RENT_LAMPORTS = 50_000_000n;
const TX_FEE_BUFFER_LAMPORTS = 20_000n;

// Deposit whitelisted spot collateral into the trader account. Owner-signed,
// single transaction: pick a token, enter an amount, confirm, sign.
// SOL uses the native flow; everything else goes through the SPL spot flow
// (idempotent custody-ATA creation included). Non-whitelisted tokens are not
// listed here — they arrive via the Jupiter swap path (not built yet).
export default function DepositModal({ open, onOpenChange, onDone }) {
  const wallet = useMountedWallet();
  const connected = wallet.connected;
  const [symbol, setSymbol] = useState("SOL");
  const [amount, setAmount] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [phase, setPhase] = useState("idle");
  const [error, setError] = useState(null);

  const { balances, loading: balancesLoading, refetch: refetchBalances } = useCollateralBalances(open);
  const portfolio = usePortfolio();
  const firstDeposit = connected && !portfolio.loading && !portfolio.exists;
  const meta = COLLATERAL.find((c) => c.symbol === symbol) ?? COLLATERAL[0];
  const balRaw = balances?.[meta.symbol]?.raw ?? null;
  const balUi = balRaw === null ? null : baseUnitsToUi(balRaw, meta.decimals);
  const solRaw = balances?.SOL?.raw ?? null;
  const amountNum = Number(amount);
  const amountBase = Number.isFinite(amountNum) && amountNum > 0 ? BigInt(Math.floor(amountNum * 10 ** meta.decimals)) : 0n;
  const capNote = meta.maxPerTrader == null ? null : `per-trader cap ${fmtNum(baseUnitsToUi(BigInt(meta.maxPerTrader), meta.decimals))} ${meta.symbol}`;

  const problem = useMemo(() => {
    if (!connected) return "Connect a wallet first.";
    if (!(amountNum > 0)) return "Enter an amount above zero.";
    if (balRaw === null) return null; // balances still loading; checked again at confirm
    if (firstDeposit) {
      // Account creation rent is paid from the wallet in SOL on top of the
      // deposit itself — including for SPL deposits.
      if (solRaw === null) return null;
      const rentNeed = FIRST_DEPOSIT_RENT_LAMPORTS + TX_FEE_BUFFER_LAMPORTS;
      const solHave = BigInt(solRaw);
      const locked = meta.symbol === "SOL" ? amountBase : 0n;
      if (locked + rentNeed > solHave) {
        return meta.symbol === "SOL"
          ? `Need ~${fmtNum(Number(rentNeed) / 1e9, 4)} SOL extra: creating your trader account costs ~0.028 SOL rent on top of the deposit.`
          : `Need ~${fmtNum(Number(rentNeed) / 1e9, 4)} SOL in your wallet: creating your trader account costs ~0.028 SOL rent on top of the ${meta.symbol} deposit.`;
      }
    }
    const need = meta.symbol === "SOL" ? amountBase + TX_FEE_BUFFER_LAMPORTS : amountBase;
    const have = BigInt(balRaw);
    if (need > have) return `Insufficient ${meta.symbol} balance.`;
    return null;
  }, [connected, amountNum, amountBase, balRaw, meta.symbol, firstDeposit, solRaw]);

  const reset = () => {
    setAmount("");
    setReviewing(false);
    setPhase("idle");
    setError(null);
  };

  const close = (next) => {
    if (phase === "signing") return;
    if (!next) reset();
    onOpenChange(next);
  };

  const confirm = async () => {
    setError(null);
    if (problem) {
      setError(problem);
      return;
    }
    setPhase("signing");
    try {
      const ixs = await buildDeposit({
        authority: wallet.publicKey.toBase58(),
        symbol: meta.symbol,
        mint: meta.mint,
        amountBaseUnits: amountBase,
      });
      const sig = await sendWithWallet({ wallet, ixs });
      toast.success(`Deposited ${fmtNum(amountNum)} ${meta.symbol}`, {
        description: `Confirmed on mainnet · ${sig.slice(0, 6)}…${sig.slice(-6)}`,
      });
      refetchBalances();
      onDone?.();
      close(false);
    } catch (e) {
      const message = friendlySendError(e);
      setError(message.slice(0, 220));
      toast.error("Deposit failed", { description: message.slice(0, 200) });
    } finally {
      setPhase("idle");
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        className="max-w-[400px] gap-0 overflow-hidden rounded-2xl border border-white/10 bg-[#0c0c0c]/95 p-0 text-white shadow-[0_30px_90px_rgba(0,0,0,0.75)] backdrop-blur-xl"
        aria-label="Deposit collateral"
      >
        <div className="border-b border-white/[0.07] px-4 pb-3 pt-4">
          <DialogTitle className="text-[14px] font-semibold tracking-tight">Deposit collateral</DialogTitle>
          <p className="mt-0.5 text-[11px] text-white/35">
            {reviewing ? "Review the deposit, then sign." : "Whitelisted tokens land directly. Anything else arrives via swap next."}
          </p>
        </div>

        {!reviewing ? (
          <div className="space-y-2.5 p-4">
            <div className="grid max-h-[220px] grid-cols-1 gap-1 overflow-y-auto" role="listbox" aria-label="Deposit token">
              {COLLATERAL.map((c) => {
                const active = c.symbol === symbol;
                const b = balances?.[c.symbol];
                return (
                  <button
                    key={c.symbol}
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => setSymbol(c.symbol)}
                    className={`flex items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                      active ? "border-white/25 bg-white/[0.06]" : "border-transparent hover:bg-white/[0.03]"
                    }`}
                  >
                    <TokenIcon base={c.symbol} logoUri={c.logoUri} tint={c.displayColor} size={26} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12.5px] font-medium text-white/90">{c.symbol}</span>
                      <span className="block truncate text-[10.5px] text-white/35">{c.name}</span>
                    </span>
                    <span className="tnum shrink-0 text-[11px] text-white/50">
                      {b == null ? (balancesLoading ? "…" : "—") : fmtNum(baseUnitsToUi(b.raw, c.decimals), 4)}
                    </span>
                  </button>
                );
              })}
            </div>

            <div>
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="deposit-amount" className="text-white/40">Amount ({meta.symbol})</label>
                <span className="tnum text-white/40">
                  Balance: {balUi === null ? (balancesLoading ? "…" : "—") : `${fmtNum(balUi, 4)} ${meta.symbol}`}
                </span>
              </div>
              <div className="relative mt-1">
                <input
                  id="deposit-amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                  placeholder="0.00"
                  className="tnum w-full rounded-lg border border-white/10 bg-white/[0.03] py-2 pl-3 pr-16 text-[12.5px] text-white outline-none placeholder:text-white/25 focus:border-white/25"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (balRaw !== null) {
                      const v = baseUnitsToUi(BigInt(balRaw), meta.decimals);
                      if (meta.symbol === "SOL") {
                        // Leave tx fee behind, plus account-creation rent on
                        // first deposits (measured ~0.028 SOL).
                        const reserve = 0.002 + (firstDeposit ? Number(FIRST_DEPOSIT_RENT_LAMPORTS) / 1e9 : 0);
                        setAmount(String(Math.max(0, v - reserve)));
                      } else {
                        setAmount(String(v));
                      }
                    }
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[10.5px] font-medium text-white/45 transition-colors hover:text-white"
                >
                  MAX
                </button>
              </div>
              {firstDeposit && (
                <p className="mt-1 text-[10.5px] leading-relaxed text-[#f0b90b]">
                  First deposit creates your trader account (~0.028 SOL rent, stays yours in the account).
                </p>
              )}
              {capNote && <p className="mt-1 text-[10.5px] text-white/30">Venue {capNote}.</p>}
            </div>

            {error && <p className="text-[11.5px] text-[#ff6b6b]">{error}</p>}

            <button
              type="button"
              onClick={() => (problem ? setError(problem) : setReviewing(true))}
              className="w-full rounded-lg bg-white py-2.5 text-[12.5px] font-semibold text-black transition-opacity hover:opacity-90"
            >
              Review deposit
            </button>
          </div>
        ) : (
          <div className="p-4">
            <dl className="space-y-px">
              {[
                ["You send", `${fmtNum(amountNum)} ${meta.symbol}`],
                ["To", "Phoenix trader account"],
                ["Network fee", "Paid by your wallet"],
                ...(firstDeposit ? [["Account rent", "~0.028 SOL one-time, stays in your account"]] : []),
                ["Usable", "Immediately as margin collateral"],
              ].map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between border-b border-white/[0.04] py-2 last:border-0">
                  <dt className="text-[11px] text-white/40">{label}</dt>
                  <dd className="tnum text-right text-[12px] text-white/85">{value}</dd>
                </div>
              ))}
            </dl>
            {error && <p className="mt-2 text-[11.5px] text-[#ff6b6b]">{error}</p>}
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                onClick={() => (phase === "signing" ? null : setReviewing(false))}
                disabled={phase === "signing"}
                className="flex-1 rounded-lg border border-white/15 py-2.5 text-[12.5px] font-medium text-white/70 transition-colors hover:border-white/30 hover:text-white disabled:opacity-40"
              >
                Back
              </button>
              <button
                type="button"
                onClick={confirm}
                disabled={phase === "signing"}
                className="flex-1 rounded-lg bg-white py-2.5 text-[12.5px] font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                {phase === "signing" ? "Check wallet…" : "Confirm & fund"}
              </button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
