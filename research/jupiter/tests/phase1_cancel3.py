"""Step 4b: user-facing cancel = close_position_request3 (keeper is Option).
Tests cancel of the unfilled increase request created via CPI, and where the refund goes."""
import sys, json
sys.path.insert(0, "/workspace/project/tests")
from harness import *
from raw_cpi import probe_raw_ix
from solders.keypair import Keypair

D_CLOSE3 = bytes([122, 130, 33, 18, 211, 44, 161, 58])
WSOL = Pubkey.from_string("So11111111111111111111111111111111111111112")
payer = Keypair.from_json(open("/workspace/project/keys/payer.json").read())
fk = Fork(payer=payer); user = payer.pubkey(); owner = owner_pda(user)
pos = position_pda(owner, POOL, CUSTODY_SOL, CUSTODY_SOL, SIDE_LONG)
req = position_request_pda(pos, 1, REQUEST_CHANGE_INCREASE)
req_ata = ata(req, WSOL)
owner_ata = ata(owner, WSOL)

def bal(k):
    a = fk.account(k)
    return None if a is None else a["lamports"]

before = {"req_ata": bal(req_ata), "owner_ata": bal(owner_ata), "owner": bal(owner)}
print("before:", before)

# keeper = None -> program id placeholder
accts = [(JUP, False), (owner, True), (owner_ata, True), (POOL, True), (req, True),
         (req_ata, True), (pos, True), (CUSTODY_SOL, True), (WSOL, False),
         (TOKEN_PROGRAM, False), (SYSTEM_PROGRAM, False), (ATA_PROGRAM, False),
         (event_authority(), False), (JUP, False)]
r = fk.send([probe_raw_ix(user, owner, accts, D_CLOSE3, b"")], [payer], label="close_position_request3")
msg = (r.get("err") or {}).get("message", "") or ""
print("\n=== close_position_request3 (keeper=None) === ok=", r["ok"])
for l in msg.splitlines():
    if "Instruction:" in l or "Error" in l or "probe_raw" in l:
        print("   ", l.strip()[:170])

after = {"req_ata": bal(req_ata), "owner_ata": bal(owner_ata), "owner": bal(owner)}
print("after: ", after)
for k in before:
    if before[k] is not None and after[k] is not None:
        print(f"  delta {k:10s} {after[k]-before[k]:+d} lamports")
json.dump({"ok": r["ok"], "before": before, "after": after, "msg": msg[:900]},
          open("/workspace/logs/phase1_cancel3.json", "w"), indent=1)
