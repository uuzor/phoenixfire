"""Reusable fork flows: open/close a PDA position, native triggers, cancels.

Everything here runs against the Surfpool fork. The keeper legs are FORK-KEEPER:
dummy signatures + a hardcoded keeper key (see KEEPER.md).
"""
from __future__ import annotations

import base64
import sys
import time

sys.path.insert(0, "/workspace/project/tests")
sys.path.insert(0, "/workspace/project/analysis")
sys.path.insert(0, "/workspace/project/keeper_sim")
sys.path.append("/workspace/refs")

import keeper
import oracle
from harness import (ATA_PROGRAM, CUSTODY_SOL, JUP, POOL, PERPETUALS, SIDE_LONG,
                     SIDE_SHORT, SYSTEM_PROGRAM, TOKEN_PROGRAM, ata, event_authority,
                     owner_pda, position_pda, position_request_pda,
                     REQUEST_CHANGE_DECREASE, REQUEST_CHANGE_INCREASE,
                     probe_increase_ix, Fork)
from idl_parse import Idl
from raw_cpi import probe_raw_ix
from solders.pubkey import Pubkey

WSOL = Pubkey.from_string("So11111111111111111111111111111111111111112")
IDL = Idl("/workspace/refs/jupiter-perps-anchor-idl-parsing/src/idl/jupiter-perpetuals-idl-json.json")

IX_CREATE_DECREASE_REQ2 = bytes([105, 64, 201, 82, 250, 14, 109, 77])
IX_UPDATE_DECREASE_REQ2 = bytes([144, 200, 249, 255, 108, 217, 249, 116])
IX_CLOSE_REQ3 = bytes([122, 130, 33, 18, 211, 44, 161, 58])

REQ_TYPE_MARKET, REQ_TYPE_TRIGGER = 0, 1


def _u64(v):
    return int(v).to_bytes(8, "little")


def _opt_u64(v):
    return b"\x00" if v is None else b"\x01" + _u64(v)


def _opt_bool(v):
    return b"\x00" if v is None else b"\x01" + (b"\x01" if v else b"\x00")


# ------------------------------------------------------------------ oracle time


