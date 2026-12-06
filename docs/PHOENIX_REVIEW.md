# Phoenix review — can we work with it?

Read from `docs.phoenix.trade` (Mintlify `/llms.txt` + page markdown), the public
API, and the `Ellipsis-Labs/rise-public` example program. No keys, nothing signed.

## Verdict

**Yes, and it is a better fit than Jupiter Perps for this product.** Every pain
point we measured on Jupiter either does not exist on Phoenix or is a normal
feature. The one thing to verify before depending on it is who executes
conditional triggers (see "Open questions").

## What we hit on Jupiter, and what Phoenix does instead

| Pain point measured on Jupiter | Phoenix |
|---|---|
| No native stop; we build `createDecreasePositionRequest2` and hope | Native reduce-only **TP/SL** evaluated against mark price |
| 45 s request window, `ExceedExecutionPeriod` 6035 | No request object for stops; the trigger rests on the protocol |
| `RequestUpdatedTooRecent` 6042 blocks a ratchet for ~50 s | Update = cancel + replace a conditional order |
| Owner cannot cancel (`InvalidKeeper` 6034) | Cancel is a normal order cancel by the owner |
| Keeper pickup unproven for a new program id | No per-program keeper whitelist to be picked from |
| 6 bps taker fee, fee transfer bolted on by us | 3.5 bps taker / 0.5 bps maker, and **builder fees** are a protocol feature |
| Closed source, IDL recovered by RE | Public CPI surface, example program, LiteSVM fixtures |
| SOL/ETH/BTC JLP markets | 115 live markets including SOL, BTC, ETH, plus equities and FX |

Fees: `phoenix/matching-engine/fees.md` — taker 3.5 bps, maker 0.5 bps. Flight
builder codes let you register a builder authority and set your own bps at
registration; the fee is added on top and paid by the trader on both taker and
maker fills (`builder-codes.md`). That replaces the hand-rolled fee-transfer
instruction entirely, and the fee is auditable on chain.

## Account model

* A trader account is a PDA of `(authority, pda_index, subaccount_index, program)`.
  Program id `RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj`.
* `subaccount_index = 0` is cross margin (shared collateral, many positions).
  `subaccount_index > 0` is isolated, `max_positions = 1`.
* **The authority does not have to sign to derive the trader account**
  (`sdk/register.md`: "`traderAuthority` is only the pubkey used to derive the
  trader account; it is not required to be a signer"). So a program PDA can be
  the authority, and the program signs via `invoke_signed` when it needs to.
* Withdrawals are built and signed by the **trader authority wallet**
  (`sdk/collateral.md`). A delegated order key is not the authority.

## CPI surface (this is the Architecture A answer)

`sdk/on-chain-programs.md` lists typed CPI contexts, including
`PlaceMarketOrder`, `PlaceLimitOrder`, `PlaceMarketOrderDelegated`,
`CancelOrdersById`, `CancelAllPlusConditional`, `PlaceStopLoss`,
`CancelStopLoss`, `PlacePositionConditionalOrder`, `PlaceAttachedConditionalOrder`,
`PhoenixDeposit`, `PhoenixWithdraw`, `TransferCollateralChildToParent`,
`SetTraderCapabilitiesDelegated`.

There is a public reference program (`programs/example-program`) with
`place_stop_loss.rs`, `cancel_stop_loss.rs`, and LiteSVM tests. I pulled
`place_stop_loss.rs`: it asserts `funder.is_signer() && position_authority.is_signer()`
before CPIing. A PDA satisfies `is_signer()` under `invoke_signed`, so a program
can own the trader and place its own stops. The example itself does not
demonstrate the `invoke_signed` variant — that is the one gap to close with a
small test of our own.

## On "going with custody"

Two different words are colliding. Phoenix's *custody* is collateral custody
(deposit/withdraw of USDC, SOL, cbBTC). The architecture choice you mean is a
custodial vault.

My read: **custody is not needed to get what you want, and Phoenix is the reason.**
The protocol already separates "can place reduce-only orders" from "can withdraw".
A delegated order key can trade and cannot withdraw. That is the same guarantee
Architecture B was buying from a wallet policy engine, except it is enforced by
the venue rather than by a third-party policy service.

If you still choose a vault — for a managed-fund product, or to keep the UX
simple — the shape that bounds the blast radius:

1. Your vault program PDA is the trader **authority**. The bot never holds it.
2. Per-user **isolated subaccounts** (`subaccount_index > 0`) rather than one
   pooled cross account, so one user's loss cannot touch another's collateral.
   Note the cost: one position per isolated subaccount, so a user running several
   concurrent positions needs several subaccounts.
3. The bot gets a **delegated order key** only. No withdraw, no authority.
4. Exits are user-signed instructions to your program, which validates and then
   CPIs `PhoenixWithdraw` to the user's token account.

That is Option 3 with the dangerous half removed: custody of *trading* without
custody of *withdrawal*.

## New risks Phoenix introduces

* **CLOB liquidity.** A stop-loss is an IOC, all-or-none market order. Default
  slippage tolerance is 10% for stop loss. On a thin book an AON stop can simply
  not fill. This is a different failure mode from Jupiter's AMM-style fill and it
  needs measuring per market before promising a stop.
* **Bounded conditional orders per market.** Cancel + replace to ratchet has a
  window where the old stop is gone and the new one is not yet placed. Place-new-
  then-cancel is safer but is bounded by the same cap.
* **`pda_index` gating.** "With exchange gating enabled, only `pda_index = 0` can
  be activated." Multi-tenant designs have to live in subaccounts, not pda_index.
* **Position flips invalidate TP/SL.** Closing and reopening the opposite side
  kills active conditionals on that market.
* **Program is still closed source**, but unlike Jupiter the CPI interface,
  account layouts and a LiteSVM harness are public, so we can test rather than RE.

## Open questions to settle before committing

1. **Who executes conditional triggers?** The docs describe the trigger firing but
   do not name the executor. If it is a permissionless crank we can call, fine. If
   it is Phoenix infrastructure, that is the same trust we were trying to remove.
   Check `rust/ix/src/cpi.rs` for a crank instruction and test it in LiteSVM.
2. **Exact delegated capability set.** `SetTraderCapabilitiesDelegated` exists, but
   I have not read the bitmask. Confirm a delegated key cannot withdraw or
   transfer collateral before relying on it.
3. **Liquidity and slippage on SOL/BTC/ETH** at our target size, and whether AON
   stops fill at all in stress.
4. **Whether a PDA authority passes onboarding** without the authority signing,
   end to end, on a fork.

## Recommendation

Switch the venue. Build the stop as a Phoenix conditional order instead of a
Jupiter request, keep the bot's authority delegated and non-withdrawing, and test
the four open questions in LiteSVM before touching mainnet. If those pass, custody
is a product decision rather than a safety requirement.
