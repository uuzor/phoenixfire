import sys, base64, json, hashlib
sys.path.insert(0,"/workspace/project/tests"); sys.path.insert(0,"/workspace/refs"); sys.path.insert(0,'analysis')
from harness import *
from rpc import call, acct
from idl_parse import Idl
from solders.keypair import Keypair
from solders.instruction import Instruction, AccountMeta
from solders.pubkey import Pubkey

KEEPER=Pubkey.from_string("DFZcDnmEYNUK1khquZzx5dQYiEyjJ3N5STqaDVLZ88ZU")
# materialise the account so the runtime can load it as a non-signer
r=call("surfnet_setAccount",[str(KEEPER),{"lamports":1000000,"data":"","owner":"11111111111111111111111111111111","executable":False,"rentEpoch":0}])
print("materialise:", "OK" if "error" not in r else r["error"], "exists:", acct(str(KEEPER)) is not None)

idl=Idl("/workspace/refs/jupiter-perps-anchor-idl-parsing/src/idl/jupiter-perpetuals-idl-json.json")
payer=Keypair.from_json(open("/workspace/project/keys/payer.json").read())
fk=Fork(payer=payer)
owner=owner_pda(payer.pubkey())
pos=position_pda(owner,POOL,CUSTODY_SOL,CUSTODY_SOL,SIDE_LONG)
req=position_request_pda(pos,1,REQUEST_CHANGE_INCREASE)
WSOL=Pubkey.from_string("So11111111111111111111111111111111111111112")
req_ata=ata(req,WSOL)
cust=idl.decode_account("Custody",base64.b64decode(fk.account(CUSTODY_SOL)["data"][0]))
D=hashlib.sha256(b"global:increase_position4").digest()[:8]
metas=[AccountMeta(KEEPER,False,False),AccountMeta(PERPETUALS,False,False),
 AccountMeta(POOL,False,True),AccountMeta(req,False,True),AccountMeta(req_ata,False,True),
 AccountMeta(pos,False,True),AccountMeta(CUSTODY_SOL,False,True),
 AccountMeta(Pubkey.from_string(cust["dovesOracle"]),False,False),
 AccountMeta(Pubkey.from_string(cust["oracle"]["oracleAccount"]),False,False),
 AccountMeta(CUSTODY_SOL,False,True),
 AccountMeta(Pubkey.from_string(cust["dovesOracle"]),False,False),
 AccountMeta(Pubkey.from_string(cust["oracle"]["oracleAccount"]),False,False),
 AccountMeta(Pubkey.from_string(cust["tokenAccount"]),False,True),
 AccountMeta(TOKEN_PROGRAM,False,False),AccountMeta(event_authority(),False,False),
 AccountMeta(JUP,False,False)]
res=fk.send([Instruction(JUP,D,metas)],[payer],label="nonsigner_keeper2")
print("ok:",res["ok"])
for l in (res.get("logs") or [])[:10]: print("  ",l)
print("err:", str(res.get("err"))[:300])
