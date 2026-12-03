"""Cancel the CPI-created increase request via closePositionRequest2 (no args).
Tests the refund path: where does the escrowed collateral go?"""
import sys, json
sys.path.insert(0, "/workspace/project/tests")
from harness import *
from raw_cpi import probe_raw_ix
from solders.keypair import Keypair
D_CLOSE = bytes([121,68,162,28,216,47,200,66])
WSOL = Pubkey.from_string("So11111111111111111111111111111111111111112")
payer = Keypair.from_json(open("/workspace/project/keys/payer.json").read())
fk = Fork(payer=payer); user=payer.pubkey(); owner=owner_pda(user)
pos = position_pda(owner, POOL, CUSTODY_SOL, CUSTODY_SOL, SIDE_LONG)
req = position_request_pda(pos, 1, REQUEST_CHANGE_INCREASE)
req_ata = ata(req, WSOL)
owner_ata = ata(owner, WSOL)
def bal(k):
    a=fk.account(k); 
    return None if a is None else a["lamports"]
print("before: req_ata lamports", bal(req_ata), " owner_ata lamports", bal(owner_ata))
accts=[(payer.pubkey(),True),(owner,True),(owner_ata,True),(POOL,True),(req,True),(req_ata,True),
       (pos,False),(WSOL,False),(TOKEN_PROGRAM,False),(SYSTEM_PROGRAM,False),(ATA_PROGRAM,False),
       (event_authority(),False),(JUP,False)]
r = fk.send([probe_raw_ix(user,owner,accts,D_CLOSE,b"")],[payer],label="close_request")
msg=(r.get("err") or {}).get("message","") or ""
print("\n=== close_position_request2 === ok=",r["ok"])
for l in msg.splitlines():
    if "Instruction:" in l or "Error" in l or "probe_raw" in l: print("   ", l.strip()[:170])
print("after:  req_ata lamports", bal(req_ata), " owner_ata lamports", bal(owner_ata))
json.dump({"ok":r["ok"],"msg":msg[:600]}, open("/workspace/logs/phase1_close.json","w"), indent=1)
