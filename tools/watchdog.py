#!/usr/bin/env python3
"""Signer-service watchdog: fee float, delegation budget, leg tracking.

Polls the TS signer service (`GET /health` unauthenticated, `GET /status`
with the bearer token) and exits non-zero with an ALERT summary when anything
needs an operator. Cron mails that output (MAILTO in tools/crontab.example);
an optional webhook POST carries the same JSON for chat/phone paging.

Env:
  SIGNER_API_URL    service base URL (default http://127.0.0.1:8787)
  SIGNER_API_TOKEN  bearer token (falls back to SESSION_API_TOKEN, the name
                    the service itself uses, so one export covers both)
  WATCHDOG_WEBHOOK_URL  optional webhook for the JSON report

Exit codes: 0 = all checks pass, 1 = at least one ALERT, 2 = usage/config or
self-test failure, or the service is unreachable (also an alert condition,
reported on stdout for the cron mail).
"""

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request

ASSET_IDS = {"SOL": 0, "BTC": 1, "ETH": 2}
CHAIN_FAILURE_MARKS = ("chain rejected", "no fill at any rung", "alert raised")


def get(url, token=None, timeout=15):
    req = urllib.request.Request(url, method="GET")
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as res:
            return res.status, json.loads(res.read().decode("utf8") or "{}")
    except urllib.error.HTTPError as e:
        try:
            body = e.read().decode("utf8")
        except Exception:
            body = ""
        return e.code, {"_http_error": body[:200]}
    except Exception as e:  # unreachable, timeout, bad JSON
        return -1, {"_fetch_error": str(e)[:200]}


def check_health(health, min_balance, expect_network, alerts, info):
    if not isinstance(health, dict) or not health.get("ok"):
        alerts.append(f"service unhealthy or unreachable: {json.dumps(health)[:160]}")
        return
    bal = health.get("sessionLamports")
    try:
        lamports = None if bal is None else int(bal)
    except (TypeError, ValueError):
        lamports = None
    if lamports is None:
        alerts.append("session balance unknown")
    elif lamports < min_balance:
        alerts.append(f"session fee float low: {lamports} lamports < {min_balance}")
    else:
        info.append(f"session balance {lamports} lamports")
    if expect_network:
        got = "fork" if health.get("fork") else "mainnet-beta"
        if got != expect_network:
            alerts.append(f"network mismatch: service on {got}, expected {expect_network}")


def check_permission(status, min_actions, horizon_hours, alerts, info):
    perm = status.get("permission")
    if not isinstance(perm, dict):
        alerts.append("delegation not usable: no permission record")
        return
    try:
        left = int(perm.get("actionsLeft", "0"))
    except (TypeError, ValueError):
        left = 0
    if left < min_actions:
        alerts.append(f"delegation budget low: {left} actions left < {min_actions} (re-delegate soon)")
    else:
        info.append(f"delegation actions left {left}")
    try:
        expires_at = int(perm.get("expiresAt", "0"))
    except (TypeError, ValueError):
        expires_at = 0
    if expires_at:
        hours_left = (expires_at - time.time()) / 3600
        if hours_left < horizon_hours:
            alerts.append(f"delegation expires in {hours_left:.1f}h < {horizon_hours}h (re-delegate soon)")
    else:
        alerts.append("delegation expiry unreadable")


def check_legs(status, alerts, info):
    """Tracked stops/TPs must match what is actually on chain, and nothing
    on chain may run untracked (manual placement, or memory lost on restart)."""
    live = status.get("liveStops") or {}
    tps = status.get("tpLive") or {}
    legs = status.get("onchainLegs") or []
    if not isinstance(legs, list):
        alerts.append("onchainLegs unreadable")
        return
    stops = [l for l in legs if isinstance(l, dict) and l.get("kind") == "stop"]
    takes = [l for l in legs if isinstance(l, dict) and l.get("kind") == "take-profit"]

    def tracked_match(tracked, kind_legs, kind):
        for sym, trig in tracked.items():
            asset = ASSET_IDS.get(str(sym).upper())
            if asset is None:
                alerts.append(f"tracked {kind} on unknown market {sym}")
                continue
            mates = [l for l in kind_legs if l.get("assetId") == asset]
            if not mates:
                alerts.append(f"tracked {kind} {sym} has no on-chain leg (filled? service restarted?)")
                continue
            try:
                want = int(trig)
            except (TypeError, ValueError):
                alerts.append(f"tracked {kind} {sym} trigger unreadable: {trig}")
                continue
            # Tracked triggers are ticks (micro-USD); on-chain display is USD.
            if not any(abs(float(l.get("triggerUsd", 0)) * 1e6 - want) / max(want, 1) < 0.01 for l in mates):
                got = sorted(float(l.get("triggerUsd", 0)) for l in mates)
                alerts.append(f"tracked {kind} {sym} stale: want {want}, on-chain {got}")

    def untracked(tracked, kind_legs, kind):
        have = {ASSET_IDS.get(str(s).upper()) for s in tracked} - {None}
        for l in kind_legs:
            if l.get("assetId") not in have:
                alerts.append(
                    f"untracked on-chain {kind}: index {l.get('index')} "
                    f"asset {l.get('assetId')} {l.get('triggerUsd')}"
                )

    if isinstance(live, dict):
        tracked_match(live, stops, "stop")
        untracked(live, stops, "stop")
    if isinstance(tps, dict):
        tracked_match(tps, takes, "take-profit")
        untracked(tps, takes, "take-profit")
    info.append(f"legs: {len(stops)} stop(s), {len(takes)} take-profit(s)")


