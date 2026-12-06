# Phoenix Perps Automation

Automated exit strategies for [Phoenix](https://phoenix.trade) perpetuals.
The product adds the two things Phoenix does not ship — a **trailing stop** and a
**trailing take-profit** — on top of Phoenix's native order types.

The bot never holds the user's wallet. Trading is done through a delegated
position key (`DelegateTrader`), or a scoped permission account; the wallet key
stays cold and is the only key that can withdraw.

## Native vs. ours

Phoenix already provides fixed stops, take-profits, limit/market/IOC orders,
post-only, TWAP, OCO conditionals and leverage trims. Those are **not
reimplemented here** — `phoenix_adapter` maps an intent to the native
instruction. Only the trailing behaviour is ours.

| Strategy | Owner | Where |
|---|---|---|
| Market / IOC, limit, post-only | Phoenix native | `phoenix_adapter` |
| Fixed stop-loss / stop-limit | Phoenix native | `phoenix_adapter` |
| Fixed take-profit / conditional / OCO | Phoenix native | `phoenix_adapter` |
| TWAP, cancel, leverage trim | Phoenix native | `phoenix_adapter` |
| **Trailing stop ratchet** | **ours** | `strategy_engine/src/trail.rs` |
| **Trailing take-profit** | **ours** | `strategy_engine/src/trailing_tp.rs` |
| Iceberg, chase, ladder, TWAP schedule, auto-leverage policy | ours (extended) | `strategy_engine/src/` |

`strategy_engine` is pure: it decides *what* and *when*, with no I/O and no
Solana types. Every price passes through an oracle gate before a strategy sees
it. The engines are deterministic and unit/fuzz tested.

## Layout

```
strategy_engine/            pure strategy engines (custom: trailing stop + TP)
  src/bin/tape_runner.rs    replay a price tape through the trailing stop
  src/bin/tp_runner.rs      replay a price tape through the trailing TP
phoenix_adapter/            Action -> native Phoenix instruction
tools/phoenix_ix_builder/   official phoenix-rise-ix encoder bridge
signer/                     session-key signer, intent-only agent, watchdog
tests/                      Phoenix fork harness + integration suites
docs/                       architecture, fork evidence, threat model
research/jupiter/           archived earlier Jupiter Perps feasibility study
```

## Pipeline

```
prices -> oracle gate -> strategy_engine -> Action
       -> signer policy (reduce-only, size, price cap, ratchet, rate limit)
       -> phoenix_adapter -> native Phoenix instruction -> chain
```

A trailing-stop ratchet is emitted as an atomic **cancel + replace** so the old
stop survives if the new placement fails. The trailing take-profit replaces its
conditional leg in place.

## Docs

- [Architecture](docs/ARCHITECTURE.md) — delegation model and what the session key can do.
- [Strategies](docs/STRATEGIES.md) — native vs. custom, and what is executable.
- [Fork results](docs/PHOENIX_FORK_RESULTS.md) — every claim checked on a mainnet fork.
- [Threat model](docs/THREAT_MODEL.md) — blast radius of a delegated agent.
- [Migration notes](docs/MIGRATION.md) — Jupiter-era engine to Phoenix.

## Run

```bash
. ./env.sh
cargo test -p strategy_engine -p phoenix_adapter
./verify_all.sh            # Rust + offline suites; fork suites if surfpool is up
```

Fork suites need a Surfpool mainnet fork on `127.0.0.1:8899`:

```bash
surfpool start -u https://api.mainnet-beta.solana.com --port 8899 --no-tui --no-studio &
cargo build -p phoenix_ix_builder
python3 tests/delegation_limits.py
```

Nothing here signs against mainnet. All integration runs are fork-only.

## Known limitations

- **Conditional execution is venue-side.** `ExecuteConditionalOrders` is
  authority-gated; a third party could not be proven to crank it. Phoenix fires
  the stops it holds. Treat our self-crank path as fallback, not a guarantee.
- **`DelegateTrader` is not reduce-only.** The delegated key can increase
  exposure; the reduce-only guarantee comes from the instructions the signer
  builds. Use a permission account with an expiry and action budget if you need
  on-chain limits.
- **Stop funds.** `PlaceStopLoss` requires its funder to sign, so the agent
  funds stops from its own SOL float. Revoking and closing directly is the
  user's escape hatch.
- **Current runtime scope.** The engines and adapter handle both sides, but
  `phoenix_signer.py` currently implements the long, SOL exit path (asset 0).
  Short and multi-asset signer support is open; see `docs/PHOENIX_STATUS.md`.
