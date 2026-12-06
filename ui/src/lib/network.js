// Mainnet only. Every chain call in the app goes through these constants.
// The app refuses to run against any other cluster: a misconfigured RPC URL
// fails closed here instead of silently pointing at devnet/testnet.
//
// VITE_SOLANA_RPC_URL may point at a custom endpoint (e.g. Helius) ONLY if it
// serves mainnet. It must never carry a secret by itself — keyed URLs belong
// in server-side Worker vars, never in VITE_* (which ships to the browser).

export const CLUSTER = "mainnet-beta";

const DEFAULT_RPC_URL = "https://api.mainnet-beta.solana.com";

const VITE_ENV = import.meta.env ?? {};

export const MAINNET_RPC_URL =
  VITE_ENV.VITE_SOLANA_RPC_URL || DEFAULT_RPC_URL;

export function assertMainnet(url = MAINNET_RPC_URL) {
  if (typeof url !== "string" || !/mainnet/i.test(url)) {
    throw new Error(
      `Refusing non-mainnet RPC endpoint: ${String(url)}. ` +
        "This app is mainnet-only.",
    );
  }
  return url;
}

// Minimal JSON-RPC helper (no web3.js Connection needed for reads).
export async function rpcCall(method, params = []) {
  const res = await fetch(assertMainnet(), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) throw new Error(`RPC ${method}: HTTP ${res.status}`);
  const json = await res.json();
  if (json.error) throw new Error(`RPC ${method}: ${json.error.message}`);
  return json.result;
}
