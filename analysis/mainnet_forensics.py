"""Mainnet forensics: has any Jupiter Perps position ever been owned by a program?

Read-only. No keys, no funds. Answers the one question that decides Architecture A:
does Jupiter's keeper ever fill a request whose `owner` is not a user wallet?

Method
  1. getProgramAccounts on Jupiter Perps, memcmp on the Position discriminator,
     dataSlice = the 32-byte owner field at offset 8.
  2. Dedupe owners, split by ed25519 curve membership. Every PDA is off-curve, so
     an off-curve owner is the only way a program can own a position.
  3. Fetch the off-curve owners' accounts and read their owning program.
  4. Control: sample on-curve owners too, to catch a program that created a
     keypair rather than a PDA.
"""
import base64, hashlib, json, os, sys, time, urllib.error, urllib.request
sys.path.insert(0, "/workspace/refs")

RPC = os.environ.get("MAINNET_RPC", "https://api.mainnet-beta.solana.com")
JUP = "PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu"
SYSTEM = "11111111111111111111111111111111"
CACHE = "/workspace/logs/position_owners.json"
OWNER_CACHE = "/workspace/logs/owner_accounts.json"


def call(method, params, timeout=300, retries=4):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    for attempt in range(retries):
        try:
            req = urllib.request.Request(RPC, data=body, headers={"Content-Type": "application/json"})
            r = json.loads(urllib.request.urlopen(req, timeout=timeout).read())
            if "error" in r and r["error"].get("code") == 429:
                time.sleep(2 ** attempt); continue
            return r
        except urllib.error.HTTPError as e:
            if e.code == 429 or e.code >= 500:
                time.sleep(2 ** attempt * 2); continue
            raise
        except Exception:  # noqa: BLE001
            if attempt == retries - 1:
                raise
            time.sleep(2 ** attempt)
    return {}


def fetch_owners():
    if os.path.exists(CACHE):
        return json.load(open(CACHE))
    disc = hashlib.sha256(b"account:Position").digest()[:8]
    filt = [{"memcmp": {"offset": 0, "bytes": base64.b64encode(disc).decode(), "encoding": "base64"}}]
    r = call("getProgramAccounts", [JUP, {"encoding": "base64", "filters": filt,
                                         "dataSlice": {"offset": 8, "length": 32},
                                         "commitment": "confirmed"}])
    if "error" in r:
        print("getProgramAccounts error:", json.dumps(r["error"])[:300]); sys.exit(1)
    owners = []
    for a in r["result"]:
        raw = base64.b64decode(a["account"]["data"][0])
        if len(raw) == 32:
            owners.append(str(__import__("solders.pubkey", fromlist=["Pubkey"]).Pubkey.from_bytes(raw)))
    json.dump(owners, open(CACHE, "w"))
    return owners


def main():
    from solders.pubkey import Pubkey
    owners = fetch_owners()
    uniq = sorted(set(owners))
    print(f"positions: {len(owners)}   unique owners: {len(uniq)}")
    on, off = [], []
    for o in uniq:
        (on if Pubkey.from_string(o).is_on_curve() else off).append(o)
    print(f"on-curve owners (possible wallets): {len(on)}")
    print(f"off-curve owners (PDA-only):        {len(off)}")
    json.dump({"off_curve": off, "on_curve_sample": on[:200]}, open(OWNER_CACHE, "w"))
    print("off-curve sample:", off[:5])


if __name__ == "__main__" and len(sys.argv) == 1:
    main()


def classify(addrs, batch=100):
    """Return {addr: (owning_program, lamports, exists)} for a list of addresses."""
    out = {}
    for i in range(0, len(addrs), batch):
        chunk = addrs[i:i + batch]
        r = call("getMultipleAccounts", [chunk, {"encoding": "base64", "commitment": "confirmed"}])
        if "error" in r:
            print("getMultipleAccounts error:", json.dumps(r["error"])[:200]); continue
        for addr, acc in zip(chunk, r["result"]["value"]):
            if acc is None:
                out[addr] = (None, 0, False)
            else:
                out[addr] = (acc["owner"], acc["lamports"], True)
        time.sleep(0.15)
    return out


