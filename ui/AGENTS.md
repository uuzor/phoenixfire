# AGENTS.md

## Project Context

Stratium perps terminal: TanStack Start (React 19, plain JavaScript — no
TypeScript), file-based routes, Cloudflare Worker deploy. Solana mainnet only.
The venue is Phoenix perpetuals; builder fees accrue through Flight.

## Key Files

- `src/routes/*.jsx`: one page per file (`trade.jsx` → `/trade`). No `index.html`;
  the document is `src/routes/__root.jsx`.
- `src/routeTree.gen.ts`: generated on every dev/build run — never edit or commit.
- `src/lib/network.js`: the single RPC/network source of truth (mainnet only).
- `src/lib/markets.js`: market registry + live marks from `perp-api.phoenix.trade`.
- `src/lib/wallet.jsx`: Solana wallet provider (client-side signing only).
- `src/server.js`, `src/start.js`: plain TanStack Start entry, no middleware.
- `src/components/ui/`: shadcn/ui kit (JSX). `src/index.css` + `tailwind.config.js`: tokens.

## Rules

- JavaScript/JSX only. No `.ts`/`.tsx` (the generated `routeTree.gen.ts` excepted).
- Signing happens in the browser via the connected wallet. Never add a server
  endpoint that accepts a private key, seed phrase, or signing request.
- No secret in the client bundle: anything under `import.meta.env.VITE_*` ships
  to the browser. RPC keys and backend URLs live in server code / Worker vars.
- `ssr: false` on per-user pages (trade, portfolio, pot); public pages stay SSR.
- Server and first client render must match: no `window`/`document`/storage in
  render or `useState` initializers — effects and handlers only.
- Run `npm run lint` before finishing code changes. Never commit `dist/`,
  `.wrangler/` or `src/routeTree.gen.ts`.

## Backend contract (repo root, not this folder)

`tools/phoenix_ix_builder` is the instruction-encoding source of truth
(offline, 19/19 round-trips); `signer/` is the session-key service for
delegated strategies. The UI builds Class A placements with the same semantics
(owner-signed, Flight-wrapped where supported) and must never promise
self-cranked conditional execution or same-day conditional fees (T+1).
