import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { useConnection } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import TokenIcon from "@/components/shared/TokenIcon";
import { COLLATERAL, baseUnitsToUi } from "@/lib/collateral";
import { buildWithdraw, getTraderAddress, sendWithWallet } from "@/lib/phoenix";
import { useMountedWallet } from "@/lib/useMountedWallet";
import { usePortfolio } from "@/lib/usePortfolio";
import { fmtNum } from "@/data/demo";

// Withdraw trader collateral back to the wallet. Owner-signed, single
// transaction: pick a token, enter an amount, confirm, sign. SOL uses the
// native withdraw ix (rent-exempt reserve stays behind); everything else
// the SPL spot withdraw ix (idempotent destination-ATA creation included).
// Margin-checked by the venue: withdrawing into an unhealthy margin state
// fails on-chain, with open positions this is more likely — the review
// screen warns but lets the venue decide.
export default function WithdrawModal({ open, onOpenChange, onDone }) {
  const wallet = useMountedWallet();
  const { connection } = useConnection();
  const portfolio = usePortfolio();
  const connected = wallet.connected;
  const [symbol, setSymbol] = useState("SOL");
  const [amount, setAmount] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const [phase, setPhase] = useState("idle");
  const [error, setError] = useState(null);
  const [rentMin, setRentMin] = useState(null);

  const traderBalances = portfolio.data?.spotBalances ?? {};
  const hasPositions = Object.values(portfolio.positions ?? {}).some((lots) => lots !== 0);

  // Rent-exempt reserve for the trader account: withdrawing the last lamports
  // would fail, so SOL caps at balance minus rent. Looked up live when the
  // modal opens; falls back to a conservative 0.02 SOL if unreadable.
  useEffect(() => {
    if (!open || !connected) return;
    let done = false;
    (async () => {
      try {
        const traderAccount = await getTraderAddress(wallet.publicKey.toBase58());
        const info = await connection.getAccountInfo(new PublicKey(String(traderAccount)));
        const min = info
          ? await connection.getMinimumBalanceForRentExemption(info.data.length)
          : 20_000_000;
        if (!done) setRentMin(Number(min));
      } catch {
        if (!done) setRentMin(20_000_000);
      }
    })();
    return () => {
      done = true;
    };
  }, [open, connected, connection, wallet.publicKey?.toBase58?.()]); // eslint-disable-line react-hooks/exhaustive-deps

  const meta = COLLATERAL.find((c) => c.symbol === symbol) ?? COLLATERAL[0];
  const balRaw = traderBalances[meta.symbol] ?? null;
  const balUi = balRaw === null ? null : baseUnitsToUi(balRaw, meta.decimals);
  const amountNum = Number(amount);
  const amountBase = Number.isFinite(amountNum) && amountNum > 0 ? BigInt(Math.floor(amountNum * 10 ** meta.decimals)) : 0n;

  const maxBase = (() => {
    if (balRaw === null) return null;
    const have = BigInt(balRaw);
    if (meta.symbol !== "SOL") return have;
    if (rentMin == null) return null;
    const cap = have - BigInt(Math.ceil(rentMin));
    return cap > 0n ? cap : 0n;
  })();

  const problem = useMemo(() => {
    if (!connected) return "Connect a wallet first.";
    if (!portfolio.exists) return "No trader account for this wallet yet.";
    if (!(amountNum > 0)) return "Enter an amount above zero.";
    if (balRaw === null) return null; // balances still loading; checked again at confirm
    const have = BigInt(balRaw);
    if (amountBase > have) return `Insufficient ${meta.symbol} in trader account.`;
    if (meta.symbol === "SOL") {
      if (rentMin == null) return null;
      if (amountBase > have - BigInt(Math.ceil(rentMin))) {
        return `Leave ~${fmtNum(rentMin / 1e9, 4)} SOL for account rent.`;
      }
    }
    return null;
  }, [connected, portfolio.exists, amountNum, amountBase, balRaw, meta.symbol, rentMin]);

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
      const ixs = await buildWithdraw({
        authority: wallet.publicKey.toBase58(),
        symbol: meta.symbol,
        mint: meta.mint,
        amountBaseUnits: amountBase,
      });
      const sig = await sendWithWallet({ wallet, ixs, connection });
      toast.success(`Withdrew ${fmtNum(amountNum)} ${meta.symbol}`, {
        description: `Confirmed on mainnet · ${sig.slice(0, 6)}…${sig.slice(-6)}`,
      });
      portfolio.refetch();
      onDone?.();
      close(false);
    } catch (e) {
      const message = /rejected|denied|cancelled/i.test(e?.message ?? "") ? "Signature rejected in wallet." : (e?.message ?? String(e));
      setError(message.slice(0, 220));
      toast.error("Withdraw failed", { description: message.slice(0, 200) });
    } finally {
      setPhase("idle");
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent
        className="max-w-[400px] gap-0 overflow-hidden rounded-2xl border border-white/10 bg-[#0c0c0c]/95 p-0 text-white shadow-[0_30px_90px_rgba(0,0,0,0.75)] backdrop-blur-xl"
        aria-label="Withdraw collateral"
      >
        <div className="border-b border-white/[0.07] px-4 pb-3 pt-4">
          <DialogTitle className="text-[14px] font-semibold tracking-tight">Withdraw collateral</DialogTitle>
          <p className="mt-0.5 text-[11px] text-white/35">
            {reviewing ? "Review the withdrawal, then sign." : "From your trader account back to your wallet."}
          </p>
        </div>

        {!reviewing ? (
          <div className="space-y-2.5 p-4">
            <div className="grid max-h-[220px] grid-cols-1 gap-1 overflow-y-auto" role="listbox" aria-label="Withdraw token">
              {COLLATERAL.map((c) => {
                const active = c.symbol === symbol;
                const b = traderBalances[c.symbol];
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
                      {b == null ? (portfolio.loading ? "…" : "—") : fmtNum(baseUnitsToUi(b, c.decimals), 4)}
                    </span>
                  </button>
                );
              })}
            </div>

            <div>
              <div className="flex items-center justify-between text-[11px]">
                <label htmlFor="withdraw-amount" className="text-white/40">Amount ({meta.symbol})</label>
                <span className="tnum text-white/40">
                  In trader: {balUi === null ? (portfolio.loading ? "…" : "—") : `${fmtNum(balUi, 4)} ${meta.symbol}`}
                </span>
              </div>
              <div className="relative mt-1">
                <input
                  id="withdraw-amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))}
                  placeholder="0.00"
                  className="tnum w-full rounded-lg border border-white/10 bg-white/[0.03] py-2 pl-3 pr-16 text-[12.5px] text-white outline-none placeholder:text-white/25 focus:border-white/25"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (maxBase !== null) {
                      setAmount(String(baseUnitsToUi(maxBase, meta.decimals)));
                    }
                  }}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[10.5px] font-medium text-white/45 transition-colors hover:text-white"
                >
                  MAX
                </button>
              </div>
              {meta.symbol === "SOL" && (
                <p className="mt-1 text-[10.5px] text-white/30">
                  ~{rentMin == null ? "…" : fmtNum(rentMin / 1e9, 4)} SOL stays behind for account rent.
                </p>
              )}
            </div>

            {hasPositions && (
              <p className="text-[11px] leading-relaxed text-[#f0b90b]">
                You have open positions — withdrawing too much can fail the venue margin check. Leave enough to back them.
              </p>
            )}
            {error && <p className="text-[11.5px] text-[#ff6b6b]">{error}</p>}

            <button
              type="button"
              onClick={() => (problem ? setError(problem) : setReviewing(true))}
              className="w-full rounded-lg bg-white py-2.5 text-[12.5px] font-semibold text-black transition-opacity hover:opacity-90"
            >
              Review withdrawal
            </button>
          </div>
        ) : (
          <div className="p-4">
            <dl className="space-y-px">
              {[
                ["You receive", `${fmtNum(amountNum)} ${meta.symbol}`],
                ["To", "Your wallet"],
                ["Network fee", "Paid by your wallet"],
              ].map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between border-b border-white/[0.04] py-2 last:border-0">
                  <dt className="text-[11px] text-white/40">{label}</dt>
                  <dd className="tnum text-right text-[12px] text-white/85">{value}</dd>
                </div>
              ))}
            </dl>
            {hasPositions && (
              <p className="mt-2 text-[11px] leading-relaxed text-[#f0b90b]">
                Open positions use this collateral as margin — the venue rejects the withdrawal if margin would break.
              </p>
            )}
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
                {phase === "signing" ? "Check wallet…" : "Confirm & withdraw"}
              </button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
