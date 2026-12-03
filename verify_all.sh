#!/usr/bin/env bash
# Runs every suite and prints a summary. No network, no keys, no funds.
set -u
pass=0; fail=0; line=""

run() {
  name="$1"; shift
  if out=$("$@" 2>&1); then
    last=$(echo "$out" | grep -E "passed|test result" | tail -1)
    printf "  %-26s OK   %s\n" "$name" "$last"; pass=$((pass+1))
  else
    printf "  %-26s FAIL\n" "$name"; echo "$out" | tail -15; fail=$((fail+1))
  fi
}

echo "== hardening suites =="
run "idl"            python3 idl/test_idl.py
run "turnkey policies" python3 turnkey/test_policies.py
run "signer service"  python3 signer/test_signer.py
run "signer rule 11"  python3 signer/test_rule11.py
run "wallet policy"   python3 arch_b/test_policy.py
run "turnkey validate" python3 turnkey/apply.py
run "pipeline e2e"   python3 pipeline/test_pipeline.py

echo
echo "== cargo =="
for crate in jup_trail strategy_engine phoenix_adapter; do
  if cargo test -p "$crate" --release -q >/tmp/ct.log 2>&1; then
    printf "  %-26s OK   %s\n" "$crate" "$(grep -c 'test result: ok' /tmp/ct.log) test binaries ok"
    pass=$((pass+1))
  else
    printf "  %-26s FAIL\n" "$crate"; tail -10 /tmp/ct.log; fail=$((fail+1))
  fi
done

echo
echo "suites passed: $pass   failed: $fail"
[ "$fail" -eq 0 ]
