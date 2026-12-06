// Build-only validation of src/lib/phoenix.js against mainnet metadata.
// Run: node ui/scripts/probe-card.mjs   (signs nothing, sends nothing)
import {
  buildMarketOrder,
  buildLimitOrder,
  buildConditionalOrder,
  buildCancelAll,
    buildSessionAuthorization,
  isFlightWrapped,
  estimateBuilderFeeUsd,
  marketParams,
} from "./phoenix.node.mjs";
import { MAINNET_RPC_URL } from "../src/lib/network.js";

const AUTH = "11111111111111111111111111111111";
const SESSION = "22222222222222222222222222222222";

const show = (label, ix) => {
  const accs = ix.accounts ?? [];
  console.log(
    `${label}: flight=${isFlightWrapped(ix)} ` +
      `accounts=${accs.length} data=${ix.data.length}b`
  );
};

console.log("rpc:", MAINNET_RPC_URL);
console.log("SOL params:", JSON.stringify(await marketParams("SOL")));

show("market long entry", await buildMarketOrder({ authority: AUTH, symbol: "SOL", side: "long", baseUnits: "0.5" }));
show("market long reduce", await buildMarketOrder({ authority: AUTH, symbol: "SOL", side: "long", baseUnits: "0.5", reduceOnly: true }));
show("limit bid", await buildLimitOrder({ authority: AUTH, symbol: "SOL", side: "long", priceUsd: "50.00", baseUnits: "0.5" }));
show("limit post-only", await buildLimitOrder({ authority: AUTH, symbol: "SOL", side: "long", priceUsd: "50.00", baseUnits: "0.5", postOnly: true }));
show("stop long", await buildConditionalOrder({ authority: AUTH, symbol: "SOL", kind: "stop", side: "long", triggerPriceTicks: 5900n, executionPriceTicks: 5800n }));
show("tp long", await buildConditionalOrder({ authority: AUTH, symbol: "SOL", kind: "take-profit", side: "long", triggerPriceTicks: 6500n }));
show("stop short", await buildConditionalOrder({ authority: AUTH, symbol: "SOL", kind: "stop", side: "short", triggerPriceTicks: 6500n }));
show("tp short", await buildConditionalOrder({ authority: AUTH, symbol: "SOL", kind: "take-profit", side: "short", triggerPriceTicks: 5900n }));
show("cancel-all", await buildCancelAll({ authority: AUTH, symbol: "SOL" }));
const auth = await buildSessionAuthorization({ authority: AUTH, sessionKey: SESSION, expiresAt: 4102444800, actions: 100 });
console.log(`session-auth: ${auth.length} ixs, all-flight-or-phoenix=${auth.map((ix) => String(ix.programAddress).slice(0, 6)).join(",")}`);
console.log("fee $5000:", estimateBuilderFeeUsd(5000));
console.log("done");
