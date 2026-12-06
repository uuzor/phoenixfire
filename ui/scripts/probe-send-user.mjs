// Live fork send-test through the UI's EXACT execution path:
// buildMarketOrder/buildConditionalOrder + sendWithWallet (budget ix included).
// Signing is noble-ed25519 (test-only; web3.js v3 tx.sign() writes zeros).
// Transport is raw JSON-RPC (web3.js v3's parser chokes on surfpool's envelope).
import { readFileSync } from "node:fs";
import { Keypair, Connection } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { buildMarketOrder, buildConditionalOrder, sendWithWallet } from "./phoenix.node.mjs";

const FORK = "http://127.0.0.1:8899";
const secret = Uint8Array.from(JSON.parse(readFileSync("/workspaces/phoenixfire/keys/phoenix_user.json", "utf8")));
const kp = await Keypair.fromSecretKey(secret);
const connection = new Connection(FORK, "confirmed");

const wallet = {
  publicKey: kp.publicKey,
  signTransaction: async (tx) => {
    tx.signatures = [ed25519.sign(tx.message.serialize(), secret.slice(0, 32))];
    return tx;
  },
};

const AUTH = kp.publicKey.toBase58();
console.log("trader:", AUTH);

// Raw-JSON-RPC transport for the fork only (see header note).
const origFetch = globalThis.fetch;
const forkConn = {
  ...connection,
  getLatestBlockhash: (c) => connection.getLatestBlockhash(c),
  async sendRawTransaction(raw, opts) {
    const res = await origFetch(FORK, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "sendTransaction", params: [Buffer.from(raw).toString("base64"), { encoding: "base64", preflightCommitment: "confirmed" }] }),
    });
    const json = await res.json();
    if (json.error) throw new Error("sendTransaction: " + JSON.stringify(json.error).slice(0, 400));
    return json.result;
  },
};

const mix = await buildMarketOrder({ authority: AUTH, symbol: "SOL", side: "long", direction: "entry", baseUnits: "0.05" });
console.log("market order sig:", await sendWithWallet({ wallet, ixs: [mix], connection: forkConn }));

const cond = await buildConditionalOrder({
  authority: AUTH, symbol: "SOL", kind: "stop", side: "long",
  triggerPriceTicks: 50000000n, executionPriceTicks: 49000000n,
});
console.log("stop sig:", await sendWithWallet({ wallet, ixs: [cond], connection: forkConn }));
console.log("done");
