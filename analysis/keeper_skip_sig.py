"""Act as one of Jupiter's four hardcoded keepers without its private key.

Surfpool --skip-signature-verification means the runtime marks the account as a
signer from the message header without verifying the signature. MARKED: FORK ONLY.
"""
import sys, base64, json, hashlib, urllib.request
sys.path.insert(0,"/workspace/project/tests"); sys.path.insert(0,"/workspace/refs"); sys.path.insert(0,'analysis')
from harness import *
from rpc import call, acct
from idl_parse import Idl
from solders.keypair import Keypair
from solders.instruction import Instruction, AccountMeta
from solders.message import Message
from solders.transaction import Transaction
from solders.signature import Signature
from solders.hash import Hash

RPC="http://127.0.0.1:8899"
KEEPER=Pubkey.from_string("DFZcDnmEYNUK1khquZzx5dQYiEyjJ3N5STqaDVLZ88ZU")

def rpc(m,p):
    b=json.dumps({"jsonrpc":"2.0","id":1,"method":m,"params":p}).encode()
    r=urllib.request.Request(RPC,data=b,headers={"Content-Type":"application/json"})
    return json.loads(urllib.request.urlopen(r,timeout=60).read())

call("surfnet_setAccount",[str(Keypair.from_json(open("/workspace/project/keys/payer.json").read()).pubkey()),{"lamports":100_000_000_000,"data":"","owner":"11111111111111111111111111111111","executable":False,"rentEpoch":0}])
call("surfnet_setAccount",[str(KEEPER),{"lamports":10000000,"data":"","owner":"11111111111111111111111111111111","executable":False,"rentEpoch":0}])
print("keeper account materialised:", acct(str(KEEPER)) is not None)

idl=Idl("/workspace/refs/jupiter-perps-anchor-idl-parsing/src/idl/jupiter-perpetuals-idl-json.json")
payer=Keypair.from_json(open("/workspace/project/keys/payer.json").read())
fk=Fork(payer=payer)
owner=owner_pda(payer.pubkey())
pos=position_pda(owner,POOL,CUSTODY_SOL,CUSTODY_SOL,SIDE_LONG)
req=position_request_pda(pos,1,REQUEST_CHANGE_INCREASE)
WSOL=Pubkey.from_string("So11111111111111111111111111111111111111112")
req_ata=ata(req,WSOL)
funding=ata(owner,WSOL)
fk.set_account(owner, 2_000_000_000)
fk.set_token_account(owner, WSOL, 2_000_000_000)

# fresh fork: (re)create the increase request through the probe program
ix_req = probe_increase_ix(payer.pubkey(), owner, funding, pos, req, req_ata,
                           CUSTODY_SOL, CUSTODY_SOL, WSOL, size_usd_delta=400_000_000,
                           collateral_token_delta=2_000_000_000, side=SIDE_LONG,
                           price_slippage=100, counter=1)
res=fk.send([ix_req],[payer],label="recreate_request")
print("request create ok:", res["ok"], "" if res["ok"] else str(res["err"])[:200])
print("request exists:", fk.account(req) is not None)

cust=idl.decode_account("Custody",base64.b64decode(fk.account(CUSTODY_SOL)["data"][0]))
D=hashlib.sha256(b"global:increase_position4").digest()[:8]
metas=[AccountMeta(KEEPER,True,False),AccountMeta(PERPETUALS,False,False),
 AccountMeta(POOL,False,True),AccountMeta(req,False,True),AccountMeta(req_ata,False,True),
 AccountMeta(pos,False,True),AccountMeta(CUSTODY_SOL,False,True),
 AccountMeta(Pubkey.from_string(cust["dovesAgOracle"]),False,False),
 AccountMeta(Pubkey.from_string(cust["oracle"]["oracleAccount"]),False,False),
 AccountMeta(CUSTODY_SOL,False,True),
 AccountMeta(Pubkey.from_string(cust["dovesAgOracle"]),False,False),
 AccountMeta(Pubkey.from_string(cust["oracle"]["oracleAccount"]),False,False),
 AccountMeta(Pubkey.from_string(cust["tokenAccount"]),False,True),
 AccountMeta(TOKEN_PROGRAM,False,False),AccountMeta(event_authority(),False,False),
 AccountMeta(JUP,False,False)]
ix=Instruction(JUP,D,metas)

bh=Hash.from_string(rpc("getLatestBlockhash",[{"commitment":"confirmed"}])["result"]["value"]["blockhash"])
msg=Message.new_with_blockhash([ix], payer.pubkey(), bh)
n=msg.header.num_required_signatures
tx=Transaction.populate(msg,[Signature.default()]*n)
raw=base64.b64encode(bytes(tx)).decode()
r=rpc("sendTransaction",[raw,{"encoding":"base64","skipPreflight":False,"preflightCommitment":"confirmed"}])
print("send err:", json.dumps(r.get("error",{}).get("data",{}).get("logs",[]))[:1200] if "error" in r else r["result"])
if "result" in r:
    sig=r["result"]; import time; time.sleep(3)
    st=rpc("getTransaction",[sig,{"encoding":"json","maxSupportedTransactionVersion":0}])["result"]
    if st:
        print("err:", json.dumps(st["meta"]["err"]))
        for l in (st["meta"]["logMessages"] or [])[:16]: print("  ",l)
    a=fk.account(pos); print("position:", "none" if not a else f"len={len(a['data'])} data={a['data'][:40]}")
