import { fmtNum } from "@/data/demo";
import SessionBanner from "@/components/trade/order/SessionBanner";

// Iceberg: post-only slices of a fixed size until the total fills. Slice math
// previews exactly what the service loop will do; execution is client-side.
export default function IcebergFields({
  total, onTotal, slice, onSlice, limitPrice, onLimitPrice, mark,
  session, onAuthorize, authorizing, authError,
}) {
  const totalNum = Number(total) || 0;
  const sliceNum = Number(slice) || 0;
  const slices = sliceNum > 0 ? Math.ceil(totalNum / sliceNum) : 0;

  return (
    <div className="space-y-2.5">
      <SessionBanner onAuthorize={onAuthorize} authorizing={authorizing} error={authError} />
      <div>
        <label className="text-[11px] text-white/40" htmlFor="ice-total">
          Total size
        </label>
        <div className="relative mt-1">
          <input
            id="ice-total"
            inputMode="decimal"
            value={total}
            onChange={(event) => onTotal(event.target.value)}
            className="tnum w-full rounded-lg border border-white/10 bg-white/[0.03] py-2 pl-3 pr-14 text-[12.5px] text-white outline-none transition-colors focus:border-white/25"
          />
          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10.5px] text-white/35">
            USDC
          </span>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label className="text-[11px] text-white/40" htmlFor="ice-slice">
            Slice size
          </label>
          <div className="relative mt-1">
            <input
              id="ice-slice"
              inputMode="decimal"
              value={slice}
              onChange={(event) => onSlice(event.target.value)}
              className="tnum w-full rounded-lg border border-white/10 bg-white/[0.03] py-2 pl-3 pr-12 text-[12.5px] text-white outline-none transition-colors focus:border-white/25"
            />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10.5px] text-white/35">
              USDC
            </span>
          </div>
        </div>
        <div>
          <label className="text-[11px] text-white/40" htmlFor="ice-limit">
            Limit price
          </label>
          <input
            id="ice-limit"
            inputMode="decimal"
            value={limitPrice}
            onChange={(event) => onLimitPrice(event.target.value)}
            placeholder={mark ? String(mark) : "Mark"}
            className="tnum mt-1 w-full rounded-lg border border-white/10 bg-white/[0.03] py-2 pl-3 pr-3 text-[12.5px] text-white outline-none transition-colors placeholder:text-white/25 focus:border-white/25"
          />
        </div>
      </div>
      <p className="text-[10.5px] text-white/30">
        {slices > 0
          ? `${slices} post-only slice${slices === 1 ? "" : "s"} of ~$${fmtNum(totalNum / slices)} each. No builder fee on post-only fills.`
          : "Enter a total and a slice size to preview the schedule."}
      </p>
    </div>
  );
}
