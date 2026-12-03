# UPDATE — Jupiter Perps automation feasibility (work in progress)

Last updated: 2026-12-03

## 1. Toolchain (installed and verified)

| Tool | Version | Notes |
|---|---|---|
| solana-cli (Agave/Anza) | 4.1.2 (client: Agave) | `release.anza.xyz/stable` |
| anchor-cli | 1.2.2 | via `avm` |
| rustc | 1.100.1 | rustup minimal, project pins 1.89.0 for SBF |
| surfpool | 1.9.0 | `solana-foundation/surfpool`; solana-core 4.3.2 |
| node | v24.22.3 | |
| python | 3.13.15 | + `solders` |

Fork: `surfpool start --network mainnet` on `127.0.0.1:8899`. Lazy mainnet cloning
confirmed working — the real Jupiter Perps program
(`PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu`) and its state are fetched on first
touch. **No mocks of Jupiter.**

## 2. Authoritative interface recovery

The public IDL repo (`julianfssen/jupiter-perps-anchor-idl-parsing`) is **stale**:
the deployed program contains instructions it does not list
(`ClosePositionRequest3`, `InstantDecreasePosition2`, `PartialLiquidateBorrowPosition`).
Everything below was verified against the live program, not the repo.

### 2.1 On-chain IDL account
- `["perpetuals"]` PDA derivation in pure Python reproduces the live Perpetuals
  account exactly (`H4ND9aYttUVLFmNypZqLjZ52FYiGvdEB45GmwNoKEjTj`) → my ed25519
  on-curve + `find_program_address` implementation is correct.
- The Anchor IDL account (`[program_id, "anchor:idl"]` → `ARcHH8gkPaZ...`) **does not
  exist** on the deployed program. IDL recovery from chain failed. Instruction
  layouts were recovered empirically instead (below).

### 2.2 Anchor discriminators
Anchor hashes the **snake_case** fn name, not the camelCase IDL name. First attempt
using camelCase produced `InstructionFallbackNotFound` from Jupiter.

| instruction | discriminator |
|---|---|
| create_increase_position_market_request | `[184,85,199,24,105,171,156,56]` |
| create_decrease_position_market_request | `[74,198,195,86,193,99,1,79]` |
| create_decrease_position_request2 | `[105,64,201,82,250,14,109,77]` |
| update_decrease_position_request2 | `[144,200,249,255,108,217,249,116]` |
| close_position_request2 | `[121,68,162,28,216,47,200,66]` |
| instant_create_tpsl | `[117,98,66,127,30,50,73,185]` |
| instant_update_tpsl | `[144,228,114,37,165,242,111,101]` |
| decrease_position4 | `[185,161,114,175,96,148,3,170]` |
| liquidate_full_position4 | `[64,176,88,51,168,188,156,175]` |

### 2.3 PDA seeds (verified against the live program)
```
position         = ["position", owner, pool, custody, collateral_custody, side]
                   side: 1 = Long, 2 = Short
position_request = ["position_request", position, counter_le_u64, request_change]
                   request_change: 1 = Increase, 2 = Decrease
event_authority  = ["__event_authority"]
```
`position` derivation was confirmed by Jupiter itself: it accepted the address and
created the account. `position_request` was confirmed by matching Jupiter's
`ConstraintSeeds` error output (`CEn6P1Mtyx9AL5A5h5pVyAwWWjrF1acwfXV2sWTNN9Hw`)
byte-for-byte against a local derivation.

### 2.4 Optional accounts
`referral: Option<Pubkey>` is **not** omittable — omitting it shifts every later
account and Jupiter reports `token_program got ATokenGP...`. The slot must be
present with the **program ID** as placeholder (confirmed against the Codama-
generated client in `monakki/jup-perps-client`).

## 3. Deployed programs

| program | id | status |
|---|---|---|
| `perp_probe` | `9FjSFKFyHGzyJa8vG83c2gBEoEouqFxBd1C7qVadtkKp` | deployed to fork |
| `jup_trail` | `w5PrzFTfahMy6z7fG2Pb7qSyYLHLZyjh4nkedugHvgP` | deployed to fork |

`jup_trail` unit tests: 7/7 pass (trigger ratchet, fee cap, overflow guards).

## 4. Phase 1 progress — CPI feasibility

CPI **reaches and is executed by** the real Jupiter program. Error trail, in order
(each step is real evidence, not speculation):

1. `InstructionFallbackNotFound` (101) — my discriminator was camelCase. Fixed.
2. `InvalidProgramId` on `token_program` — missing `referral` placeholder slot. Fixed.
3. `ConstraintSeeds` on `position_request` — wrong seed list. Fixed (needs the
   `request_change` byte).