def main_classify():
    data = json.load(open(OWNER_CACHE))
    off, on = data["off_curve"], data["on_curve_sample"]
    print(f"classifying {len(off)} off-curve owners and {len(on)} on-curve controls")
    res_off = classify(off)
    res_on = classify(on)
    json.dump({"off": res_off, "on": res_on}, open("/workspace/logs/owner_classification.json", "w"))

    from collections import Counter
    print("\n-- off-curve owners (PDA-only) by owning program --")
    for prog, n in Counter(v[0] for v in res_off.values()).most_common():
        label = "NO ACCOUNT" if prog is None else ("SYSTEM" if prog == SYSTEM else prog)
        print(f"  {n:4d}  {label}")
    prog_owned = {k: v for k, v in res_off.items() if v[0] not in (None, SYSTEM)}
    print(f"\noff-curve owners owned by a non-system program: {len(prog_owned)}")
    for k, v in list(prog_owned.items())[:10]:
        print(f"  {k}  program={v[0]}  lamports={v[1]}")

    print("\n-- on-curve control by owning program --")
    for prog, n in Counter(v[0] for v in res_on.values()).most_common():
        label = "NO ACCOUNT" if prog is None else ("SYSTEM" if prog == SYSTEM else prog)
        print(f"  {n:4d}  {label}")


PAIRS_CACHE = "/workspace/logs/position_pairs.json"


def fetch_pairs():
    """(position_pubkey, owner) for every Position account."""
    if os.path.exists(PAIRS_CACHE):
        return json.load(open(PAIRS_CACHE))
    disc = hashlib.sha256(b"account:Position").digest()[:8]
    filt = [{"memcmp": {"offset": 0, "bytes": base64.b64encode(disc).decode(), "encoding": "base64"}}]
    r = call("getProgramAccounts", [JUP, {"encoding": "base64", "filters": filt,
                                         "dataSlice": {"offset": 8, "length": 32},
                                         "commitment": "confirmed"}])
    from solders.pubkey import Pubkey
    pairs = [[a["pubkey"], str(Pubkey.from_bytes(base64.b64decode(a["account"]["data"][0])))]
             for a in r["result"]]
    json.dump(pairs, open(PAIRS_CACHE, "w"))
    return pairs


def main_positions():
    from solders.pubkey import Pubkey
    from idl_parse import Idl
    idl = Idl("/workspace/refs/jupiter-perps-anchor-idl-parsing/src/idl/jupiter-perpetuals-idl-json.json")
    off = set(json.load(open(OWNER_CACHE))["off_curve"])
    pairs = fetch_pairs()
    print(f"total positions: {len(pairs)}")
    mine = [(p, o) for p, o in pairs if o in off]
    print(f"positions owned by an off-curve (program-only) owner: {len(mine)}")
    owners = {}
    for p, o in mine:
        owners.setdefault(o, []).append(p)
    print(f"distinct off-curve owners with positions: {len(owners)}")

    # decode each of those positions
    decoded = []
    addrs = [p for p, _ in mine]
    for i in range(0, len(addrs), 100):
        chunk = addrs[i:i + 100]
        r = call("getMultipleAccounts", [chunk, {"encoding": "base64", "commitment": "confirmed"}])
        if "error" in r:
            print("err:", json.dumps(r["error"])[:160]); continue
        for addr, acc in zip(chunk, r["result"]["value"]):
            if acc is None:
                continue
            raw = base64.b64decode(acc["data"][0])
            try:
                d = idl.decode_account("Position", raw)
            except Exception as e:  # noqa: BLE001
                decoded.append({"addr": addr, "err": f"{type(e).__name__}: {e}", "len": len(raw)})
                continue
            decoded.append({"addr": addr, "owner": str(d["owner"]), "side": d["side"],
                            "sizeUsd": d["sizeUsd"], "collateralUsd": d["collateralUsd"],
                            "price": d["price"], "openTime": d["openTime"],
                            "updateTime": d["updateTime"], "len": len(raw)})
        time.sleep(0.15)
    json.dump(decoded, open("/workspace/logs/offcurve_positions.json", "w"), indent=1)
    errs = [d for d in decoded if "err" in d]
    ok = [d for d in decoded if "err" not in d]
    print(f"decoded ok: {len(ok)}   decode errors: {len(errs)}")
    if errs:
        print("  first error:", errs[0]["err"], "len:", errs[0]["len"])
    open_pos = [d for d in ok if d["sizeUsd"] > 0]
    print(f"OPEN (sizeUsd>0): {len(open_pos)}   closed: {len(ok)-len(open_pos)}")
    open_pos.sort(key=lambda d: d["updateTime"], reverse=True)
    print("\nmost recent open positions owned by an off-curve address:")
    for d in open_pos[:10]:
        print(f"  {d['addr'][:10]}.. owner={d['owner'][:10]}.. side={d['side']} "
              f"size=${d['sizeUsd']/1e6:,.0f} coll=${d['collateralUsd']/1e6:,.0f} "
              f"upd={d['updateTime']}")


