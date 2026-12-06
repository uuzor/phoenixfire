// The 8 proven strategies, as the order card offers them. This is the UI
// mirror of the backend's phoenix_adapter routing: each entry records what
// the venue executes, how the builder fee settles, and whether a delegated
// session key is required. Anything marked encoded-only in Analysis.md
// (bracket composite, ladder, leverage trim, TWAP) is deliberately absent.

export const STRATEGIES = {
  market: {
    key: "market",
    label: "Market",
    class: "A",
    fee: "direct",
    needsSession: false,
    hint: "Fills immediately at the mark price. Reduce-only + worst-price cap enforced.",
  },
  limit: {
    key: "limit",
    label: "Limit",
    class: "A",
    fee: "direct",
    needsSession: false,
    hint: "Rests on the book until your price is hit. Post-only stays native and fealess.",
  },
  stop: {
    key: "stop",
    label: "Stop",
    class: "A",
    fee: "t1",
    needsSession: false,
    hint: "Conditional market order. The venue crank fires it — no self-crank.",
  },
  "take-profit": {
    key: "take-profit",
    label: "Take-Profit",
    class: "A",
    fee: "t1",
    needsSession: false,
    hint: "Conditional market order. The venue crank fires it — no self-crank.",
  },
  trailing: {
    key: "trailing",
    label: "Trailing",
    class: "B",
    fee: "t1",
    needsSession: true,
    hint: "Native stop/TP replaced as price moves. A scoped session key ratchets it.",
  },
  iceberg: {
    key: "iceberg",
    label: "Iceberg",
    class: "C",
    fee: "none",
    needsSession: true,
    hint: "Post-only slices hide size. No builder fee — Flight never wraps post-only.",
  },
  chase: {
    key: "chase",
    label: "Chase",
    class: "C",
    fee: "partial",
    needsSession: true,
    hint: "Limit repriced toward the touch; crossing fills wrap, rests do not.",
  },
};

export const ORDER_TYPES = [
  "market",
  "limit",
  "stop",
  "take-profit",
  "trailing",
  "iceberg",
  "chase",
];
