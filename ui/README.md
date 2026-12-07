# Stratium Perps — Phoenix frontend

TanStack Start (React 19, plain JavaScript) perps terminal on Phoenix (Solana
mainnet). File-based routes, server functions for read-only chain data,
wallet-signed placements in the browser. No backend keys: signing never leaves
the visitor's wallet.

## Run locally

```bash
npm install
npm run dev      # TanStack dev server (workerd locally, as in production)
```

## Build / lint

```bash
npm run build    # emits dist/client + dist/server + .wrangler/deploy
npm run lint     # eslint, run before finishing code changes
npm run preview  # serve the production build
```

Never commit `dist/`, `.wrangler/` or `src/routeTree.gen.ts` (generated).

## Deploy (Cloudflare Worker, mainnet)

Public build-time config lives in `.env` (see `.env.example`):
`VITE_SOLANA_RPC_URL` (Helius mainnet for production) and
`VITE_SESSION_PUBKEY` (the prod session key). `VITE_*` values are frozen
into the browser bundle at build time — plain `wrangler vars put` does
**not** reach them; set them in the build environment instead.

```bash
npm run build    # with the production .env present
npx wrangler deploy
```

Server-side secrets are runtime Worker vars, never `VITE_*`:

```bash
npx wrangler vars put SIGNER_API_URL      # e.g. https://signer.internal.example.com
npx wrangler secret put SIGNER_API_TOKEN  # same value as the service's SESSION_API_TOKEN
```

The browser only calls the same-origin server functions in
`src/lib/signer-service.js`; the token never leaves the server. Worker
logs (`npx wrangler tail`) show server-function failures.

## How chain access works

- **Reads, streaming**: live L2 book, mark prices, candles, fills and market
  stats stream over Phoenix WS (`wss://perp-api.phoenix.trade/v1/ws`,
  `src/lib/live.js` + `src/lib/useLive.js`) with REST/mock fallbacks and a
  delayed-data dot when the socket is down. Browser-direct: public data, no
  secret involved.
- **Reads, account state**: trader positions/legs/collateral via mainnet RPC
  from the browser (`usePortfolio`); moves server-side if a keyed RPC is
  ever needed.
- **Writes** (placements, cancels, delegation): built in the browser and
  signed by the connected Solana wallet. The server never sees a key.
- **Markets**: `src/lib/markets.js` — SOL/BTC/ETH perps from
  `perp-api.phoenix.trade`, resolved against the on-chain asset map.
  ARB/DOGE/LINK-style tickers from the old demo do not exist on Phoenix.

## Conventions

Plain JSX only (no TypeScript except generated `routeTree.gen.ts`).
`ssr: false` on per-user pages (trade, portfolio); public pages stay SSR'd.
See `AGENTS.md`.
