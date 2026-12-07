"""Phoenix strategy tests against a mainnet fork.

Instructions are built by `phoenix_ix_builder` (which uses the official
phoenix-rise-ix encoders) and signed/submitted here with solders. Nothing is
mocked: the fork serves the real Phoenix program and real mainnet accounts.
"""
import base64
import json
import os
import pathlib
import subprocess
import sys
import struct
import re
import time
import urllib.request

from solders.hash import Hash
from solders.instruction import AccountMeta, Instruction
from solders.keypair import Keypair
from solders.message import Message
from solders.pubkey import Pubkey
from solders.compute_budget import set_compute_unit_limit
from solders.transaction import Transaction

RPC = os.environ.get("PHOENIX_RPC_URL") or os.environ.get("PHOENIX_FORK_RPC", "http://127.0.0.1:8899")
MAINNET = "127.0.0.1" not in RPC and "localhost" not in RPC
PHX = Pubkey.from_string("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih")
ROOT = pathlib.Path(__file__).resolve().parents[1]
BIN = ROOT / "target/debug/phoenix_ix_builder"
KEYS = ROOT / "keys"


def rpc(method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(RPC, data=body, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        out = json.loads(r.read())
    if "error" in out:
        raise RuntimeError(f"{method}: {out['error']}")
    return out["result"]


def build(cmd, payload):
    p = subprocess.run([str(BIN), cmd, json.dumps(payload)], capture_output=True, text=True)
    if p.returncode != 0:
        raise RuntimeError(f"builder {cmd}: {p.stderr.strip()}")
    return json.loads(p.stdout)["ixs"]


def read_positions(ta):
    """Chain truth: parse the trader account with the SDK's own decoder."""
    info = account(str(ta))
    if info is None:
        return {}
    p = subprocess.run([str(BIN), "read_trader", json.dumps({"data": info["data"][0]})],
                       capture_output=True, text=True)
    for line in p.stdout.splitlines():
        if '"positions"' in line:
            return {e["asset_id"]: e["base_lots"] for e in json.loads(line)["positions"]}
    return {}


def to_ix(j):
    metas = [
        AccountMeta(Pubkey.from_string(a["pubkey"]), a["is_signer"], a["is_writable"])
        for a in j["accounts"]
    ]
    return Instruction(Pubkey.from_string(j["program_id"]), base64.b64decode(j["data"]), metas)


def send(ixs, signers, label="", cu=1_400_000):
    if cu:
        ixs = [set_compute_unit_limit(cu)] + list(ixs)
    bh = rpc("getLatestBlockhash", [{"commitment": "confirmed"}])["value"]["blockhash"]
    msg = Message.new_with_blockhash(ixs, signers[0].pubkey(), Hash.from_string(bh))
    tx = Transaction.new_unsigned(msg)
    tx.sign(signers, Hash.from_string(bh))
    raw = base64.b64encode(bytes(tx)).decode()
    try:
        sig = rpc("sendTransaction", [raw, {"encoding": "base64", "preflightCommitment": "confirmed"}])
    except RuntimeError as e:
        return {"label": label, "sent": False, "error": str(e)}
    for _ in range(40):
        st = rpc("getSignatureStatuses", [[sig], {"searchTransactionHistory": True}])["value"][0]
        if st and st.get("confirmationStatus") in ("confirmed", "finalized"):
            return {
                "label": label,
                "sent": True,
                "sig": sig,
                "err": st.get("err"),
                "logs": rpc("getTransaction", [sig, {"encoding": "json", "maxSupportedTransactionVersion": 0}])
                .get("meta", {})
                .get("logMessages", []),
            }
        time.sleep(0.4)
    return {"label": label, "sent": True, "sig": sig, "err": "unconfirmed"}


def derive(seeds, program=PHX):
    return Pubkey.find_program_address(seeds, program)[0]


def trader_pda(authority, pda_index=0, sub=0):
    return derive([b"trader", bytes(authority), bytes([pda_index, sub])])


def airdrop(kp, lamports=20_000_000_000):
    _require_fork("airdrop")
    rpc("requestAirdrop", [str(kp.pubkey()), lamports])
    for _ in range(40):
        b = rpc("getBalance", [str(kp.pubkey())])["value"]
        if b >= lamports:
            return b
        time.sleep(0.3)
    raise RuntimeError("airdrop not credited")


def keypair(name):
    KEYS.mkdir(exist_ok=True)
    f = KEYS / f"{name}.json"
    if f.exists():
        return Keypair.from_json(f.read_text())
    kp = Keypair()
    f.write_text(kp.to_json())
    return kp


def cmd_register():
    kp = keypair("phoenix_trader")
    airdrop(kp)
    ta = trader_pda(kp.pubkey())
    ixs = [to_ix(j) for j in build("register_trader", {
        "payer": str(kp.pubkey()), "trader": str(kp.pubkey()), "max_positions": 128,
    })]
    res = send(ixs, [kp], "RegisterTrader")
    print(json.dumps({k: v for k, v in res.items() if k != "logs"}, indent=1))
    if res.get("logs"):
        print("\n".join(res["logs"][-8:]))
    info = rpc("getAccountInfo", [str(ta), {"encoding": "base64"}])["value"]
    print("trader_account:", ta, "exists:", info is not None,
          "len:", len(base64.b64decode(info["data"][0])) if info else 0)




SOL_MARKET = Pubkey.from_string("71Si24E4uc3oCaPbPZTozC1ptSNNqygjjebxSmErSsC2")
SOL_SPLINE = Pubkey.from_string("EVhkquLbfm5rDRXtZu9FoyDSXX5mYq2EYU6yD8zfKEqM")


def account(p):
    return rpc("getAccountInfo", [str(p), {"encoding": "base64"}])["value"]


def cmd_probe():
    cands = {
        "perp_asset_map(market)": [b"perp_asset_map", bytes(SOL_MARKET)],
        "perp_asset_map()": [b"perp_asset_map"],
        "perp_map(market)": [b"perp_map", bytes(SOL_MARKET)],
        "orderbook(market)": [b"orderbook", bytes(SOL_MARKET)],
        "spline(market)": [b"spline", bytes(SOL_MARKET)],
        "market": None,
        "spline_api": None,
    }
    for name, seeds in cands.items():
        if name == "market":
            p = SOL_MARKET
        elif name == "spline_api":
            p = SOL_SPLINE
        else:
            p = derive(seeds)
        info = account(p)
        ln = len(base64.b64decode(info["data"][0])) if info else 0
        print(f"{name:24s} {p} exists={info is not None} len={ln}")
    for base in (b"global_trader_index", b"active_trader_buffer"):
        for i in range(2):
            p = derive([base, bytes([i, 0])])
            print(f"{base.decode():22s}[{i}] {p} exists={account(p) is not None}")


PERP_ASSET_MAP = Pubkey.from_string("2nHGAaEw3D5dd4hVueaUNoygkQFmoeKqRQWnSPqSMFUC")
GTI = [str(derive([b"global_trader_index", bytes([0, 0])]))]
ATB = [str(derive([b"active_trader_buffer", bytes([0, 0])]))]


def cmd_stop():
    kp = keypair("phoenix_trader")
    ta = trader_pda(kp.pubkey())
    payload = {
        "funder": str(kp.pubkey()),
        "trader_account": str(ta),
        "position_authority": str(kp.pubkey()),
        "perp_asset_map": str(PERP_ASSET_MAP),
        "orderbook": str(SOL_MARKET),
        "spline_collection": str(SOL_SPLINE),
        "global_trader_index": GTI,
        "active_trader_buffer": ATB,
        "asset_id": 0,
        "trigger_price": 150_000_000,
        "execution_price": 140_000_000,
        "side": "ask",
        "direction": "less",
        "order_kind": "market",
    }
    ix = to_ix(build("place_stop_loss", payload)[0])
    print("ix data:", ix.data.hex(), "accounts:", len(ix.accounts))
    res = send([ix], [kp], "PlaceStopLoss")
    print(json.dumps({k: v for k, v in res.items() if k != "logs"}, indent=1))
    for line in (res.get("logs") or [])[-12:]:
        print(" ", line)


def cmd_deposit():
    kp = keypair("phoenix_trader")
    ta = trader_pda(kp.pubkey())
    ixs = [to_ix(j) for j in build("deposit_native_sol", {
        "payer": str(kp.pubkey()),
        "trader_wallet": str(kp.pubkey()),
        "trader_account": str(ta),
        "lamports": 2_000_000_000,
        "global_trader_index": GTI,
        "active_trader_buffer": ATB,
    })]
    print("deposit ixs:", len(ixs))
    res = send(ixs, [kp], "DepositNativeSol")
    print(json.dumps({k: v for k, v in res.items() if k != "logs"}, indent=1))
    for line in (res.get("logs") or [])[-10:]:
        print(" ", line)


def cmd_cancel():
    kp = keypair("phoenix_trader")
    ta = trader_pda(kp.pubkey())
    ix = to_ix(build("cancel_stop_loss", {
        "funder": str(kp.pubkey()),
        "trader_account": str(ta),
        "position_authority": str(kp.pubkey()),
        "asset_id": 0,
        "direction": "less",
    })[0])
    res = send([ix], [kp], "CancelStopLoss")
    err = res.get("error") or res.get("err")
    print(json.dumps({k: v for k, v in res.items() if k != "logs"}, indent=1)[:1200])
    logs = res.get("logs") or []
    for line in logs:
        if "Phoenix" in line or "error" in line.lower():
            print(" ", line)


def cmd_setcaps():
    kp = keypair("phoenix_trader")
    ta = trader_pda(kp.pubkey())
    ixs = [to_ix(j) for j in build("set_caps", {
        "authority": str(kp.pubkey()),
        "delegated_key": str(kp.pubkey()),
        "trader_account": str(ta),
        "global_trader_index": GTI,
        "active_trader_buffer": ATB,
    })]
    res = send(ixs, [kp], "SetTraderCapabilitiesDelegated")
    print(json.dumps({k: v for k, v in res.items() if k != "logs"}, indent=1)[:900])
    for line in (res.get("logs") or []):
        if "Phoenix" in line or "apabilit" in line:
            print(" ", line)


LOG_AUTH = Pubkey.from_string("GdxfTLSsdSY37G6fZoYtdGDSfgFnbT2EmRpuePZxWShS")
GLOBAL_CFG = Pubkey.from_string("2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ")


def cmd_exec():
    """Probe ExecuteConditionalOrders. The program's loader names the account
    type and size it expected at each index, so we use that as the oracle."""
    kp = keypair("phoenix_trader")
    ta = trader_pda(kp.pubkey())
    cond = derive([b"conditional_orders", bytes(ta)])
    spec = [
        (str(PHX), False, False),          # 0 program
        (str(LOG_AUTH), False, False),     # 1 log authority
        (str(GLOBAL_CFG), False, True),    # 2 global config (written by exec)
        (str(kp.pubkey()), True, True),    # 3 payer/crank
        (str(ta), False, True),            # 4 trader account
        (str(PERP_ASSET_MAP), False, True),# 5 perp asset map
        (GTI[0], False, True),             # 6 gti
        (ATB[0], False, True),             # 7 atb
        (str(SOL_MARKET), False, True),    # 8 orderbook
        (str(SOL_SPLINE), False, True),    # 9 spline
        (str(cond), False, True),          # 10 conditional orders
    ]
    accounts = [{"pubkey": a, "is_signer": s, "is_writable": w} for a, s, w in spec]
    ix = to_ix(build("raw", {
        "disc": "execute_conditional_orders",
        "match_limit": 10,
        "accounts": accounts,
    })[0])
    res = send([ix], [kp], "ExecuteConditionalOrders")
    print((res.get("error") or json.dumps(res.get("err")))[:3000])
    for line in (res.get("logs") or []):
        print(" ", line)


def cmd_patchcaps():
    """Fork-only: set the trader's capability bits to ALL (0x3f).

    This is fabricated chain state, not a protocol path. It exists so the
    deposit -> position -> stop-loss lifecycle can be exercised on a fork.
    """
    import struct

    kp = keypair("phoenix_trader")
    ta = trader_pda(kp.pubkey())
    info = account(ta)
    data = bytearray(base64.b64decode(info["data"][0]))
    before = struct.unpack_from("<I", data, 96)[0]
    struct.pack_into("<I", data, 96, 0x3F)
    rpc("surfnet_setAccount", [str(ta), {
        "data": bytes(data).hex(),
        "owner": info["owner"],
        "lamports": info["lamports"],
        "executable": False,
    }])
    after = struct.unpack_from("<I", base64.b64decode(account(ta)["data"][0]), 96)[0]
    print(f"capability flags: {before:#x} -> {after:#x}")


_MARKETS = None


def markets():
    """Symbol -> asset id, tick size, lot decimals, orderbook, spline (from chain)."""
    global _MARKETS
    if _MARKETS is None:
        d = account(str(PERP_ASSET_MAP))["data"][0]
        p = subprocess.run([str(BIN), "market_info", "-"], input=json.dumps({"data": d}),
                           capture_output=True, text=True)
        rows = json.loads(p.stdout.splitlines()[0])["markets"]
        _MARKETS = {}
        for r in rows:
            mm = re.match(r"AssetSymbol \{ bytes: \[([^\]]+)\], len: (\d+) \}", r["symbol"])
            n = int(mm.group(2))
            sym = "".join(chr(int(x)) for x in mm.group(1).split(",")[:n])
            mk = Pubkey.from_string(r["market"])
            _MARKETS[sym] = {"asset_id": r["asset_id"], "tick_size": r["tick_size"],
                             "decimals": r["base_lot_decimals"], "market": mk,
                             "spline": derive([b"spline", bytes(mk)])}
    return _MARKETS


def market(sym="SOL"):
    return markets()[sym]


def ticks_to_price(ticks, sym="SOL"):
    """Market ticks -> quote price, the inverse of price_ticks()."""
    m = market(sym)
    return ticks * m["tick_size"] / 10 ** (6 - m["decimals"])


def spline_mid(sym="SOL"):
    """Median active spline mid from the *fork's* spline collection.

    The live Phoenix API serves the mainnet tip, which can be far from the
    slot Surfpool cloned. Price caps must be measured against the book the
    fork will actually trade, so read the on-chain spline instead.
    """
    m = market(sym)
    info = account(str(m["spline"]))
    if info is None:
        return None
    p = subprocess.run([str(BIN), "spline_info", json.dumps({"data": info["data"][0]})],
                       capture_output=True, text=True)
    if p.returncode != 0:
        return None
    rows = json.loads(p.stdout.splitlines()[0]).get("splines", [])
    mids = sorted(r["mid_price"] for r in rows if r.get("mid_price", 0) > 0)
    if not mids:
        return None
    return ticks_to_price(mids[len(mids) // 2], sym)


def mark_price(sym="SOL"):
    try:
        mid = spline_mid(sym)
        if mid:
            return mid
    except Exception:
        pass
    last = None
    for _ in range(4):
        try:
            with urllib.request.urlopen(
                f"https://perp-api.phoenix.trade/v1/market/{sym}/mark-price", timeout=20
            ) as r:
                j = json.loads(r.read())
            if isinstance(j.get("markPrice"), dict):
                return float(j["markPrice"]["price"])
            for k in ("markPrice", "mark_price", "price"):
                if isinstance(j.get(k), (int, float)):
                    return float(j[k])
        except Exception as e:
            last = e
        time.sleep(0.4)
    raise RuntimeError(f"mark price unavailable: {last}")


def cmd_order():
    kp = keypair("phoenix_trader")
    ta = trader_pda(kp.pubkey())
    px = mark_price()
    ticks = int(px * 10_000 * 1.05)  # 5% through the book to guarantee a cross
    print(f"mark={px} price_in_ticks={ticks} lots=1")
    ix = to_ix(build("place_limit_order", {
        "trader": str(kp.pubkey()),
        "trader_account": str(ta),
        "perp_asset_map": str(PERP_ASSET_MAP),
        "orderbook": str(SOL_MARKET),
        "spline_collection": str(SOL_SPLINE),
        "global_trader_index": GTI,
        "active_trader_buffer": ATB,
        "side": "bid",
        "price_in_ticks": ticks,
        "num_base_lots": 1,
    })[0])
    res = send([ix], [kp], "PlaceLimitOrder")
    print((res.get("error") or json.dumps(res.get("err")))[:600])
    for line in (res.get("logs") or []):
        if "Phoenix" in line or "fill" in line.lower() or "position" in line.lower():
            print(" ", line)


def cmd_updatestate():
    kp = keypair("phoenix_trader")
    ta = trader_pda(kp.pubkey())
    spec = [
        (str(PHX), False, False),
        (str(LOG_AUTH), False, False),
        (str(GLOBAL_CFG), False, False),
        (str(ta), False, True),
        (str(PERP_ASSET_MAP), False, False),
        (GTI[0], False, True),
        (ATB[0], False, True),
    ]
    ix = to_ix(build("raw", {
        "disc_hex": "f98b522c7e4285dc",
        "accounts": [{"pubkey": a, "is_signer": s, "is_writable": w} for a, s, w in spec],
    })[0])
    res = send([ix], [kp], "UpdateTraderState")
    print((res.get("error") or json.dumps(res.get("err")))[:700])
    for line in (res.get("logs") or []):
        if "Phoenix" in line or "index" in line.lower():
            print(" ", line)


def _require_fork(what):
    if MAINNET:
        raise RuntimeError(f"{what} is fork-only; refusing against mainnet RPC {RPC}")


def fund(pk, lamports):
    _require_fork("fund (requestAirdrop)")
    rpc("requestAirdrop", [str(pk), lamports])
    for _ in range(30):
        b = rpc("getBalance", [str(pk)])["value"]
        if b >= lamports:
            return b
        time.sleep(0.2)
    return rpc("getBalance", [str(pk)])["value"]


def ensure_funded(kp, lamports=2_000_000_000):
    """Fork: airdrop the fee payer up to `lamports`. Mainnet: check-only —
    real SOL is never minted here; fund the payer and retry if short."""
    b = rpc("getBalance", [str(kp.pubkey())])["value"]
    if b < lamports:
        if MAINNET:
            raise RuntimeError(
                f"payer {kp.pubkey()} holds {b} lamports, needs {lamports}; "
                "fund it on mainnet and retry (no airdrop here)")
        b = fund(kp.pubkey(), lamports)
    return b


def summarize(label, res):
    err = res.get("error") or res.get("err")
    logs = res.get("logs") or []
    key = [l for l in logs if "Program log" in l or "Program failed" in l]
    print(f"\n[{label}]")
    if err:
        print("  error:", str(err)[:2000].replace("\n", " "))
    else:
        print("  ok")
    for l in key[:8]:
        print("  ", l)


def cmd_delegate():
    owner = keypair("phoenix_trader")
    session = keypair("phoenix_session")
    ta = trader_pda(owner.pubkey())
    bal = fund(session.pubkey(), 2_000_000_000)
    print(f"session {session.pubkey()} funded {bal}")

    ix = to_ix(build("delegate_trader", {
        "trader_wallet": str(owner.pubkey()),
        "trader_account": str(ta),
        "new_position_authority": str(session.pubkey()),
    })[0])
    summarize("DelegateTrader (owner signs)", send([ix], [owner], "DelegateTrader"))

    place = to_ix(build("place_stop_loss", {
        "funder": str(session.pubkey()),
        "trader_account": str(ta),
        "position_authority": str(session.pubkey()),
        "perp_asset_map": str(PERP_ASSET_MAP),
        "orderbook": str(SOL_MARKET),
        "spline_collection": str(SOL_SPLINE),
        "global_trader_index": GTI,
        "active_trader_buffer": ATB,
        "asset_id": 0,
        "trigger_price": 150_000_000,
        "execution_price": 140_000_000,
        "side": "ask",
        "direction": "less",
        "order_kind": "market",
    })[0])
    summarize("PlaceStopLoss (session key signs)", send([place], [session], "PlaceStopLoss"))

    cancel = to_ix(build("cancel_stop_loss", {
        "funder": str(session.pubkey()),
        "trader_account": str(ta),
        "position_authority": str(session.pubkey()),
        "asset_id": 0,
        "direction": "less",
    })[0])
    summarize("CancelStopLoss (session key signs)", send([cancel], [session], "CancelStopLoss"))

    place2 = to_ix(build("place_stop_loss", {
        "funder": str(owner.pubkey()),
        "trader_account": str(ta),
        "position_authority": str(owner.pubkey()),
        "perp_asset_map": str(PERP_ASSET_MAP),
        "orderbook": str(SOL_MARKET),
        "spline_collection": str(SOL_SPLINE),
        "global_trader_index": GTI,
        "active_trader_buffer": ATB,
        "asset_id": 0,
        "trigger_price": 150_000_000,
        "execution_price": 140_000_000,
        "side": "ask",
        "direction": "less",
        "order_kind": "market",
    })[0])
    cancel_old = to_ix(build("cancel_stop_loss", {
        "funder": str(owner.pubkey()),
        "trader_account": str(ta),
        "position_authority": str(owner.pubkey()),
        "asset_id": 0,
        "direction": "less",
    })[0])
    summarize("CancelStopLoss (old owner after delegation)", send([cancel_old], [owner], "CancelStopLoss"))

    summarize("PlaceStopLoss (old owner after delegation)", send([place2], [owner], "PlaceStopLoss"))


def cmd_authority():
    """Fabricate the 328-byte StopLosses account so CancelStopLoss gets past the
    loader, then compare the session key against the old owner."""
    owner = keypair("phoenix_trader")
    session = keypair("phoenix_session")
    ta = trader_pda(owner.pubkey())
    sl = "5ha7KD9WbspxFM3HWyn2fW8erUYnSMqYr4GoTx8x9DSv"
    rpc("surfnet_setAccount", [sl, {
        "data": "00" * 328,
        "owner": str(PHX),
        "lamports": 5_000_000,
        "executable": False,
    }])
    print("stop_losses account seeded:", len(account(sl)["data"][0]) if account(sl) else None)

    for label, who in (("session key", session), ("old owner", owner)):
        ix = to_ix(build("cancel_stop_loss", {
            "funder": str(who.pubkey()),
            "trader_account": str(ta),
            "position_authority": str(who.pubkey()),
            "asset_id": 0,
            "direction": "less",
        })[0])
        res = send([ix], [who], "CancelStopLoss")
        err = res.get("error") or res.get("err")
        logs = res.get("logs") or []
        print(f"\n[{label}]")
        print("  err:", str(err)[:700].replace("\n", " "))
        for l in logs:
            if "Unauthorized" in l or "Phoenix" in l or "assert" in l or "Invalid" in l or "not the" in l:
                print("  ", l)


def cmd_flight():
    builder = keypair("phoenix_trader")
    bta = trader_pda(builder.pubkey())
    onboarder = keypair("phoenix_onboarder")
    user = keypair("phoenix_user")
    payer = keypair("payer")
    fund(onboarder.pubkey(), 1_000_000_000)
    fund(payer.pubkey(), 5_000_000_000)

    gc = base64.b64decode(account(GLOBAL_CFG)["data"][0])
    risk = Pubkey.from_bytes(gc[72:104])
    market = Pubkey.from_bytes(gc[104:136])
    print("risk_authority  :", risk)
    print("market_authority:", market)

    summarize("RegisterBuilder", send([to_ix(build("register_builder", {
        "trader_authority": str(builder.pubkey()),
        "trader_account": str(bta),
        "trader_pda_index": 0,
        "subaccount_index": 0,
        "fee_bps": 10,
    })[0])], [builder], "RegisterBuilder"))

    summarize("SetOnboarderSigner", send([to_ix(build("set_onboarder_signer", {
        "builder_authority": str(builder.pubkey()),
        "signer": str(onboarder.pubkey()),
    })[0])], [builder], "SetOnboarderSigner"))

    # fork-only: the docs say a registered builder gets a default allowance, but
    # on-chain registration leaves the counter at 0. Grant it here so the rest of
    # the lifecycle can be exercised.
    flight = Pubkey.from_string("F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W")
    bstate = Pubkey.find_program_address(
        [bytes(PHX), bytes(builder.pubkey()), b"builder_state"], flight)[0]
    binfo = account(bstate)
    bd = bytearray(base64.b64decode(binfo["data"][0]))
    before = struct.unpack_from("<Q", bd, 120)[0]
    struct.pack_into("<Q", bd, 120, 5)
    rpc("surfnet_setAccount", [str(bstate), {
        "data": bytes(bd).hex(), "owner": binfo["owner"],
        "lamports": binfo["lamports"], "executable": False}])
    after = struct.unpack_from("<Q", base64.b64decode(account(bstate)["data"][0]), 120)[0]
    print(f"onboarding budget: {before} -> {after}")

    summarize("OnboardTrader", send([to_ix(build("onboard_trader", {
        "builder_authority": str(builder.pubkey()),
        "onboarder_signer": str(onboarder.pubkey()),
        "payer": str(payer.pubkey()),
        "trader_wallet": str(user.pubkey()),
        "risk_authority": str(risk),
        "market_authority": str(market),
        "max_positions": 128,
        "trader_preference_bits": 0,
        "global_trader_index": GTI,
        "active_trader_buffer": ATB,
    })[0])], [onboarder, payer], "OnboardTrader"))

    uta = trader_pda(user.pubkey())
    info = account(uta)
    print("\nuser trader:", uta)
    print("  exists:", info is not None, "len:", len(base64.b64decode(info["data"][0])) if info else None)
    if info:
        d = base64.b64decode(info["data"][0])
        print("  caps @96:", hex(struct.unpack_from("<I", d, 96)[0]))
        print("  position_authority @120:", Pubkey.from_bytes(d[120:152]))
    for name, addr in (("ATB0", ATB[0]), ("GTI0", GTI[0])):
        buf = base64.b64decode(account(addr)["data"][0])
        print(f"  seated in {name}:", bytes(uta) in buf)


def cmd_user():
    """Full lifecycle for the onboarded trader: deposit, trade, stop, delegate."""
    user = keypair("phoenix_user")
    ta = trader_pda(user.pubkey())
    fund(user.pubkey(), 5_000_000_000)

    res = send([to_ix(j) for j in build("deposit_native_sol", {
        "payer": str(user.pubkey()), "trader_wallet": str(user.pubkey()),
        "trader_account": str(ta), "lamports": 2_000_000_000,
        "global_trader_index": GTI, "active_trader_buffer": ATB,
    })], [user], "Deposit")
    summarize("Deposit 2 SOL (onboarded)", res)

    cond, cond_res = ensure_cond(ta, user)
    summarize("CreateConditionalOrders", cond_res or {"label": "CreateCond",
                                                      "sent": True, "err": None})
    print("  conditional_orders:", cond)

    px = mark_price()
    summarize("UpdateSplinePrice", send([to_ix(build("update_spline_price", {
        "signer": str(user.pubkey()), "trader_account": str(ta),
        "spline_collection": str(SOL_SPLINE),
        "new_mid_price": int(px * 1_000_000),
    })[0])], [user], "UpdateSplinePrice"))

    ticks = int(px * 10_000 * 1.05)
    summarize("PlaceLimitOrder", send([to_ix(build("place_limit_order", {
        "trader": str(user.pubkey()), "trader_account": str(ta),
        "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(SOL_MARKET),
        "spline_collection": str(SOL_SPLINE), "global_trader_index": GTI,
        "active_trader_buffer": ATB, "side": "bid",
        "price_in_ticks": ticks, "num_base_lots": 1,
    })[0])], [user], "PlaceLimitOrder"))

    summarize("PlaceStopLoss", send([to_ix(build("place_stop_loss", {
        "funder": str(user.pubkey()), "trader_account": str(ta),
        "position_authority": str(user.pubkey()),
        "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(SOL_MARKET),
        "spline_collection": str(SOL_SPLINE), "global_trader_index": GTI,
        "active_trader_buffer": ATB, "asset_id": 0,
        "trigger_price": 150_000_000, "execution_price": 140_000_000,
        "side": "ask", "direction": "less", "order_kind": "market",
    })[0])], [user], "PlaceStopLoss"))


# A cloned account's slot fields are mainnet slots from when Surfpool fetched
# it. Anchor the rewrite window to the fork's *current* slot instead of a
# hardcoded range, otherwise the harness silently rots as mainnet advances.
# The window is wide enough to cover a multi-day-old clone and narrow enough
# that SOL prices (~150M micro-USD) and lamport balances (~1e9) are untouched.
_SLOT_BACK = 1_000_000


def _in_slot_window(value, cur):
    return cur - _SLOT_BACK <= value <= cur + 1_000


def _patch_data_slots(d, cur):
    """Rewrite every slot-like u64 in `d` to `cur`; return how many changed."""
    hits = 0
    for i in range(0, len(d) - 8):
        if _in_slot_window(struct.unpack_from("<Q", d, i)[0], cur):
            struct.pack_into("<Q", d, i, cur)
            hits += 1
    return hits


def cmd_refresh():
    """Fork-only: the cloned spline's last_update_slot is stale because surfpool
    outruns mainnet. Rewrite those slot fields to 'now' so the mark price reads
    as fresh, then place the order and the stop."""
    user = keypair("phoenix_user")
    ta = trader_pda(user.pubkey())
    cur = rpc("getSlot", [])
    total = 0
    for addr in (SOL_SPLINE, SOL_MARKET, PERP_ASSET_MAP):
        info = account(addr)
        d = bytearray(base64.b64decode(info["data"][0]))
        total += _patch_data_slots(d, cur)
        rpc("surfnet_setAccount", [str(addr), {
            "data": bytes(d).hex(), "owner": info["owner"],
            "lamports": info["lamports"], "executable": False}])
    print(f"patched {total} slot fields -> {cur}")

    px = mark_price()
    summarize("PlaceLimitOrder", send([to_ix(build("place_limit_order", {
        "trader": str(user.pubkey()), "trader_account": str(ta),
        "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(SOL_MARKET),
        "spline_collection": str(SOL_SPLINE), "global_trader_index": GTI,
        "active_trader_buffer": ATB, "side": "bid",
        "price_in_ticks": int(px * 10_000 * 1.05), "num_base_lots": 1,
    })[0])], [user], "PlaceLimitOrder"))

    summarize("PlaceStopLoss", send([to_ix(build("place_stop_loss", {
        "funder": str(user.pubkey()), "trader_account": str(ta),
        "position_authority": str(user.pubkey()),
        "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(SOL_MARKET),
        "spline_collection": str(SOL_SPLINE), "global_trader_index": GTI,
        "active_trader_buffer": ATB, "asset_id": 0,
        "trigger_price": int(px * 0.9 * 1_000_000),
        "execution_price": int(px * 0.85 * 1_000_000),
        "side": "ask", "direction": "less", "order_kind": "market",
    })[0])], [user], "PlaceStopLoss"))


def _patch_slots(syms=("SOL",)):
    """Rewrite cloned account slots to 'now'.

    Only the requested markets are touched: rewriting a 1.2 MB orderbook is
    expensive, and most tests trade SOL only.

    Fork-only: calls surfnet_setAccount, which does not exist on mainnet.
    """
    _require_fork("slot patching")
    cur = rpc("getSlot", [])
    ms = markets()
    addrs = [PERP_ASSET_MAP]
    for sym in syms:
        addrs += [ms[sym]["spline"], ms[sym]["market"]]
    for addr in dict.fromkeys(addrs):
        info = account(addr)
        d = bytearray(base64.b64decode(info["data"][0]))
        _patch_data_slots(d, cur)
        rpc("surfnet_setAccount", [str(addr), {"data": bytes(d).hex(),
            "owner": info["owner"], "lamports": info["lamports"], "executable": False}])
    return cur


def _stop_ix(user, ta, who, px, trigger_mult):
    return _stop_ix_at(user, ta, who, int(px * trigger_mult * 1_000_000))


def _cancel_ix(ta, funder, signer):
    """Cancel the conditional order slot (both trigger legs)."""
    return to_ix(build("cancel_conditional_order", {
        "trader_account": str(ta), "trader_wallet": str(signer.pubkey()),
        "position_authority": str(signer.pubkey()), "orderbook": str(SOL_MARKET),
        "trader_conditional_orders": str(derive([b"conditional_orders", bytes(ta)])),
        "conditional_order_index": 1, "disable_first": True, "disable_second": True,
    })[0])


def cmd_ratchet():
    """Architecture B core: delegate, then cancel-and-replace as the session key."""
    user = keypair("phoenix_user")
    session = keypair("phoenix_session2")
    ta = trader_pda(user.pubkey())
    fund(session.pubkey(), 2_000_000_000)
    _patch_slots()
    px = mark_price()

    summarize("DelegateTrader (user -> session)", send([to_ix(build("delegate_trader", {
        "trader_wallet": str(user.pubkey()), "trader_account": str(ta),
        "new_position_authority": str(session.pubkey()),
    })[0])], [user], "DelegateTrader"))

    summarize("PlaceStopLoss (session key, funder=user)", send(
        [_stop_ix(user, ta, session, px, 0.95)], [session], "Place-1"))
    summarize("CancelStopLoss (session key, refund->session)",
              send([_cancel_ix(ta, session, session)], [session], "Cancel"))
    summarize("PlaceStopLoss (session key, ratcheted up)", send(
        [_stop_ix(user, ta, session, px, 0.97)], [session], "Place-2"))
    summarize("CancelStopLoss (old owner, expect rejection)",
              send([_cancel_ix(ta, user, user)], [user], "Cancel-old"))


def cmd_withdraw():
    """Can the delegated session key move collateral out? Expected: no."""
    user = keypair("phoenix_user")
    session = keypair("phoenix_session2")
    ta = trader_pda(user.pubkey())
    gc = base64.b64decode(account(GLOBAL_CFG)["data"][0])
    wq = str(Pubkey.from_bytes(gc[472:504]))
    print("withdraw_queue:", wq)

    def ix(who):
        return to_ix(build("withdraw_native_sol", {
            "trader": str(who.pubkey()), "trader_account": str(ta),
            "perp_asset_map": str(PERP_ASSET_MAP), "destination": str(who.pubkey()),
            "withdraw_queue": wq, "global_trader_index": GTI,
            "active_trader_buffer": ATB, "amount": 500_000_000,
        })[0])

    summarize("Withdraw (session key signs)", send([ix(session)], [session], "Withdraw-session"))
    summarize("Withdraw (user signs)", send([ix(user)], [user], "Withdraw-user"))


def cmd_atomic():
    """Can cancel+replace go in ONE transaction? If yes, the ratchet has no
    unprotected window between cancelling the old stop and placing the new one."""
    user = keypair("phoenix_user")
    session = keypair("phoenix_session2")
    ta = trader_pda(user.pubkey())
    fund(session.pubkey(), 1_000_000_000)
    _patch_slots()
    px = mark_price()

    # make sure a stop exists to replace
    summarize("PlaceStopLoss (baseline)", send(
        [_stop_ix(user, ta, session, px, 0.95)], [session], "Place-0"))

    ixs = [_cancel_ix(ta, session, session),
           _stop_ix(user, ta, session, px, 0.97)]
    summarize("ATOMIC cancel+replace in one tx", send(ixs, [session], "AtomicRatchet"))


def _stop_ix_at(user, ta, who, trigger):
    """Stop as a conditional order (the legacy stop-loss account is deprecated)."""
    return to_ix(build("place_position_conditional_order", {
        "payer": str(who.pubkey()), "trader_account": str(ta),
        "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(SOL_MARKET),
        "spline_collection": str(SOL_SPLINE), "global_trader_index": GTI,
        "active_trader_buffer": ATB, "trader_wallet": str(who.pubkey()),
        "trader_conditional_orders": str(derive([b"conditional_orders", bytes(ta)])),
        "asset_id": 0,
        "less_trigger_order": {"direction": "less", "side": "ask",
            "order_kind": "market", "trigger_price": trigger,
            "execution_price": int(trigger * 0.97)},
        "size_percent": 100,
    })[0])


def cmd_loop():
    """Engine -> adapter -> chain: drive tape_runner, execute each ratchet
    atomically as the delegated session key."""
    user = keypair("phoenix_user")
    session = keypair("phoenix_session2")
    ta = trader_pda(user.pubkey())
    _patch_slots()

    entry = 66.0
    trail_bps = 200
    initial = int(entry * (1 - trail_bps / 10_000) * 1_000_000)
    summarize("Initial stop", send([_stop_ix_at(user, ta, session, initial)], [session], "Place-init"))
    live = initial

    p = subprocess.Popen(["./target/debug/tape_runner", "long", str(entry),
                          str(trail_bps), "2", "60", "100"],
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    now = int(time.time())
    tape = [66.0, 66.4, 66.6, 66.3, 65.9, 65.9]
    for i, px in enumerate(tape):
        p.stdin.write(f"{now},{now},{px},5\n")
        p.stdin.flush()
        j = json.loads(p.stdout.readline())
        acts = j["actions"]
        print(f"  tick {i} px={px} trigger={j['trigger']} gate={j['gate']} actions={acts}")
        for a in acts:
            if a["kind"] != "update_trigger":
                continue
            trig = a["trigger"]
            if trig <= live:
                print("    refused: not an improvement")
                continue
            summarize(f"  ratchet -> {trig}", send(
                [_cancel_ix(ta, session, session), _stop_ix_at(user, ta, session, trig)],
                [session], "AtomicRatchet"))
            live = trig
    p.stdin.close()
    print("final live trigger:", live)
    # stale tick must produce no action
    p2 = subprocess.Popen(["./target/debug/tape_runner", "long", str(entry),
                           str(trail_bps), "2", "60", "100"],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    p2.stdin.write(f"{now},{now-120},66.6,5\n")
    p2.stdin.flush()
    j = json.loads(p2.stdout.readline())
    print("stale tick ->", j["gate"], "actions:", j["actions"])
    p2.stdin.close()


def cmd_crossed():
    """Does PlaceStopLoss accept a trigger already through the mark?"""
    user = keypair("phoenix_user")
    session = keypair("phoenix_session2")
    ta = trader_pda(user.pubkey())
    _patch_slots()
    px = mark_price()
    trig = int(px * 1.02 * 1_000_000)
    print("mark", px, "crossed trigger", trig)
    summarize("PlaceStopLoss (crossed)", send(
        [_stop_ix_at(user, ta, session, trig)], [session], "Crossed"))


def cmd_execproof():
    """Make a stop actually fire. Fork-only: the market authority lives in the
    global config, so point it at a key we hold, place a crossed stop, and call
    ExecuteConditionalOrders."""
    user = keypair("phoenix_user")
    session = keypair("phoenix_session2")
    crank = keypair("phoenix_crank")
    ta = trader_pda(user.pubkey())
    fund(crank.pubkey(), 2_000_000_000)
    _patch_slots()

    gc = bytearray(base64.b64decode(account(GLOBAL_CFG)["data"][0]))
    old = Pubkey.from_bytes(bytes(gc[104:136]))
    gc[104:136] = bytes(crank.pubkey())
    info = account(GLOBAL_CFG)
    rpc("surfnet_setAccount", [str(GLOBAL_CFG), {"data": bytes(gc).hex(),
        "owner": info["owner"], "lamports": info["lamports"], "executable": False}])
    now = Pubkey.from_bytes(bytes(base64.b64decode(account(GLOBAL_CFG)["data"][0])[104:136]))
    print(f"market_authority: {old} -> {now}")

    px = mark_price()
    trig = int(px * 1.02 * 1_000_000)
    summarize("Place crossed stop", send([_stop_ix_at(user, ta, session, trig)], [session], "Crossed"))

    cond = derive([b"conditional_orders", bytes(ta)])
    spec = [
        (str(PHX), False, False), (str(LOG_AUTH), False, False),
        (str(GLOBAL_CFG), False, True), (str(crank.pubkey()), True, True),
        (str(ta), False, True), (str(PERP_ASSET_MAP), False, True),
        (GTI[0], False, True), (ATB[0], False, True),
        (str(SOL_MARKET), False, True), (str(SOL_SPLINE), False, True),
        (str(cond), False, True),
    ]
    ix = to_ix(build("raw", {"disc": "execute_conditional_orders", "match_limit": 10,
        "accounts": [{"pubkey": a, "is_signer": sg, "is_writable": w} for a, sg, w in spec]})[0])
    summarize("ExecuteConditionalOrders (our key as market authority)",
              send([ix], [crank], "Execute"))


def cmd_execproof():
    """Make a stop fire. Fork-only: patch the global config's market authority
    to a key we hold, then crank ExecuteConditionalOrders with a crossed stop."""
    user = keypair("phoenix_user")
    session = keypair("phoenix_session2")
    crank = keypair("phoenix_crank")
    payer = keypair("payer")
    builder = keypair("phoenix_trader")
    onboarder = keypair("phoenix_onboarder")
    ta = trader_pda(user.pubkey())
    cta = trader_pda(crank.pubkey())
    fund(crank.pubkey(), 3_000_000_000)
    fund(payer.pubkey(), 5_000_000_000)
    _patch_slots()

    gc = bytearray(base64.b64decode(account(GLOBAL_CFG)["data"][0]))
    risk = Pubkey.from_bytes(bytes(gc[72:104]))
    market = Pubkey.from_bytes(bytes(gc[104:136]))

    if account(cta) is None:
        summarize("Onboard crank trader", send([to_ix(build("onboard_trader", {
            "builder_authority": str(builder.pubkey()),
            "onboarder_signer": str(onboarder.pubkey()),
            "payer": str(payer.pubkey()), "trader_wallet": str(crank.pubkey()),
            "risk_authority": str(risk), "market_authority": str(market),
            "max_positions": 128, "trader_preference_bits": 0,
            "global_trader_index": GTI, "active_trader_buffer": ATB,
        })[0])], [onboarder, payer], "Onboard-crank"))

    gc[104:136] = bytes(crank.pubkey())
    info = account(GLOBAL_CFG)
    rpc("surfnet_setAccount", [str(GLOBAL_CFG), {"data": bytes(gc).hex(),
        "owner": info["owner"], "lamports": info["lamports"], "executable": False}])
    print("market_authority ->", Pubkey.from_bytes(bytes(base64.b64decode(
        account(GLOBAL_CFG)["data"][0])[104:136])))

    px = mark_price()
    summarize("Place crossed stop", send(
        [_stop_ix_at(user, ta, session, int(px * 1.02 * 1_000_000))], [session], "Crossed"))

    cond = derive([b"conditional_orders", bytes(ta)])
    spec = [
        (str(PHX), False, False), (str(LOG_AUTH), False, False),
        (str(GLOBAL_CFG), False, True), (str(cta), False, True),
        (str(ta), False, True), (str(PERP_ASSET_MAP), False, True),
        (GTI[0], False, True), (ATB[0], False, True),
        (str(SOL_MARKET), False, True), (str(SOL_SPLINE), False, True),
        (str(cond), False, True),
    ]
    ix = to_ix(build("raw", {"disc": "execute_conditional_orders", "match_limit": 10,
        "accounts": [{"pubkey": a, "is_signer": sg, "is_writable": w} for a, sg, w in spec]})[0])
    summarize("ExecuteConditionalOrders", send([ix], [crank], "Execute"))


def _tp_ix(session, ta, trigger):
    return to_ix(build("place_position_conditional_order", {
        "payer": str(session.pubkey()), "trader_account": str(ta),
        "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(SOL_MARKET),
        "spline_collection": str(SOL_SPLINE), "global_trader_index": GTI,
        "active_trader_buffer": ATB, "trader_wallet": str(session.pubkey()),
        "trader_conditional_orders": str(derive([b"conditional_orders", bytes(ta)])),
        "asset_id": 0,
        "greater_trigger_order": {"direction": "greater", "side": "ask",
            "order_kind": "market", "trigger_price": trigger,
            "execution_price": trigger},
        "size_percent": 100,
    })[0])


def cmd_tploop():
    """Trailing take-profit end to end: arm, ratchet, then report the cross."""
    user = keypair("phoenix_user")
    session = keypair("phoenix_session2")
    ta = trader_pda(user.pubkey())
    _patch_slots()
    entry = 68.0
    cond = derive([b"conditional_orders", bytes(ta)])
    if account(cond) is None:
        summarize("Create conditional-orders account", send([to_ix(build(
            "create_conditional_orders_account", {
                "payer": str(session.pubkey()), "trader_wallet": str(session.pubkey()),
                "trader_account": str(ta),
                "trader_conditional_orders": str(cond), "capacity": 16,
            })[0])], [session], "CreateCond"))

    p = subprocess.Popen(["./target/debug/tp_runner", "long", str(entry),
                          "100", "50", "25", "2", "60", "100"],
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    now = int(time.time())
    tape = [68.0, 68.7, 69.2, 69.0, 69.5, 68.4]
    live = 0
    for i, px in enumerate(tape):
        p.stdin.write(f"{now},{now},{px},5\n")
        p.stdin.flush()
        j = json.loads(p.stdout.readline())
        print(f"  tick {i} px={px} trigger={j['trigger']} crossed={j['crossed']} actions={j['actions']}")
        for a in j["actions"]:
            if a["kind"] != "update_take_profit":
                continue
            trig = a["trigger"]
            if trig <= live:
                print("    refused: not an improvement")
                continue
            summarize(f"  TP place/replace -> {trig}", send([_tp_ix(session, ta, trig)], [session], "TP"))
            live = trig
        if j["crossed"]:
            print("    TP crossed: reduce at market would fire here")
    p.stdin.close()
    print("final TP trigger:", live)


def cmd_reduce():
    """Can a delegated session key place a reduce-only market order?"""
    user = keypair("phoenix_user")
    session = keypair("phoenix_session2")
    ta = trader_pda(user.pubkey())
    _patch_slots()

    def ix(who):
        return to_ix(build("place_market_order", {
            "trader": str(who.pubkey()), "trader_account": str(ta),
            "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(SOL_MARKET),
            "spline_collection": str(SOL_SPLINE), "global_trader_index": GTI,
            "active_trader_buffer": ATB, "side": "ask", "num_base_lots": 1,
            "reduce_only": True,
        })[0])

    summarize("Reduce-only market order (session key)", send([ix(session)], [session], "Reduce-session"))
    summarize("Reduce-only market order (user)", send([ix(user)], [user], "Reduce-user"))


def cmd_open():
    """Decisive: can the delegated session key OPEN exposure (non-reduce-only)?"""
    user = keypair("phoenix_user")
    session = keypair("phoenix_session2")
    ta = trader_pda(user.pubkey())
    _patch_slots()

    def ix(who, side, reduce):
        return to_ix(build("place_market_order", {
            "trader": str(who.pubkey()), "trader_account": str(ta),
            "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(SOL_MARKET),
            "spline_collection": str(SOL_SPLINE), "global_trader_index": GTI,
            "active_trader_buffer": ATB, "side": side, "num_base_lots": 1,
            "reduce_only": reduce,
        })[0])

    summarize("OPEN long, session key, NOT reduce-only",
              send([ix(session, "bid", False)], [session], "Open-session"))
    summarize("OPEN long again, session key",
              send([ix(session, "bid", False)], [session], "Open-session-2"))


def cmd_orphan():
    """Place a stop as the session key, revoke, then see who can cancel it."""
    user = keypair("phoenix_user")
    session = keypair("phoenix_session2")
    ta = trader_pda(user.pubkey())
    _patch_slots()
    px = mark_price()

    summarize("User opens 1 lot", send([to_ix(build("place_market_order_open", {
        "trader": str(user.pubkey()), "trader_account": str(ta),
        "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(SOL_MARKET),
        "spline_collection": str(SOL_SPLINE), "global_trader_index": GTI,
        "active_trader_buffer": ATB, "side": "bid", "num_base_lots": 1,
    })[0])], [user], "Open"))

    summarize("Session places stop (funded by session)", send(
        [_stop_ix_at(user, ta, session, int(px * 0.95 * 1_000_000))], [session], "Stop"))

    summarize("User revokes delegation", send([to_ix(build("delegate_trader", {
        "trader_wallet": str(user.pubkey()), "trader_account": str(ta),
        "new_position_authority": str(user.pubkey()),
    })[0])], [user], "Revoke"))

    summarize("Session tries to cancel (expect denial)", send(
        [_cancel_ix(ta, session, session)], [session], "Cancel-session"))
    summarize("User tries to cancel (expect funder mismatch)", send(
        [_cancel_ix(ta, user, user)], [user], "Cancel-user"))

    summarize("User closes the position directly (escape hatch)", send(
        [to_ix(build("place_market_order", {
            "trader": str(user.pubkey()), "trader_account": str(ta),
            "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(SOL_MARKET),
            "spline_collection": str(SOL_SPLINE), "global_trader_index": GTI,
            "active_trader_buffer": ATB, "side": "ask", "num_base_lots": 1,
            "reduce_only": True,
        })[0])], [user], "Close"))


GLOBAL_CONFIG = Pubkey.from_string("2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ")
STOP_LOSS_PERMISSION = 1 << 2
POSITION_AUTHORITY = 1 << 13


def permission_pda(authority, user):
    return Pubkey.find_program_address(
        [b"permission", bytes(authority), bytes(user)], PHX)[0]


def _create_permission_ix(payer, authority, user):
    return to_ix(build("create_permission", {
        "payer": str(payer),
        "authority": str(authority),
        "user": str(user),
    })[0])


def _set_permission_ix(authority, user, permission, expires_at=None, actions=None):
    payload = {
        "authority": str(authority),
        "user": str(user),
        "permission": int(permission),
    }
    if expires_at is not None:
        payload["expires_at"] = int(expires_at)
    if actions is not None:
        payload["actions"] = int(actions)
    return to_ix(build("set_permission", payload)[0])


def _revoke_permission_ix(authority, user):
    return to_ix(build("revoke_permission", {
        "authority": str(authority),
        "user": str(user),
    })[0])


NO_EXPIRY = 4102444800  # 2100-01-01; set_permission cannot clear an expiry once set


def ensure_cond(trader_account, payer_kp):
    """Create the per-trader conditional-orders account if it does not exist.

    Phoenix allocates it lazily only on some onboarding paths; the stop-loss
    instruction requires it to already exist.
    """
    cond = derive([b"conditional_orders", bytes(trader_account)])
    if account(str(cond)) is not None:
        return cond, None
    res = send([to_ix(build("create_conditional_orders_account", {
        "payer": str(payer_kp.pubkey()), "trader_wallet": str(payer_kp.pubkey()),
        "trader_account": str(trader_account),
        "trader_conditional_orders": str(cond), "capacity": 16,
    })[0])], [payer_kp], "CreateCond")
    return cond, res


def ensure_permission(auth_kp, user_pk, bits, expires_at=NO_EXPIRY, actions=None):
    """Create the permission account if needed and set its bitmask."""
    pp = permission_pda(auth_kp.pubkey(), user_pk)
    if account(str(pp)) is None:
        send([_create_permission_ix(auth_kp.pubkey(), auth_kp.pubkey(), user_pk)],
             [auth_kp], "CreatePermission")
    send([_set_permission_ix(auth_kp.pubkey(), user_pk, bits, expires_at, actions)],
         [auth_kp], "SetPermission")
    return pp


def permission_state(user_pk, signer_pk):
    """Read the permission account: (bits, expires_at, actions_left) or None.

    Layout: bits at offset 80, expiry at 88, remaining actions at 96.
    `actions_left == u64::MAX` means unlimited.
    """
    acct = account(str(permission_pda(user_pk, signer_pk)))
    if acct is None:
        return None
    d = base64.b64decode(acct["data"][0])
    return (
        struct.unpack_from("<Q", d, 80)[0],
        struct.unpack_from("<q", d, 88)[0],
        struct.unpack_from("<Q", d, 96)[0],
    )


def permission_bits(user_pk, signer_pk):
    """Read the bitmask back from the permission account (u64 at offset 80)."""
    state = permission_state(user_pk, signer_pk)
    return None if state is None else state[0]


def revoke_session(auth_kp, session_pk, trader_account):
    """Atomic revoke: reset the delegation and zero the session's permission bits.

    The permission PDA is keyed by (authority, session), so passing the wrong
    pair silently zeroes a different account. Both instructions are signed by
    the wallet, so a partial revoke cannot land.
    """
    ixs = [
        to_ix(build("delegate_trader", {
            "trader_wallet": str(auth_kp.pubkey()),
            "trader_account": str(trader_account),
            "new_position_authority": str(auth_kp.pubkey())})[0]),
        _set_permission_ix(auth_kp.pubkey(), session_pk, 0),
    ]
    return send(ixs, [auth_kp], "RevokeSession")


# ExecuteConditionalOrders is blocked for a delegate ("Permission account
# authority mismatch"). This helper exists only to reproduce that on a fork and
# must never be called from product code.
FORK_ONLY = True


def _execute_cond_ix(executor, permission, ta, index, direction):
    """FORK-ONLY. Delegated conditional execution is blocked on mainnet."""
    data = bytes([101, 214, 110, 0, 190, 226, 177, 236]) + bytes([index, direction])
    metas = [
        AccountMeta(PHX, False, False), AccountMeta(LOG_AUTH, False, False),
        AccountMeta(GLOBAL_CONFIG, False, True),
        AccountMeta(executor, True, False),
        AccountMeta(permission, False, True),
        AccountMeta(ta, False, True),
        AccountMeta(PERP_ASSET_MAP, False, True),
    ]
    metas += [AccountMeta(Pubkey.from_string(p), False, True) for p in GTI]
    metas += [AccountMeta(Pubkey.from_string(p), False, True) for p in ATB]
    metas += [
        AccountMeta(SOL_MARKET, False, True),
        AccountMeta(SOL_SPLINE, False, True),
        AccountMeta(derive([b"conditional_orders", bytes(ta)]), False, True),
    ]
    return Instruction(PHX, data, metas)


def _cond_ix(who, ta, trigger, direction="less", size_percent=100):
    return to_ix(build("place_position_conditional_order", {
        "payer": str(who.pubkey()), "trader_account": str(ta),
        "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(SOL_MARKET),
        "spline_collection": str(SOL_SPLINE), "global_trader_index": GTI,
        "active_trader_buffer": ATB, "trader_wallet": str(who.pubkey()),
        "trader_conditional_orders": str(derive([b"conditional_orders", bytes(ta)])),
        "asset_id": 0,
        ("less_trigger_order" if direction == "less" else "greater_trigger_order"): {
            "direction": direction, "side": "ask", "order_kind": "market",
            "trigger_price": trigger, "execution_price": trigger},
        "size_percent": size_percent,
    })[0])


def cmd_fire():
    """Does ExecuteConditionalOrders actually close the position?

    The cross is simulated by placing the trigger already past the mark, since
    the fork's spline mid-price is not at a findable offset.
    """
    user = keypair("phoenix_user")
    session = keypair("phoenix_session2")
    ta = trader_pda(user.pubkey())
    _patch_slots()
    px = mark_price()

    summarize("User opens 1 lot", send([to_ix(build("place_market_order_open", {
        "trader": str(user.pubkey()), "trader_account": str(ta),
        "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(SOL_MARKET),
        "spline_collection": str(SOL_SPLINE), "global_trader_index": GTI,
        "active_trader_buffer": ATB, "side": "bid", "num_base_lots": 1,
    })[0])], [user], "Open"))

    summarize("Place crossed stop (trigger above mark)", send(
        [_cond_ix(session, ta, int(px * 1.02 * 1_000_000))], [session], "Cond"))

    summarize("Delegate back to user (permission authority must match)", send(
        [to_ix(build("delegate_trader", {
            "trader_wallet": str(user.pubkey()), "trader_account": str(ta),
            "new_position_authority": str(user.pubkey()),
        })[0])], [user], "Redelegate"))

    summarize("Create permission (user -> session)", send(
        [_create_permission_ix(user.pubkey(), user.pubkey(), session.pubkey())],
        [user], "CreatePermission"))
    summarize("Set STOP_LOSS_PERMISSION", send(
        [_set_permission_ix(user.pubkey(), session.pubkey(), STOP_LOSS_PERMISSION)],
        [user], "SetPermission"))

    summarize("ExecuteConditionalOrders (session cranks)", send(
        [_execute_cond_ix(session.pubkey(), permission_pda(user.pubkey(), session.pubkey()),
                          ta, 1, 1)], [session], "Execute"))

    summarize("Probe: reduce-only 1 lot (fails if position is closed)", send(
        [to_ix(build("place_market_order", {
            "trader": str(user.pubkey()), "trader_account": str(ta),
            "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(SOL_MARKET),
            "spline_collection": str(SOL_SPLINE), "global_trader_index": GTI,
            "active_trader_buffer": ATB, "side": "ask", "num_base_lots": 1,
        })[0])], [user], "Probe"))


def price_ticks(px, sym="SOL"):
    """Quote price -> ticks using the market's own tick size and lot decimals."""
    m = market(sym)
    return int(round(px * 10 ** (6 - m["decimals"]) / m["tick_size"]))


def _open_one(kp, ta, lots=1, sym="SOL"):
    m = market(sym)
    return send([to_ix(build("place_market_order_open", {
        "trader": str(kp.pubkey()), "trader_account": str(ta),
        "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(m["market"]),
        "spline_collection": str(m["spline"]), "global_trader_index": GTI,
        "active_trader_buffer": ATB, "side": "bid", "num_base_lots": lots})[0])],
        [kp], "Open", cu=1_400_000)


def _reduce(kp, ta, lots, ticks=None, cancel_existing=False, sym="SOL"):
    m = market(sym)
    payload = {"trader": str(kp.pubkey()), "trader_account": str(ta),
               "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(m["market"]),
               "spline_collection": str(m["spline"]), "global_trader_index": GTI,
               "active_trader_buffer": ATB, "side": "ask", "num_base_lots": lots}
    if ticks is not None:
        payload["price_in_ticks"] = ticks
    if cancel_existing:
        payload["cancel_existing"] = True
    return send([to_ix(build("place_market_order", payload)[0])], [kp], "Reduce")


def cmd_ioc():
    """Does a priced market order fill when the tick scale is right?"""
    kp = keypair("phoenix_user")
    ta = trader_pda(kp.pubkey())
    _patch_slots()
    px = mark_price()
    cap, loose = price_ticks(px * 0.995), price_ticks(px * 1.05)
    print(f"mark={px:.2f}  ticks(0.5% below)={cap}  ticks(5% above)={loose}")

    if read_positions(ta).get(0, 0) == 0:
        summarize("open 1 lot", _open_one(kp, ta))
    before = read_positions(ta).get(0, 0)
    summarize("reduce-only sell @ 0.5% below mark", _reduce(kp, ta, 1, cap))
    after = read_positions(ta).get(0, 0)
    print(f"  position {before} -> {after}  {'FILLED' if after < before else 'NO FILL'}")

    if after == 0:
        summarize("re-open 1 lot", _open_one(kp, ta))
    before = read_positions(ta).get(0, 0)
    summarize("reduce-only sell @ 5% above mark (non-crossing)", _reduce(kp, ta, 1, loose))
    after = read_positions(ta).get(0, 0)
    print(f"  position {before} -> {after}  {'FILLED' if after < before else 'NO FILL (rests)'}")

    summarize("cleanup: crossing order, cancel_existing", _reduce(kp, ta, 1, cap, True))
    print("  position after cleanup:", read_positions(ta).get(0, 0))


def cmd_multi():
    """Open and close one lot on each market, keyed by asset id."""
    _patch_slots(("BTC", "ETH"))
    kp = keypair("phoenix_user")
    ta = trader_pda(kp.pubkey())
    for sym in ("BTC", "ETH"):
        m = market(sym)
        px = mark_price(sym)
        cap = price_ticks(px * 0.995, sym)
        print(f"[{sym}] asset={m['asset_id']} mark={px:.2f} cap_ticks={cap}")
        _open_one(kp, ta, 1, sym)
        opened = read_positions(ta).get(m["asset_id"], 0)
        _reduce(kp, ta, 1, cap, True, sym)
        closed = read_positions(ta).get(m["asset_id"], 0)
        print(f"  open->{opened}  reduce->{closed}  {'OK' if opened > 0 and closed < opened else 'CHECK'}")


def cmd_fresh():
    """Decisive test: a trader that has NEVER been delegated.

    Every earlier failure was on a trader delegated and re-delegated many
    times. The SDK fixture's trader is never delegated. Isolate that variable.
    """
    user = keypair("phoenix_fresh")
    executor = keypair("phoenix_fresh_exec")
    airdrop(user)
    airdrop(executor)
    ta = trader_pda(user.pubkey())

    summarize("Register fresh trader", send(
        [to_ix(j) for j in build("register_trader", {
            "payer": str(user.pubkey()), "trader": str(user.pubkey()),
            "max_positions": 128})], [user], "Register"))
    summarize("Deposit 2 SOL", send(
        [to_ix(j) for j in build("deposit_native_sol", {
            "payer": str(user.pubkey()), "trader_wallet": str(user.pubkey()),
            "trader_account": str(ta), "lamports": 2_000_000_000,
            "global_trader_index": GTI, "active_trader_buffer": ATB})], [user], "Deposit"))

    _patch_slots()
    px = mark_price()
    summarize("Open 1 lot (owner, never delegated)", send(
        [to_ix(build("place_market_order_open", {
            "trader": str(user.pubkey()), "trader_account": str(ta),
            "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(SOL_MARKET),
            "spline_collection": str(SOL_SPLINE), "global_trader_index": GTI,
            "active_trader_buffer": ATB, "side": "bid", "num_base_lots": 1})[0])],
        [user], "Open"))

    summarize("Place crossed stop (owner)", send(
        [_cond_ix(user, ta, int(px * 1.02 * 1_000_000))], [user], "Cond"))

    summarize("Create permission (user -> executor)", send(
        [_create_permission_ix(user.pubkey(), user.pubkey(), executor.pubkey())],
        [user], "CreatePermission"))
    summarize("Set STOP_LOSS_PERMISSION", send(
        [_set_permission_ix(user.pubkey(), executor.pubkey(), STOP_LOSS_PERMISSION)],
        [user], "SetPermission"))

    res = send([_execute_cond_ix(executor.pubkey(),
                                 permission_pda(user.pubkey(), executor.pubkey()),
                                 ta, 1, 1)], [executor], "Execute")
    summarize("ExecuteConditionalOrders (fresh trader)", res)
    print("  logs:", [l for l in (res.get("logs") or []) if "Permission" in l or "Unauth" in l][:4])
    print("  position after:", read_positions(ta))


def cmd_execproof_owner():
    """Class A ownership proof: the venue owns conditional execution.

    1. Owner places a crossed conditional stop (owner-signed placement works).
    2. Owner attempts ExecuteConditionalOrders with the market-authority-derived
       permission. The program refuses: "Unauthorized: Signer is not the market
       authority" (IncorrectAuthority). A trader cannot grant this to
       themselves; only the market authority (or Phoenix's keeper) can crank.
    3. Fork-only simulation: point the global config's market authority at a
       key we hold and crank again. The trigger activates and reaches the
       matching engine, proving the instruction construction is correct; the
       fill itself is a book-liquidity condition. The config is restored
       afterwards so the shared fork is left clean.

    Run: python3 tests/phoenix_fork.py execproof_owner
    """
    user = keypair("phoenix_user")
    crank = keypair("phoenix_crank")
    ta = trader_pda(user.pubkey())
    fund(crank.pubkey(), 2_000_000_000)
    _patch_slots()
    px = mark_price()
    print(f"mark: {px}")

    ensure_cond(ta, user)
    if read_positions(ta).get(0, 0) <= 0:
        summarize("Owner opens 1 lot", send([to_ix(build("place_market_order_open", {
            "trader": str(user.pubkey()), "trader_account": str(ta),
            "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(SOL_MARKET),
            "spline_collection": str(SOL_SPLINE), "global_trader_index": GTI,
            "active_trader_buffer": ATB, "side": "bid", "num_base_lots": 1,
        })[0])], [user], "Open"))

    trig = int(px * 1.02 * 1_000_000)
    summarize("Owner places crossed stop", send(
        [_cond_ix(user, ta, trig)], [user], "Cond"))

    gc = base64.b64decode(account(GLOBAL_CFG)["data"][0])
    mauth = Pubkey.from_bytes(bytes(gc[104:136]))
    print(f"market_authority: {mauth}")

    owner_ix = to_ix(build("execute_conditional_orders", {
        "signer": str(user.pubkey()), "market_authority": str(mauth),
        "trader_account": str(ta), "perp_asset_map": str(PERP_ASSET_MAP),
        "orderbook": str(SOL_MARKET), "global_trader_index": GTI,
        "active_trader_buffer": ATB, "conditional_order_index": 1,
        "direction": "less",
    })[0])
    res = send([owner_ix], [user], "OwnerExecute")
    err = str(res.get("error") or res.get("err") or "")
    refused = "not the market authority" in err or "IncorrectAuthority" in err
    summarize("Owner crank refused (expected)", res)
    print(f"  venue-owned execution: {'PROVEN' if refused else 'UNEXPECTED'}")

    gc_raw = bytearray(base64.b64decode(account(GLOBAL_CFG)["data"][0]))
    gc_raw[104:136] = bytes(crank.pubkey())
    info = account(GLOBAL_CFG)
    rpc("surfnet_setAccount", [str(GLOBAL_CFG), {"data": bytes(gc_raw).hex(),
        "owner": info["owner"], "lamports": info["lamports"], "executable": False}])
    crank_ix = to_ix(build("execute_conditional_orders", {
        "signer": str(crank.pubkey()), "market_authority": str(crank.pubkey()),
        "trader_account": str(ta), "perp_asset_map": str(PERP_ASSET_MAP),
        "orderbook": str(SOL_MARKET), "global_trader_index": GTI,
        "active_trader_buffer": ATB, "conditional_order_index": 1,
        "direction": "less",
    })[0])
    res2 = send([crank_ix], [crank], "MarketAuthorityCrank")
    err2 = str(res2.get("error") or res2.get("err") or "")
    logs2 = res2.get("logs") or []
    activated = any("Successfully activated" in l for l in logs2) \
        or "Successfully activated" in err2
    summarize("Market-authority crank reaches matching engine", res2)
    print(f"  trigger activation: {'PROVEN' if activated else 'see logs'}")
    if not activated:
        print("  err:", err2[:300])

    info3 = account(GLOBAL_CFG)
    gc3 = bytearray(base64.b64decode(info3["data"][0]))
    gc3[104:136] = bytes(mauth)
    rpc("surfnet_setAccount", [str(GLOBAL_CFG), {"data": bytes(gc3).hex(),
        "owner": info3["owner"], "lamports": info3["lamports"], "executable": False}])
    print(f"  market_authority restored: {mauth}")

    summarize("Cleanup crossed leg (owner cancels)", send(
        [to_ix(build("cancel_conditional_order", {
            "trader_account": str(ta), "trader_wallet": str(user.pubkey()),
            "position_authority": str(user.pubkey()), "orderbook": str(SOL_MARKET),
            "trader_conditional_orders": str(derive([b"conditional_orders", bytes(ta)])),
            "conditional_order_index": 1, "disable_first": True,
            "disable_second": True,
        })[0])], [user], "Cleanup"))
    print(f"  position: {read_positions(ta)}")


def cmd_execproof_fill():
    """Class A fill proof on a liquid cloned book (ETH; SOL's cloned book is
    too thin and BTC's panics — both fork-data artifacts, not protocol).

    Owner opens 1 lot, places a crossed conditional stop owner-signed, the
    owner crank is refused (venue-owned), then a market-authority crank
    (fork-only global-config patch, restored after) fires the stop and the
    position reads 0. Raises on any unexpected outcome so verify_all.sh fails
    loudly. Run: python3 tests/phoenix_fork.py execproof_fill
    """
    sym = "ETH"
    user = keypair("phoenix_user")
    crank = keypair("phoenix_crank")
    ta = trader_pda(user.pubkey())
    m = market(sym)
    aid = m["asset_id"]
    fund(crank.pubkey(), 2_000_000_000)
    _patch_slots((sym,))
    px = mark_price(sym)
    print(f"[{sym}] mark: {px}")

    ensure_cond(ta, user)
    # Start flat on this asset so the fill assertion is exact.
    have = read_positions(ta).get(aid, 0)
    if have > 0:
        cap = price_ticks(px * 0.995, sym)
        summarize(f"Flatten {sym} ({have} lots)", _reduce(user, ta, have, cap, True, sym))
        have = read_positions(ta).get(aid, 0)
    if have != 0:
        raise RuntimeError(f"cannot start flat on {sym}: {have}")

    summarize(f"Owner opens 1 lot {sym}", _open_one(user, ta, 1, sym))
    if read_positions(ta).get(aid, 0) != 1:
        raise RuntimeError(f"{sym} open did not fill")

    cond = derive([b"conditional_orders", bytes(ta)])
    # Clear a stale leg at index 1 so the assertion below is exact.
    summarize("Clear stale leg", send([to_ix(build("cancel_conditional_order", {
        "trader_account": str(ta), "trader_wallet": str(user.pubkey()),
        "position_authority": str(user.pubkey()), "orderbook": str(m["market"]),
        "trader_conditional_orders": str(cond),
        "conditional_order_index": 1, "disable_first": True,
        "disable_second": True,
    })[0])], [user], "Clear"))

    trig = int(px * 1.02 * 1_000_000)
    exe = price_ticks(px * 0.995, sym)
    summarize("Owner places crossed stop", send([to_ix(build(
        "place_position_conditional_order", {
            "payer": str(user.pubkey()), "trader_account": str(ta),
            "perp_asset_map": str(PERP_ASSET_MAP), "orderbook": str(m["market"]),
            "spline_collection": str(m["spline"]), "global_trader_index": GTI,
            "active_trader_buffer": ATB, "trader_wallet": str(user.pubkey()),
            "trader_conditional_orders": str(cond), "asset_id": aid,
            "less_trigger_order": {"direction": "less", "side": "ask",
                "order_kind": "market", "trigger_price": trig,
                "execution_price": exe},
            "size_percent": 100,
        })[0])], [user], "Cond"))

    gc = base64.b64decode(account(GLOBAL_CFG)["data"][0])
    mauth = Pubkey.from_bytes(bytes(gc[104:136]))
    owner_ix = to_ix(build("execute_conditional_orders", {
        "signer": str(user.pubkey()), "market_authority": str(mauth),
        "trader_account": str(ta), "perp_asset_map": str(PERP_ASSET_MAP),
        "orderbook": str(m["market"]), "global_trader_index": GTI,
        "active_trader_buffer": ATB, "conditional_order_index": 1,
        "direction": "less",
    })[0])
    res = send([owner_ix], [user], "OwnerExecute")
    err = str(res.get("error") or res.get("err") or "")
    if "not the market authority" not in err and "IncorrectAuthority" not in err:
        raise RuntimeError(f"owner crank was NOT refused: {err[:200]}")
    print("  venue-owned execution: PROVEN")

    gc_raw = bytearray(base64.b64decode(account(GLOBAL_CFG)["data"][0]))
    gc_raw[104:136] = bytes(crank.pubkey())
    info = account(GLOBAL_CFG)
    rpc("surfnet_setAccount", [str(GLOBAL_CFG), {"data": bytes(gc_raw).hex(),
        "owner": info["owner"], "lamports": info["lamports"], "executable": False}])
    try:
        crank_ix = to_ix(build("execute_conditional_orders", {
            "signer": str(crank.pubkey()), "market_authority": str(crank.pubkey()),
            "trader_account": str(ta), "perp_asset_map": str(PERP_ASSET_MAP),
            "orderbook": str(m["market"]), "global_trader_index": GTI,
            "active_trader_buffer": ATB, "conditional_order_index": 1,
            "direction": "less",
        })[0])
        res2 = send([crank_ix], [crank], "MarketAuthorityCrank")
        err2 = str(res2.get("error") or res2.get("err") or "")
        if err2:
            raise RuntimeError(f"market-authority crank failed: {err2[:300]}")
        print(f"  crank sig: {res2.get('sig')}")
    finally:
        info3 = account(GLOBAL_CFG)
        gc3 = bytearray(base64.b64decode(info3["data"][0]))
        gc3[104:136] = bytes(mauth)
        rpc("surfnet_setAccount", [str(GLOBAL_CFG), {"data": bytes(gc3).hex(),
            "owner": info3["owner"], "lamports": info3["lamports"], "executable": False}])
        print(f"  market_authority restored: {mauth}")

    after = read_positions(ta).get(aid, 0)
    print(f"  {sym} position after crank: {after}")
    if after != 0:
        raise RuntimeError(f"crank did not close the {sym} position")
    print("  venue-cranked fill: PROVEN")


if __name__ == "__main__":
    {
        "register": cmd_register, "probe": cmd_probe, "stop": cmd_stop,
        "deposit": cmd_deposit, "cancel": cmd_cancel, "setcaps": cmd_setcaps,
        "exec": cmd_exec, "patchcaps": cmd_patchcaps, "order": cmd_order,
        "updatestate": cmd_updatestate, "delegate": cmd_delegate,
        "authority": cmd_authority, "flight": cmd_flight, "user": cmd_user,
        "refresh": cmd_refresh, "ratchet": cmd_ratchet, "withdraw": cmd_withdraw,
        "atomic": cmd_atomic, "loop": cmd_loop, "crossed": cmd_crossed,
        "execproof": cmd_execproof, "tploop": cmd_tploop, "reduce": cmd_reduce,
        "open": cmd_open, "orphan": cmd_orphan, "fire": cmd_fire, "fresh": cmd_fresh, "ioc": cmd_ioc, "multi": cmd_multi,
        "execproof_owner": cmd_execproof_owner, "execproof_fill": cmd_execproof_fill,
    }[sys.argv[1] if len(sys.argv) > 1 else "register"]()