4. **Current blocker**: `InvalidCollateralAccount` (6006) at
   `create_increase_position_market_request.rs:140`, "Check permissions".
   - `Left: 7xS2gz2bTp3fwCC7knJvUWTEU9Tycczu6VhJYKgi1wdz` (SOL custody)
   - `Right: G18jKKXQwBbrHeiK3C9MRXhkHsLHf7XgCSisykV46EZa` (USDC custody)
   - Jupiter created the position, the position request and the request ATA via CPI
     (system program + ATA program invocations all succeeded) and then failed this
     key comparison.

**Working hypothesis**: `createIncreasePositionMarketRequest` is the *same-asset*
path and requires `custody == collateral_custody`. Cross-collateral (e.g. SOL market
with USDC collateral) has to go through the newer `instantIncreasePosition` /
`increasePositionWithInternalSwap` instructions, which is why the deployed program
grew the `instant*` family. Next action: re-run the probe with wSOL as collateral
(custody == collateral_custody == SOL custody) and see whether it passes line 140.

What this already proves:
- A PDA owner can be the `owner` signer of a Jupiter Perps request via
  `invoke_signed`. There is **no** "owner must be a system-owned wallet" check, no
  CPI-depth rejection, and no `get_stack_height` / caller-identity guard on this
  instruction.
- Jupiter happily creates the position account under my PDA.

## 5. Security-relevant findings so far

- The binary imports `src/sysvar/instructions.rs` (instruction-sysvar
  introspection) and contains the error strings `InvalidKeeperCPI`,
  `Instruction is not allowed at this time`, `ProgramMismatch`,
  `JupiterProgramMismatch`, `InstructionNotAllowed`. These appear to guard the
  *aggregator swap* path (`instant*` / `*WithInternalSwap`), not the plain request
  path — the plain path is what just executed under CPI. Needs confirmation.
- Jupiter ships native **static** TP/SL trigger orders
  (`createDecreasePositionRequest2` + `RequestType::Trigger`,
  `updateDecreasePositionRequest2`). A *trailing* stop can therefore be built by
  ratcheting `triggerPrice` on a native trigger request — reduce-only, no custom
  keeper, execution stays with Jupiter's keeper. This is a materially safer design
  than CPI-ing a close, and it is the design now implemented in `jup_trail`.

## 6. Outcome (all steps above are now resolved)

1. **Increase probe cleared.** Same-asset collateral (wSOL against the SOL market)
   works: Jupiter created the position, the request, and the request ATA via CPI,
   and escrowed the collateral. **CPI with a PDA owner is real.**
2. **Decrease/close probes run.** `createDecreasePositionMarketRequest` deserialises
   and executes; redirecting proceeds to an attacker-owned account is rejected
   **on-chain** with `ConstraintTokenOwner`. `closePositionRequest2` and
   `increasePosition4` are rejected with **`InvalidKeeper` (6034)**.
3. **Keeper-fill test: blocked.** Jupiter's keeper is permissioned. A fork cannot
   produce that signature, and neither can our program. Whether the real keeper
   picks up a CPI-created request is the main unverified assumption.
4. **Phase 3/4 done for Architecture B.** 17/17 adversarial policy tests pass over
   real serialized transactions; the agent harness rejects all four prompt-injection
   payloads. One genuine gap found: the policy cannot enforce oracle staleness.
5. **RESULTS.md written** with the full PASS/FAIL table, per-architecture verdicts,
   and an explicit list of what could not be verified.

### Final verdict

- **Architecture A: partially works, ship only reduced.** You can create and
  (probably) ratchet native trigger requests from a PDA, but you can never execute
  or cancel — that is Jupiter's permissioned keeper. A trailing stop built as
  "CPI a close" is impossible.
- **Architecture B: ship.** Reduce-only automation is enforceable at the wallet
  policy layer, with the caveats in RESULTS.md §"Minimal changes".

### Interface corrections found the hard way

- Anchor hashes the **snake_case** fn name, not the camelCase IDL name.
- `referral: Option<Pubkey>` must be present, with the program ID as placeholder.
- `position_request` seeds need a trailing `change` byte (1 = increase, 2 = decrease).
- On the deployed program `entirePosition` is `Option<bool>`, not `bool`.
- `Position` is 216 bytes on-chain, not 202 as the IDL claims.
- The Anchor IDL account does not exist on the deployed program; the published IDL
  repo is stale. Everything above was recovered empirically.
