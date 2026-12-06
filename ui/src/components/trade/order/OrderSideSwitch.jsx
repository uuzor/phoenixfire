const SIDES = [
  { key: "long", label: "Buy / Long" },
  { key: "short", label: "Sell / Short" },
];

export default function OrderSideSwitch({ value, onChange }) {
  return (
    <div className="grid grid-cols-2 gap-1 rounded-xl bg-white/[0.04] p-1">
      {SIDES.map((option) => {
        const active = value === option.key;
        return (
          <button
            key={option.key}
            type="button"
            onClick={() => onChange(option.key)}
            aria-pressed={active}
            className={`rounded-lg py-2 text-[12.5px] font-semibold transition-all ${
              active
                ? option.key === "long"
                  ? "bg-[#00c087] text-black"
                  : "bg-[#ff4d4d] text-black"
                : "text-white/45 hover:text-white"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}