def fresh_oracle(price: float) -> None:
    """Stamp the oracle at the current fork clock so a fill will accept it."""
    oracle.set_price(price, oracle.clock_ms() // 1000)


def advance(seconds: int, price: float) -> int:
    """Move the clock forward and re-stamp the oracle at the new time."""
    oracle.travel_to(oracle.clock_ms() + seconds * 1000)
    new_s = oracle.clock_ms() // 1000
    oracle.set_price(price, new_s)
    return new_s


# ------------------------------------------------------------------ open / close


def _counter() -> int:
    return int(time.time() * 1000) % 100_000_000


def open_position(fk: Fork, payer, side=SIDE_LONG, usd=100_000_000,
                  coll=500_000_000, price=150.0, counter=None,
                  collateral=CUSTODY_SOL, mint=None):
    """Create an increase request through the probe program and have the fork
    keeper fill it. Returns a dict describing the position."""
    user = payer.pubkey()
    owner = owner_pda(user)
    custody = CUSTODY_SOL
    mint = mint or WSOL
    pos = position_pda(owner, POOL, custody, collateral, side)
    counter = counter if counter is not None else _counter()
    req = position_request_pda(pos, counter, REQUEST_CHANGE_INCREASE)
    req_ata = ata(req, mint)
    funding = ata(owner, mint)

    fk.set_account(owner, 2_000_000_000)
    fk.set_token_account(owner, mint, 2_000_000_000)
    fresh_oracle(price)

    ix = probe_increase_ix(user, owner, funding, pos, req, req_ata, custody, collateral,
                           mint, size_usd_delta=usd, collateral_token_delta=coll,
                           side=side, price_slippage=10 ** 12, counter=counter)
    r = fk.send([ix], [payer], label="open_request")
    if not r["ok"]:
        return {"ok": False, "stage": "request", "err": r["err"], "logs": r["logs"]}

    advance(5, price)
    fill = keeper.send_as_keeper([keeper.increase_ix(owner, pos, req, req_ata,
                                                     custody=custody, collateral=collateral)], payer)
    if not fill["ok"]:
        return {"ok": False, "stage": "fill", "err": fill["err"], "logs": fill["logs"]}

    return {"ok": True, "user": user, "owner": owner, "pos": pos, "req": req,
            "req_ata": req_ata, "counter": counter, "price": price,
            "position": read_position(fk, pos)}


def close_position(fk: Fork, payer, owner, pos, price=150.0, counter=None,
                   collateral=CUSTODY_SOL, mint=None):
    """Market decrease for the whole position, floored at `price` minus 100 bps."""
    counter = counter if counter is not None else _counter()
    mint = mint or WSOL
    req = position_request_pda(pos, counter, REQUEST_CHANGE_DECREASE)
    req_ata = ata(req, mint)
    receiving = ata(owner, mint)
    floor = int(price * 1_000_000 * 0.99)
    fresh_oracle(price)
    data = (bytes([74, 198, 195, 86, 193, 99, 1, 79])      # decrease_position_market_request
            + _u64(0) + _u64(0)                             # collateral, size = entire
            + _u64(floor)                                   # price floor
            + _opt_u64(None)                                # jupiter_minimum_out
            + _opt_bool(True)                               # entire_position
            + _u64(counter))
    accts = _decrease_market_accounts(owner, receiving, pos, req, req_ata,
                                      collateral=collateral, mint=mint)
    r = cpi(fk, payer, owner, accts, data[:8], data[8:], label="close_request")
    if not r["ok"]:
        return {"ok": False, "stage": "request", "err": r["err"], "logs": r["logs"]}

    advance(5, price)
    fill = keeper.send_as_keeper([keeper.decrease_ix(owner, pos, req, req_ata, receiving,
                                                     collateral=collateral)], payer)
    return {"ok": fill["ok"], "stage": "fill", "err": fill["err"],
            "logs": fill["logs"], "sig": fill["sig"]}


def _decrease_market_accounts(owner, receiving, pos, req, req_ata, collateral=None, mint=None):
    cust = keeper.custody_sol()
    return [
        (owner, True), (receiving, True),
        (PERPETUALS, False), (POOL, True), (pos, False),
        (req, True), (req_ata, True),
        (CUSTODY_SOL, False),                          # custody
        (Pubkey.from_string(cust["dovesAgOracle"]), False),
        (Pubkey.from_string(cust["oracle"]["oracleAccount"]), False),
        (collateral or CUSTODY_SOL, False),            # collateralCustody
        (mint or WSOL, False),                         # desiredMint
        (JUP, False),                                  # referral
        (TOKEN_PROGRAM, False), (ATA_PROGRAM, False), (SYSTEM_PROGRAM, False),
        (event_authority(), False), (JUP, False),
    ]


# ------------------------------------------------------------------ native trigger


def create_trigger(fk: Fork, payer, owner, pos, trigger_price: float, side=SIDE_LONG,
                   counter=None, entire=True, size_usd=0, slippage=None,
                   collateral=None, mint=None):
    """createDecreasePositionRequest2 (RequestType::Trigger) via the PDA."""
    counter = counter if counter is not None else _counter()
    mint = mint or WSOL
    req = position_request_pda(pos, counter, REQUEST_CHANGE_DECREASE)
    req_ata = ata(req, mint)
    receiving = ata(owner, mint)
    cust = keeper.custody_sol()
    data = (IX_CREATE_DECREASE_REQ2
            + _u64(0) + _u64(size_usd)                    # collateralUsdDelta, sizeUsdDelta
            + bytes([REQ_TYPE_TRIGGER])
            + _opt_u64(slippage)                          # price_slippage
            + _opt_u64(None)                              # jupiter_minimum_out
            + _opt_u64(int(trigger_price * 1_000_000))    # trigger_price
            + _opt_bool(side == "short")                  # trigger_above_threshold
            + _opt_bool(entire)                           # entire_position
            + _u64(counter))
    accts = [
        (owner, True), (receiving, True),
        (PERPETUALS, False), (POOL, True), (pos, False),
        (req, True), (req_ata, True),
        (CUSTODY_SOL, False),                          # custody
        (Pubkey.from_string(cust["dovesAgOracle"]), False),
        (Pubkey.from_string(cust["oracle"]["oracleAccount"]), False),
        (collateral or CUSTODY_SOL, False),            # collateralCustody
        (mint or WSOL, False),                         # desiredMint
        (JUP, False),                                  # referral
        (TOKEN_PROGRAM, False), (ATA_PROGRAM, False), (SYSTEM_PROGRAM, False),
        (event_authority(), False), (JUP, False),
    ]
    r = cpi(fk, payer, owner, accts, IX_CREATE_DECREASE_REQ2, data[8:], label="create_trigger")
    return {"ok": r["ok"], "req": req, "req_ata": req_ata, "counter": counter,
            "err": r["err"], "logs": r["logs"]}


def update_trigger(fk: Fork, payer, owner, pos, req, new_trigger_price: float,
                   size_usd_delta=0):
    """updateDecreasePositionRequest2 via the PDA. Only the owner may do this."""
    cust = keeper.custody_sol()
    # The shipped IDL lists 8 accounts; the live program needs the 5 tail
    # accounts as well (recovered empirically: 8 -> "account missing", +tail -> runs).
    accts = [
        (owner, True), (PERPETUALS, False), (POOL, False), (pos, False),
        (req, True), (CUSTODY_SOL, False),
        (Pubkey.from_string(cust["dovesAgOracle"]), False),
        (Pubkey.from_string(cust["oracle"]["oracleAccount"]), False),
        (TOKEN_PROGRAM, False), (SYSTEM_PROGRAM, False), (ATA_PROGRAM, False),
        (event_authority(), False), (JUP, False),
    ]
    data = _u64(size_usd_delta) + _u64(int(new_trigger_price * 1_000_000))
    r = cpi(fk, payer, owner, accts, IX_UPDATE_DECREASE_REQ2, data, label="update_trigger")
    return {"ok": r["ok"], "err": r["err"], "logs": r["logs"], "sig": r.get("sig")}


def price_floor(oracle_price_usd: float, side: str, max_slip_bps: int = 100) -> int:
    """Limit price for a decrease: floor for a long close, ceiling for a short."""
    px = int(oracle_price_usd * 1_000_000)
    if side == "short":
        return px * (10_000 + max_slip_bps) // 10_000
    return px * (10_000 - max_slip_bps) // 10_000


def cancel_request(fk: Fork, payer, owner, pos, req, req_ata, mint=WSOL):
    """closePositionRequest3 with keeper = None, called by the owner alone."""
    owner_ata = ata(owner, mint)
    accts = [
        (owner, True),            # keeper slot == owner (None path)
        (owner, True), (owner_ata, True), (POOL, True),
        (req, True), (req_ata, True), (pos, True), (CUSTODY_SOL, True),
        (mint, False), (TOKEN_PROGRAM, False), (SYSTEM_PROGRAM, False),
        (ATA_PROGRAM, False), (event_authority(), False), (JUP, False),
    ]
    r = cpi(fk, payer, owner, accts, IX_CLOSE_REQ3, b"", label="cancel_request")
    return {"ok": r["ok"], "err": r["err"], "logs": r["logs"], "sig": r.get("sig")}


# ------------------------------------------------------------------ plumbing


def cpi(fk: Fork, payer, owner, accts, disc: bytes, data: bytes, label=""):
    ix = probe_raw_ix(payer.pubkey(), owner, accts, disc, data)
    return fk.send([ix], [payer], label=label)


def read_position(fk: Fork, pos):
    a = fk.account(pos)
    if not a:
        return None
    return IDL.decode_account("Position", base64.b64decode(a["data"][0]))


def read_request(fk: Fork, req):
    a = fk.account(req)
    if not a:
        return None
    return IDL.decode_account("PositionRequest", base64.b64decode(a["data"][0]))


def lamports(fk: Fork, key):
    a = fk.account(key)
    return None if a is None else a["lamports"]

def _trigger_data(trigger_price, side, counter, size_usd=0, slippage=None):
    return (IX_CREATE_DECREASE_REQ2
            + _u64(0) + _u64(size_usd) + bytes([REQ_TYPE_TRIGGER])
            + _opt_u64(slippage) + _opt_u64(None)
            + _opt_u64(int(trigger_price * 1_000_000))
            + _opt_bool(side == "short") + _opt_bool(True) + _u64(counter))


def _trigger_accounts(owner, receiving, pos, req, req_ata, custody, collateral,
                      desired_mint, cust):
    return [owner, receiving, PERPETUALS, POOL, pos, req, req_ata, custody,
            Pubkey.from_string(cust["dovesAgOracle"]),
            Pubkey.from_string(cust["oracle"]["oracleAccount"]),
            collateral, desired_mint, JUP, TOKEN_PROGRAM, ATA_PROGRAM,
            SYSTEM_PROGRAM, event_authority(), JUP]


def _mkdirs(owner_entry, rest):
    """(pubkey, is_signer, is_writable) for a direct Jupiter instruction."""
    from solders.instruction import AccountMeta
    out = [AccountMeta(owner_entry[0], owner_entry[1], owner_entry[2])]
    for pk, w in rest:
        out.append(AccountMeta(pk, False, w))
    return out


def create_trigger_direct(owner_kp, pos, trigger_price, side=SIDE_LONG, counter=None,
                          custody=CUSTODY_SOL, collateral=CUSTODY_SOL, desired_mint=WSOL,
                          receiving=None, slippage=None):
    """Same instruction as create_trigger but signed by an EOA owner directly."""
    from solders.instruction import Instruction
    counter = counter if counter is not None else _counter()
    owner = owner_kp.pubkey()
    req = position_request_pda(pos, counter, REQUEST_CHANGE_DECREASE)
    req_ata = ata(req, desired_mint)
    receiving = receiving or ata(owner, desired_mint)
    cust = keeper.custody_sol()
    data = _trigger_data(trigger_price, side, counter, slippage=slippage)
    rest = [(receiving, True), (PERPETUALS, False), (POOL, True), (pos, False),
            (req, True), (req_ata, True), (custody, False),
            (Pubkey.from_string(cust["dovesAgOracle"]), False),
            (Pubkey.from_string(cust["oracle"]["oracleAccount"]), False),
            (collateral, False), (desired_mint, False), (JUP, False),
            (TOKEN_PROGRAM, False), (ATA_PROGRAM, False), (SYSTEM_PROGRAM, False),
            (event_authority(), False), (JUP, False)]
    ix = Instruction(JUP, data, _mkdirs((owner, True, True), rest))
    return {"ix": ix, "req": req, "req_ata": req_ata, "counter": counter}


def update_trigger_direct(owner_kp, pos, req, new_trigger_price, custody=CUSTODY_SOL,
                          size_usd_delta=0):
    from solders.instruction import Instruction
    cust = keeper.custody_sol()
    rest = [(PERPETUALS, False), (POOL, False), (pos, False), (req, True),
            (custody, False), (Pubkey.from_string(cust["dovesAgOracle"]), False),
            (Pubkey.from_string(cust["oracle"]["oracleAccount"]), False),
            (TOKEN_PROGRAM, False), (SYSTEM_PROGRAM, False), (ATA_PROGRAM, False),
            (event_authority(), False), (JUP, False)]
    data = IX_UPDATE_DECREASE_REQ2 + _u64(size_usd_delta) + _u64(int(new_trigger_price * 1_000_000))
    return Instruction(JUP, data, _mkdirs((owner_kp.pubkey(), True, True), rest))


def increase_ix_direct(owner_kp, funding, pos, req, req_ata, size, coll, side, slip, counter,
                       custody=CUSTODY_SOL, collateral=CUSTODY_SOL, mint=WSOL):
    from solders.instruction import Instruction
    data = (bytes([184, 85, 199, 24, 105, 171, 156, 56]) + _u64(size) + _u64(coll)
            + bytes([side]) + _u64(slip) + b"\x00" + _u64(counter))
    rest = [(funding, True), (PERPETUALS, False), (POOL, True), (pos, True), (req, True),
            (req_ata, True), (custody, False), (collateral, False), (mint, False),
            (JUP, False), (TOKEN_PROGRAM, False), (ATA_PROGRAM, False),
            (SYSTEM_PROGRAM, False), (event_authority(), False), (JUP, False)]
    return Instruction(JUP, data, _mkdirs((owner_kp.pubkey(), True, True), rest))
