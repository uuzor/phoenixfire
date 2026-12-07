import btcIcon from "@/assets/tokens/btc.svg?url";
import ethIcon from "@/assets/tokens/eth.svg?url";
import solIcon from "@/assets/tokens/sol.svg?url";

// Real underlying logos (CC0 cryptocurrency-icons set, vendored under
// src/assets/tokens so the app never depends on a third-party CDN at
// render time). Phoenix perps are synthetic — there are no mints — so the
// icons key off the market base, not a token address. Unknown bases fall
// back to the registry glyph tile.
const BY_BASE = {
  SOL: solIcon,
  BTC: btcIcon,
  ETH: ethIcon,
};

export function tokenIconSrc(base) {
  return BY_BASE[String(base ?? "").toUpperCase()] ?? null;
}

export default function TokenIcon({ base, glyph, tint, size = 18, logoUri = null, className = "" }) {
  const src = logoUri || tokenIconSrc(base);
  if (src) {
    return (
      <img
        src={src}
        alt={`${base} icon`}
        width={size}
        height={size}
        loading="lazy"
        className={`shrink-0 rounded-full ${className}`}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-full text-[11px] font-semibold ${className}`}
      style={{ width: size, height: size, backgroundColor: `${tint ?? "#888"}22`, color: tint ?? "#888" }}
    >
      {glyph ?? String(base ?? "?").slice(0, 1)}
    </span>
  );
}
