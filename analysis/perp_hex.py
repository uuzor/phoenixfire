import sys; sys.path.insert(0,'analysis')
from rpc import acct
from solders.pubkey import Pubkey
v=acct("H4ND9aYttUVLFmNypZqLjZ52FYiGvdEB45GmwNoKEjTj")
d=v["data"]
print("len",len(d))
for i in range(0,len(d),32):
    chunk=d[i:i+32]
    print(f"{i:3d}: {chunk.hex()}")
    if len(chunk)==32:
        try: print(f"      as pubkey: {Pubkey.from_bytes(chunk)}")
        except Exception: pass
