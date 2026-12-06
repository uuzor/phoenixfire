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

## How chain access works

- **Reads** (markets, marks, account state): server functions in
  `src/lib/` calling mainnet RPC. RPC endpoint comes from
  `src/lib/network.js` (mainnet only — the app refuses anything else).
- **Writes** (placements, cancels, delegation): built in the browser and
  signed by the connected Solana wallet. The server never sees a key.
- **Markets**: `src/lib/markets.js` — SOL/BTC/ETH perps from
  `perp-api.phoenix.trade`, resolved against the on-chain asset map.
  ARB/DOGE/LINK-style tickers from the old demo do not exist on Phoenix.

## Conventions

Plain JSX only (no TypeScript except generated `routeTree.gen.ts`).
`ssr: false` on per-user pages (trade, portfolio); public pages stay SSR'd.
See `AGENTS.md`.
