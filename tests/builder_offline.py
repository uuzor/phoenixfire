"""Offline round-trip checks for every builder command.

These do not need a fork or an RPC. Each command is encoded with dummy but
valid pubkeys and we assert the emitted instruction targets the right program
and carries the expected discriminator. This is the Phase 1 safety net: a
mapping that breaks offline should never reach a fork run.
"""
import base64
import json
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
BIN = ROOT / "target/debug/phoenix_ix_builder"

PHX = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih"
FLIGHT = "F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W"
FLICKER = "FLickryJ5sBSyBRj7sSzMnsP93jvPxEqNKjvG49q9CEU"

A = "11111111111111111111111111111111"
B = "So11111111111111111111111111111111111111112"
C = "SysvarC1ock11111111111111111111111111111111"
D = "SysvarRent111111111111111111111111111111111"

GTI = [A, B]
ATB = [C, D]

passed = 0
failed = 0


def run(cmd, payload):
    p = subprocess.run([str(BIN), cmd, json.dumps(payload)], capture_output=True, text=True)
    if p.returncode != 0:
        raise RuntimeError(f"{cmd}: {p.stderr.strip()}")
    return json.loads(p.stdout)["ixs"]


def check(name, fn):
    global passed, failed
    try:
        fn()
        print(f"  {name:42s} OK")
        passed += 1
    except Exception as e:
        print(f"  {name:42s} FAIL  {e}")
        failed += 1


def one(cmd, payload, program=PHX):
    ixs = run(cmd, payload)
    assert len(ixs) == 1, f"expected 1 ix, got {len(ixs)}"
    ix = ixs[0]
    assert ix["program_id"] == program, f"program {ix['program_id']}"
    assert len(base64.b64decode(ix["data"])) >= 8, "missing discriminator"
    return ix


def common(trader=A):
    return {
        "trader": trader,
        "trader_account": B,
        "perp_asset_map": C,
        "orderbook": D,
        "spline_collection": A,
        "global_trader_index": GTI,
        "active_trader_buffer": ATB,
    }


def trigger(direction, side, price):
    return {
        "direction": direction,
        "side": side,
        "order_kind": "market",
        "trigger_price": price,
        "execution_price": price,
    }


def t_cancel_by_id():
    p = common()
    p["order_ids"] = [{"price_in_ticks": 50000, "order_sequence_number": 7}]
    ix = one("cancel_orders_by_id", p)
    # Borsh: disc + vec len (1) + node_pointer + price + seq
    assert len(base64.b64decode(ix["data"])) == 8 + 4 + 4 + 8 + 8


def t_limit_with_conditionals():
    p = {
        **common(),
        "trader_wallet": A,
        "payer": B,
        "side": "bid",
        "price_in_ticks": 50000,
        "num_base_lots": 10,
        "post_only": False,
        "greater_trigger_order": trigger("greater", "ask", 60000),
        "less_trigger_order": trigger("less", "ask", 40000),
        "slot": 1,
    }
    one("place_limit_order_with_conditionals", p)


def t_attached_conditional():
    p = {
        "trader_account": A,
        "trader_wallet": B,
        "orderbook": C,
        "payer": D,
        "global_trader_index": GTI,
        "active_trader_buffer": ATB,
        "price_in_ticks": 50000,
        "order_sequence_number": 3,
        "asset_id": 1,
        "greater_trigger_order": trigger("greater", "ask", 60000),
    }
    one("place_attached_conditional_order", p)


def t_multi_limit():
    p = {
        **common(),
        "bids": [{"price_in_ticks": 49000, "size_in_base_lots": 4}],
        "asks": [
            {"price_in_ticks": 51000, "size_in_base_lots": 5},
            {"price_in_ticks": 52000, "size_in_base_lots": 6},
        ],
        "slide": False,
        "symbol": "SOL",
    }
    one("place_multi_limit_order", p)


def t_withdraw_target():
    p = {
        "trader": A,
        "src_trader_account": B,
        "dst_trader_account": C,
        "perp_asset_map": D,
        "global_trader_index": GTI,
        "active_trader_buffer": ATB,
        "target_leverage_bps": 20000,
    }
    ix = one("withdraw_to_target_leverage", p)
    assert len(base64.b64decode(ix["data"])) == 8 + 8


TWAP_COMMON = {
    "twap_account": A,
    "transfer_accounts": [],
    "order_accounts": [],
}


def t_place_twap():
    p = {
        **TWAP_COMMON,
        "authority": B,
        "cooldown_slots": 10,
        "n_child_orders": 3,
        "child_order_max_slippage_bps": 50,
        "child_order_packet": {
            "side": "ask",
            "num_base_lots": 5,
            "min_base_lots_to_fill": 0,
            "min_quote_lots_to_fill": 0,
        },
    }
    one("place_twap_order", p, FLICKER)


def t_execute_twap():
    one("execute_twap_order", dict(TWAP_COMMON), FLICKER)


def t_cancel_twap():
    one("cancel_twap_order", {"twap_account": A, "authority": B}, FLICKER)


def t_create_twap_account():
    p = {
        "twap_account": A,
        "trader_account": B,
        "payer": C,
        "market_id": 1,
    }
    one("create_twap_account", p, FLICKER)


def t_wrap_flight_owner():
    inner = {"program_id": PHX, "accounts": [], "data": base64.b64encode(b"12345678").decode()}
    p = {
        "builder_authority": A,
        "builder_pda_index": 0,
        "builder_subaccount_index": 0,
        "trader_wallet": B,
        "inner_instruction": inner,
    }
    ix = one("wrap_flight", p, FLIGHT)
    # 6 fixed Flight accounts + inner accounts, no delegated tail.
    assert len(ix["accounts"]) == 6, len(ix["accounts"])


