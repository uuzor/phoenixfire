# Flight builder fee settlement (T+1 runbook)

Builder authority: `snKHARzz6duNqmDyj7zVP6rvqCYNcD7TGGPXirAUoPm`
(PDA index `0`, subaccount `0`). Builder trader account is the
`["trader", builder_authority, [0, 0]]` PDA against Phoenix.

## What accrues a fee

| Routed order | Fill | Payment |
|---|---|---|
| Market | all fills | direct |
| Limit | crossing portion at placement | direct |
| Limit | rest-and-fill-later portion | pending T+1 |
| Stop-loss / take-profit / conditional | all fills | pending T+1 |
| Post-only (iceberg/chase) | — | no fee (Flight does not wrap post-only) |
| Flicker TWAP slices | — | no fee (Flight does not wrap Flicker) |

Pending fees settle the next day (T+1). There is nothing to crank: settlement is
accounting inside the builder trader account, not an instruction that must be
poked.

## Withdrawing builder fees

Fees land in the builder trader account **as collateral**. The builder authority
withdraws them with the standard `withdraw_funds` instruction (wallet-signed).
This is the only fee-claim path a builder operates:

```bash
python3 tools/claim_flight_fees.py --dry-run --amount 1000 \
    --global-vault <VAULT> --token-account <BUILDER_TOKEN_ACCT> \
    --withdraw-queue <QUEUE_FROM_GLOBAL_CONFIG>
```

`--dry-run` prints the instruction without submitting. Drop it to send (signed
by the builder key in `keys/phoenix_trader.json` by default; override with
`--builder-keypair`).

The offline encoding is covered by `tests/builder_offline.py`
(`withdraw_funds` round-trip: 8-byte disc + 8-byte amount, builder signs,
trader account writable).

## The path we do NOT operate: `claim_fees`

`claim_fees` sweeps **protocol** fees from the global vault to a destination
token account and must be signed by the **risk authority**. Builders never call
it. It exists in the builder CLI (`claim_fees` command, covered offline) only
so the two paths are never confused:

- `withdraw_funds` — builder authority, builder trader account → our token
  account. **This is the fee claim.**
- `claim_fees` — risk authority, global vault → destination. **Not ours.**

`python3 tools/claim_flight_fees.py --claim-protocol-fees --dry-run ...`
constructs (but cannot execute) the protocol path for inspection.

## Operator checklist (T+1)

1. Confirm yesterday's wrapped fills in the builder trader account
   (collateral balance up vs the day before).
2. Run the helper with `--dry-run`; check the instruction targets Phoenix,
   the builder authority signs, and the builder trader account is writable.
3. Send without `--dry-run`; confirm the destination token account is credited.
4. Post-only and TWAP volume accrues nothing — do not chase missing fees there.
