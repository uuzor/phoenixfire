import sys
sys.path.insert(0,"/workspace/project/tests"); sys.path.insert(0,"/workspace/project/analysis"); sys.path.insert(0,"/workspace/project/keeper_sim")
import flows, keeper
from harness import Fork, SIDE_LONG, POOL, PERPETUALS, CUSTODY_SOL, JUP, TOKEN_PROGRAM, SYSTEM_PROGRAM, ATA_PROGRAM, event_authority, ata
from solders.keypair import Keypair
from solders.pubkey import Pubkey

payer=Keypair.from_json(open("/workspace/project/keys/payer.json").read())
keeper.fund(payer.pubkey(),100_000_000_000); keeper.fund(keeper.KEEPER,10_000_000)
fk=Fork(payer=payer)
op=flows.open_position(fk,payer,usd=100_000_000,coll=500_000_000,price=150.0)
print("open",op["ok"])
owner,pos=op["owner"],op["pos"]
ct=flows.create_trigger(fk,payer,owner,pos,trigger_price=130.0,side="long")
print("trigger",ct["ok"])
req,req_ata=ct["req"],ct["req_ata"]
cust=keeper.custody_sol()
doves=Pubkey.from_string(cust["dovesAgOracle"]); pyth=Pubkey.from_string(cust["oracle"]["oracleAccount"])
data=(0).to_bytes(8,"little")+(140_000_000).to_bytes(8,"little")
D=flows.IX_UPDATE_DECREASE_REQ2
variants={
 "idl8":[ (owner,True),(PERPETUALS,False),(POOL,False),(pos,False),(req,True),(CUSTODY_SOL,False),(doves,False),(pyth,False) ],
 "plus_ata":[ (owner,True),(PERPETUALS,False),(POOL,False),(pos,False),(req,True),(req_ata,True),(CUSTODY_SOL,False),(doves,False),(pyth,False) ],
 "plus_mint":[ (owner,True),(PERPETUALS,False),(POOL,False),(pos,False),(req,True),(CUSTODY_SOL,False),(doves,False),(pyth,False),(flows.WSOL,False) ],
 "plus_tail":[ (owner,True),(PERPETUALS,False),(POOL,False),(pos,False),(req,True),(CUSTODY_SOL,False),(doves,False),(pyth,False),
               (TOKEN_PROGRAM,False),(SYSTEM_PROGRAM,False),(ATA_PROGRAM,False),(event_authority(),False),(JUP,False) ],
}
for name,accts in variants.items():
    r=flows.cpi(fk,payer,owner,accts,D,data,label=name)
    if r["ok"]:
        print(f"{name:10s} ok=True  trigger={flows.read_request(fk,req)['triggerPrice']}"); break
    msg=str(r.get("err"))
    import re
    m=re.search(r"missing: (\d+)",msg) or re.search(r"AccountNotEnoughKeys",msg)
    print(f"{name:10s} ok=False {msg[:120]}")
