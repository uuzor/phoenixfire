"""End-to-end: open a SOL long for a PDA owner and have the fork keeper fill it."""
import base64
import json
import sys
import time

sys.path.insert(0, "/workspace/project/tests")
sys.path.insert(0, "/workspace/project/analysis")
sys.path.insert(0, "/workspace/project/keeper_sim")
sys.path.insert(0, "/workspace/refs")

import oracle
import keeper
from harness import (CUSTODY_SOL, POOL, SIDE_LONG, Keypair, Pubkey, ata,  # noqa
                     owner_pda, position_pda, position_request_pda, probe_increase_ix,
                     REQUEST_CHANGE_INCREASE, Fork)

WSOL = Pubkey.from_string("So11111111111111111111111111111111111111112")


def main():
    payer = Keypair.from_json(open("/workspace/project/keys/payer.json").read())
    keeper.fund(payer.pubkey(), 100_000_000_000)
    keeper.fund(keeper.KEEPER, 10_000_000)

    fk = Fork(payer=payer)
    user = payer.pubkey()
    owner = owner_pda(user)
    pos = position_pda(owner, POOL, CUSTODY_SOL, CUSTODY_SOL, SIDE_LONG)
    counter = int(time.time()) % 10_000_000
    req = position_request_pda(pos, counter, REQUEST_CHANGE_INCREASE)
    req_ata = ata(req, WSOL)
    funding = ata(owner, WSOL)

    fk.set_account(owner, 2_000_000_000)
    fk.set_token_account(owner, WSOL, 2_000_000_000)

    clock_s = oracle.clock_ms() // 1000
    oracle.set_price(150.0, clock_s)
    print(f"[oracle] price=150.0 publish={clock_s}")

    ix = probe_increase_ix(user, owner, funding, pos, req, req_ata, CUSTODY_SOL, CUSTODY_SOL,
                           WSOL, size_usd_delta=100_000_000, collateral_token_delta=500_000_000,
                           side=SIDE_LONG, price_slippage=10**9, counter=counter)
    r = fk.send([ix], [payer], label="increase_request")
    print(f"[request] ok={r['ok']} {'' if r['ok'] else str(r['err'])[:160]}")
    if not r["ok"]:
        return
    print(f"[request] exists={fk.account(req) is not None}")

    # Advance the clock so the anti-snipe delay on the request elapses, then
    # re-stamp the oracle at the new clock.
    oracle.travel_to(oracle.clock_ms() + 5_000)
    new_s = oracle.clock_ms() // 1000
    oracle.set_price(150.0, new_s)
    print(f"[clock] advanced, oracle publish={new_s}")

    fill = keeper.send_as_keeper([keeper.increase_ix(owner, pos, req, req_ata)], payer)
    print(f"[fill] ok={fill['ok']} err={fill['err']}")
    for l in fill["logs"][:12]:
        print("   ", l)

    a = fk.account(pos)
    if a:
        d = base64.b64decode(a["data"][0])
        pos_owner = Pubkey.from_bytes(d[8:40])
        print(f"[position] len={len(d)} owner={pos_owner} is_pda={pos_owner == owner}")
        print(f"[position] sizeUsd={int.from_bytes(d[40:56],'little')}")
    else:
        print("[position] not created")
        return

    # ---- reduce leg: create a market decrease, then have the keeper fill it ----
    from harness import probe_decrease_ix, REQUEST_CHANGE_DECREASE
    c2 = counter + 1
    dreq = position_request_pda(pos, c2, REQUEST_CHANGE_DECREASE)
    dreq_ata = ata(dreq, WSOL)
    receiving = ata(owner, WSOL)
    before = fk.account(receiving)
    ixd = probe_decrease_ix(user, owner, receiving, pos, dreq, dreq_ata, CUSTODY_SOL,
                            CUSTODY_SOL, WSOL, collateral_usd_delta=0, size_usd_delta=100_000_000,
                            price_slippage=0, entire_position=True, counter=c2)
    rd = fk.send([ixd], [payer], label="decrease_request")
    print(f"[decrease req] ok={rd['ok']}")
    if not rd["ok"]:
        print("   RAW:", json.dumps(rd)[:1400])
    if not rd["ok"]:
        return

    oracle.travel_to(oracle.clock_ms() + 5_000)
    oracle.set_price(120.0, oracle.clock_ms() // 1000)
    print("[oracle] price=120.0")

    filld = keeper.send_as_keeper([keeper.decrease_ix(owner, pos, dreq, dreq_ata, receiving)], payer)
    print(f"[decrease fill] ok={filld['ok']} err={filld['err']}")
    for l in filld["logs"][:14]:
        print("   ", l)
    a2 = fk.account(pos)
    print("[position after]", "closed (None)" if not a2 else f"sizeUsd={int.from_bytes(a2['data'][40:56],'little')}")


if __name__ == "__main__":
    main()
