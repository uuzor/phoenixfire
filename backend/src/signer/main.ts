/** Signer service entrypoint: node dist/signer/main.js (after npm run build). */
import { createServer } from "node:http";
import { loadConfig } from "./config.js";
import { SignerService, createHandler } from "./service.js";

async function main(): Promise<void> {
  const cfg = loadConfig();
  const svc = new SignerService(cfg);

  try {
    const h = await svc.health();
    console.log(`[signer] session ${h.session} balance: ${h.sessionLamports ?? "unknown"} lamports`);
    if (h.sessionLamports !== null && BigInt(h.sessionLamports) < 5_000_000n) {
      console.warn("[signer] WARNING: session fee float below 0.005 SOL; top it up (plain transfer to the session address)");
    }
    if (cfg.defaultWallet) {
      const st = await svc.status();
      console.log(
        `[signer] positions: ${JSON.stringify(st.positions)} permission: ${JSON.stringify(st.permission)}`,
      );
    } else {
      console.log("[signer] open mode: no default wallet; intents and /status must name their wallet");
    }
  } catch (e) {
    console.warn(`[signer] boot check failed: ${String((e as Error)?.message ?? e).slice(0, 160)}`);
  }
  if (cfg.forkMode) {
    console.warn("[signer] FORK MODE: slot patching enabled, mainnet-only guards relaxed for testing");
  }

  const server = createServer(createHandler(svc, cfg.apiToken));
  server.listen(cfg.port, () => {
    console.log(`[signer] listening on :${cfg.port}`);
  });
}

main().catch((e) => {
  console.error(`[signer] fatal: ${String((e as Error)?.message ?? e)}`);
  process.exit(1);
});
