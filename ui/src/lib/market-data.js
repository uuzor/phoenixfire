import { createServerFn } from "@tanstack/react-start";

// Live mark prices from perp-api.phoenix.trade. Runs on the server (workerd)
// so the browser never needs direct API access and responses stay cacheable.
// No secret involved: these are public quotes. Shape: { SOL: { price, slot },
// BTC: {...}, ETH: {...} }; missing symbols simply fall back to the registry
// fallbackPrice on the client.
const MARK_API = "https://perp-api.phoenix.trade/v1/market";
const SYMBOLS = ["SOL", "BTC", "ETH"];

export const getMarks = createServerFn({ method: "GET" }).handler(async () => {
  const out = {};
  await Promise.all(
    SYMBOLS.map(async (symbol) => {
      try {
        const res = await fetch(`${MARK_API}/${symbol}/mark-price`);
        if (!res.ok) return;
        const json = await res.json();
        const raw =
          json?.markPrice && typeof json.markPrice === "object"
            ? json.markPrice.price
            : json?.markPrice;
        const price = Number(raw);
        if (Number.isFinite(price)) {
          out[symbol] = { price, slot: json?.slot ?? null };
        }
      } catch {
        // Keep the client on its fallback price; a single failed quote must
        // not fail the whole batch.
      }
    }),
  );
  return out;
});
