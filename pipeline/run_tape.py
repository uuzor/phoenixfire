#!/usr/bin/env python3
"""Run a price tape end to end: Rust engine -> policy -> signer -> tx.

    python3 pipeline/run_tape.py --side long --entry 100 --trail 500 --confirm 3 \
        --tape pipeline/tapes/rise_retrace_wick.csv --submit

The tape is CSV on stdin to the engine (now_ts,publish_ts,price_usd,conf_bps).
Everything the agent attempts is logged to --log as JSONL, with the layer that
allowed or blocked it.
"""
from __future__ import annotations

import argparse
import json
import pathlib
import subprocess
import sys

HERE = pathlib.Path(__file__).parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))

from pipeline import StrategyPipeline  # noqa: E402

from solders.keypair import Keypair  # noqa: E402
from solders.pubkey import Pubkey  # noqa: E402

BIN = ROOT / "target" / "debug" / "tape_runner"


def run_engine(args, tape_path: str) -> list[dict]:
    cmd = [str(BIN), args.side, str(args.entry), str(args.trail),
           str(args.confirm), str(args.max_age), str(args.max_conf)]
    proc = subprocess.run(cmd, stdin=open(tape_path), capture_output=True, text=True)
    if proc.returncode != 0:
        print(proc.stderr, file=sys.stderr)
        raise SystemExit(f"tape_runner failed ({proc.returncode})")
    return [json.loads(line) for line in proc.stdout.splitlines() if line.strip()]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--side", choices=["long", "short"], default="long")
    ap.add_argument("--entry", type=float, default=100.0)
    ap.add_argument("--trail", type=int, default=500)
    ap.add_argument("--confirm", type=int, default=3)
    ap.add_argument("--max-age", type=int, default=30)
    ap.add_argument("--max-conf", type=int, default=100)
    ap.add_argument("--tape", required=True)
    ap.add_argument("--submit", action="store_true")
    ap.add_argument("--log", default=str(ROOT / "pipeline_run.jsonl"))
    args = ap.parse_args()

    recs = run_engine(args, args.tape)
    print(f"engine produced {len(recs)} ticks "
          f"({sum(len(r['actions']) for r in recs)} actions)")

    user = Keypair()
    pipe = StrategyPipeline(
        user=user,
        owner=user.pubkey(),
        position=Pubkey.new_unique(),
        receiving_ata=Pubkey.new_unique(),
        custody=Pubkey.new_unique(),
        collateral_custody=Pubkey.new_unique(),
        desired_mint=Pubkey.new_unique(),
        fee_account=Pubkey.new_unique(),
        fee_mint=Pubkey.new_unique(),
        side=args.side,
        submit=args.submit,
        log_path=args.log,
    )
    # seed the rule-7 floor with the engine's opening trigger
    if recs:
        pipe.signer.commit_trigger(str(pipe.position), recs[0]["trigger"], args.side)

    for rec in recs:
        pipe.on_tick(rec)

    blocked = sum(1 for r in pipe.records if r.get("err") and r["err"] != "dry-run")
    sent = sum(1 for r in pipe.records if r["submitted"])
    print(f"attempts={len(pipe.records)} submitted={sent} blocked={blocked} "
          f"log={args.log}")
    for r in pipe.records:
        if r["err"] and r["err"] != "dry-run":
            print(f"  tick {r['tick']:>2} {r['action']:<16} {r['err']}"
                  + (f" | {r['signer']}" if r.get("signer") not in (None, "ok", "n/a") else ""))
    return 0


if __name__ == "__main__":
    sys.exit(main())
