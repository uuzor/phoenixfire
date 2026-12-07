import { useEffect, useRef } from "react";
import { fmtNum } from "@/data/demo";

// Pre-sign confirmation card. Rendered as a fixed overlay when the order is
// built but not yet signed; Confirm continues to the wallet signature,
// Back discards the built instructions without touching the wallet.
//
// The margin-source picker lives here: "existing" places the order against
// collateral already in the trader account, while SOL/USDC bundles a deposit
// of exactly the required margin atomically before the order in the same
// signature. Only SOL and USDC are offered — they have exact prices (SOL
// mark, 1:1); other whitelisted tokens are deposited via the Deposit modal.
export default function OrderPreviewModal({
  preview,
  signing,
  onConfirm,
  onCancel,
  marginToken = "existing",
  onMarginTokenChange = null,
  fundingOptions = [],
  fundingProblem = null,
  marginUsd = 0,
}) {
  const backRef = useRef(null);

  // Escape backs out. Focus lands on Back (not Confirm) so a stray Enter
  // from the Place button can't confirm an unread ticket.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    backRef.current?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  if (!preview) return null;
  const long = preview.side === "long";
  const showFunding = typeof onMarginTokenChange === "function";
  const confirmBlocked = signing || fundingProblem != null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-3 sm:items-center" role="dialog" aria-modal="true" aria-label="Confirm order">
      <button
        type="button"
        aria-label="Back to order form"
        tabIndex={-1}
        onClick={signing ? undefined : onCancel}
        className="absolute inset-0 cursor-default bg-black/70 backdrop-blur-[2px]"
      />
      <div className="relative w-full max-w-[400px] overflow-hidden rounded-2xl border border-white/10 bg-[#101010] shadow-[0_20px_60px_rgba(0,0,0,0.6)]">
        <div className="flex items-center justify-between border-b border-white/[0.07] px-4 py-3">
          <span className="text-[13px] font-semibold text-white">Review order</span>
          <span className={`rounded px-1.5 py-0.5 text-[10.5px] font-semibold capitalize ${long ? "bg-[#00c087]/15 text-[#00c087]" : "bg-[#ff4d4d]/15 text-[#ff4d4d]"}`}>
            {preview.side} · {preview.strategy}
          </span>
        </div>

        <dl className="max-h-[40vh] space-y-px overflow-y-auto px-4 py-2">
          {preview.rows.map((row) => (
            <div key={row.label} className="flex items-baseline justify-between gap-3 border-b border-white/[0.04] py-2 last:border-0">
              <dt className="shrink-0 text-[11px] text-white/40">{row.label}</dt>
              <dd className={`tnum text-right text-[12px] text-white/85 ${row.accent ?? ""}`}>{row.value}</dd>
            </div>
          ))}
        </dl>

        {showFunding && (
          <div className="border-t border-white/[0.07] px-4 py-3">
            <p className="text-[11px] font-medium text-white/60">Pay margin with</p>
            <div className="mt-2 space-y-1.5" role="radiogroup" aria-label="Margin source">
              <button
                type="button"
                role="radio"
                aria-checked={marginToken === "existing"}
                onClick={() => onMarginTokenChange("existing")}
                disabled={signing}
                className={`flex w-full items-center justify-between gap-3 rounded-lg border px-2.5 py-2 text-left transition-colors disabled:opacity-40 ${
                  marginToken === "existing" ? "border-white/25 bg-white/[0.06]" : "border-transparent hover:bg-white/[0.03]"
                }`}
              >
                <span>
                  <span className="block text-[12px] font-medium text-white/90">Existing collateral</span>
                  <span className="block text-[10.5px] text-white/35">No new deposit — use what is already in the trader account.</span>
                </span>
                <span className={`h-2 w-2 shrink-0 rounded-full ${marginToken === "existing" ? "bg-white" : "bg-white/20"}`} />
              </button>
              {fundingOptions.map((o) => (
                <button
                  key={o.symbol}
                  type="button"
                  role="radio"
                  aria-checked={marginToken === o.symbol}
                  onClick={() => onMarginTokenChange(o.symbol)}
                  disabled={signing}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg border px-2.5 py-2 text-left transition-colors disabled:opacity-40 ${
                    marginToken === o.symbol ? "border-white/25 bg-white/[0.06]" : "border-transparent hover:bg-white/[0.03]"
                  }`}
                >
                  <span className="min-w-0">
                    <span className="block text-[12px] font-medium text-white/90">
                      {o.symbol} <span className="font-normal text-white/35">· deposit with order</span>
                    </span>
                    <span className="tnum block text-[10.5px] text-white/35">
                      {o.need == null ? (
                        "Price unavailable"
                      ) : (
                        <>
                          Needs {fmtNum(o.need, o.symbol === "USDC" ? 2 : 4)} {o.symbol} for {fmtNum(marginUsd)} USDC margin
                          {o.have == null ? " · checking wallet…" : ` · ${fmtNum(o.have, 4)} in wallet`}
                        </>
                      )}
                    </span>
                  </span>
                  <span className={`h-2 w-2 shrink-0 rounded-full ${marginToken === o.symbol ? "bg-white" : "bg-white/20"}`} />
                </button>
              ))}
            </div>
            {marginToken !== "existing" && (
              <p className="mt-2 text-[10.5px] leading-relaxed text-white/35">
                Deposits atomically with the order — one signature, margin lands then the order places.
              </p>
            )}
            {fundingProblem && <p className="mt-1.5 text-[11px] text-[#ff6b6b]">{fundingProblem}</p>}
          </div>
        )}

        <p className="px-4 pb-1 text-[10.5px] leading-relaxed text-white/30">
          {preview.detail}
        </p>
        <p className="px-4 pb-2 text-[10.5px] text-white/30">
          Prices move — market legs fill at the prevailing mark. Nothing is signed until you confirm.
        </p>

        <div className="flex gap-2 border-t border-white/[0.07] p-3">
          <button
            ref={backRef}
            type="button"
            onClick={onCancel}
            disabled={signing}
            className="flex-1 rounded-lg border border-white/15 py-2.5 text-[12.5px] font-medium text-white/70 transition-colors hover:border-white/30 hover:text-white disabled:opacity-40"
          >
            Back
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={confirmBlocked}
            title={fundingProblem ?? undefined}
            className={`flex-1 rounded-lg py-2.5 text-[12.5px] font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-50 ${
              long ? "bg-[#00c087]" : "bg-[#ff4d4d]"
            }`}
          >
            {signing ? "Check your wallet…" : "Confirm & sign"}
          </button>
        </div>
      </div>
    </div>
  );
}
