export default function ValueChart({ values = [], tone = "up" }) {
  const points = values.map((v) => (typeof v === "number" ? v : v?.value ?? 0));
  if (points.length < 2) return <div className="mt-3 h-[64px]" />;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const step = 100 / (points.length - 1);
  const coords = points.map(
    (v, i) => `${(i * step).toFixed(2)},${(64 - ((v - min) / span) * 56).toFixed(2)}`,
  );
  const color = tone === "down" ? "#ff4d4d" : "#00c087";

  return (
    <svg
      viewBox="0 0 100 64"
      preserveAspectRatio="none"
      className="mt-3 h-[64px] w-full"
      aria-hidden="true"
    >
      <polyline
        points={coords.join(" ")}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
