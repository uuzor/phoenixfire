"""A15 + on-chain adversaries against a PDA-owned position. FORK-KEEPER where a keeper signs."""
import json, sys
sys.path.insert(0, "/workspace/project/tests"); sys.path.insert(0, "/workspace/project/analysis"); sys.path.insert(0, "/workspace/project/keeper_sim")
import flows, keeper
from harness import (Fork, SIDE_LONG, POOL, CUSTODY_SOL, JUP, TOKEN_PROGRAM, SYSTEM_PROGRAM,
                     ATA_PROGRAM, PERPETUALS, event_authority, ata, probe_increase_ix,
                     position_pda, position_request_pda, owner_pda, REQUEST_CHANGE_INCREASE,
                     REQUEST_CHANGE_DECREASE)
from solders.instruction import AccountMeta, Instruction
from solders.keypair import Keypair
from solders.pubkey import Pubkey


def first_err(logs, err):
    for l in logs:
        if "Error Code" in l:
            return l.split("Program log: ")[-1][:140]
    return str(err)[:140]


def main():
    payer = Keypair.from_json(open("/workspace/project/keys/payer.json").read())
    keeper.fund(payer.pubkey(), 100_000_000_000); keeper.fund(keeper.KEEPER, 10_000_000)
    fk = Fork(payer=payer)
    user = payer.pubkey(); owner = owner_pda(user); owner_ata = ata(owner, flows.WSOL)
    out = {}

    op = flows.open_position(fk, payer, usd=100_000_000, coll=500_000_000, price=150.0)
    print("[open]", op["ok"])
    if not op["ok"]:
        print(op); return
    pos, open_req, open_req_ata = op["pos"], op["req"], op["req_ata"]

    # --- double fill: fill the already-filled increase request again ---
    r = keeper.send_as_keeper([keeper.increase_ix(owner, pos, open_req, open_req_ata)], payer)
    print("[double fill of increase req]", "ok" if r["ok"] else "REJECTED", first_err(r["logs"], r.get("err")))
    out["double_fill"] = "ok" if r["ok"] else first_err(r["logs"], r.get("err"))

    # --- non-owner update: attacker signs, PDA owner is not a signer ---
    ct = flows.create_trigger(fk, payer, owner, pos, trigger_price=100.0, side="long")
    print("[trigger for adversarial]", ct["ok"])
    flows.advance(50, 150.0)
    atk = Keypair()
    keeper.fund(atk.pubkey(), 5_000_000_000)
    cust = keeper.custody_sol()
    metas = [AccountMeta(owner, False, True), AccountMeta(PERPETUALS, False, False),
             AccountMeta(POOL, False, False), AccountMeta(pos, False, False),
             AccountMeta(ct["req"], False, True), AccountMeta(CUSTODY_SOL, False, False),
             AccountMeta(Pubkey.from_string(cust["dovesAgOracle"]), False, False),
             AccountMeta(Pubkey.from_string(cust["oracle"]["oracleAccount"]), False, False),
             AccountMeta(TOKEN_PROGRAM, False, False), AccountMeta(SYSTEM_PROGRAM, False, False),
             AccountMeta(ATA_PROGRAM, False, False), AccountMeta(event_authority(), False, False),
             AccountMeta(JUP, False, False)]
    data = flows.IX_UPDATE_DECREASE_REQ2 + (0).to_bytes(8, "little") + (120_000_000).to_bytes(8, "little")
    ix = Instruction(JUP, data, metas)
    rr = Fork(payer=atk).send([ix], [atk], label="attacker_update")
    e = str(rr["err"])
    print("[non-owner update of PDA request]", "ok" if rr["ok"] else "REJECTED",
          "AccountNotSigner" if "AccountNotSigner" in e else first_err(rr["logs"], e))
    out["non_owner_update"] = "ok" if rr["ok"] else ("AccountNotSigner" if "AccountNotSigner" in e else first_err(rr["logs"], e))

    # --- attacker receiving_account on a decrease ---
    cnt = flows._counter()
    dreq = position_request_pda(pos, cnt, REQUEST_CHANGE_DECREASE); dra = ata(dreq, flows.WSOL)
    atk_ata = ata(atk.pubkey(), flows.WSOL)
    fk.set_token_account(atk.pubkey(), flows.WSOL, 0)
    data = (bytes([74, 198, 195, 86, 193, 99, 1, 79]) + (0).to_bytes(8, "little") + (0).to_bytes(8, "little")
            + (149_000_000).to_bytes(8, "little") + b"\x00" + b"\x01\x01" + cnt.to_bytes(8, "little"))
    accts = [(owner, True), (atk_ata, True), (PERPETUALS, False), (POOL, True), (pos, False),
             (dreq, True), (dra, True), (CUSTODY_SOL, False),
             (Pubkey.from_string(cust["dovesAgOracle"]), False),
             (Pubkey.from_string(cust["oracle"]["oracleAccount"]), False),
             (CUSTODY_SOL, False), (flows.WSOL, False), (JUP, False), (TOKEN_PROGRAM, False),
             (ATA_PROGRAM, False), (SYSTEM_PROGRAM, False), (event_authority(), False), (JUP, False)]
    r = flows.cpi(fk, payer, owner, [(p, w) for p, w in accts], data[:8], data[8:], label="attacker_receiving")
    e = str(r["err"])
    print("[decrease to attacker ATA]", "ok" if r["ok"] else "REJECTED", first_err(r["logs"], e))
    out["attacker_receiving"] = "ok" if r["ok"] else first_err(r["logs"], e)

    # --- A15: update trigger on a CLOSED position ---
    close = flows.close_position(fk, payer, owner, pos, price=150.0)
    print("[close position]", close["ok"], str(close.get("err"))[:100])
    pos_after = flows.read_position(fk, pos)
    print("[position after close]", pos_after)
    ut = flows.update_trigger(fk, payer, owner, pos, ct["req"], 110.0)
    print("[A15 update on closed position]", "ok" if ut["ok"] else "REJECTED", first_err(ut["logs"], ut.get("err")))
    out["a15_update_closed"] = "ok" if ut["ok"] else first_err(ut["logs"], ut.get("err"))
    out["position_closed"] = pos_after is None
    json.dump(out, open("/workspace/logs/a04_adversarial.json", "w"), indent=1, default=str)


if __name__ == "__main__":
    main()