def check_service_log(status, alerts):
    for rec in status.get("alerts") or []:
        if isinstance(rec, dict):
            alerts.append(f"service alert: {rec.get('msg')} {json.dumps(rec.get('ctx', {}))[:160]}")
        else:
            alerts.append(f"service alert: {rec}")
    for rec in (status.get("recent") or [])[-10:]:
        if isinstance(rec, dict) and not rec.get("allowed"):
            reason = str(rec.get("reason", ""))
            if any(m in reason for m in CHAIN_FAILURE_MARKS):
                alerts.append(f"recent chain failure: {reason[:160]}")


def build_report(base_url, token, args):
    alerts, info = [], []
    code, health = get(f"{base_url}/health", timeout=args.timeout)
    if code != 200:
        alerts.append(f"/health unreachable (HTTP {code}): {json.dumps(health)[:160]}")
        return {"ok": False, "alerts": alerts, "info": info}
    check_health(health, args.min_balance, args.expect_network, alerts, info)
    code, status = get(f"{base_url}/status", token=token, timeout=args.timeout)
    if code == 401:
        alerts.append("/status unauthorized: token mismatch (rotate SIGNER_API_TOKEN?)")
        return {"ok": False, "alerts": alerts, "info": info}
    if code != 200 or not isinstance(status, dict) or not status.get("ok", True):
        alerts.append(f"/status unreadable (HTTP {code}): {json.dumps(status)[:160]}")
        return {"ok": False, "alerts": alerts, "info": info}
    check_permission(status, args.min_actions, args.expiry_horizon_hours, alerts, info)
    check_legs(status, alerts, info)
    check_service_log(status, alerts)
    return {"ok": not alerts, "alerts": alerts, "info": info}


