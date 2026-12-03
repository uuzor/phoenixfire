"""Pass a hardcoded keeper constant as a NON-signer account.

If the program only checks keeper.key() == const (and never is_signer), the
runtime won't demand a signature and the check passes with no key at all.
"""
import sys, base64, json, hashlib
sys.path.insert(0,"/workspace/project/tests"); sys.path.insert(0,"/workspace/refs")
from harness import *
from idl_parse import Idl
from solders.keypair import Keypair
from solders.instruction import Instruction, AccountMeta
from solders.pubkey import Pubkey

idl=Idl("/workspace/refs/jupiter-perps-anchor-idl-parsing/src/idl/jupiter-perpetuals-idl-json.json")
payer=Keypair.from_json(open("/workspace/project/keys/payer.json").read())
fk=Fork(payer=payer)
KEEPER=Pubkey.from_string("DFZcDnmEYNUK1khquZzx5dQYiEyjJ3N5STqaDVLZ88ZU")

owner=owner_pda(payer.pubkey())
pos=position_pda(owner,POOL,CUSTODY_SOL,CUSTODY_SOL,SIDE_LONG)
req=position_request_pda(pos,1,REQUEST_CHANGE_INCREASE)
WSOL=Pubkey.from_string("So11111111111111111111111111111111111111112")
req_ata=ata(req,WSOL)
cust=idl.decode_account("Custody",base64.b64decode(fk.account(CUSTODY_SOL)["data"][0]))
D=hashlib.sha256(b"global:increase_position4").digest()[:8]
for signer_flag in (False, True):
    metas=[AccountMeta(KEEPER,signer_flag,False),AccountMeta(PERPETUALS,False,False),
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
    res=fk.send([ix],[payer],label=f"nonsigner_{signer_flag}")
    print(f"--- keeper is_signer={signer_flag}: ok={res['ok']}")
    for l in (res.get("logs") or [])[:6]: print("   ",l)
