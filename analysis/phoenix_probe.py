"""Who executes Phoenix conditional orders? Read-only scan of the live program.

Decodes the 8-byte instruction discriminators from recent Phoenix transactions
and groups them by fee payer. A permissionless crank shows many distinct payers;
a backend crank shows one or a handful.
"""
import json, os, sys, time, urllib.error, urllib.request
sys.path.insert(0, "/workspace/refs")

PHX = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih"
RPC = os.environ.get("HELIUS_RPC_URL", "https://api.mainnet-beta.solana.com")
B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def b58d(s):
    n = 0
    for c in s:
        n = n * 58 + B58.index(c)
    pad = len(s) - len(s.lstrip("1"))
    body = n.to_bytes((n.bit_length() + 7) // 8, "big") if n else b""
    return b"\x00" * pad + body


def call(method, params, timeout=90, retries=5):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    for a in range(retries):
        try:
            req = urllib.request.Request(RPC, data=body, headers={"Content-Type": "application/json"})
            return json.loads(urllib.request.urlopen(req, timeout=timeout).read())
        except urllib.error.HTTPError as e:
            if e.code == 429 or e.code >= 500:
                time.sleep(2 * (a + 1)); continue
            raise
        except Exception:
            if a == retries - 1:
                raise
            time.sleep(2 * (a + 1))


def disc_map():
    d = json.load(open("/workspace/rise-public/instructions.json"))
    return {v[:16].lower(): k for k, v in d.items()}


UNK = {}


def main(n=120):
    dm = disc_map()
    r = call("getSignaturesForAddress", [PHX, {"limit": 1000, "commitment": "confirmed"}])
    sigs = [s["signature"] for s in r["result"]]
    print(f"recent program txs: {len(sigs)}")
    step = max(1, len(sigs) // n)
    sample = sigs[::step][:n]
    rows = []
    for i, sig in enumerate(sample):
        t = call("getTransaction", [sig, {"encoding": "json", "maxSupportedTransactionVersion": 0,
                                          "commitment": "confirmed"}])
        res = t.get("result")
        if not res:
            continue
        msg, meta = res["transaction"]["message"], res["meta"]
        keys = msg["accountKeys"]
        keys = [k["pubkey"] if isinstance(k, dict) else k for k in keys]
        la = meta.get("loadedAddresses") or {}
        keys = keys + list(la.get("writable") or []) + list(la.get("readonly") or [])
        names = []
        for ix in msg["instructions"]:
            if "programIdIndex" not in ix:
                continue  # skip parsed/alt forms
            pid = keys[ix["programIdIndex"]]
            if pid != PHX:
                continue
            try:
                d = b58d(ix["data"])[:8].hex()
            except Exception:
                continue
            names.append(dm.get(d, "?" + d))
            if dm.get(d) is None:
                UNK[d] = UNK.get(d, 0) + 1
        if names:
            rows.append({"sig": sig, "fee_payer": keys[0], "err": meta.get("err"), "ixs": names})
        if (i + 1) % 20 == 0:
            print(f"  {i+1}/{len(sample)}")
        time.sleep(0.05)
    json.dump(rows, open("/workspace/logs/phoenix_txs.json", "w"), indent=1)

    from collections import Counter, defaultdict
    print(f"\nresolved {len(rows)} txs")
    print("\ninstruction frequency:")
    for k, c in Counter(n for r in rows for n in r["ixs"]).most_common():
        print(f"  {c:4d}  {k}")
    print("\ndistinct fee payers per instruction:")
    per = defaultdict(set)
    cnt = Counter()
    for r in rows:
        for n in set(r["ixs"]):
            per[n].add(r["fee_payer"]); cnt[n] += 1
    for n, _ in cnt.most_common():
        print(f"  {n:42s} txs={cnt[n]:4d}  distinct_payers={len(per[n])}")
    print("\nunmatched discriminators:", dict(list(UNK.items())[:10]))


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 120)
