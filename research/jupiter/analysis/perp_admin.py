import sys; sys.path.insert(0,'analysis')
from rpc import acct
from solders.pubkey import Pubkey
d=acct("H4ND9aYttUVLFmNypZqLjZ52FYiGvdEB45GmwNoKEjTj")["data"]
print("disc      ", d[:8].hex())
print("perms(7)  ", list(d[8:15]))
print("pools.len ", int.from_bytes(d[15:19],'little'))
print("pools[0]  ", Pubkey.from_bytes(d[19:51]))
admin=Pubkey.from_bytes(d[51:83]); print("admin     ", admin, "exists:", acct(str(admin)) is not None)
print("ta_bump   ", d[83])
print("perp_bump ", d[84])
print("inception ", int.from_bytes(d[85:93],'little',signed=True))
print("tail 93..120:", d[93:].hex())
