"""Phase 1 / Step 5: replicate Jupiter's keeper (increasePosition4) to fill the
request created via CPI. Confirms the position lands under our PDA."""
import sys, base64, json
sys.path.insert(0, "/workspace/project/tests"); sys.path.insert(0, "/workspace/refs")
from harness import *
from idl_parse import Idl
from solders.keypair import Keypair
from solders.instruction import Instruction, AccountMeta

idl = Idl("/workspace/refs/jupiter-perps-anchor-idl-parsing/src/idl/jupiter-perpetuals-idl-json.json")
payer = Keypair.from_json(open("/workspace/project/keys/payer.json").read())
fk = Fork(payer=payer)
owner = owner_pda(payer.pubkey())
pos = position_pda(owner, POOL, CUSTODY_SOL, CUSTODY_SOL, SIDE_LONG)
req = position_request_pda(pos, 1, REQUEST_CHANGE_INCREASE)
WSOL = Pubkey.from_string("So11111111111111111111111111111111111111112")
req_ata = ata(req, WSOL)

cust = idl.decode_account("Custody", base64.b64decode(fk.account(CUSTODY_SOL)["data"][0]))
print("SOL custody oracle:", cust["oracle"]["oracleAccount"], "doves:", cust["dovesOracle"], "tokenAcct:", cust["tokenAccount"])

D_INCREASE4 = bytes([185, 161, 114, 175, 96, 148, 3, 170])  # placeholder, computed below
import hashlib
D_INCREASE4 = hashlib.sha256(b"global:increase_position4").digest()[:8]
print("increase_position4 disc:", list(D_INCREASE4))

metas = [
    AccountMeta(payer.pubkey(), True, False),          # keeper (signer)
    AccountMeta(PERPETUALS, False, False),
    AccountMeta(POOL, False, True),
    AccountMeta(req, False, True),
    AccountMeta(req_ata, False, True),
    AccountMeta(pos, False, True),
    AccountMeta(CUSTODY_SOL, False, True),
    AccountMeta(Pubkey.from_string(cust["dovesOracle"]), False, False),
    AccountMeta(Pubkey.from_string(cust["oracle"]["oracleAccount"]), False, False),
    AccountMeta(CUSTODY_SOL, False, True),
    AccountMeta(Pubkey.from_string(cust["dovesOracle"]), False, False),
    AccountMeta(Pubkey.from_string(cust["oracle"]["oracleAccount"]), False, False),
    AccountMeta(Pubkey.from_string(cust["tokenAccount"]), False, True),
    AccountMeta(TOKEN_PROGRAM, False, False),
    AccountMeta(event_authority(), False, False),
    AccountMeta(JUP, False, False),
]
ix = Instruction(JUP, D_INCREASE4, metas)
res = fk.send([ix], [payer], label="keeper_increasePosition4")
print("\n=== RESULT ===", res["ok"], res["err"])
for l in res["logs"]:
    print("  ", l)
json.dump({"ok": res["ok"], "err": str(res["err"]), "logs": res["logs"]},
          open("/workspace/logs/phase1_keeper.json", "w"), indent=1)
a = fk.account(pos)
if a:
    data = base64.b64decode(a["data"][0])
    print("\nposition now: len", len(data), "owner field:", data[8:40].hex())
