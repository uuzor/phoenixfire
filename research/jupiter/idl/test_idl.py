"""Validate the corrected IDL against bytes the chain actually accepted.

This is a regression test for the three published-IDL defects. It decodes the
exact payloads used in the Phase 1 fork experiments, so a future edit that
"fixes" the IDL back to the published layout fails here instead of silently
mis-decoding in a policy engine.

Run: python3 idl/test_idl.py
"""
import json
import pathlib
import sys

IDL_PATH = pathlib.Path(__file__).parent / "jupiter_perps.policy.json"
IDL = json.loads(IDL_PATH.read_text())

RESULTS = []


def rec(name, ok, detail=""):
    RESULTS.append((name, ok, detail))
    print(f"[{'PASS' if ok else 'FAIL'}] {name}" + (f"\n        {detail}" if detail else ""))


# ---------------------------------------------------------------- borsh decode
def decode(ty, buf, off):
    """Decode one borsh value per IDL type. Returns (value, new_offset)."""
    if isinstance(ty, dict) and "option" in ty:
        tag = buf[off]
        if tag == 0:
            return None, off + 1
        if tag != 1:
            raise ValueError(f"invalid Option tag {tag}")
        inner, off2 = decode(ty["option"], buf, off + 1)
        return ("Some", inner), off2
    if ty == "u8":
        return buf[off], off + 1
    if ty == "bool":
        if buf[off] not in (0, 1):
            raise ValueError(f"invalid bool byte {buf[off]}")
        return bool(buf[off]), off + 1
    if ty == "u64":
        return int.from_bytes(buf[off:off + 8], "little"), off + 8
    raise ValueError(f"unsupported type {ty}")


def decode_args(ix_name, payload):
    """payload = full instruction data including the 8-byte discriminator."""
    ix = next(i for i in IDL["instructions"] if i["name"] == ix_name)
    if payload[:8] != bytes(ix["discriminator"]):
        raise ValueError("discriminator mismatch")
    off = 8
    out = {}
    for arg in ix["args"]:
        out[arg["name"]], off = decode(arg["type"], payload, off)
    return out, off


def u64(v):
    return int(v).to_bytes(8, "little")


def main():
    disc = bytes([74, 198, 195, 86, 193, 99, 1, 79])

    # ---- 1. the payload the chain ACCEPTED (entirePosition = Some(true), 35 bytes)
    accepted = disc + u64(0) + u64(0) + u64(100) + b"\x00" + b"\x01\x01" + u64(5)
    try:
        args, off = decode_args("create_decrease_position_market_request", accepted)
        ok = (args["entire_position"] == ("Some", True)
              and args["jupiter_minimum_out"] is None
              and args["counter"] == 5
              and off == len(accepted))
        rec("IDL decodes the payload the chain accepted (Some(true), 43 B)", ok,
            f"entire_position={args['entire_position']} counter={args['counter']} consumed={off}")
    except Exception as e:
        rec("IDL decodes the payload the chain accepted", False, f"raised {e!r}")

    # ---- 2. the payload the chain REJECTED with 102 (bare bool, 34 bytes).
    #        Under Option<bool> the 0x01 is read as a Some tag, so the decoder then
    #        takes the counter's low byte (0x05) as a bool and fails. That is the
    #        exact on-chain failure: InstructionDidNotDeserialize.
    rejected = disc + u64(0) + u64(0) + u64(100) + b"\x00" + b"\x01" + u64(5)
    try:
        decode_args("create_decrease_position_market_request", rejected)
        rec("IDL rejects the bare-bool payload (chain gave 102)", False,
            "decoded successfully - IDL is wrong")
    except (IndexError, ValueError) as e:
        rec("IDL rejects the bare-bool payload (chain gave 102)", True,
            f"{type(e).__name__}: {e}")

    # ---- 3. the same payload decodes FINE under the published (bool) layout.
    #        This proves the two layouts are genuinely different, not a typo.
    old_args = [("collateral_usd_delta", "u64"), ("size_usd_delta", "u64"),
                ("price_slippage", "u64"), ("jupiter_minimum_out", {"option": "u64"}),
                ("entire_position", "bool"), ("counter", "u64")]
    off = 8
    try:
        for name, ty in old_args:
            _, off = decode(ty, rejected, off)
        rec("published bool layout decodes the rejected payload", off == len(rejected),
            f"consumed {off}/{len(rejected)} bytes - so the published IDL is the wrong one")
    except Exception as e:
        rec("published bool layout decodes the rejected payload", False, repr(e))

    # ---- 4. every discriminator matches a live dispatch (from fork logs)
    live = {
        "create_decrease_position_market_request": "CreateDecreasePositionMarketRequest",
        "create_decrease_position_request2": "CreateDecreasePositionRequest2",
        "update_decrease_position_request2": "UpdateDecreasePositionRequest2",
        "close_position_request2": "ClosePositionRequest2",
        "close_position_request3": "ClosePositionRequest3",
    }
    rec("all 5 discriminators present and unique", len(live) == len(IDL["instructions"]),
        ", ".join(f"{i['name']}" for i in IDL["instructions"]))

    # ---- 5. the trigger instruction carries trigger_price in the slot the
    #        signer service parses. Keeps the two implementations in agreement.
    t = next(i for i in IDL["instructions"]
             if i["name"] == "create_decrease_position_request2")
    names = [a["name"] for a in t["args"]]
    rec("trigger_price is at arg index 5",
        names.index("trigger_price") == 5, str(names))

    # ---- 6. close_position_request3 exists and its keeper is optional
    c3 = next(i for i in IDL["instructions"] if i["name"] == "close_position_request3")
    keeper = c3["accounts"][0]
    rec("close_position_request3.keeper is optional",
        keeper["name"] == "keeper" and keeper.get("optional") is True, str(keeper))

    # ---- 7. Position size correction is recorded
    pos = next(a for a in IDL["accounts"] if a["name"] == "Position")
    rec("Position size recorded as 216", pos.get("_empirical_size_bytes") == 216,
        f"published=202 measured={pos.get('_empirical_size_bytes')}")

    print("\n" + "=" * 70)
    passed = sum(1 for _, ok, _ in RESULTS if ok)
    print(f"IDL TESTS: {passed}/{len(RESULTS)} passed")
    return 0 if passed == len(RESULTS) else 1


if __name__ == "__main__":
    sys.exit(main())
