import sys, json, base64
sys.path.insert(0,'analysis'); sys.path.insert(0,'/workspace/project/tests')
from rpc import call, acct
PERP="H4ND9aYttUVLFmNypZqLjZ52FYiGvdEB45GmwNoKEjTj"
v=acct(PERP); d=bytearray(v["data"])
print("perms before:", list(d[8:15]))
d[11]=0   # allow_increase_position = false
r=call("surfnet_setAccount",[PERP,{"lamports":v["len"] and 1141440,"data":bytes(d).hex(),
   "owner":"PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu","executable":False,"rentEpoch":0}])
print("set:", "ok" if "error" not in r else r["error"])
print("perms after:", list(acct(PERP)["data"][8:15]))
