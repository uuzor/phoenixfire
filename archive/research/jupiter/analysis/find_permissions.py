import sys, json, collections; sys.path.insert(0,'analysis')
from rpc import call, acct
res = call("getProgramAccounts", ["PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu",
                                  {"encoding": "base64"}])
if "error" in res:
    print("gPA error:", json.dumps(res["error"])[:200]); raise SystemExit
accts = res["result"]
print("total accounts owned by program:", len(accts))
sizes = collections.Counter(a["account"]["space"] for a in accts)
print("size histogram (len: count):", dict(sorted(sizes.items())))
# Permissions-like: 8 disc + 32 authority + 4 vec len + 32n  => 44 + 32n
for a in accts:
    sp = a["account"]["space"]
    if sp >= 44 and (sp - 44) % 32 == 0 and sp <= 44 + 32 * 20:
        print(f"  candidate Permissions pubkey={a['pubkey']} len={sp} nkeys={(sp-44)//32}")
