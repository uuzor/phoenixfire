# Archive — superseded code, kept for reference

These trees are **not built, tested, or imported by anything live**. They were
moved here during a repo cleanup to leave only active code at the top level.
History is preserved via `git mv` — use `git log --follow` to trace a file.

| Directory | What it was | Superseded by |
|---|---|---|
| `strategy_engine/` | Rust strategy engines (trail, TP, iceberg, chase, ladder, bracket, TWAP, leverage) | `backend/src/*.ts` + `backend/test/` (68 tests, `node:test`, zero deps). Still compiled as a dependency of `tools/phoenix_ix_builder` — do not delete |
| `phoenix_adapter/` | Rust `Action` → `NativeIx` mapping | `backend/src/adapter.ts`. Still compiled as a dependency of `tools/phoenix_ix_builder` — do not delete |
| `research/` | Early exploration (Jupiter venue) | Locked decisions in `Analysis.md`; Phoenix-only since |
| `analysis/` | Ad-hoc RPC/probe scripts | `tests/phoenix_fork.py` harness + `docs/` runbooks |
| `ops-python/` | Python ops CLIs (watchdog, TWAP crank, fee claim) | `backend/src/ops/*.ts` (`npm run ops:<name>`); same flags, zero new deps |

## Still live at the top level (do NOT archive)

- `tools/phoenix_ix_builder/` — the instruction-encoding source of truth.
  `tests/phoenix_fork.py` shells out to `target/debug/phoenix_ix_builder`,
  so the root `Cargo.toml` workspace (now just this member) and the
  `target/` build output stay.
- `signer/` — old Python signer, but still imported by
  `tests/exit_escalation.py` and `tests/watchdog_test.py`. Archive it only
  after those tests are ported to the TS service.
- `tests/`, `tools/*.py`, `docs/`, `backend/`, `ui/` — active code.
