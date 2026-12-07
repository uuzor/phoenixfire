"""Control the fork's SOL-PERP oracle.

Jupiter reads the Doves AGGREGATOR account (custody.dovesAgOracle), not the
Doves price account, for SOL. Layout recovered empirically from the account:

    offset 168 : price      u64   (scaled by 10^exponent)
    offset 176 : exponent   i8    (0xf8 = -8)
    offset 177 : publish_time u64 (unix seconds)

MARKED: this is a FORK OVERRIDE. The real oracle is a live Doves/Pyth feed.
"""
from __future__ import annotations

import struct
import sys
import pathlib

sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "analysis"))
from rpc import call, acct  # noqa: E402

SOL_AG = "FYq2BWQ1V5P1WFBqr3qB2Kb5yHVvSv7upzKodgQE5zXh"
PRICE_OFF, EXPO_OFF, PUB_OFF = 168, 176, 177


def read_price(acct_addr: str = SOL_AG) -> tuple[int, int, int]:
    d = acct(acct_addr)["data"]
    price = struct.unpack_from("<Q", d, PRICE_OFF)[0]
    expo = struct.unpack_from("<b", d, EXPO_OFF)[0]
    pub = struct.unpack_from("<Q", d, PUB_OFF)[0]
    return price, expo, pub


def set_price(price_usd: float, publish_time: int, acct_addr: str = SOL_AG) -> None:
    v = acct(acct_addr)
    d = bytearray(v["data"])
    expo = struct.unpack_from("<b", d, EXPO_OFF)[0]
    scaled = int(round(price_usd * (10 ** (-expo))))
    struct.pack_into("<Q", d, PRICE_OFF, scaled)
    struct.pack_into("<Q", d, PUB_OFF, int(publish_time))
    r = call("surfnet_setAccount", [acct_addr, {
        "lamports": 1_000_000_000, "data": bytes(d).hex(), "owner": v["owner"],
        "executable": False, "rentEpoch": 0}])
    if "error" in r:
        raise RuntimeError(r["error"])
    got = read_price(acct_addr)
    if got[0] != scaled or got[2] != int(publish_time):
        raise RuntimeError(f"oracle write did not stick: {got}")


def now_ms() -> int:
    return int(call("getLatestBlockhash", [{"commitment": "confirmed"}])["result"]
               ["context"].get("slotTimeMs") or 0)


def clock_ms() -> int:
    """Surfpool's clock, in ms. Discovered by probing timeTravel, not via getClock."""
    # Probe with a long-past timestamp: it is refused and the error reports the
    # current clock, so nothing moves.
    r = call("surfnet_timeTravel", [{"absoluteTimestamp": 1}])
    msg = r.get("error", {}).get("message", "")
    if "current=" in msg:
        return int(msg.split("current=")[1].split()[0])
    raise RuntimeError(f"cannot read clock: {msg}")


def travel_to(timestamp_ms: int) -> None:
    r = call("surfnet_timeTravel", [{"absoluteTimestamp": int(timestamp_ms)}])
    if "error" in r:
        raise RuntimeError(r["error"])
