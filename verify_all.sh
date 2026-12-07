#!/usr/bin/env bash
# Run the Phoenix suites and print a summary.
#
# The Rust unit suites and the watchdog test are offline. The integration suites
# need a Surfpool mainnet fork on 127.0.0.1:8899 (see docs/PHOENIX_FORK_RESULTS.md);
# they are skipped automatically when the RPC is not reachable.
set -u
cd "$(dirname "$0")"
[ -f .env ] && . ./.env
FORK_RPC="${PHOENIX_FORK_RPC:-http://127.0.0.1:8899}"
pass=0
fail=0

run() {
  name="$1"
  shift
  if out=$("$@" 2>&1); then
    last=$(echo "$out" | grep -E "passed|test result" | tail -1)
    printf "  %-26s OK   %s\n" "$name" "$last"
    pass=$((pass + 1))
  else
    printf "  %-26s FAIL\n" "$name"
    echo "$out" | tail -15
    fail=$((fail + 1))
  fi
}

echo "== backend (TypeScript port of the engines + adapter) =="
if (cd backend && npm test >/tmp/bt.log 2>&1); then
  if grep -q "fail 0" /tmp/bt.log; then
    printf "  %-26s OK   %s\n" "backend/test" "$(grep -E "pass [0-9]+" /tmp/bt.log | tail -1)"
    pass=$((pass + 1))
  else
    printf "  %-26s FAIL\n" "backend/test"
    tail -10 /tmp/bt.log
    fail=$((fail + 1))
  fi
else
  printf "  %-26s FAIL\n" "backend/test"
  tail -15 /tmp/bt.log
  fail=$((fail + 1))
fi

if cargo build -q -p phoenix_ix_builder 2>/tmp/cb.log; then
  printf "  %-26s OK\n" "phoenix_ix_builder"
  pass=$((pass + 1))
else
  printf "  %-26s FAIL\n" "phoenix_ix_builder"
  tail -10 /tmp/cb.log
  fail=$((fail + 1))
fi

echo
echo "== offline python =="
run "builder offline"  python3 tests/builder_offline.py
run "watchdog"         python3 tests/watchdog_test.py

if curl -sf -X POST "$FORK_RPC" -H 'Content-Type: application/json' \
     -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' >/dev/null 2>&1; then
  echo
  echo "== phoenix fork suites ($FORK_RPC) =="
  run "adversarial signer" python3 tests/adversarial_phoenix.py
  run "policy extras"      python3 tests/policy_extras.py
  run "delegation limits"  python3 tests/delegation_limits.py
  run "exit escalation"    python3 tests/exit_escalation.py
  run "fill reconcile"     python3 tests/fill_reconcile.py
  run "class A ownership"  python3 tests/phoenix_fork.py execproof_owner
  run "class A fill (ETH)"   python3 tests/phoenix_fork.py execproof_fill
else
  echo
  echo "== phoenix fork suites ($FORK_RPC) =="
  echo "  SKIPPED - no Surfpool fork at $FORK_RPC"
fi

echo
echo "suites passed: $pass   failed: $fail"
[ "$fail" -eq 0 ]
