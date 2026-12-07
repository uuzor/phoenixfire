import { useEffect, useRef } from "react";

// Pre-sign confirmation card. Rendered as a fixed overlay when the order is
// built but not yet signed; Confirm continues to the wallet signature,
// Back discards the built instructions without touching the wallet.
export default function OrderPreviewModal({ preview, signing, onConfirm, onCancel }) {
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

        <dl className="max-h-[50vh] space-y-px overflow-y-auto px-4 py-2">
          {preview.rows.map((row) => (
            <div key={row.label} className="flex items-baseline justify-between gap-3 border-b border-white/[0.04] py-2 last:border-0">
              <dt className="shrink-0 text-[11px] text-white/40">{row.label}</dt>
              <dd className={`tnum text-right text-[12px] text-white/85 ${row.accent ?? ""}`}>{row.value}</dd>
            </div>
          ))}
        </dl>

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
            disabled={signing}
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
