/** Key loading + send helpers shared by the ops CLIs. */
import { readFileSync } from "node:fs";
import { Connection, PublicKey } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import { sendWithWallet, sessionWallet, withBudget } from "../signer/tx.js";

export const PUBLIC_MAINNET_RPC = "https://api.mainnet-beta.solana.com";

/** Load a 64-byte secret from an id.json array, a base64 blob, or a path to
 * either. Mirrors the service's SESSION_PRIVATE_KEY decoding. */
export function loadSecretKey(from: string): Uint8Array {
  const raw = from.trim();
  // Paths (or values that are clearly meant as paths) must exist — fail with
  // the path in the message instead of a confusing decode error. Inline key
  // material is a JSON array or base64 and never looks like a filename.
  const looksLikePath = raw.includes("/") || raw.endsWith(".json") || /^[A-Za-z0-9_.-]+$/.test(raw);
  if (looksLikePath) {
    let file: string;
    try {
      file = readFileSync(raw, "utf8").trim();
    } catch {
      throw new Error(`key file not found: ${raw}`);
    }
    return decodeSecretMaterial(file);
  }
  return decodeSecretMaterial(raw);
}

function decodeSecretMaterial(raw: string): Uint8Array {
  if (raw.startsWith("[")) {
    const arr: unknown = JSON.parse(raw);
    if (!Array.isArray(arr) || arr.length !== 64) throw new Error("key must be 64 numbers");
    return Uint8Array.from(arr as number[]);
  }
  const buf = Buffer.from(raw.replace(/\s+/g, ""), "base64");
  if (buf.length !== 64) throw new Error("key must decode to 64 bytes");
  return new Uint8Array(buf);
}

export function pubkeyOf(secret: Uint8Array): string {
  return new PublicKey(ed25519.getPublicKey(secret.slice(0, 32))).toBase58();
}

export function opsConnection(rpcUrl: string): Connection {
  return new Connection(rpcUrl, "confirmed");
}

/** Sign with a local secret and send with a compute-budget ix prepended. */
export async function sendOpsTx(opts: {
  connection: Connection;
  secret: Uint8Array;
  ixs: unknown[];
}): Promise<string> {
  const wallet = sessionWallet(opts.secret, pubkeyOf(opts.secret));
  return sendWithWallet({ wallet, ixs: withBudget(opts.ixs), connection: opts.connection });
}

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
