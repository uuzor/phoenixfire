# Submission — Step 1: Project Info

> Nothing is submitted until “Submit Project” is pressed on the last step.
> This file holds the Step 1 copy so it can be pasted into the form.

## One-liner (211/280)

Stratium — a live Solana mainnet terminal for Phoenix perpetuals: trade 100+ crypto, equity, FX and metals perps, automate with session keys, deposit 7 whitelisted collaterals, and discover top traders on-chain.

## Detailed description (~2,900/5,000)

## Stratium — trade Phoenix perpetuals on Solana mainnet

Stratium (phoenixfire) is a working perpetuals trading terminal built on the Phoenix on-chain order book. It is live on mainnet today: connect a wallet (Solflare, Phantom, MetaMask), deposit real collateral, and place real orders — no paper mode, no testnet switch.

**Live app:** https://stratium-perps.fly.dev/
**Repo:** https://github.com/uuzor/phoenixfire

## What you can do

- **Trade 100+ Phoenix perps** — the full live venue list (crypto, equities, FX, metals: SOL, BTC, ETH, XRP, NVDA, GOLD, EURUSD and more), fetched from the venue at runtime — market, limit (maker/taker), stop, take-profit, trailing, iceberg and chase orders, with leverage, reduce-only, and a pre-sign review card showing notional, margin, venue fee and builder fee before anything is signed.
- **Choose SOL or USDC to trade with** — the ticket has a trade-token picker up front; only collateral already inside the trader account counts, and the app blocks the preview until it covers the margin, with a one-tap deposit button when it doesn't.
- **Deposit 7 whitelisted Phoenix collaterals** — SOL, USDC, cbBTC, wETH, hSOL, wHYPE and JitoSOL, with official venue icons, live wallet balances, per-trader caps, and owner-signed single-transaction deposits.
- **Delegate to a session key** — authorize a scoped session (stop-loss + position authority, expiry, action budget) with a small SOL fee float attached atomically, so automated strategies can run while your browser is closed. Your keys never leave your wallet.
- **Discover traders** — a ranked on-chain leaderboard with per-trader pages: open positions, trade history, realized-PnL sparkline, funding and liquidations, backed by a cached server aggregator plus live chain scans.
- **Track your portfolio** — real collateral, positions and conditional legs read straight from your trader account; mobile-friendly throughout.

## How it works

- **Frontend (TanStack Start, React 19, plain JS):** builds owner-signed instructions in the browser with the Rise TS SDK, Flight-wraps Class A placements for builder fees (10 bps, T+1 via `withdraw_funds`), and sends them through the connected wallet. Secrets never touch the client — RPC keys and backend tokens live in server code / Fly secrets.
- **Signer service (Node, Fly):** a delegated session-key service with an intent API (`place_stop`, `ratchet_stop`, `cancel_stop`, `reduce`, `place_tp`), per-wallet state, and a watchdog / TWAP-crank / fee-claimer ops suite.
- **Mainnet-only by construction:** fork/test RPCs are refused at boot unless an explicit flag is set, and are used only for verification — never in live paths.

## Roadmap

Next up is the fully-specced Jupiter Referral Program integration: pay-with-any-token deposits (swap + deposit + order in one user-signed transaction) with on-chain builder fee share claimed on the same T+1 cron. Copy-trading stays out of scope until the safety review lands.
