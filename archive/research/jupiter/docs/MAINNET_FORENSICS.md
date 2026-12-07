# Mainnet forensics: does Jupiter's keeper fill program-owned positions?

Read-only scan of every `Position` account on mainnet. No keys, no funds, nothing signed.

## Answer

**Yes.** Program-derived addresses own Jupiter Perps positions in production, those
positions get filled, and the fee payer on the fills is one of the hardcoded keeper
keys from the program's `.rodata`.

## Method

1. `getProgramAccounts` on Jupiter Perps, memcmp on the `Position` discriminator,
   `dataSlice` = the 32-byte `owner` field at offset 8.
2. Split owners by ed25519 curve membership. A keypair's pubkey is always on the
   curve, so an **off-curve owner cannot have a private key** and can only be signed
   for by a program via `invoke_signed`. Every off-curve owner is therefore a PDA,
   which is exactly the Architecture A assumption.
3. Decode the positions those owners hold and replay the transactions.

## Headline numbers

* Position accounts scanned: **893,493**
* Distinct owners: **431,250**
* Off-curve (PDA-only) owners: **407**
* Positions owned by an off-curve address: **920**
* Of those, still open (sizeUsd > 0): **2**

The 918 closed ones matter as much as the open ones: they show the full lifecycle
ran to completion, not a single abandoned attempt.

## Keeper keys that signed the fills

| fills | fee payer |
|---|---|
| 7 | `DFZcDnmEYNUK1khquZzx5dQYiEyjJ3N5STqaDVLZ88ZU` (the key recovered from `.rodata`) |
| 5 | `H3dDE6K6uqBp5kBKctH6w8hzpV5eAmxUiqvcdHxuE9i4` |

`DFZcDnmEYNUK1khquZzx5dQYiEyjJ3N5STqaDVLZ88ZU` is the key this project extracted from
the program binary. It is a live production keeper and it fills PDA-owned requests.

## Calling programs

Programs observed CPIs `CreateIncreasePositionMarketRequest` with a program-owned
owner. Extraction is depth-aware (the frame on top when Jupiter is invoked), so
ATA and ComputeBudget noise is excluded.

| owners | calling program |
|---|---|
| 20 | `8fVxzfLyPrATjNCcVpR2jPJAeSiJCKxwo6BLq2KrNUis` |
| 4 | `DeStzYaqrGZb9xtJxUJd7o4A21FMZWbjckjXmuC2wpCW` |
| 4 | `pASsDHVUtgG5uomQ29SVMv1sQxon4Gi6g5bJV7KKqZ8` |
| 2 | `WAoFYf6Rr6zdbbWYhdRhovjRLsSVy2yis1uSqnn5EH3` |
| 2 | `DESTv1iUvWs9AZizfiLQdzCvxDuYWpjhgxrqkPVshqCJ` |
| 1 | `6EjfDebC1RVrWbGVXHLCbPmgtbxj9jdmorvVJeEPKZbC` |
| 1 | `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf` (Squads v4) |
| 1 | `4FqThZWv3QKWkSyXCDmATpWkpEiCHq5yhkdGWpSEDAZM` |
| 1 | `BCQT7vv6aFkorAFpQkVvbRd44zJWQS3gbjx4nqJGeva8` |

Nine distinct programs, not one whitelisted partner. That is the strongest available
signal that the keeper does not filter on owner type.

## Worked examples

The two positions still open are `4H9r16MJXeN3uiw2m36isuVeEjbxKbYmCsDcL8mvdiSM`
(owner `7mJKjArUVG…`, $392 short) and `HpYzgx3nAt8avTstoDyFoyDzH8a2UGdSjxoUb8i5Fis8`
(owner `FsWV2fadPk…`, $1,229 short). Both are PDA-owned and live as of the scan.

### `8fVxzfLy…` — a full lifecycle (this one is closed)

* owner `7v5TaEdUDYJYPuZoyhJWvQ5tALbgfvj4FoSMv64pqcyN` (off-curve)
* position `6A512UvDoWDqr3W3RFHQedU3FpAT4hsTZUcLPbpB1YB`
* create `2HDhXoG8iPZr7XwNRDHwwPiH2ZyF52Gk4Yacxigkavuw78BLz3zENX5ENjft3w9FASD9ZJtZemwLyC8k5P687g3R` — outer program `8fVxzfLy…`, owner present in account keys,
  owner is *not* the fee payer
* close fill `39XZ4ufSy2qXdz17GnNQ1XBGUVsb5q8JhoLPLgzU6dsmRnsr7LV5UH47ETEezHZFffLTQz71yMuY7mjJFkQA9rFE` — fee payer `DFZcDnmEYNUK1khquZzx5dQYiEyjJ3N5STqaDVLZ88ZU`, ixs `['UpdateManyWithPythLazer', 'VerifyMessage', 'UpdateAgPrice2', 'DecreasePositionWithInternalSwap', 'ClosePositionRequest2']`

### Squads v4 smart account

* owner `49LFxnYvVM5yzszgX8bfbbJQ4DuHT5whAsxYqZmDDbtc` (Squads vault PDA)
* position `FNLygzU7guoQHEih24BqxMhKGP7xYumqxGseYkiG5wx`
* create `3xEQcXcRp91Azy7DfChPUyieRbwq6rX354ntb5MTP1Nopjs198sbwgqnCtLHUmbw9YqUdqQKG2kFLVHmtjXY45L3` — `VaultTransactionExecute` then `CreateIncreasePositionMarketRequest`
* that position was later **liquidated** (`LiquidateFullPosition2`, fee payer
  `A2rCQdCqQB…`), so a smart-account-owned position was liquidated on mainnet.

## What this settles

* A PDA can own a Jupiter Perps position, open it via CPI, and be filled.
* The keeper does not require the owner to be a user wallet.
* The keeper runs `ClosePositionRequest2`/`3` after a fill. That explains the Part 1
  `InvalidKeeper` result: those closes are keeper-internal cleanup, not an owner
  recovery tool.
* Program-owned positions do get liquidated, so the stop-versus-liquidation ordering
  is a live risk rather than a theoretical one.

## What this does not settle

* Whether a **brand-new, unknown** program is picked up. Every caller observed here
  is an established program, and the keeper is off-chain: it could still rank or
  filter by program reputation, request age or notional. The funded probe in
  `MAINNET_PROBE.md` remains the only way to test your own program id.
* Whether the four keeper keys are the whole fleet. Two were seen signing; the other
  two may be idle or rotated out.
* The Squads example uses the older `*2` instruction generation, so it does not prove
  the current `*4` instructions behave identically — though the `8fVxzfLy` example
  does use current instructions.

## Reproduce

```bash
python3 analysis/mainnet_forensics.py            # owners + curve split
python3 analysis/mainnet_forensics.py positions  # decode PDA-owned positions
python3 -c 'import sys; sys.path.insert(0,"analysis"); import mainnet_forensics as m; m.main_census(40)'
python3 -c 'import sys; sys.path.insert(0,"analysis"); import mainnet_forensics as m; m.main_fills(15)'
```

Raw results: `/workspace/logs/census.json`, `/workspace/logs/fills.json`,
`/workspace/logs/offcurve_positions.json`.
