import sys; sys.path.insert(0,'analysis')
from rpc import acct
from solders.pubkey import Pubkey
addr="DdwY1ELc9rRK7xNL3hTXabSFBmVrTPpfsUZSv2Y3LL1U"
v=acct(addr)
d=v["data"]
print("len",len(d),"owner",v["owner"])
print("disc",d[:8].hex())
auth=Pubkey.from_bytes(d[8:40]); print("authority:",auth)
n=int.from_bytes(d[40:44],'little'); print("vec len:",n)
print("expected size:",44+32*n,"actual:",len(d))
for i in range(min(n,40)):
    print(f"  [{i}] {Pubkey.from_bytes(d[44+i*32:76+i*32])}")
