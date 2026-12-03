import sys; sys.path.insert(0,'analysis')
from rpc import call, acct
PERP="H4ND9aYttUVLFmNypZqLjZ52FYiGvdEB45GmwNoKEjTj"
r=call("surfnet_resetAccount",[PERP])
print("resetAccount:", "ok" if "error" not in r else r["error"])
v=acct(PERP)
print("disc:", v["data"][:8].hex(), "perms:", list(v["data"][8:15]), "len:", len(v["data"]))
