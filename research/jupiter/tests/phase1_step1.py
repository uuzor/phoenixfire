"""Phase 1 / Step 1-2: derive PDAs, fund the PDA owner, CPI createIncreasePositionMarketRequest."""
import json, sys
sys.path.insert(0, "/workspace/project/tests")
from harness import *
from solders.keypair import Keypair

payer = Keypair.from_json(open("/workspace/project/keys/payer.json").read())
fk = Fork(payer=payer)
user = payer.pubkey()
owner = owner_pda(user)

# markets: SOL custody + USDC collateral
custody = CUSTODY_SOL
coll = CUSTODY_USDC
pos = position_pda(owner, POOL, custody, coll, SIDE_LONG)
counter = 0
req = position_request_pda(pos, counter, REQUEST_CHANGE_INCREASE)
req_ata = ata(req, USDC_MINT)
funding = ata(owner, USDC_MINT)

print("user           ", user)
print("owner PDA      ", owner)
print("position PDA   ", pos)
print("positionReq PDA", req)
print("positionReqAta ", req_ata)
print("funding (owner ATA)", funding)
print("eventAuthority ", event_authority())

# fund owner PDA with SOL for rent, and its USDC ATA with 1,000 USDC
fk.set_account(owner, 2_000_000_000)
fk.set_token_account(owner, USDC_MINT, 1_000_000_000)
print("owner balance  ", fk.balance(owner))
print("owner usdc ata ", funding, "exists:", fk.account(funding) is not None)

ix = probe_increase_ix(user, owner, funding, pos, req, req_ata, custody, coll, USDC_MINT,
                       size_usd_delta=200_000_000,      # $200 notional
                       collateral_token_delta=100_000_000,  # 100 USDC
                       side=SIDE_LONG, price_slippage=100, counter=counter)
res = fk.send([ix], [payer], label="probe_increase")
print("\n=== RESULT ===")
print("ok:", res["ok"], "err:", res["err"])
for l in res["logs"]:
    print("  ", l)
print("\n=== post-state ===")
for name, k in [("position", pos), ("positionRequest", req), ("reqAta", req_ata)]:
    a = fk.account(k)
    print(f"{name:16s} exists={a is not None} " + (f"len={len(a.data)} owner={a.owner}" if a else ""))
json.dump({"ok": res["ok"], "err": str(res["err"]), "logs": res["logs"]},
          open("/workspace/logs/phase1_step2.json", "w"), indent=1)