if __name__ == "__main__" and len(sys.argv) > 1 and sys.argv[1] == "positions":
    main_positions()


KEEPER_KEYS = {"DFZcDnmEYNUK1khquZzx5dQYiEyjJ3N5STqaDVLZ88ZU"}


def inspect(addr, limit=12):
    """Print the tx history of one position: who signed, which programs ran."""
    r = call("getSignaturesForAddress", [addr, {"limit": limit, "commitment": "confirmed"}])
    if "error" in r:
        print("  sigs error:", json.dumps(r["error"])[:160]); return
    sigs = [s["signature"] for s in r["result"]]
    print(f"\n=== position {addr}  ({len(sigs)} recent txs) ===")
    for sig in sigs:
        t = call("getTransaction", [sig, {"encoding": "json", "maxSupportedTransactionVersion": 0,
                                          "commitment": "confirmed"}])
        res = t.get("result")
        if not res:
            print(f"  {sig[:12]}.. <not available>"); continue
        msg, meta = res["transaction"]["message"], res["meta"]
        keys = msg["accountKeys"]
        signers = [k["pubkey"] if isinstance(k, dict) else k for k in keys
                   if (k.get("signer") if isinstance(k, dict) else False)]
        logs = meta.get("logMessages") or []
        ixs = [l.split("Instruction: ")[1] for l in logs if "Program log: Instruction: " in l]
        chain = [l.split("Program ")[1].split(" invoke")[0] for l in logs if " invoke [" in l][:4]
        keeper_signed = any(s in KEEPER_KEYS for s in signers)
        print(f"  {sig[:12]}.. bt={res.get('blockTime')} err={meta.get('err')}")
        print(f"     signers={[s[:8]+'..' for s in signers]} keeper_signed={keeper_signed}")
        print(f"     ixs={ixs} chain={[c[:8]+'..' for c in chain]}")
        if res.get("blockTime") and len(sigs) > 0:
            pass
    return sigs


def main_inspect():
    data = json.load(open("/workspace/logs/offcurve_positions.json"))
    open_pos = [d for d in data if "err" not in d and d["sizeUsd"] > 0]
    open_pos.sort(key=lambda d: d["updateTime"], reverse=True)
    for d in open_pos[:2]:
        print(f"\nopen position {d['addr']} owner={d['owner']} size=${d['sizeUsd']/1e6:,.0f} "
              f"side={d['side']} upd={d['updateTime']}")
        inspect(d["addr"])


def tx_summary(sig):
    t = call("getTransaction", [sig, {"encoding": "json", "maxSupportedTransactionVersion": 0,
                                      "commitment": "confirmed"}])
    res = t.get("result")
    if not res:
        return None
    msg, meta = res["transaction"]["message"], res["meta"]
    keys = msg["accountKeys"]
    keys = [k["pubkey"] if isinstance(k, dict) else k for k in keys]
    logs = meta.get("logMessages") or []
    ixs = [l.split("Instruction: ")[1] for l in logs if "Program log: Instruction: " in l]
    invoked = [l.split("Program ")[1].split(" invoke")[0] for l in logs if " invoke [" in l]
    return {"sig": sig, "bt": res.get("blockTime"), "err": meta.get("err"),
            "fee_payer": keys[0], "n_signers": msg["header"]["numRequiredSignatures"],
            "keys": keys, "ixs": ixs, "invoked": invoked, "logs": logs}


def main_signers():
    data = json.load(open("/workspace/logs/offcurve_positions.json"))
    open_pos = sorted([d for d in data if "err" not in d and d["sizeUsd"] > 0],
                      key=lambda d: d["updateTime"], reverse=True)
    for d in open_pos[:2]:
        print(f"\n### {d['addr']} owner={d['owner']}")
        r = call("getSignaturesForAddress", [d["addr"], {"limit": 30, "commitment": "confirmed"}])
        for s in r["result"]:
            t = tx_summary(s["signature"])
            if not t:
                continue
            if not any(x in ("IncreasePosition4", "DecreasePosition4",
                             "IncreasePositionWithInternalSwap", "DecreasePositionWithInternalSwap",
                             "CreateIncreasePositionMarketRequest") for x in t["ixs"]):
                continue
            outer = t["invoked"][0] if t["invoked"] else "?"
            print(f"  {t['sig'][:12]}.. bt={t['bt']} err={'OK' if t['err'] is None else str(t['err'])[:40]}")
            print(f"     fee_payer={t['fee_payer']} n_signers={t['n_signers']} outer={outer}")
            print(f"     ixs={t['ixs']}")
            if "CreateIncreasePositionMarketRequest" in t["ixs"]:
                owner = d["owner"]
                print(f"     owner in keys: {owner in t['keys']}  "
                      f"owner is fee_payer: {t['fee_payer'] == owner}")


