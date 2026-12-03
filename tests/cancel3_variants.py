import sys, json
sys.path.insert(0, "/workspace/project/tests")
from harness import *
from raw_cpi import probe_raw_ix
from solders.keypair import Keypair
D = bytes([122,130,33,18,211,44,161,58])
WSOL = Pubkey.from_string("So11111111111111111111111111111111111111112")
payer = Keypair.from_json(open("/workspace/project/keys/payer.json").read())
fk = Fork(payer=payer); user=payer.pubkey(); owner=owner_pda(user)
pos = position_pda(owner, POOL, CUSTODY_SOL, CUSTODY_SOL, SIDE_LONG)
req = position_request_pda(pos, 1, REQUEST_CHANGE_INCREASE)
req_ata = ata(req, WSOL); owner_ata = ata(owner, WSOL)
TAIL = [(WSOL,False),(TOKEN_PROGRAM,False),(SYSTEM_PROGRAM,False),(ATA_PROGRAM,False),(event_authority(),False),(JUP,False)]
variants = {
 "v3a_disp_then_custody": [(JUP,False),(owner,True),(owner_ata,True),(POOL,True),(req,True),(req_ata,True),(pos,True),
                           (CUSTODY_SOL,True),(CUSTODY_SOL,True)] + TAIL,
 "v3b_disp_tokenacct":    [(JUP,False),(owner,True),(owner_ata,True),(POOL,True),(req,True),(req_ata,True),(pos,True),
                           (Pubkey.from_string("BUvduFTd2sWFagCunBPLupG8fBTJqweLw9DuhruNFSCm"),True),(CUSTODY_SOL,True)] + TAIL,
 "v3c_custody_then_mint": [(JUP,False),(owner,True),(owner_ata,True),(POOL,True),(req,True),(req_ata,True),(pos,True),
                           (CUSTODY_SOL,True)] + TAIL,
}
for name, accts in variants.items():
    r = fk.send([probe_raw_ix(user, owner, accts, D, b"")], [payer], label=name)
    msg = (r.get("err") or {}).get("message","") or ""
    line = [l.strip() for l in msg.splitlines() if "AnchorError" in l or "probe_raw" in l]
    print(f"{name:24s} ok={r['ok']}  {line[0][:150] if line else ''}")
