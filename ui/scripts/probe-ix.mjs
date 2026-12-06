// Node probe: validates the browser execution layer end to end (build-only).
// Run: node ui/scripts/probe-ix.mjs   (needs network; signs nothing)
import {
  createPhoenixClient,
  Side,
  Direction,
  OrderFlags,
  StopLossOrderKind,
} from "@ellipsis-labs/rise";

const AUTH = "11111111111111111111111111111111";
const BUILDER = "snKHARzz6duNqmDyj7zVP6rvqCYNcD7TGGPXirAUoPm";

const client = createPhoenixClient({
  apiUrl: "https://perp-api.phoenix.trade",
  rpcUrl: "https://api.mainnet-beta.solana.com",
  exchangeMetadata: { stream: false },
  flight: {
    builderAuthority: BUILDER,
    builderPdaIndex: 0,
    builderSubaccountIndex: 0,
  },
});

const snap = await client.exchange.ready();
console.log("markets:", snap.markets.map((m) => m.symbol).join(" "));
for (const m of snap.markets.filter((x) => ["SOL", "BTC", "ETH"].includes(x.symbol))) {
  console.log(m.symbol, JSON.stringify({ tickSize: m.tickSize ?? m.tick_size, baseDecimals: m.baseLotDecimals ?? m.base_lot_decimals, tickDecimals: m.priceDecimals }).slice(0, 200));
}
console.log("StopLossOrderKind:", JSON.stringify(StopLossOrderKind));

const show = (label, ix) => {
  const accs = ix.accounts ?? [];
  console.log(
    `${label}: program=${String(ix.programAddress).slice(0, 8)}… ` +
      `accounts=${accs.length} data=${ix.data.length}b ` +
      `signers=${accs.filter((a) => a.role === 2 || a.role === 3).length}`
  );
};

const mp = await client.orderPackets.buildMarketOrderPacket({
  symbol: "SOL",
  side: Side.Bid,
  baseUnits: "0.5",
});
show("market-owner", await client.ixs.buildPlaceMarketOrder({ authority: AUTH, symbol: "SOL", orderPacket: mp, traderPdaIndex: 0 }));

const lp = await client.orderPackets.buildLimitOrderPacket({
  symbol: "SOL",
  side: Side.Bid,
  priceUsd: "50.00",
  baseUnits: "0.5",
});
show("limit-owner", await client.ixs.buildPlaceLimitOrder({ authority: AUTH, symbol: "SOL", orderPacket: lp, traderPdaIndex: 0 }));
show("postonly-native?", await client.ixs.buildPlacePostOnlyOrder({ authority: AUTH, symbol: "SOL", orderPacket: lp, traderPdaIndex: 0 }));

const stop = await client.ixs.buildPlacePositionConditionalOrder({
  authority: AUTH,
  symbol: "SOL",
  lessTriggerOrder: { triggerDirection: Direction.LessThan, tradeSide: Side.Ask, triggerPrice: 5900n, executionPrice: 5800n },
  sizePercent: 100,
  traderPdaIndex: 0,
});
show("stop-less/ask", stop);

const tp = await client.ixs.buildPlacePositionConditionalOrder({
  authority: AUTH,
  symbol: "SOL",
  greaterTriggerOrder: { triggerDirection: Direction.GreaterThan, tradeSide: Side.Ask, triggerPrice: 6500n, executionPrice: 6500n },
  sizePercent: 100,
  traderPdaIndex: 0,
});
show("tp-greater/ask", tp);

show("cancel-cond", await client.ixs.buildCancelConditionalOrder({ authority: AUTH, symbol: "SOL", orderId: 1, traderPdaIndex: 0 }).catch((e) => ({ programAddress: "ERR " + String(e).slice(0, 120), accounts: [], data: [] })));
show("cancel-all", await client.ixs.buildCancelAll({ authority: AUTH, symbol: "SOL", traderPdaIndex: 0 }).catch((e) => ({ programAddress: "ERR " + String(e).slice(0, 120), accounts: [], data: [] })));
show("delegate", await client.ixs.buildDelegateTrader({ authority: AUTH, newPositionAuthority: AUTH, traderPdaIndex: 0 }).catch((e) => ({ programAddress: "ERR " + String(e).slice(0, 120), accounts: [], data: [] })));
console.log("done");
