import sys, json
sys.path.insert(0, "/workspace/project/tests")
from harness import *
from raw_cpi import probe_raw_ix
from solders.keypair import Keypair
D = bytes([74,198,195,86,193,99,1,79])
WSOL = Pubkey.from_string("So11111111111111111111111111111111111111112")
payer = Keypair.from_json(open("/workspace/project/keys/payer.json").read())
fk = Fork(payer=payer); user=payer.pubkey(); owner=owner_pda(user)
pos = position_pda(owner, POOL, CUSTODY_SOL, CUSTODY_SOL, SIDE_LONG)
def u64(v): return int(v).to_bytes(8,"little")
def opt(v): return b"\x00" if v is None else b"\x01"+u64(v)
cases = {
 "tail_bool_false":  u64(1_000_000)+u64(0)+u64(100)+opt(None)+b"\x00"+u64(0),
 "tail_bool_true":   u64(1_000_000)+u64(0)+u64(100)+opt(None)+b"\x01"+u64(0),
 "tail_opt_true":    u64(1_000_000)+u64(0)+u64(100)+opt(None)+b"\x01\x01"+u64(0),
 "tail_opt_none":    u64(1_000_000)+u64(0)+u64(100)+opt(None)+b"\x00\x00"+u64(0),
 "minout_some":      u64(1_000_000)+u64(0)+u64(100)+opt(1)+b"\x00"+u64(0),
}
req = position_request_pda(pos, 0, REQUEST_CHANGE_DECREASE)
req_ata = ata(req, WSOL)
out={}
for name, data in cases.items():
    accts=[(owner,True),(ata(owner,WSOL),True),(PERPETUALS,False),(POOL,False),(pos,False),(req,True),
           (req_ata,True),(CUSTODY_SOL,False),(CUSTODY_SOL,False),(WSOL,False),(JUP,False),
           (TOKEN_PROGRAM,False),(ATA_PROGRAM,False),(SYSTEM_PROGRAM,False),(event_authority(),False),(JUP,False)]
    r = fk.send([probe_raw_ix(user,owner,accts,D,data)],[payer],label=name)
    msg=(r.get("err") or {}).get("message","") or ""
    code = msg.split("Error Code:")[1].split(".")[0].strip() if "Error Code:" in msg else ("OK" if r["ok"] else "?")
    print(f"{name:20s} len={len(data):3d} ok={r['ok']} code={code}", flush=True)
    out[name]={"len":len(data),"ok":r["ok"],"code":code}
json.dump(out, open("/workspace/logs/layout_matrix.json","w"), indent=1)
