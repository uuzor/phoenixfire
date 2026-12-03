import sys; sys.path.insert(0,'analysis')
from rpc import acct
for name, a in [("Perpetuals", "H4ND9aYttUVLFmNypZqLjZ52FYiGvdEB45GmwNoKEjTj"),
                ("Pool", "5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq"),
                ("CustodySOL", "7xS2gz2bTp3fwCC7knJvUWTEU9Tycczu6VhJYKgi1wdz")]:
    v = acct(a)
    if not v:
        print(name, "MISSING"); continue
    print(f"{name:12s} owner={v['owner'][:10]} len={v['len']}")
    print("   head:", v["data"][:48].hex())
