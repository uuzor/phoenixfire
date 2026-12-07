# Fly.io deploys (frontend + signer service)

Both apps deploy from this repo with `fly deploy`. Signer first (the UI
needs its URL), then the web app.

```bash
# one time per machine
fly auth login        # or: export FLY_API_TOKEN=... (rotate after pasting anywhere)

# --- signer (always-on Node, token-guarded HTTPS) ---
cd backend
fly launch --no-deploy          # accept detected settings; app name stratium-signer
fly secrets set \
  SESSION_API_TOKEN="$(openssl rand -hex 32)" \
  SESSION_PRIVATE_KEY="$(cat ../keys/<prod-session>.json)" \
  TRADER_WALLET="<user wallet>" \
  HELIUS_RPC_URL="https://mainnet.helius-rpc.com/?api-key=<key>"
fly deploy                      # → https://stratium-signer.fly.dev/health

# --- web (static client + Node SSR, server.mjs) ---
cd ../ui
fly launch --no-deploy          # app name stratium-perps
fly secrets set SIGNER_API_TOKEN="<same value as the service>"
fly deploy \
  --build-arg VITE_SOLANA_RPC_URL="https://mainnet.helius-rpc.com/?api-key=<key>" \
  --build-arg VITE_SESSION_PUBKEY="<session pubkey>"
```

Notes:

- **VITE_* are baked at build time.** Changing them requires redeploy
  (with new `--build-arg`s), not just a secret update. `SIGNER_*` are
  runtime env and update with `fly secrets set` + `fly deploy` (or
  `fly machine restart`).
- **Backend must stay up**: `fly.toml` pins `min_machines_running = 1` and
  disables auto-stop. Cron (`tools/crontab.example`) keeps hitting
  `https://stratium-signer.fly.dev` with `SIGNER_API_TOKEN`.
- **Private networking alternative**: with both apps in one org the UI can
  use `SIGNER_API_URL=http://stratium-signer.internal:8787` (no egress);
  keep the token regardless — every non-health route requires it.
- **Watchdog on prod**: `tools/watchdog.py --expect-network mainnet-beta`
  (or the Node port) against the public signer URL.
- **Regions**: both `fly.toml` files default to `iad`; change
  `primary_region` (and `fly regions add`) to sit near you.
- The old Cloudflare path (`wrangler.jsonc`, `vite dev` workerd) is intact
  for local dev; Fly is the production target.
