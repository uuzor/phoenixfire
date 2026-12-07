# Milestone: swap-fee share via Jupiter Referral Program

Status: researched, not built. Do not start implementation until the
operator confirms a Jupiter API key and runs the one-time referral setup.

## Finding

Jupiter's open-source Referral Program (`@jup-ag/referral-sdk`) is the
standard Solana mechanism for builder fee share on swaps:

- Integrators add `feeBps` on Ultra swaps (or referral accounts on the
  classic Swap API); fees accrue **on-chain to our referral token accounts**
  (one per mint collected: start with USDC + wSOL).
- Claim via `claimAllV2` — same shape as the existing `withdraw_funds`
  fee-claim flow, so it slots into the same T+1 cron.
- Docs: https://developers.jup.ag/docs/tool-kits/referral-program and
  https://developers.jup.ag/docs/ultra/add-fees-to-ultra
- Phoenix's own `swap*` builders only move whitelisted collateral between
  custody accounts — there is no venue-native alternative for arbitrary
  tokens. Jupiter is the only path.

## Why it fits this repo

- The whitelisted-collateral work (registry, icons, direct deposits) is
  done; Jupiter covers everything else.
- One atomic user-signed tx stays possible: `[Jupiter swap ix] + [deposit
  ix] (+ [place order ix])`, reusing the pre-sign preview card.
- Fee discipline: perps builder fee is 10 bps; keep the swap fee at the
  same 10 bps so all-in cost (Jupiter protocol fee 0–0.5% + ours) stays sane.

## Prerequisites (operator, one time)

1. `JUP_API_KEY` (free tier) → Worker secret, never `VITE_*`.
2. Run a referral init script once with the builder key:
   `initializeReferralAccount` + `initializeReferralTokenAccount` for USDC
   and wSOL. New file: `backend/src/ops/claim-jup-fees.ts` doubles as the
   claim tool (mirrors `claim-fees.ts`).

## Build steps (when approved)

1. Server fn `getSwapQuote({ inputMint, outputMint: USDC, amount, slippageBps })`
   → Jupiter Ultra with our `feeBps`; returns quote, price impact, fee bps,
   and the ready-to-embed swap ix.
2. Deposit modal: "pay with any SPL" mode using the quote; review screen
   shows route + impact + our fee explicitly; Jupiter down → fall back to
   the 7-token direct path (no dead ends).
3. Cron: extend the T+1 claim job to sweep referral token accounts.
4. Docs: update FLIGHT_FEES.md economics section (two fee streams).

## Out of scope

- Auto-routing deposits through Jupiter when the user already holds a
  whitelisted token (direct deposit is cheaper; only offer swap for
  non-whitelisted balances).
- Reverse direction (withdraw to any token) — separate milestone.
