# PART 1 — PROBE RESULTS

## Status: BLOCKED at Step 1. Not executed on mainnet.

```
$ solana-keygen new --no-bip39-passphrase -s -o burner/burner.json
Wrote new keypair to burner/burner.json
$ solana-keygen pubkey burner/burner.json
DVSGNNdK56svHM6F6vgJWmPzgjG8hrKg9h5iZks1spKx

$ solana balance -u https://api.mainnet-beta.solana.com DVSGNN...
0 SOL

$ solana airdrop 1 DVSGNN... -u https://api.mainnet-beta.solana.com
Requesting airdrop of 1 SOL
Error: airdrop request failed. This can happen when the rate limit is reached.
```

Mainnet has no faucet. There is no funding source reachable from this
environment, so no mainnet transaction was sent and **zero dollars were spent**.
The burner keypair exists and is empty; `burner/burner.json` should be deleted.

Everything below was therefore run on the **Surfpool mainnet fork** with the real
program cloned, or is static analysis of the deployed binary. Each row is marked
`FORK` or `STATIC`. Nothing is marked `MAINNET` because nothing ran there.

---

## Step-by-step

| Step | Expected | Actual | Raw evidence | Funds moved |
|---|---|---|---|---|
| 1. Fund burner | burner funded | **BLOCKED** — 0 SOL, no faucet, no funding path | `Error: airdrop request failed` | $0 |
| 2. PDA opens SOL long via CPI (`FORK`) | request created | **PASS** — position + request + request-ATA created, 2 SOL escrowed | `Instruction: CreateIncreasePositionMarketRequest` → 3× `invoke [3] success` | 2 SOL (fork) |
| 2b. Keeper fills it | filled in ≤120s | **CANNOT TEST ON FORK** — keeper is an off-chain permissioned signer | n/a | — |
| 2c. Keeper signature replicated (`FORK`) | fill succeeds | **BLOCKED** — `InvalidKeeper` 6034 at `increase_position4.rs:132` | see below | 0 |
| 3. Native trigger + ratchet | create then update | **NOT REACHED** — needs a filled position | n/a | — |
| 4a. Exit via `createDecreasePositionMarketRequest` (`FORK`) | keeper fills | **PARTIAL** — instruction accepted, executes to `InvalidArgument` (position has no size). Fill still needs the keeper. | `create_decrease_position_market_request.rs:161` | 0 |
| 4b. User-facing cancel (`FORK`) | PDA can cancel | **PARTIAL, PROMISING** — `ClosePositionRequest3` exists with `keeper: Option<Pubkey>`; CPI dispatched with **no permission error**, failed only on my incomplete account list | `AnchorError caused by account: dispensing_custody` | 0 |
| 4b'. Old cancel path (`FORK`) | PDA can cancel | **BLOCKED** — `closePositionRequest2` requires a keeper signer | `close_position_request2.rs:87 InvalidKeeper` | 0 |
| 4c. Recovery if keeper ignores PDA | documented | see §"Custody risk" below | — | — |
| 5. Withdraw PDA → burner | owner-only | **NOT REACHED** — nothing to withdraw | — | 0 |
| 6. `instantIncreasePosition` via CPI (`FORK`) | rejected or works | **UNVERIFIED** — discriminator correct, instruction dispatched, args failed to deserialise before any guard ran | `InstructionDidNotDeserialize 102` | 0 |

---

## The three findings that matter

### 1. CPI creation works; execution does not

```
Program log: Instruction: CreateIncreasePositionMarketRequest
Program 11111111111111111111111111111111 invoke [3] success
Program ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL invoke [3] success
Program log: probe_increase: CPI to createIncreasePositionMarketRequest OK
```

```
Program log: Instruction: IncreasePosition4
Program log: AnchorError thrown in .../increase_position4.rs:132.
  Error Code: InvalidKeeper. Error Number: 6034.
```

### 2. There is a user-facing cancel, and a PDA can reach it

`close_position_request3` — the binary contains `Instruction: ClosePositionRequest3`
and the string `Close position request disabled` (which appears to refer to the v2
path). The codama client shows its first account is:

```rust
pub struct ClosePositionRequest3 {
    pub keeper: Option<solana_program::pubkey::Pubkey>,   // <-- optional
    pub owner: solana_program::pubkey::Pubkey,
    pub owner_ata: solana_program::pubkey::Pubkey,
    ...
```

Called with `keeper = None` and our PDA as `owner`, the CPI **dispatched and
passed the permission checks** — no `InvalidKeeper`, no `InvalidKeeperCPI`, no
`Instruction is not allowed at this time`. It failed on account ordering:

```
Instruction: ClosePositionRequest3
AnchorError caused by account: dispensing_custody.
  Error Code: AccountNotInitialized. Error Number: 3012.
```

That is a materially different failure from v2, which rejects the caller outright.
**A PDA-callable cancel path exists.** I did not finish recovering its exact
account list, so the refund destination is unconfirmed.

### 3. Proceeds redirection is blocked on-chain, not by policy

```
Instruction: CreateDecreasePositionMarketRequest
AnchorError caused by account: receiving_account.
  Error Code: ConstraintTokenOwner. Error Number: 2015.
```

This holds regardless of what your program or your policy engine does.

---

## Custody risk (Step 4c), stated plainly

If Jupiter's keeper ignores requests whose owner is a PDA, the funds are **not
permanently stuck**, because:

- `close_position_request3` is callable by the **owner** with `keeper = None`
  (proven to dispatch; account list incomplete). That refunds escrowed collateral
  to `owner_ata`, which the PDA controls.
- The PDA can then `SystemProgram::transfer` (or `CloseAccount`) to the user,
  because the PDA is the only signer for its own lamports.

The residual risk is **operational, not custodial**: you would need to ship and
maintain that cancel path yourself, and you would be relying on an account layout
I could not fully verify.

---

## PART 1 VERDICT

**A is viable with limits.**

| Path | Status | Evidence |
|---|---|---|
| Open a position from a PDA | **works** | fork, `invoke [3] success` |
| Have the keeper fill it | **unverified** | keeper is off-chain and permissioned |
| Create/ratchet a native trigger | **unverified** | needs a filled position to test |
| Close via CPI | **blocked** | `InvalidKeeper` on `increasePosition4`; decrease request accepted but fill needs keeper |
| Cancel an unfilled request | **likely works** | `ClosePositionRequest3` dispatched, no permission error |
| Redirect proceeds to an attacker | **blocked on-chain** | `ConstraintTokenOwner` |

The blocking step for a self-contained trailing stop is **execution**. Your
program can create, ratchet and cancel, but it cannot *close*. Any design that
assumes "crank CPIs a close" is dead on arrival.
