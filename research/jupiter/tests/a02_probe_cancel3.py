"""Recover closePositionRequest3's account list empirically, PDA owner, keeper=None."""
import sys
sys.path.insert(0,"/workspace/project/tests"); sys.path.insert(0,"/workspace/project/analysis"); sys.path.insert(0,"/workspace/project/keeper_sim")
import flows, keeper
from harness import (Fork, SIDE_LONG, POOL, CUSTODY_SOL, JUP, TOKEN_PROGRAM,
                     SYSTEM_PROGRAM, ATA_PROGRAM, event_authority, ata,
                     probe_increase_ix, position_pda, position_request_pda,
                     owner_pda, REQUEST_CHANGE_INCREASE)
from solders.keypair import Keypair

payer=Keypair.from_json(open("/workspace/project/keys/payer.json").read())
keeper.fund(payer.pubkey(),100_000_000_000)
fk=Fork(payer=payer)
user=payer.pubkey(); owner=owner_pda(user)
pos=position_pda(owner,POOL,CUSTODY_SOL,CUSTODY_SOL,SIDE_LONG)
cnt=flows._counter(); req=position_request_pda(pos,cnt,REQUEST_CHANGE_INCREASE); req_ata=ata(req,flows.WSOL); funding=ata(owner,flows.WSOL)
fk.set_account(owner,2_000_000_000); fk.set_token_account(owner,flows.WSOL,2_000_000_000)
flows.fresh_oracle(150.0)
r=fk.send([probe_increase_ix(user,owner,funding,pos,req,req_ata,CUSTODY_SOL,CUSTODY_SOL,flows.WSOL,
        size_usd_delta=100_000_000,collateral_token_delta=500_000_000,side=SIDE_LONG,
        price_slippage=10**12,counter=cnt)],[payer],label="req")
print("request created:",r["ok"])
print("req_ata bal:",flows.lamports(fk,req_ata),"owner_ata:",flows.lamports(fk,ata(owner,flows.WSOL)))
owner_ata=ata(owner,flows.WSOL)
D=flows.IX_CLOSE_REQ3
base=[(owner,True),(owner_ata,True),(POOL,True),(req,True),(req_ata,True),(pos,True)]
tail=[(flows.WSOL,False),(TOKEN_PROGRAM,False),(SYSTEM_PROGRAM,False),(ATA_PROGRAM,False),(event_authority(),False),(JUP,False)]
from solders.pubkey import Pubkey
cust=keeper.custody_sol(); cust_ta=Pubkey.from_string(cust["tokenAccount"])
from harness import PERPETUALS
cands={"req":req,"pos":pos,"perp":PERPETUALS,"doves":Pubkey.from_string(cust["dovesAgOracle"])}
variants={f"mint_{k}":[(owner,True)]+base+[(CUSTODY_SOL,True),(CUSTODY_SOL,True),(v,False)]+tail
          for k,v in cands.items()}
for name,accts in variants.items():
    rr=flows.cpi(fk,payer,owner,accts,D,b"",label=name)
    msg=str(rr.get("err"))
    if rr["ok"]:
        print(f"{name:22s} ok=True"); break
    short=[l for l in rr["logs"] if "Error" in l]
    print(f"{name:22s} ok=False"); print("   ",msg); [print("    ",l) for l in rr["logs"] if "caused by" in l or "Error" in l or "Left" in l or "Right" in l]
