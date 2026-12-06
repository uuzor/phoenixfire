import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { fmtNum, pot } from "@/data/demo";

export default function PotSidebar() {
  const [open, setOpen] = useState(-1);

  return (
    <div className="space-y-3">
      <section className="rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-4">
        <h2 className="text-[12.5px] text-white/55">Prize distribution</h2>
        <div className="mt-4 space-y-3">
          {pot.distribution.map((row) => (
            <div key={row.label} className="flex items-start justify-between gap-4">
              <div>
                <p className="text-[12px] text-white/85">{row.label}</p>
                <p className="mt-0.5 text-[10.5px] text-white/30">{row.note}</p>
              </div>
              <p className="tnum text-[12.5px] text-white/85">${fmtNum(row.amount)}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-4">
        <h2 className="text-[12.5px] text-white/55">Entry requirements</h2>
        <ul className="mt-4 space-y-2.5">
          {pot.requirements.map((item) => (
            <li key={item} className="flex gap-2 text-[11.5px] leading-relaxed text-white/45">
              <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-white/25" />
              {item}
            </li>
          ))}
        </ul>
      </section>

      <section className="rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-4">
        <h2 className="text-[12.5px] text-white/55">How it works</h2>
        <div className="mt-2 divide-y divide-white/[0.06]">
          {pot.howItWorks.map((item, index) => {
            const isOpen = open === index;
            return (
              <div key={item.title}>
                <button
                  type="button"
                  onClick={() => setOpen(isOpen ? -1 : index)}
                  className="flex w-full items-center justify-between py-2.5 text-left"
                >
                  <span className={`text-[12px] ${isOpen ? "text-white" : "text-white/60"}`}>
                    {item.title}
                  </span>
                  {isOpen ? (
                    <Minus className="h-3.5 w-3.5 text-white/40" />
                  ) : (
                    <Plus className="h-3.5 w-3.5 text-white/40" />
                  )}
                </button>
                {isOpen && (
                  <p className="pb-3 text-[11.5px] leading-relaxed text-white/40">{item.body}</p>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}