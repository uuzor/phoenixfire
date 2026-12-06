const MODES = [
  { key: "cross", label: "Cross", hint: "All collateral backs every open position" },
  { key: "isolated", label: "Isolated", hint: "Margin is ring-fenced to this position" },
];

export default function MarginModeControl({ value, onChange }) {
  return (
    <div
      className="flex items-center rounded-lg border border-white/10 bg-white/[0.03] p-0.5"
      role="group"
      aria-label="Margin mode"
    >
      {MODES.map((mode) => {
        const active = value === mode.key;
        return (
          <button
            key={mode.key}
            type="button"
            onClick={() => onChange(mode.key)}
            title={mode.hint}
            aria-pressed={active}
            className={`rounded-md px-2 py-1 text-[11px] transition-colors ${
              active ? "bg-white/[0.1] text-white" : "text-white/40 hover:text-white/70"
            }`}
          >
            {mode.label}
          </button>
        );
      })}
    </div>
  );
}