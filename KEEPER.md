# Keeper permission — reverse-engineering result

Answer to the open question: **how is keeper permission determined, and can a keeper
pick up a PDA-owned request?**

Short version: permission is a **hardcoded 4-key allowlist** compared against
`keeper.key()` in the program binary. There is no `Permissions` account and no
perpetuals/pool field for it. The account named `Permissions` in the IDL is a
struct of seven capability **booleans**, not a key list.

The keeper also has to be a **signer**. Passing one of the four keys as a
non-signer is rejected with `AccountNotSigner` (3010).

On-chain, nothing distinguishes a PDA-owned request from any other request, so a
keeper *can* fill one. Whether Jupiter's off-chain keeper service chooses to is a
separate question — see "Not verified".

## Evidence

`increasePosition4` with a random keeper key:

```
Program log: Instruction: IncreasePosition4
Program log: Check permissions
AnchorError thrown in programs/perpetuals/src/instructions/increase_position4.rs:132
Error Code: InvalidKeeper. Error Number: 6034
```

The only input that changes is `keeper`. Every other account validated.

### The comparison

Right after `msg!("Check permissions")` the dispatcher does:

```
r1 = 0x24e200 ll ; r3 = 0x20 ; call <memcmp>
if r0 == 0 goto <ok>
r1 = 0x24e220 ll ; call <memcmp>
if r0 == 0 goto <ok>
r1 = 0x24e240 ll ; call <memcmp>
...
r1 = 0x24e260 ll ; call <memcmp>
```

Four 32-byte comparisons against constants in `.rodata`:

| # | `.rodata` | key |
|---|---|---|
| 0 | `0x24e200` | `DFZcDnmEYNUK1khquZzx5dQYiEyjJ3N5STqaDVLZ88ZU` |
| 1 | `0x24e220` | `A2rCQdCqQB4wu72x9Q7iq1QugtdZmcyWsiSPfgfZzu2u` |
| 2 | `0x24e240` | `Ag28fGtwtpnqassHURUBsQ1WfiyaWWzDDNs4Q28qHRjv` |
| 3 | `0x24e260` | `H3dDE6K6uqBp5kBKctH6w8hzpV5eAmxUiqvcdHxuE9i4` |

`0x24e280` onwards is ASCII (`"stake_info"`, …), so the list is exactly four.

### Rules that were ruled out

| Hypothesis | Test | Result |
|---|---|---|
| `keeper == perpetuals.admin` | overwrote `Perpetuals.admin` (offset 51) with our key via `surfnet_setAccount` | still `InvalidKeeper` |
| permission boolean gates it | set `allow_increase_position = false` | still `InvalidKeeper` (the key check runs first) |
| `keeper` need not sign | passed a hardcoded key as a non-signer | `AccountNotSigner` (3010, `0xbc2`) |
| keeper key stored in an account | parsed `Perpetuals`, `Pool`, `Custody` | no keeper field in any of them |

The `surfnet_setAccount` override does reach execution — corrupting the
`Perpetuals` discriminator returns `AccountDiscriminatorMismatch` (3002) instead
of `InvalidKeeper`, so the negative results above are meaningful.

`Perpetuals` layout, decoded, for the record (120 bytes):

```
0..8   discriminator
8..15  Permissions  (7 bools, all true: swap/lp+/lp-/inc/dec/withdraw/liquidate)
15..19 pools.len = 1
19..51 pools[0] = 5BUwFW4n... (Pool)
51..83 admin    = CvQZZ23qYDWF2RUpxYJ8y9K4skmuvYEEjH7fK58jtipQ
```

## How we exercised the keeper path

We do not hold any of the four private keys, and the check requires a signature.
The fork is started with `--skip-signature-verification`, so we build the message
with the keeper marked as a signer and fill the signature slots with a dummy.
The runtime marks `is_signer` from the message header and skips verification.

MARKED: this is a **fork capability**, not a mainnet path. On mainnet those four
wallets are Jupiter's, and no one else can fill a request.

## Filled end to end

`keeper_sim/e2e.py`, PDA owner `Ac2vgWSpbquPqhZBAcfEdt7DoEJZN8nM6N7VE3hBnug5`:

| leg | instruction | result |
|---|---|---|
| open | `increase_position4` | ok — `Current price: 150000000`, `Collected fee: 70010` |
| position | — | `len=216`, `owner == PDA` |
| close | `decrease_position4` (entire position) | ok — `Exit price: 120000000`, `Amount out: 2742998858` to the owner ATA, `Collected fee: 420018` |

So the position lands under the PDA and the keeper has no trouble with it.

## Timing and oracle gates hit on the way

| gate | code | where | value |
|---|---|---|---|
| `InvalidKeeper` | 6034 | increase_position4.rs:132 | — |
| `ExceedExecutionPeriod` | 6035 | increase_position4.rs:140 | travel ≤ `pool.max_request_execution_sec` = **45 s** |
| `RequestUpdatedTooRecent` | 6042 | position_request.rs:148 | need ≥ ~1 s between create and fill |
| `MaxPriceSlippage` | 6021 | position_request.rs:193/201 | see below |
| `PullOraclePublishTimeTooEarly` | 6045 | oracle.rs:252 | oracle must be fresh at fill time |
| `InvalidOracleAccount` | 6002 | oracle.rs:102 | read `custody.dovesAgOracle`, not `dovesOracle` |

`price_slippage` is a **limit price**, not basis points:

- increase: a ceiling. 100 failed against a 63.73 price; 1e9 passed.
- decrease: a floor. 1e9 failed against an exit of 120.0; 0 passed.

## The oracle

SOL price comes from the Doves **aggregator** account
`FYq2BWQ1V5P1WFBqr3qB2Kb5yHVvSv7upzKodgQE5zXh`, not the Pyth account. Layout:

```
168  price         u64   (scaled by 10^exponent)
176  exponent      i8    (-8)
177  publish_time  u64   (unix seconds)
```

`keeper_sim/oracle.py` writes it and the program echoes it back:
`doves ag price: 15000000000, publish time: …` → `Current price: 150000000`.

## What this means for Architecture A

The PDA-owner idea is not blocked on-chain. Keepers are indifferent to the
position owner. The residual risk is off-chain: Jupiter's keeper service may
decide which requests to fill (e.g. only those its own front end created, or only
allowlisted owners). That cannot be tested from a fork.
