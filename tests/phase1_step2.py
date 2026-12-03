"""Phase 1: CPI createIncreasePositionMarketRequest with SAME-ASSET collateral (SOL market, wSOL collateral)."""
import json, sys
sys.path.insert(0, "/workspace/project/tests")
from harness import *
from solders.keypair import Keypair

WSOL = Pubkey.from_string("So11111111111111111111111111111111111111112")
payer = Keypair.from_json(open("/workspace/project/keys/payer.json").read())
fk = Fork(payer=payer)
user = payer.pubkey()
owner = owner_pda(user)

custody = CUSTODY_SOL
coll = CUSTODY_SOL          # same-asset hypothesis
pos = position_pda(owner, POOL, custody, coll, SIDE_LONG)
counter = 1
req = position_request_pda(pos, counter, REQUEST_CHANGE_INCREASE)
req_ata = ata(req, WSOL)
funding = ata(owner, WSOL)

fk.set_account(owner, 2_000_000_000)
fk.set_token_account(owner, WSOL, 2_000_000_000)
print("owner", owner, "pos", pos, "req", req)
print("funding wSOL ata", funding, "exists", fk.account(funding) is not None)

ix = probe_increase_ix(user, owner, funding, pos, req, req_ata, custody, coll, WSOL,
                       size_usd_delta=400_000_000, collateral_token_delta=2_000_000_000,
                       side=SIDE_LONG, price_slippage=100, counter=counter)
res = fk.send([ix], [payer], label="probe_increase_same_asset")
print("\n=== RESULT ===", res["ok"], res["err"])
for l in res["logs"][:40]:
    print("  ", l)
for name, k in [("position", pos), ("positionRequest", req), ("reqAta", req_ata)]:
    a = fk.account(k)
    print(f"{name:16s} exists={a is not None} " + (f"len={len(a.data)}" if a else ""))
json.dump({"ok": res["ok"], "err": str(res["err"]), "logs": res["logs"]},
          open("/workspace/logs/phase1_step2b.json", "w"), indent=1)