SKIP_PROGRAMS = {"ComputeBudget111111111111111111111111111111", "11111111111111111111111111111111"}


def caller_program(t):
    """Depth-aware: the program whose frame is on top when Jupiter is invoked."""
    stack = []
    for line in t.get("logs", []):
        if " invoke [" in line:
            pid = line.split("Program ")[1].split(" invoke")[0]
            if pid == JUP:
                return stack[-1] if stack else None
            stack.append(pid)
        elif line.startswith("Program ") and (" success" in line or " failed" in line):
            pid = line.split("Program ")[1].split(" ")[0]
            if stack and stack[-1] == pid:
                stack.pop()
    return None


def find_create_tx(pos, sigs, budget=4):
    """Walk back from the oldest signatures looking for the create request."""
    for sig in reversed(sigs[-budget:]):
        t = tx_summary(sig)
        if t and "CreateIncreasePositionMarketRequest" in t["ixs"]:
            return t
    return None


def main_census(n_owners=40):
    pairs = json.load(open(PAIRS_CACHE))
    off = set(json.load(open(OWNER_CACHE))["off_curve"])
    by_owner = {}
    for p, o in pairs:
        if o in off:
            by_owner.setdefault(o, []).append(p)
    targets = list(by_owner.items())[:n_owners]
    results = []
    for i, (owner, positions) in enumerate(targets):
        pos = positions[0]
        r = call("getSignaturesForAddress", [pos, {"limit": 100, "commitment": "confirmed"}])
        sigs = [s["signature"] for s in r.get("result", [])]
        t = find_create_tx(pos, sigs) if sigs else None
        prog = caller_program(t) if t else None
        results.append({"owner": owner, "position": pos, "caller": prog,
                        "sig": t["sig"] if t else None, "fee_payer": t["fee_payer"] if t else None})
        print(f"  [{i+1}/{len(targets)}] {owner[:10]}.. -> caller={prog}")
        time.sleep(0.2)
    json.dump(results, open("/workspace/logs/census.json", "w"), indent=1)
    from collections import Counter
    found = [r for r in results if r["caller"]]
    print(f"\nresolved callers: {len(found)}/{len(results)}")
    for prog, n in Counter(r["caller"] for r in found).most_common():
        print(f"  {n:3d}  {prog}")


def main_fills(n=15):
    census = json.load(open("/workspace/logs/census.json"))
    census = [c for c in census if c.get("caller")][:n]
    rows = []
    for c in census:
        r = call("getSignaturesForAddress", [c["position"], {"limit": 50, "commitment": "confirmed"}])
        for s in r.get("result", []):
            t = tx_summary(s["signature"])
            if not t or t["err"] is not None:
                continue
            if not any(x.startswith(("IncreasePosition4", "DecreasePosition4",
                                     "IncreasePositionWithInternalSwap",
                                     "DecreasePositionWithInternalSwap")) for x in t["ixs"]):
                continue
            rows.append({"position": c["position"], "caller": c["caller"],
                         "sig": t["sig"], "bt": t["bt"], "fee_payer": t["fee_payer"],
                         "ixs": t["ixs"]})
            break
        time.sleep(0.2)
    json.dump(rows, open("/workspace/logs/fills.json", "w"), indent=1)
    from collections import Counter
    print(f"successful fills found: {len(rows)}/{len(census)}")
    print("\nkeeper fee payers:")
    for k, n in Counter(r["fee_payer"] for r in rows).most_common():
        print(f"  {n:3d}  {k}")
    print("\nby caller:")
    for k, n in Counter(r["caller"] for r in rows).most_common():
        print(f"  {n:3d}  {k}")
    for r in rows[:6]:
        print(f"\n  {r['sig']}\n    caller={r['caller']} fee_payer={r['fee_payer']} ixs={r['ixs']}")
