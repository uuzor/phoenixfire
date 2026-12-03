"""Reconcile 'Amount out' against collateral + PnL - fees, on a fresh PDA position."""
import json, sys
sys.path.insert(0, "/workspace/project/tests"); sys.path.insert(0, "/workspace/project/analysis"); sys.path.insert(0, "/workspace/project/keeper_sim")
import flows, keeper
from harness import Fork, Keypair

def main():
    user = Keypair()                      # fresh user -> fresh PDA owner -> fresh position
    keeper.fund(user.pubkey(), 50_000_000_000)
    fk = Fork(payer=user)
    op = flows.open_position(fk, payer=user, usd=100_000_000, coll=500_000_000, price=150.0)
    print("[open]", op["ok"])
    if not op["ok"]:
        print(op); return
    p = flows.read_position(fk, op["pos"])
    print("[position]", {k: p[k] for k in ("price", "sizeUsd", "collateralUsd", "side")})
    cl = flows.close_position(fk, user, op["owner"], op["pos"], price=120.0)
    print("[close]", cl["ok"])
    amount = None
    fees = []
    for l in cl["logs"]:
        if "Amount out" in l: amount = int(l.split(":")[-1])
        if "Collected fee" in l: fees.append(int(l.split(":")[-1]))
    print("[logs] Amount out:", amount, "fees:", fees)

    size, coll_usd, entry, exit_ = p["sizeUsd"], p["collateralUsd"], p["price"], 120_000_000
    pnl = size * (exit_ - entry) / entry
    gross = coll_usd + pnl
    # Jupiter charges 0.06% of notional on both entry and exit
    fee_open = size * 6 // 10_000
    fee_close = size * 6 // 10_000
    net_usd = gross - fee_close
    implied = net_usd / exit_ * 1e9          # lamports of wSOL out
    print(f"[math] size=${size/1e6:.2f} coll=${coll_usd/1e6:.2f} entry=${entry/1e6:.2f} exit=${exit_/1e6:.2f}")
    print(f"[math] pnl=${pnl/1e6:.4f} gross=${gross/1e6:.4f} fee_close=${fee_close/1e6:.4f} net=${net_usd/1e6:.4f}")
    print(f"[math] implied out lamports = {implied:.0f}  actual = {amount}")
    if amount:
        print(f"[math] residual = {amount - implied:.0f} lamports ({(amount-implied)/1e9:.6f} SOL)")
    json.dump({"position": {k: str(p[k]) for k in ("price","sizeUsd","collateralUsd")},
               "amount_out": amount, "fees_logged": fees, "implied": round(implied)},
              open("/workspace/logs/a06_reconcile.json","w"), indent=1)

if __name__ == "__main__":
    main()
