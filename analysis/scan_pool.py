import sys; sys.path.insert(0,'analysis')
from rpc import acct, call
from solders.pubkey import Pubkey
v = acct("5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq")
d = v["data"]
print("Pool len", len(d), "disc", d[:8].hex())
hits=[]
for off in range(0, len(d)-32):
    w = d[off:off+32]
    if len(set(w)) < 8: continue
    try: pk = Pubkey.from_bytes(w)
    except Exception: continue
    a = acct(str(pk))
    if a:
        hits.append((off,str(pk),a["owner"][:10],a["len"]))
for h in hits: print(f"  off={h[0]:<5} {h[1]}  owner={h[2]} len={h[3]}")
print("hits:", len(hits))
