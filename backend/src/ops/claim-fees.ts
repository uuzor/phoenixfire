/** Flight builder fee claim (withdraw_funds, builder-signed).
 *
 * Node port of the former tools/claim_flight_fees.py (zero new deps).
 *
 * Settlement model: every Flight-wrapped fill that is NOT a resting post-only
 * and NOT a TWAP slice accrues a builder fee. Market fills and the crossing
 * portion of a limit placement pay direct; limit-rest fills and conditional
 * (stop/TP/bracket/ladder) fills pend T+1. Accrued fees land in the builder
 * trader account as collateral (here: builder authority + PDA/subaccount
 * indices below). They are withdrawn with the standard `withdraw_funds`
 * instruction signed by the builder authority.
 *
 * `claim_fees` is deliberately NOT implemented: it sweeps protocol fees from
 * the global vault and must be signed by the risk authority. Builders never
 * call it — passing --claim-protocol-fees refuses with that explanation
 * instead of building something we cannot execute.
 */
import { createPhoenixClient, type PhoenixClient } from "@ellipsis-labs/rise";
import { hasFlag, numOpt, parseArgv, required, strOpt } from "./argv.js";
import { loadSecretKey, opsConnection, pubkeyOf, sendOpsTx, PUBLIC_MAINNET_RPC } from "./keys.js";
import { PERP_API_URL, toWeb3 } from "../signer/tx.js";

const HELP = `phoenixfire builder fee claim: withdraw_funds, signed by the builder authority.

Usage: node dist/src/ops/claim-fees.js --keypair <builder-key> --amount <base-units> [options]

  --keypair <path>        builder authority key (id.json array or base64;
                          env BUILDER_KEYPAIR). Signs the withdrawal.
  --amount <n>            base-unit amount to withdraw (required)
  --builder-pda-index <n>       builder trader PDA index (default 0)
  --builder-subaccount-index <n> builder subaccount index (default 0)
  --rpc-url <url>         env PHOENIX_RPC_URL (default: public mainnet)
  --dry-run               build the instruction and print it without submitting

  --claim-protocol-fees   REFUSED: that path sweeps protocol fees and must be
                          signed by the risk authority, not a builder.`;

function opsClient(rpcUrl: string): PhoenixClient {
  return createPhoenixClient({ apiUrl: PERP_API_URL, rpcUrl, exchangeMetadata: { stream: false } });
}

export async function main(argv: string[]): Promise<number> {
  const m = parseArgv(argv);
  if (m.get("help") === true || m.get("h") === true) {
    console.log(HELP);
    return 0;
  }
  if (hasFlag(m, "claim-protocol-fees")) {
    console.error("refused: claim_fees sweeps protocol fees and must be signed by the risk authority — builders withdraw with withdraw_funds only");
    return 2;
  }
  const keypair = strOpt(m, "keypair", { env: ["BUILDER_KEYPAIR"] });
  if (!keypair) {
    console.error("missing --keypair (builder key path or env BUILDER_KEYPAIR)");
    return 2;
  }
  const secret = loadSecretKey(keypair);
  const amountRaw = required(m, "amount", "base-unit amount, e.g. 1000");
  let amount: bigint;
  try {
    amount = BigInt(amountRaw);
    if (amount < 0n) throw new Error("negative");
  } catch {
    console.error(`--amount must be a non-negative integer, got ${amountRaw}`);
    return 2;
  }
  const authority = pubkeyOf(secret);
  const rpcUrl = strOpt(m, "rpc-url", { env: ["PHOENIX_RPC_URL"], dflt: PUBLIC_MAINNET_RPC });
  const pdaIndex = Math.trunc(numOpt(m, "builder-pda-index", 0));
  const subIndex = Math.trunc(numOpt(m, "builder-subaccount-index", 0));
  console.log(`builder authority: ${authority}`);

  const client = opsClient(rpcUrl);
  const ix = await (client.ixs as unknown as {
    buildWithdrawFunds(p: { authority: unknown; amount: bigint; traderPdaIndex?: number; traderSubaccountIndex?: number }): Promise<unknown>;
  }).buildWithdrawFunds({ authority: authority as never, amount, traderPdaIndex: pdaIndex, traderSubaccountIndex: subIndex });
  const web3ix = toWeb3(ix);
  if (hasFlag(m, "dry-run")) {
    console.log(
      JSON.stringify(
        {
          program_id: web3ix.programId.toBase58(),
          accounts: web3ix.keys.map((k) => ({ pubkey: k.pubkey.toBase58(), is_signer: k.isSigner, is_writable: k.isWritable })),
          data: Buffer.from(web3ix.data).toString("base64"),
        },
        null,
        1,
      ),
    );
    return 0;
  }
  const connection = opsConnection(rpcUrl);
  try {
    const sig = await sendOpsTx({ connection, secret, ixs: [web3ix] });
    console.log(JSON.stringify({ sig }, null, 1));
    return 0;
  } catch (e) {
    console.error(`send failed: ${String((e as Error)?.message ?? e).slice(0, 300)}`);
    return 1;
  }
}

const invokedDirectly = (process.argv[1] ?? "").endsWith("ops/claim-fees.js");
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
