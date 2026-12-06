"""Who executes Phoenix conditional orders / stop losses on mainnet?

Full 136-instruction map from the published fixtures. Samples recent program
transactions and reports, per instruction, how many distinct fee payers appear.
"""
import json, os, sys, time, urllib.error, urllib.request
from collections import Counter, defaultdict

PHX = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih"
RPC = os.environ.get("HELIUS_RPC_URL", "https://api.mainnet-beta.solana.com")
B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
TARGET = {"ExecuteStopLoss", "ExecuteConditionalOrders", "PingConditionalOrders",
          "UncrossCrank", "PlaceStopLoss", "CancelStopLoss", "ForceCancelStopLoss",
          "PlaceTwapOrder", "ExecuteTwapOrder", "ConvertedStopLoss"}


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


def main(n=300):
    f = json.load(open("/workspace/rise-public/test-fixtures/sdk-instruction-fixtures.json"))
    dm = {i["discriminatorHex"].lower(): i["instructionName"] for i in f["instructions"]}
    r = call("getSignaturesForAddress", [PHX, {"limit": 1000, "commitment": "confirmed"}])
    sigs = [s["signature"] for s in r["result"]]
    step = max(1, len(sigs) // n)
    sample = sigs[::step][:n]
    print(f"scanning {len(sample)} of {len(sigs)} recent txs")
    rows = []
    for i, sig in enumerate(sample):
        t = call("getTransaction", [sig, {"encoding": "json", "maxSupportedTransactionVersion": 0,
                                          "commitment": "confirmed"}])
        res = t.get("result")
        if not res:
            continue
        msg, meta = res["transaction"]["message"], res["meta"]
        keys = [k["pubkey"] if isinstance(k, dict) else k for k in msg["accountKeys"]]
        la = meta.get("loadedAddresses") or {}
        keys += list(la.get("writable") or []) + list(la.get("readonly") or [])
        names = []
        for ix in msg["instructions"]:
            if "programIdIndex" not in ix or keys[ix["programIdIndex"]] != PHX:
                continue
            try:
                names.append(dm.get(b58d(ix["data"])[:8].hex(), "?"))
            except Exception:
                pass
        if names:
            rows.append({"sig": sig, "payer": keys[0], "err": meta.get("err"), "ixs": names})
        if (i + 1) % 50 == 0:
            print(f"  {i+1}/{len(sample)}  resolved={len(rows)}")
        time.sleep(0.03)
    json.dump(rows, open("/workspace/logs/phoenix_exec.json", "w"), indent=1)
    per, cnt = defaultdict(set), Counter()
    for r_ in rows:
        for nm in set(r_["ixs"]):
            per[nm].add(r_["payer"]); cnt[nm] += 1
    print(f"\nresolved {len(rows)} txs with a Phoenix instruction")
    print(f"{'instruction':38s} {'txs':>5s} {'payers':>7s}")
    for nm, c in cnt.most_common():
        print(f"  {nm:36s} {c:5d} {len(per[nm]):7d}")
    hits = [r_ for r_ in rows if TARGET & set(r_["ixs"])]
    print(f"\ntargeted hits (stop/twap/crank/exec): {len(hits)}")
    for h in hits[:12]:
        print(f"  {h['sig'][:16]}.. payer={h['payer'][:12]}.. err={bool(h['err'])} {h['ixs']}")


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 300)
