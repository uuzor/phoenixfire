export default function BrandMark({ className = "h-4 w-4" }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <path
        d="M6 24 14 8l4 8 3-5 5 13"
        stroke="#00c087"
        strokeWidth="2.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="26" cy="24" r="2.2" fill="#00c087" />
    </svg>
  );
}
