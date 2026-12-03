"""Call increasePosition4 with the overridden keeper and read the raw error."""
import sys, base64, json, hashlib
sys.path.insert(0,"/workspace/project/tests"); sys.path.insert(0,"/workspace/refs")
from harness import *
from idl_parse import Idl
from solders.keypair import Keypair
from solders.instruction import Instruction, AccountMeta

idl=Idl("/workspace/refs/jupiter-perps-anchor-idl-parsing/src/idl/jupiter-perpetuals-idl-json.json")
payer=Keypair.from_json(open("/workspace/project/keys/payer.json").read())
fk=Fork(payer=payer)
keeper=Keypair.from_json(open("/tmp/keeper_admin.json").read())
print("keeper:", keeper.pubkey())
fk.send_airdrop(keeper.pubkey(), 5_000_000_000) if hasattr(fk,"send_airdrop") else None
try: fk.set_account(keeper.pubkey(), 5_000_000_000)
except Exception as e: print("set_account:", e)

owner=owner_pda(payer.pubkey())
pos=position_pda(owner,POOL,CUSTODY_SOL,CUSTODY_SOL,SIDE_LONG)
req=position_request_pda(pos,1,REQUEST_CHANGE_INCREASE)
WSOL=Pubkey.from_string("So11111111111111111111111111111111111111112")
req_ata=ata(req,WSOL)
cust=idl.decode_account("Custody",base64.b64decode(fk.account(CUSTODY_SOL)["data"][0]))

D=hashlib.sha256(b"global:increase_position4").digest()[:8]
metas=[AccountMeta(keeper.pubkey(),True,False),AccountMeta(PERPETUALS,False,False),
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
ix=Instruction(JUP,D,metas)
res=fk.send([ix],[payer,keeper],label="keeper_admin_test")
print("ok:",res["ok"],"err:",str(res.get("err"))[:400])
for l in (res.get("logs") or []): print("  ",l)
