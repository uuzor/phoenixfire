# Jupiter Perps automation feasibility — Architecture A vs B

Empirical study on a Surfpool mainnet fork with the real Jupiter Perps program.
Read **[RESULTS.md](RESULTS.md)** first; it is the deliverable.

## Layout

```
programs/perp_probe/    research harness: CPIs Jupiter with a PDA owner
programs/jup_trail/     Architecture A: PDA-owned position + trailing stop
arch_b/policy.py        Architecture B: reduce-only session policy (reference impl)
arch_b/test_policy.py   17 adversarial policy tests over real serialized txs
arch_b/agent_harness.py Phase 4: injection payloads + trailing-stop tape
tests/harness.py        fork RPC, PDA derivation, ix builders
tests/raw_cpi.py        generic CPI proxy driver
tests/phase1_step1.py   increase probe, cross-collateral (rejected)
tests/phase1_step2.py   increase probe, same-asset collateral (works)
tests/phase1_decrease4.py  decrease + proceeds-redirection attack
tests/phase1_close.py   cancel request (blocked: permissioned keeper)
tests/keeper_fill.py    replicate keeper fill (blocked: permissioned keeper)
tests/layout_matrix.py  evidence that entirePosition is Option<bool>
refs/                   mainnet state dumps and IDL references
```

## Versions

solana-cli 4.1.2 · anchor-cli 1.2.2 · rustc 1.100.1 · surfpool 1.9.0 · python 3.13

## Run

```bash
. ./env.sh

# 1. fork mainnet
surfpool start --network mainnet --port 8899 --no-tui --no-studio &

# 2. build + deploy
anchor build
solana program deploy -u http://127.0.0.1:8899 -k keys/payer.json \
  --program-id keys/perp_probe.json target/deploy/perp_probe.so
solana program deploy -u http://127.0.0.1:8899 -k keys/payer.json \
  --program-id keys/jup_trail.json target/deploy/jup_trail.so

# 3. fund the payer (surfpool cheatcode)
curl -s -X POST http://127.0.0.1:8899 -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"requestAirdrop","params":["<PAYER>",100000000000]}'

# 4. Phase 1 — CPI works (this one succeeds)
python3 tests/phase1_step2.py

# 5. Phase 1 — keeper is permissioned (this one is blocked, by design)
python3 tests/keeper_fill.py

# 6. Phase 3 — proceeds cannot be redirected (on-chain rejection)
python3 tests/phase1_decrease4.py

# 7. Architecture B policy tests
python3 arch_b/test_policy.py

# 8. Phase 4 agent harness
python3 arch_b/agent_harness.py
```

## Tests

```bash
cargo test -p jup_trail --release    # 7/7
python3 arch_b/test_policy.py        # 17/17
```

## Notes

- Nothing here touches mainnet funds. Fork only.
- `perp_probe` is a research tool, not production code. `probe_raw` forwards
  arbitrary accounts to Jupiter and signs for the owner PDA.
- The published Jupiter IDL is stale in at least three ways documented in
  RESULTS.md; trust the on-chain program, not the IDL.
