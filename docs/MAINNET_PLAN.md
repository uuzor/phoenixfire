# Mainnet + social plan: cutover, share cards, follow top traders

Goal: take the fork-verified system to mainnet, then add the social layer:
shareable trade cards, following top traders, alerts on their trades, and
their positions overlaid on the charts. Auto-copying is explicitly **gated**
(see M4) — M0–M3 ship no automatic mirroring.

Key venue facts this plan rests on (docs.phoenix.trade/api):

- WS `traderState` (`authority` + `traderPdaIndex`) streams snapshot + deltas
  (positions, orders, `tradeHistory`, `orderHistory`) for a **known** wallet.
- WS `fills` is market-wide and **anonymous** — no trader attribution. So
  discovery cannot come from the tape; watching can.
- REST Trader routes give state, `trades_v2` (cursor-paginated fills), and
  position history per wallet. Rate limits are unpublished: authenticate
  reads, honor `Retry-After`, prefer WS over polling.
- WS `exchange` channel reports `runningState` (`active`/`maintenance`/
  `suspended`) — automation must halt when not `active`.
- There is **no leaderboard endpoint**. Ranking is ours to build.

## M0 — Mainnet readiness (no new features)

1. **Prod signer host**: `tools/signer.service.example` → systemd,
   `backend/.env` with Helius mainnet key, `SESSION_API_TOKEN` rotated to a
   fresh random value, TLS reverse proxy in front, firewall to localhost +
   the UI's server-fetch path only (see `docs/OPERATIONS.md` §1).
2. **Keys & delegation**: generate the prod session key, set
   `VITE_SESSION_PUBKEY` to it, fund the fee float (≥ 0.5 SOL), and have the
   wallet owner run Authorize on mainnet (owner-signed `DelegateTrader` +
   permission set, same bits/expiry/actions as fork).
3. **UI prod vars**: `wrangler vars put SIGNER_API_URL`,
   `wrangler secret put SIGNER_API_TOKEN` (= service token).
4. **Cron on prod**: `tools/crontab.example` with prod values, watchdog using
   `--expect-network mainnet-beta`, `MAILTO` or webhook verified by forcing
   one alert (e.g. `--min-balance` absurdly high, then revert).
5. **New safety guard (small build)**: halt intent execution and the TWAP
   crank when the venue isn't `active` — read the `exchange` WS channel (or
   REST exchange snapshot) in the signer before sending, and add the same
   check to `tools/watchdog.py`. Fork never exercises this; it is mainnet-only.
6. **Smoke on mainnet, tiny size**: market open → stop + TP place → ratchet →
   cancel; one TWAP `--once` crank on a dust schedule; next-day
   `withdraw_funds` dry-run then real, per `docs/FLIGHT_FEES.md`.
7. **Re-run `verify_all.sh`** against a fresh fork right before cutover. Fork
   suites prove code; M0.6 proves wiring.

Acceptance: watchdog quiet for 48h on mainnet with a dust position managed
through the full loop; one settled fee withdrawal.

## M1 — Trade card sharing (stateless, no DB)

- **Share link**: encode the card in the URL —
  `/share?s=SOL-PERP&d=long&e=150.25&x=152.10&pnl=+1.23&sig=…` — plus a
  `Share` button on each closed/confirmed row in the orders panel that copies
  it. No backend storage; nothing to operate.
- **Share route** (`ui/src/routes/share.jsx`, `ssr: false` not required —
  public page, SSR-friendly): renders the card (symbol, direction, entry,
  exit, PnL, sig link to explorer). Validate + clamp every param; never
  render raw query strings as HTML.
- Deferred: rendered OG images (needs image-render infra) and on-chain
  attestation of the card contents (the sig link already covers veracity).

Acceptance: a link opened in a fresh browser shows the same card; no secrets
in the URL (sig is public on-chain data).

## M2 — Follow top traders + alerts

### M2a — Discovery (no leaderboard exists, so in this order)

1. **Curated seed list** (day 1): operator-maintained JSON of known-good
   wallets (`ops/watchlist.json`, 0600 not needed — authorities are public).
   Manual adds in the UI ("follow wallet" paste box).
2. **On-chain ranking scan** (`tools/rank_traders.py`, new): paginated
   `getProgramAccounts` on the Phoenix program (Helius, mind rate limits),
   `decodeTrader` each, rank by collateral ± open interest. Output top-N with
   collateral, market exposures, and trader age. Cron weekly; results feed the
   curated list after human review. PnL ranking needs trade-history pulls per
   candidate — v2.
3. Never: third-party leaderboard APIs as the source of truth (dependency +
   cost); heuristics from the anonymous fills tape (impossible — no
   attribution).

### M2b — Watch (live, in browser)

- **WS multiplex**: extend the `useLive` pattern with
  `useFollowedTraders(authorities[])` subscribing one `traderState` channel
  per followed wallet (cap ~10, one socket, resubscribe with backoff).
- **Activity feed**: panel (BottomPanel tab or its own route) rendering each
  followed wallet's `tradeHistory`/`orderHistory` deltas as they arrive:
  entries, exits, stops/TPs placed or triggered, with sig links.
- **Alerts**: in-app toast + persistent unread badge for followed-wallet
  events while the app is open. Closed-browser alerting is server-side (M2c).

### M2c — Alert while away (server-side, cron-shaped like the watchdog)

- New `tools/follow_watch.py` (stdlib + repo venv like the other tools):
  polls REST `trades_v2`/trader-state for the watchlist on a 1–5 min cron,
  diffs against a local cursor file (`ops/follow-cursors.json`), and emits
  the same webhook JSON shape as `tools/watchdog.py` on new trades.
- Reuses the webhook/`MAILTO` path from `tools/crontab.example` — one new
  cron line, no new infra.

Acceptance: follow 2 known wallets; open a position from one of them on the
fork; feed shows it < 30s later in-browser; cron alert fires with the sig.

## M3 — Top traders on the charts

- `CandleChart.jsx` is hand-rolled SVG with a known `yOf`/time-index scale,
  so overlays need no new dependency: absolutely-positioned markers through
  the same scale functions.
- **V1 markers**: followed wallets' fills (from M2b state) as ▲/▼ ticks at
  (time, price); hover tooltip with wallet label, side, size.
- **V2 bands**: current open positions per followed wallet as shaded entry→mark
  bands per market, updated live from `traderState` deltas.
- Toggle per wallet; default off for wallets with no recent activity. Colors
  are per-wallet deterministic hashes, with a legend.

Acceptance: markers line up with the activity feed entries; toggling a wallet
hides its layer without touching candle rendering.

## M4 — Auto-copy (GATED, not started)

No code until M0–M3 are live and the operator explicitly unlocks it, because
mirroring turns every leader mistake (and every leader who notices followers)
into our loss. Preconditions when that day comes:

- Per-leader toggles, per-leader size caps, global kill switch in the UI.
- Slippage/dead-man guards: skip a mirror if the mark moved > N bps since the
  leader's fill; flatten-all on watchdog alert or venue non-`active`.
- Session-service policy extension (new intent kind, allowlisted like the
  five today), never a standing "copy everything" permission.
- Expectation setting: leaders trade against their followers' flow; measured
  slippage will exceed backtests. Start with one leader, dust size, on fork.

## Sequencing

M0 → M1 ∥ M2a(1) → M2b → M2c → M2a(2) → M3 → (M4 gated).
M1 and curated-follow need no venue discovery work, so they can start the
moment M0's smoke test passes.
