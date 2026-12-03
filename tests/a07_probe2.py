import sys, json
sys.path.insert(0,"/workspace/project/tests"); sys.path.insert(0,"/workspace/project/analysis"); sys.path.insert(0,"/workspace/project/keeper_sim")
import flows, keeper
from harness import Fork
from solders.keypair import Keypair
payer=Keypair.from_json(open("/workspace/project/keys/payer.json").read())
keeper.fund(payer.pubkey(),100_000_000_000); keeper.fund(keeper.KEEPER,10_000_000)
fk=Fork(payer=payer)
op=flows.open_position(fk,payer,usd=100_000_000,coll=500_000_000,price=150.0); print("open",op["ok"])
owner,pos=op["owner"],op["pos"]
ct=flows.create_trigger(fk,payer,owner,pos,trigger_price=130.0,side="long"); print("trigger",ct["ok"])
req=ct["req"]
print("request updateTime", flows.read_request(fk,req)["updateTime"], "clock_s", flows.oracle.clock_ms()//1000)
for secs in (5, 20, 40):
    flows.advance(secs, 150.0)
    ut=flows.update_trigger(fk,payer,owner,pos,req,140.0)
    print(f"--- advance {secs}s -> ok={ut['ok']}")
    for l in ut["logs"]:
        if "Error" in l or "Left" in l or "Right" in l or "update" in l.lower(): print("   ",l)
    if ut["ok"]:
        print("   trigger now", flows.read_request(fk,req)["triggerPrice"]); break
