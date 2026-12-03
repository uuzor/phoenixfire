"""Step 6: does the aggregator path (instant_increase_position) reject CPI?"""
import sys, json
sys.path.insert(0, "/workspace/project/tests")
from harness import *
from raw_cpi import probe_raw_ix
from solders.keypair import Keypair
D = bytes([164,126,68,182,223,166,64,183])
WSOL = Pubkey.from_string("So11111111111111111111111111111111111111112")
DOVES = Pubkey.from_string("39cWjvHrpHNz2SbXv6ME4NPhqBDBd4KsjUYv5JkHEAJU")
PYTHNET = Pubkey.from_string("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE")
CUSTODY_TOKEN_ACCT = Pubkey.from_string("BUvduFTd2sWFagCunBPLupG8fBTJqweLw9DuhruNFSCm")
payer = Keypair.from_json(open("/workspace/project/keys/payer.json").read())
fk = Fork(payer=payer); user=payer.pubkey(); owner=owner_pda(user)
pos = position_pda(owner, POOL, CUSTODY_SOL, CUSTODY_SOL, SIDE_LONG)
fk.set_token_account(owner, WSOL, 2_000_000_000)
funding = ata(owner, WSOL)
def u64(v): return int(v).to_bytes(8,"little")
for label, data in [("24b", u64(200_000_000)+u64(1_000_000_000)+u64(100)),
                    ("25b", u64(200_000_000)+u64(1_000_000_000)+u64(100)+b"\x00")]:
    accts=[(payer.pubkey(),True),(payer.pubkey(),True),(owner,True),(funding,True),(PERPETUALS,False),
           (POOL,True),(pos,True),(CUSTODY_SOL,True),(DOVES,False),(PYTHNET,False),
           (CUSTODY_SOL,True),(DOVES,False),(PYTHNET,False),(CUSTODY_TOKEN_ACCT,True),
           (JUP,False),(JUP,False),(TOKEN_PROGRAM,False),(SYSTEM_PROGRAM,False),
           (event_authority(),False),(JUP,False)]
    r = fk.send([probe_raw_ix(user,owner,accts,D,data)],[payer],label=label)
    msg=(r.get("err") or {}).get("message","") or ""
    print(f"\n=== instant_increase_position {label} === ok={r['ok']}")
    for l in msg.splitlines():
        if "Instruction:" in l or "AnchorError" in l or "probe_raw" in l:
            print("   ", l.strip()[:180])
