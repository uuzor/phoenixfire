import sys; sys.path.insert(0,'analysis')
from rpc import call, acct
PERP="H4ND9aYttUVLFmNypZqLjZ52FYiGvdEB45GmwNoKEjTj"
v=acct(PERP); d=bytearray(v["data"]); d[0:8]=b"\xde\xad\xbe\xef\xde\xad\xbe\xef"
r=call("surfnet_setAccount",[PERP,{"lamports":1141440,"data":bytes(d).hex(),
   "owner":"PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu","executable":False,"rentEpoch":0}])
print("set:", "ok" if "error" not in r else r["error"])
print("disc now:", acct(PERP)["data"][:8].hex())
