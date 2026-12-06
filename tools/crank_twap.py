"""Flicker TWAP crank: advance a TWAP schedule with ExecuteTWAPOrder.

Ownership decision (locked): Flicker's `ExecuteTWAPOrder` carries **no signer**
in its account list (twap global state, Phoenix program, Hawkeye program, log
authority, TWAP account, Flicker program, then transfer/order accounts). It is
permissionless: anyone can crank any TWAP account. No keeper has been documented
in the Rise sources, so production runs its own scheduler. This script is that
scheduler: poll a TWAP account and submit `ExecuteTWAPOrder` until the schedule
completes. Placement (`PlaceTWAPOrder`) and cancel (`CancelTWAPOrder`) remain
authority-signed by the trader; Flight does not wrap Flicker, so no builder fee
applies to TWAP slices.

The transfer/order account lists come from the original `PlaceTWAPOrder`
construction for the same TWAP account; pass them as JSON files:

  python3 tools/crank_twap.py --twap-account <TWAP> \
      --transfer-accounts transfer.json --order-accounts orders.json [--once]

Each JSON file is a list of {"pubkey","is_signer","is_writable"} account metas
as emitted by `phoenix_ix_builder` (the same shape `to_ix` consumes).
`--once` submits a single crank; without it the script polls every
`--interval` seconds until the TWAP account closes or `--max-cranks` is hit.

Fork example (read-only check that the instruction builds and simulates):

  python3 tools/crank_twap.py --twap-account <TWAP> \
      --transfer-accounts transfer.json --order-accounts orders.json --once --dry-run
"""

import argparse
import base64
import json
import pathlib
import subprocess
import sys
import time

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "tests"))
import phoenix_fork as h  # noqa: E402


def load_metas(path):
    return json.loads(pathlib.Path(path).read_text())


def build_execute(twap_account, transfer, orders):
    return h.build("execute_twap_order", {
        "twap_account": twap_account,
        "transfer_accounts": transfer,
        "order_accounts": orders,
    })[0]


def main():
    ap = argparse.ArgumentParser(description="Flicker TWAP crank scheduler")
    ap.add_argument("--twap-account", required=True)
    ap.add_argument("--transfer-accounts", required=True,
                    help="JSON list of transfer account metas")
    ap.add_argument("--order-accounts", required=True,
                    help="JSON list of order account metas")
    ap.add_argument("--keypair", default="phoenix_crank",
                    help="fee payer key name in keys/ (crank needs no authority)")
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--interval", type=float, default=15.0)
    ap.add_argument("--max-cranks", type=int, default=1_000_000)
    ap.add_argument("--dry-run", action="store_true",
                    help="build the instruction without submitting")
    args = ap.parse_args()

    transfer = load_metas(args.transfer_accounts)
    orders = load_metas(args.order_accounts)
    payer = h.keypair(args.keypair)
    h.ensure_funded(payer)

    for n in range(args.max_cranks):
        ix = h.to_ix(build_execute(args.twap_account, transfer, orders))
        if args.dry_run:
            print(json.dumps({"twap_account": args.twap_account,
                              "accounts": len(ix.accounts),
                              "data": base64.b64encode(bytes(ix.data)).decode()},
                             indent=1))
            return 0
        if h.account(args.twap_account) is None:
            print(f"[{n}] twap account closed; schedule complete")
            return 0
        res = h.send([ix], [payer], f"CrankTWAP#{n}")
        err = res.get("error") or res.get("err")
        print(f"[{n}] {'FAILED: ' + str(err)[:160] if err else 'ok ' + res.get('sig','')}")
        if err:
            return 1
        if args.once:
            return 0
        time.sleep(args.interval)
    print(f"hit --max-cranks={args.max_cranks}")
    return 1


if __name__ == "__main__":
    sys.exit(main())
