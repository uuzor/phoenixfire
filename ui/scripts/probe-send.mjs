// Live fork send-test through the UI's exact build+sign path (transport via
// raw JSON-RPC because web3.js v3's response parser chokes on surfpool's
// envelope — a fork-only quirk; mainnet responses are standard).
// Run: node ui/scripts/probe-send.mjs   (needs surfpool fork on :8899)
import { readFileSync } from "node:fs";
import { Keypair, TransactionMessage, VersionedTransaction, PublicKey } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { buildMarketOrder, buildConditionalOrder, kitToWeb3 } from "./phoenix.node.mjs";

const FORK = "http://127.0.0.1:8899";
const secret = Uint8Array.from(JSON.parse(readFileSync("/workspaces/phoenixfire/keys/ui_probe.json", "utf8")));
const kp = await Keypair.fromSecretKey(secret);
const AUTH = kp.publicKey.toBase58();
// NOTE: web3.js v3's tx.sign() writes zeros (signing moved to kit signers);
// sign the compiled message bytes directly. Browser signing is unaffected
// (Solflare signs via wallet-standard).

async function rpc(method, params) {
  const res = await fetch(FORK, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error).slice(0, 300)}`);
  return json.result;
}

async function send(ixs) {
  const { blockhash } = (await rpc("getLatestBlockhash", [{ commitment: "confirmed" }])).value;
  const message = new TransactionMessage({
    payerKey: kp.publicKey,
    recentBlockhash: blockhash,
    instructions: ixs.map(kitToWeb3),
  }).compileToV0Message();
  const tx = new VersionedTransaction(message);
  tx.signatures = [ed25519.sign(tx.message.serialize(), secret.slice(0, 32))];
  const sig = await rpc("sendTransaction", [Buffer.from(tx.serialize()).toString("base64"), { encoding: "base64", preflightCommitment: "confirmed" }]);
  for (let i = 0; i < 40; i++) {
    const st = (await rpc("getSignatureStatuses", [[sig], { searchTransactionHistory: true }])).value[0];
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) {
      if (st.err) throw new Error("tx failed: " + JSON.stringify(st.err).slice(0, 200));
      return sig;
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error("unconfirmed: " + sig);
}

console.log("trader:", AUTH);
const mix = await buildMarketOrder({ authority: AUTH, symbol: "SOL", side: "long", direction: "entry", baseUnits: "0.05" });
console.log("market order sig:", await send([mix]));
const cond = await buildConditionalOrder({
  authority: AUTH, symbol: "SOL", kind: "stop", side: "long",
  triggerPriceTicks: 50000000n, executionPriceTicks: 49000000n,
});
console.log("stop sig:", await send([cond]));
console.log("done");
