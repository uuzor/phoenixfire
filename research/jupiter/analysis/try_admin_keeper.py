import sys, json, base64; sys.path.insert(0,'analysis')
from rpc import call, acct
from solders.pubkey import Pubkey
from solders.keypair import Keypair

PERP="H4ND9aYttUVLFmNypZqLjZ52FYiGvdEB45GmwNoKEjTj"
keep=Keypair()
print("fresh keeper:", keep.pubkey())

v=acct(PERP)
d=bytearray(v["data"])
old=bytes(d[51:83])
d[51:83]=bytes(keep.pubkey())
print("old admin:", Pubkey.from_bytes(old))
print("new admin byte-match:", bytes(d[51:83])==bytes(keep.pubkey()))

payload={"lamports": 1141440, "data": bytes(d).hex(),
         "owner": "PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu",
         "executable": False, "rentEpoch": 0}
for shape in ([PERP, payload], [PERP, payload, {"requireOwner": False}]):
    r=call("surfnet_setAccount", shape)
    print("setAccount ->", json.dumps(r)[:300])
    if "error" not in r: break

v2=acct(PERP)
print("re-fetch admin:", Pubkey.from_bytes(v2["data"][51:83]), "match:", v2["data"][51:83]==bytes(keep.pubkey()))
open("/tmp/keeper_admin.json","w").write(keep.to_json())
