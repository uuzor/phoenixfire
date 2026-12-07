/** Flicker TWAP crank: advance a TWAP schedule with ExecuteTWAPOrder.
 *
 * Node port of the former tools/crank_twap.py (zero new deps).
 * `ExecuteTWAPOrder` carries no signer — anyone can crank any TWAP account —
 * so production runs its own scheduler. This script polls a TWAP account and
 * submits `ExecuteTWAPOrder` until the schedule completes. `--once` lets cron
 * be the scheduler (no daemon); without it the script loops every --interval
 * seconds until the account closes or --max-cranks is hit.
 *
 * The transfer/order account lists come from the original `PlaceTWAPOrder`
 * construction for the same TWAP account; pass them as JSON files, each a
 * list of {"pubkey","is_signer","is_writable"} metas (the same shape the
 * Python tooling used, so existing ops/*.json snapshots work unchanged).
 */
import { readFileSync } from "node:fs";
import { Connection, PublicKey } from "@solana/web3.js";
import { buildExecuteTwapOrderIx, getTwapGlobalStateAddress, getTwapLogAuthorityAddress, type ExecuteTwapOrderParams } from "@ellipsis-labs/rise";
import { hasFlag, numOpt, parseArgv, required, strOpt } from "./argv.js";
import { loadSecretKey, opsConnection, pubkeyOf, sendOpsTx, sleep, PUBLIC_MAINNET_RPC } from "./keys.js";
import { kitToWeb3 } from "../signer/tx.js";

interface TailMeta {
  address: string;
  role: number;
}

function loadTail(path: string): TailMeta[] {
  const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(raw)) throw new Error(`${path}: expected a JSON list of account metas`);
  return raw.map((mm: unknown) => {
    const meta = mm as { pubkey?: string; address?: string; is_signer?: boolean; is_writable?: boolean; role?: number };
    const address = meta.pubkey ?? meta.address;
    if (typeof address !== "string" || !address) throw new Error(`${path}: meta missing pubkey/address`);
    const role = typeof meta.role === "number" ? meta.role : (meta.is_writable ? 1 : 0) | (meta.is_signer ? 2 : 0);
    return { address, role };
  });
}

const HELP = `phoenixfire TWAP crank: advance a Flicker schedule with ExecuteTWAPOrder.

Usage: node dist/src/ops/crank-twap.js --twap-account <TWAP> --transfer-accounts t.json --order-accounts o.json [options]

  --twap-account <addr>   TWAP account to crank (required)
  --transfer-accounts <f> JSON list of transfer account metas (required)
  --order-accounts <f>    JSON list of order account metas (required)
  --keypair <path>        fee-payer key (id.json array or base64; env CRANK_KEYPAIR;
                          default keys/phoenix_crank.json). The crank needs no authority.
  --rpc-url <url>         env PHOENIX_RPC_URL (default: public mainnet)
  --once                  submit a single crank, then exit
  --interval <s>          poll seconds between cranks (default 15)
  --max-cranks <n>        stop after this many submits (default 1000000)
  --dry-run               build the instruction and print it without submitting`;

export async function main(argv: string[]): Promise<number> {
  const m = parseArgv(argv);
  if (m.get("help") === true || m.get("h") === true) {
    console.log(HELP);
    return 0;
  }
  const twapAccount = required(m, "twap-account", "TWAP account address");
  const transfer = loadTail(required(m, "transfer-accounts", "JSON metas file"));
  const orders = loadTail(required(m, "order-accounts", "JSON metas file"));
  if (orders.length === 0) throw new Error("order CPI accounts are required");
  const secret = loadSecretKey(strOpt(m, "keypair", { env: ["CRANK_KEYPAIR"], dflt: "keys/phoenix_crank.json" }));
  const payer = pubkeyOf(secret);
  const connection: Connection = opsConnection(strOpt(m, "rpc-url", { env: ["PHOENIX_RPC_URL"], dflt: PUBLIC_MAINNET_RPC }));
  const once = hasFlag(m, "once");
  const intervalMs = numOpt(m, "interval", 15) * 1000;
  const maxCranks = Math.trunc(numOpt(m, "max-cranks", 1_000_000));
  const build = async (): Promise<Parameters<typeof kitToWeb3>[0]> => {
    const [twapGlobalStateAddress, twapLogAuthorityAddress] = await Promise.all([
      getTwapGlobalStateAddress(),
      getTwapLogAuthorityAddress(),
    ]);
    const params = {
      twapAccount,
      twapGlobalStateAddress,
      twapLogAuthorityAddress,
      transferAccounts: transfer,
      orderAccounts: orders,
    } as unknown as ExecuteTwapOrderParams;
    return buildExecuteTwapOrderIx(params) as unknown as Parameters<typeof kitToWeb3>[0];
  };

  if (hasFlag(m, "dry-run")) {
    const ix = await build();
    console.log(
      JSON.stringify({ twapAccount, accounts: (ix.accounts ?? []).length, data: Buffer.from(ix.data).toString("base64") }, null, 1),
    );
    return 0;
  }

  const bal = await connection.getBalance(new PublicKey(payer)).catch((): null => null);
  if (bal !== null && bal < 5_000_000) {
    console.warn(`[crank] payer ${payer} holds ${bal} lamports — fund it before cranking`);
  }
  const twapKey = new PublicKey(twapAccount);
  for (let n = 0; n < maxCranks; n++) {
    const info = await connection.getAccountInfo(twapKey).catch((): null => null);
    if (info === null) {
      console.log(`[${n}] twap account closed; schedule complete`);
      return 0;
    }
    try {
      const sig = await sendOpsTx({ connection, secret, ixs: [kitToWeb3(await build())] });
      console.log(`[${n}] ok ${sig}`);
    } catch (e) {
      console.log(`[${n}] FAILED: ${String((e as Error)?.message ?? e).slice(0, 160)}`);
      return 1;
    }
    if (once) return 0;
    await sleep(intervalMs);
  }
  console.log(`hit --max-cranks=${maxCranks}`);
  return 1;
}

const invokedDirectly = (process.argv[1] ?? "").endsWith("ops/crank-twap.js");
if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e) => {
      console.error(String((e as Error)?.message ?? e));
      process.exitCode = 1;
    },
  );
}