def t_wrap_flight_delegated():
    inner = {"program_id": PHX, "accounts": [], "data": base64.b64encode(b"12345678").decode()}
    p = {
        "builder_authority": A,
        "builder_trader_account": B,
        "trader_wallet": C,
        "root_authority": D,
        "inner_instruction": inner,
    }
    ix = one("wrap_flight", p, FLIGHT)
    assert len(ix["accounts"]) == 8, len(ix["accounts"])


def t_create_permission():
    ix = one("create_permission", {"payer": A, "authority": B, "user": C})
    assert base64.b64decode(ix["data"]).hex() == "beb61aa49cdd0800"
    assert len(ix["accounts"]) == 7


def t_set_permission():
    ix = one(
        "set_permission",
        {"authority": A, "user": B, "permission": 4, "expires_at": 4102444800, "actions": 9},
    )
    data = base64.b64decode(ix["data"])
    assert data[:8].hex() == "467e29c2f5bd8008"
    assert data[8:16] == (4).to_bytes(8, "little")
    assert data[16] == 1 and int.from_bytes(data[17:25], "little", signed=True) == 4102444800
    assert data[25] == 1 and int.from_bytes(data[26:34], "little", signed=True) == 9


def t_revoke_permission():
    ix = one("revoke_permission", {"authority": A, "user": B})
    assert base64.b64decode(ix["data"])[8:16] == (0).to_bytes(8, "little")


def t_withdraw_funds():
    p = {
        **common(),
        "global_vault": A,
        "trader_token_account": B,
        "withdraw_queue": C,
        "amount": 1000,
    }
    ix = one("withdraw_funds", p)
    # withdraw_funds: 8-byte disc + 8-byte amount.
    assert len(base64.b64decode(ix["data"])) == 8 + 8


def t_claim_fees():
    p = {"authority": A, "global_vault": B, "destination": C, "amount": 500}
    ix = one("claim_fees", p)
    assert len(base64.b64decode(ix["data"])) == 8 + 8
    # Risk-authority path: authority signs, destination is writable.
    by_pub = {a["pubkey"]: a for a in ix["accounts"]}
    assert by_pub[A]["is_signer"] is True
    assert by_pub[C]["is_writable"] is True


def t_execute_conditional_orders():
    p = {
        **common(),
        "signer": A,
        "market_authority": B,
        "global_trader_index": GTI,
        "active_trader_buffer": ATB,
        "conditional_order_index": 1,
        "direction": "less",
    }
    ix = one("execute_conditional_orders", p)
    data = base64.b64decode(ix["data"])
    assert data[:8].hex() == "65d66e00bee2b1ec"
    assert data[8:] == bytes([1, 1])
    # signer is a readonly signer (index 3); permission + trader + orderbook
    # are writable.
    signer_acct = ix["accounts"][3]
    assert signer_acct["pubkey"] == A
    assert signer_acct["is_signer"] is True
    assert signer_acct["is_writable"] is False


def t_ping_conditional_orders():
    p = {
        **common(),
        "signer": A,
        "market_authority": B,
        "global_trader_index": GTI,
        "active_trader_buffer": ATB,
    }
    ix = one("ping_conditional_orders", p)
    assert base64.b64decode(ix["data"]).hex() == "87aaa622d0e65b40"


def t_plan():
    p = {
        "side": "long",
        "subaccount": 0,
        "position_size_usd": 500_000_000,
        "execution": "venue",
        "actions": [
            {"kind": "place_stop", "trigger": 95_000_000, "size_usd": 10_000_000},
            {"kind": "place_take_profit", "trigger": 105_000_000, "size_usd": 10_000_000},
            {"kind": "reduce_market", "size_usd": 5_000_000},
        ],
    }
    # `plan` prints {"calls": [...]} on the first line and the standard
    # {"ixs": []} envelope on the second; parse the first line directly.
    proc = subprocess.run(
        [str(BIN), "plan", json.dumps(p)], capture_output=True, text=True
    )
    assert proc.returncode == 0, proc.stderr.strip()
    calls = json.loads(proc.stdout.splitlines()[0])["calls"]
    assert len(calls) == 3, calls
    assert calls[0]["authority"] == "wallet"
    assert calls[0]["ix"]["place_position_conditional_order"]["less"] == 95_000_000


def main():
    if not BIN.exists():
        print(f"missing {BIN}; run cargo build -p phoenix_ix_builder", file=sys.stderr)
        return 2
    print("== builder offline ==")
    check("cancel_orders_by_id", t_cancel_by_id)
    check("place_limit_order_with_conditionals", t_limit_with_conditionals)
    check("place_attached_conditional_order", t_attached_conditional)
    check("place_multi_limit_order", t_multi_limit)
    check("withdraw_to_target_leverage", t_withdraw_target)
    check("place_twap_order", t_place_twap)
    check("execute_twap_order", t_execute_twap)
    check("cancel_twap_order", t_cancel_twap)
    check("create_twap_account", t_create_twap_account)
    check("wrap_flight owner-signed", t_wrap_flight_owner)
    check("wrap_flight position-authority", t_wrap_flight_delegated)
    check("create_permission", t_create_permission)
    check("set_permission", t_set_permission)
    check("revoke_permission", t_revoke_permission)
    check("withdraw_funds", t_withdraw_funds)
    check("claim_fees", t_claim_fees)
    check("execute_conditional_orders", t_execute_conditional_orders)
    check("ping_conditional_orders", t_ping_conditional_orders)
    check("plan (adapter routing)", t_plan)
    print(f"\npassed: {passed}  failed: {failed}")
    return 0 if failed == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
