import sys; sys.path.insert(0,'analysis')
from rpc import acct, call
from solders.pubkey import Pubkey
a = acct("H4ND9aYttUVLFmNypZqLjZ52FYiGvdEB45GmwNoKEjTj")
d = a["data"]
print("len", len(d))
print("disc", d[:8].hex())
for off in range(0, len(d)-32, 1):
    try:
        pk = Pubkey.from_bytes(d[off:off+32])
    except Exception:
        continue
    if len(set(d[off:off+32])) < 6:   # skip zero-ish blobs
        continue
    v = acct(str(pk))
    if v and v["owner"].startswith("PERPH"):
        print(f"  off={off:<4} {pk}  len={v['len']}")
