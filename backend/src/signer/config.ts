/** Service configuration. Secrets come from the environment (backend/.env,
 * gitignored) and the service refuses to boot without the load-bearing ones.
 * Nothing here is ever imported by the browser bundle. */
export interface SignerConfig {
  rpcUrl: string;
  forkMode: boolean;
  apiToken: string;
  sessionSecret: Uint8Array;
  /**
   * Default trader wallet for intents/status that omit one (single-user /
   * operator mode). Null = open mode: every intent and status read must
   * name its wallet, and delegation is verified on-chain per wallet.
   * The session key never changes; only this default is optional.
   */
  defaultWallet: string | null;
  defaultSymbol: string;
  defaultSide: "long" | "short";
  port: number;
  builderAuthority: string;
  builderPdaIndex: number;
  builderSubaccountIndex: number;
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`missing required env ${name} (see backend/.env.example)`);
  return v;
}

function decodeSecret(raw: string): Uint8Array {
  const t = raw.trim();
  if (t.startsWith("[")) {
    const arr = JSON.parse(t);
    if (!Array.isArray(arr) || arr.length !== 64) throw new Error("SESSION_PRIVATE_KEY must be 64 numbers");
    return Uint8Array.from(arr);
  }
  const buf = Buffer.from(t, "base64");
  if (buf.length !== 64) throw new Error("SESSION_PRIVATE_KEY must decode to 64 bytes");
  return new Uint8Array(buf);
}

export function loadConfig(): SignerConfig {
  const rpcUrl =
    process.env.RPC_URL ||
    process.env.HELIUS_RPC_URL ||
    "https://api.mainnet-beta.solana.com";
  if (/api-key=\s*$/.test(rpcUrl) || rpcUrl.includes("REPLACE_ME")) {
    throw new Error("HELIUS_RPC_URL is unset (see backend/.env.example)");
  }
  const forkRpc = /127\.0\.0\.1|localhost/.test(rpcUrl);
  // Fork mode is explicit opt-in, never auto-detected: a prod box pointed at
  // a local RPC by accident must refuse to boot, not silently enter the
  // slot-patching test path. Fork runs set SIGNER_ALLOW_FORK=1.
  const forkMode = forkRpc && process.env.SIGNER_ALLOW_FORK === "1";
  if (forkRpc && !forkMode) {
    throw new Error("refusing fork/local RPC without SIGNER_ALLOW_FORK=1 (unset RPC_URL for mainnet)");
  }
  const side = (process.env.SIGNER_SIDE ?? "long").toLowerCase();
  if (side !== "long" && side !== "short") throw new Error("SIGNER_SIDE must be long or short");
  return {
    rpcUrl,
    forkMode,
    apiToken: required("SESSION_API_TOKEN"),
    sessionSecret: decodeSecret(required("SESSION_PRIVATE_KEY")),
    defaultWallet: process.env.TRADER_WALLET ?? null,
    defaultSymbol: (process.env.SIGNER_SYMBOL ?? "SOL").toUpperCase(),
    defaultSide: side,
    port: Number(process.env.SIGNER_PORT ?? 8787),
    builderAuthority: process.env.BUILDER_AUTHORITY ?? "snKHARzz6duNqmDyj7zVP6rvqCYNcD7TGGPXirAUoPm",
    builderPdaIndex: Number(process.env.BUILDER_PDA_INDEX ?? 0),
    builderSubaccountIndex: Number(process.env.BUILDER_SUBACCOUNT_INDEX ?? 0),
  };
}
