"""Sweep price_slippage values to recover the correct scale, then fill."""
import sys, base64, json, hashlib, urllib.request, time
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

payer=Keypair.from_json(open("keys/payer.json").read())
call("surfnet_setAccount",[str(payer.pubkey()),{"lamports":100_000_000_000,"data":"","owner":"11111111111111111111111111111111","executable":False,"rentEpoch":0}])
call("surfnet_setAccount",[str(KEEPER),{"lamports":10_000_000,"data":"","owner":"11111111111111111111111111111111","executable":False,"rentEpoch":0}])
idl=Idl("/workspace/refs/jupiter-perps-anchor-idl-parsing/src/idl/jupiter-perpetuals-idl-json.json")
fk=Fork(payer=payer)
owner=owner_pda(payer.pubkey())
pos=position_pda(owner,POOL,CUSTODY_SOL,CUSTODY_SOL,SIDE_LONG)
WSOL=Pubkey.from_string("So11111111111111111111111111111111111111112")
cust=idl.decode_account("Custody",base64.b64decode(fk.account(CUSTODY_SOL)["data"][0]))
D=hashlib.sha256(b"global:increase_position4").digest()[:8]

def try_fill(counter, slippage):
    req=position_request_pda(pos,counter,REQUEST_CHANGE_INCREASE); req_ata=ata(req,WSOL)
    funding=ata(owner,WSOL)
    fk.set_account(owner,2_000_000_000); fk.set_token_account(owner,WSOL,2_000_000_000)
    ix_req=probe_increase_ix(payer.pubkey(),owner,funding,pos,req,req_ata,CUSTODY_SOL,CUSTODY_SOL,
        WSOL,size_usd_delta=20_000_000,collateral_token_delta=100_000_000,side=SIDE_LONG,
        price_slippage=slippage,counter=counter)
    r=fk.send([ix_req],[payer],label=f"req{counter}")
    if not r["ok"]:
        print(f"counter={counter} slip={slippage}: REQUEST FAILED {str(r['err'])[:120]}"); return False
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
    bh=Hash.from_string(rpc("getLatestBlockhash",[{"commitment":"confirmed"}])["result"]["value"]["blockhash"])
    msg=Message.new_with_blockhash([Instruction(JUP,D,metas)],payer.pubkey(),bh)
    tx=Transaction.populate(msg,[Signature.default()]*msg.header.num_required_signatures)
    rr=rpc("sendTransaction",[base64.b64encode(bytes(tx)).decode(),{"encoding":"base64","skipPreflight":False,"preflightCommitment":"confirmed"}])
    if "error" in rr:
        logs=rr["error"].get("data",{}).get("logs",[])
        hit=[l for l in logs if "Error Code" in l or "Left:" in l or "Right:" in l]
        print(f"counter={counter} slip={slippage}: FILL FAIL {hit}")
        return False
    sig=rr["result"]; time.sleep(3)
    st=rpc("getTransaction",[sig,{"encoding":"json","maxSupportedTransactionVersion":0}])["result"]
    err=st["meta"]["err"] if st else "pending"
    print(f"counter={counter} slip={slippage}: FILL sig={sig[:16]} err={err}")
    a=fk.account(pos)
    if a: print("   position:", "len", len(a["data"]), "owner-field", a["data"][8:40].hex()[:20])
    return err is None

for counter,slip in [(2,100_000_000),(3,63_734_417),(4,10_000),(5,0)]:
    if try_fill(counter,slip): print(">>> SUCCESS"); break
