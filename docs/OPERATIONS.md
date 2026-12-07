# Production operations: signer URL, cron, watchdog

Three wirings take the system from fork-verified to production-running.
Nothing here is fork-specific; validate every change on the fork first
(`verify_all.sh` needs the fork up and the venv on `PATH`).

## 1. Signer host

Build and run the TS service from `backend/`:

```bash
cd /opt/phoenixfire/backend
npm ci            # or npm install
npm run build
npm test          # 68/68 before any deploy
```

`backend/.env` (copy from `backend/.env.example`, `0600`, never committed):

| Var | Value |
|---|---|
| `HELIUS_RPC_URL` / `RPC_URL` | Helius **mainnet** endpoint with key (key lives only here). `RPC_URL` stays **unset** in prod; a local value additionally needs `SIGNER_ALLOW_FORK=1` or the service refuses to boot |
| `SESSION_API_TOKEN` | strong random bearer token (also in cron env + UI secret below) |
| `SESSION_PRIVATE_KEY` | session signing key (JSON array or base64, 64 bytes) |
| `TRADER_WALLET` | user wallet pubkey under management |

Run under systemd: copy `tools/signer.service.example` to
`/etc/systemd/system/phoenix-signer.service`, `daemon-reload`,
`enable --now`. The service listens on `:8787` by default on **all
interfaces** — firewall the port so only the cron host (localhost) and the
UI's server-side fetch path can reach it. Bearer auth is the second layer,
not the only one; in front of the public internet put TLS (Caddy/nginx)
in front of it, never bare HTTP.

## 2. UI wiring (URL without secrets)

Per `ui/AGENTS.md`, backend URLs and tokens live in **server code / Worker
vars**, never in `VITE_*` (which ships to the browser). So there is deliberately
**no `VITE_SIGNER_API_URL`**:

- `ui/src/lib/signer-service.js` — same-origin server functions. `getSignerStatus`
  (`GET /status`) and `postSignerIntent` (`POST /intent`) read `SIGNER_API_URL`
  + `SIGNER_API_TOKEN` from `process.env` **inside the handler** (server-only)
  and forward with the bearer token. The intent validator allowlists the five
  kinds and refuses anything key-shaped.
- `ui/src/lib/useSignerService.js` — `useSignerStatus()` polling hook
  (SSR-safe: null initial state, effects only, off until `VITE_SESSION_PUBKEY`
  is set).
- `SessionBanner.jsx` renders the service line: online + network + live-leg
  count + delegated actions left, or "not set on the server" when the operator
  hasn't configured the vars.

Configure on Cloudflare (public URL is not secret; the token is):

```bash
wrangler vars put SIGNER_API_URL      # e.g. https://signer.internal.example.com
wrangler secret put SIGNER_API_TOKEN  # same value as the service's SESSION_API_TOKEN
```

Public-but-stable config stays `VITE_*` as before (`VITE_SESSION_PUBKEY` is a
pubkey). `postSignerIntent` is wired and available for operator actions from
UI server code; the browser never holds the token.

## 3. Cron (TWAP crank, T+1 fee claim)

Install from `tools/crontab.example` (`crontab -e` on the ops host). Keep
`MAILTO` valid — cron mail is the paging path when no webhook is set.

- **Watchdog** (`backend/src/ops/watchdog.ts`, zero-dep Node; run with
  `npm run ops:watchdog -- <flags>` locally or `node dist/src/ops/watchdog.js`
  on the host after `npm run build`): every 5 minutes.
- **TWAP crank**: one line per live schedule with `--once`, every minute —
  cron is the scheduler, no daemon (`npm run ops:crank-twap -- …` locally,
  `node dist/src/ops/crank-twap.js` on the host). Transfer/order JSON
  snapshots come from the original `PlaceTWAPOrder` construction (same
  `{"pubkey","is_signer","is_writable"}` meta shape, unchanged from the
  Python era); store under `ops/`, `0600`. `ExecuteTWAPOrder`
  is permissionless, so the crank key only pays fees.
  Remove the line when the schedule's account closes (the script exits 0
  with "schedule complete", which also tells you).
- **T+1 fee claim**: daily `ops:claim-fees` **withdraw path**
  (`--keypair` builder key, `--amount` base units; the SDK resolves the
  vault/queue/token accounts itself — no explicit address flags needed).
  Never `--claim-protocol-fees` (risk-authority path, not ours — refused).
  Dry-run first whenever args change; full checklist in `docs/FLIGHT_FEES.md`.

## 4. Watchdog alerts

`npm run ops:watchdog -- --help` lists thresholds. It checks, in order:

1. `/health` reachable → session fee float ≥ `--min-balance` lamports
   (default 5M = 0.005 SOL, mirrors the service boot warning; the $1
   delegation float lands well above it at normal SOL prices); optional
   `--expect-network mainnet-beta` fails closed on a fork-pointed prod box.
2. `/status` delegation: `actionsLeft` ≥ `--min-actions` (default 25) and
   expiry beyond `--expiry-horizon-hours` (default 48h) — both mean
   "re-delegate soon" via the UI's Authorize flow.
3. Leg consistency: every tracked stop/TP must have a matching on-chain leg
   (trigger within 1%), and every on-chain leg must be tracked. Catches fills,
   manual placements, and service restarts that wiped in-memory tracking.
4. Service log: surfaces `alerts[]` (e.g. exit ladder exhausted) and recent
   **chain** failures. Benign policy denies (oversize, wrong-side) stay quiet.

Exit codes: `0` healthy, `1` alert (printed for the cron mail), `2`
usage/config. `--json` prints the machine-readable report; `--webhook URL`
(or `WATCHDOG_WEBHOOK_URL`) POSTs it as generic JSON — point it at a relay
that speaks your pager's format (Slack/PagerDuty). `npm test` in `backend/`
covers the watchdog's offline unit checks (9, no network).

## 5. Rotation runbook

- **Bearer token**: new random → service `backend/.env` + `systemctl restart`,
  UI `wrangler secret put`, cron env. Watchdog's 401 line tells you when they
  disagree.
- **Delegation**: watchdog warns at 25 actions / 48h to expiry → wallet owner
  re-runs Authorize in the UI (owner-signed `DelegateTrader` + permission
  set + ~$1 fee float in the same atomic tx, same `SESSION_PERMISSION_BITS`).
  The float tops up any time with a plain transfer to the session address
  (watchdog's `--min-balance` line tells you when). The session key itself
  never changes.
- **Session key compromise**: generate a new key, update service `.env`,
  re-delegate from the wallet (new position authority), zero the old
  permission bits. Old key cannot withdraw — exposure is trade-only — but
  rotate anyway.
