// Probe live Phoenix WS feeds (node has global WebSocket).
// Run: node ui/scripts/probe-ws.mjs [SYMBOL]
import { createPhoenixWsClient } from "@ellipsis-labs/rise";

const SYM = process.argv[2] || "SOL";
const client = createPhoenixWsClient({ url: "wss://perp-api.phoenix.trade/v1/ws" });
const stop = new AbortController();
setTimeout(() => stop.abort(), 20000).unref?.();

async function take(it, n, label, fmt) {
  let i = 0;
  for await (const u of it) {
    console.log(label, fmt(u));
    if (++i >= n) break;
  }
}

const jstr = (v) => JSON.stringify(v, (k, x) => (typeof x === "bigint" ? Number(x) : x)).slice(0, 300);

await Promise.allSettled([
  take(client.markPrice(SYM, stop.signal), 2, "MARK", (u) => `${u.symbol} ${u.markPrice} slot=${u.slot}`),
  take(client.l2Book(SYM, stop.signal), 1, "L2", (u) => jstr(u).slice(0, 300)),
  take(client.candles(SYM, "1m", stop.signal), 1, "CANDLE", (u) => jstr(u).slice(0, 300)),
  take(client.fills(SYM, stop.signal), 2, "FILL", (u) => jstr(u).slice(0, 300)),
  take(client.marketStats(SYM, stop.signal), 1, "STATS", (u) => jstr(u).slice(0, 300)),
]);
client.close?.();
console.log("done");
process.exit(0);
