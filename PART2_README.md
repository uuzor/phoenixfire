# Part 2 — how to reproduce

```bash
python3 arch_b/test_policy.py       # 33/33 adversarial policy tests
python3 arch_b/agent_harness.py     # prompt-injection + trailing-stop tape
```

`arch_b/policy.py` implements all 10 required rules. Every rejection is prefixed
with the layer that should have caught it:

- `[WALLET]` — delegable to Turnkey/Privy (rules 1-5)
- `[SIGNER]` — must be your own signing service (rules 6-9)
- `[BUILDER]` — must run before the tx exists (rule 10)

See PROVIDER_FIT.md for which provider expresses which rule, and
POLICY_RESULTS.md for the test table.