def post_webhook(url, report, timeout=15):
    body = json.dumps({
        "ok": report["ok"],
        "alerts": report["alerts"],
        "info": report.get("info", []),
        "source": "phoenixfire-watchdog",
        "ts": int(time.time()),
    }).encode()
    req = urllib.request.Request(url, data=body, method="POST",
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as res:
        if res.status >= 300:
            raise RuntimeError(f"webhook HTTP {res.status}")


def self_test():
    """Offline checks of the pure evaluation functions (no network)."""
    failures = []

    def expect(name, cond):
        if not cond:
            failures.append(name)

    # Healthy payload: no alerts.
    ok_status = {
        "ok": True,
        "permission": {"bits": "8196", "expiresAt": str(int(time.time()) + 30 * 86400), "actionsLeft": "500"},
        "liveStops": {"SOL": "59500000"},
        "tpLive": {"SOL": "65000000"},
        "onchainLegs": [
            {"index": 1, "assetId": 0, "kind": "stop", "side": "long", "direction": "less", "triggerUsd": 59.5},
            {"index": 2, "assetId": 0, "kind": "take-profit", "side": "long", "direction": "greater", "triggerUsd": 65.0},
        ],
        "recent": [{"allowed": True, "reason": "ok", "ts": 1}],
        "alerts": [],
    }
    a, i = [], []
    check_permission(ok_status, 25, 48, a, i)
    check_legs(ok_status, a, i)
    check_service_log(ok_status, a)
    expect("healthy payload raises nothing", a == [])

    # Low budget + expiring permission.
    a, i = [], []
    check_permission({"permission": {"bits": "8196", "expiresAt": str(int(time.time()) + 3600), "actionsLeft": "3"}},
                     25, 48, a, i)
    expect("low actions alert", any("budget low" in x for x in a))
    expect("expiry alert", any("expires in" in x for x in a))

    # Tracked stop with no on-chain leg; untracked on-chain leg; stale trigger.
    a, i = [], []
    check_legs({"liveStops": {"SOL": "59500000", "ETH": "1400000000"}, "tpLive": {},
                "onchainLegs": [{"index": 1, "assetId": 1, "kind": "stop", "side": "long",
                                 "direction": "less", "triggerUsd": 1300.0}]}, a, i)
    expect("missing tracked stop alert", any("no on-chain leg" in x for x in a))
    expect("untracked leg alert", any("untracked on-chain stop" in x for x in a))

    a, i = [], []
    check_legs({"liveStops": {"SOL": "59500000"}, "tpLive": {},
                "onchainLegs": [{"index": 1, "assetId": 0, "kind": "stop", "side": "long",
                                 "direction": "less", "triggerUsd": 50.0}]}, a, i)
    expect("stale trigger alert", any("stale" in x for x in a))

    # Chain failures in recent log; benign policy denies stay quiet.
    a = []
    check_service_log({"recent": [
        {"allowed": False, "reason": "long stop must sit below the mark", "ts": 1},
        {"allowed": False, "reason": "chain rejected: Simulation failed", "ts": 2},
    ], "alerts": [{"kind": "alert", "msg": "exit not filled", "ctx": {}, "ts": 3}]}, a)
    expect("chain failure alert", any("recent chain failure" in x for x in a))
    expect("service alert surfaced", any("service alert" in x for x in a))
    expect("policy deny stays quiet", not any("below the mark" in x for x in a))

    # Health: low balance, network mismatch, unknown balance.
    a, i = [], []
    check_health({"ok": True, "sessionLamports": "1000", "fork": False}, 50_000_000, "mainnet-beta", a, i)
    expect("low balance alert", any("fee float low" in x for x in a))
    a, i = [], []
    check_health({"ok": True, "sessionLamports": "999999999", "fork": True}, 50_000_000, "mainnet-beta", a, i)
    expect("network mismatch alert", any("network mismatch" in x for x in a))
    a, i = [], []
    check_health({"ok": True, "sessionLamports": None, "fork": False}, 50_000_000, None, a, i)
    expect("unknown balance alert", any("unknown" in x for x in a))

    if failures:
        print("SELF-TEST FAILURES:")
        for f in failures:
            print(f"  - {f}")
        return 1
    print(f"watchdog self-test: {9} checks passed")
    return 0


def main():
    ap = argparse.ArgumentParser(description="Signer-service watchdog")
    ap.add_argument("--url", default=os.environ.get("SIGNER_API_URL", "http://127.0.0.1:8787"))
    ap.add_argument("--token", default=os.environ.get("SIGNER_API_TOKEN",
                                                      os.environ.get("SESSION_API_TOKEN", "")))
    ap.add_argument("--min-balance", type=int, default=50_000_000,
                    help="session fee-float floor in lamports (service warns below this)")
    ap.add_argument("--min-actions", type=int, default=25,
                    help="delegation budget floor before re-delegate alert")
    ap.add_argument("--expiry-horizon-hours", type=float, default=48,
                    help="alert when delegation expires within this horizon")
    ap.add_argument("--expect-network", default=None, choices=["mainnet-beta", "fork"],
                    help="alert when the service reports the other network")
    ap.add_argument("--timeout", type=float, default=15)
    ap.add_argument("--webhook", default=os.environ.get("WATCHDOG_WEBHOOK_URL", ""),
                    help="optional webhook URL for the JSON report")
    ap.add_argument("--json", action="store_true", help="print the report as JSON")
    ap.add_argument("--self-test", action="store_true", help="offline unit checks, no network")
    args = ap.parse_args()

    if args.self_test:
        return self_test()
    if not args.token:
        print("usage: SIGNER_API_TOKEN (or SESSION_API_TOKEN) must be set", file=sys.stderr)
        return 2

    base_url = args.url.rstrip("/")
    report = build_report(base_url, args.token, args)
    if args.json:
        print(json.dumps(report, indent=1))
    else:
        print("OK: signer service healthy" + (f" ({'; '.join(report['info'])})" if report["info"] else "")
              if report["ok"] else "ALERT: signer service needs an operator")
        for line in report["alerts"]:
            print(f"  - {line}")
    if args.webhook:
        try:
            post_webhook(args.webhook, report, timeout=args.timeout)
        except Exception as e:
            print(f"webhook delivery failed: {e}", file=sys.stderr)
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
