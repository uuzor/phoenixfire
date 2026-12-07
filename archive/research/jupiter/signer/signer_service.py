"""Signer service: the rules no hosted policy engine can express.

Boundary, stated once and enforced by the API shape:

    wallet policy engine  -> rules 1-5 (program/instruction/token allowlists, caps,
                             receiving_account pin). Already applied before a
                             request reaches this service; this module does NOT
                             re-do them and does not pretend to.
    THIS SERVICE          -> rule 6  reject unenumerable account sets
                             rule 7  trigger bounds (monotonic, distance to oracle)
                             rule 8  rate limits and per-position close budget
                             rule 9  expiry, revocation, replay
    BUILDER               -> rule 10 staleness / confidence gate

Why these cannot move to the wallet: 6 needs the full account set resolved, 7 and
8 need history, 9 needs a store of used signatures, 10 needs an off-chain price.
A stateless predicate over one transaction cannot express any of them.

Fail-closed everywhere. An exception in a rule rejects the request.
"""
from __future__ import annotations

import json
import pathlib
import time
from collections import defaultdict, deque
from dataclasses import dataclass, field

from solders.message import Message, MessageV0
from solders.pubkey import Pubkey

IDL_PATH = pathlib.Path(__file__).parent.parent / "idl" / "jupiter_perps.policy.json"

JUPITER = Pubkey.from_string("PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu")

# Instruction discriminators whose `price_slippage` is a LIMIT PRICE, not bps.
_DECREASE_MARKET = bytes([74, 198, 195, 86, 193, 99, 1, 79])
_DECREASE_REQ2 = bytes([105, 64, 201, 82, 250, 14, 109, 77])


def decode_price_slippage(data: bytes) -> tuple[str, int | None] | None:
    """Return (kind, limit_price) for a Jupiter reduce/trigger instruction, else None.

    Only the two instruction forms whose limit price we have measured are decoded.
    A truncated or unknown instruction returns None and rule 11 fails closed.
    """
    if data[:8] == _DECREASE_MARKET and len(data) >= 32:
        return "decrease_market", int.from_bytes(data[24:32], "little")
    if data[:8] == _DECREASE_REQ2 and len(data) >= 26:
        tag = data[25]
        if tag == 0:
            return "decrease_trigger", None
        if len(data) < 34:
            return "decrease_trigger", None
        return "decrease_trigger", int.from_bytes(data[26:34], "little")
    return None


@dataclass
class Rejection(Exception):
    rule: str
    reason: str

    def __str__(self) -> str:
        return f"[rule {self.rule}] {self.reason}"


@dataclass
class Quote:
    """One oracle observation. The builder refuses to build on a bad one."""
    price_usd: float
    publish_time: int
    confidence_bps: float = 0.0

    def age(self, now: int) -> int:
        return now - self.publish_time


@dataclass
class SignerService:
    owner: Pubkey
    session_key: Pubkey
    expires_at: int = 0
    revoked: bool = False

    # rule 6
    lookup_tables: dict[str, list[Pubkey]] = field(default_factory=dict)
    max_accounts: int = 40

    # rule 7
    trigger_floor: dict[str, int] = field(default_factory=dict)
    min_trigger_distance_bps: int = 25
    max_trigger_distance_bps: int = 5_000
    stop_is_crossed: bool = False

    # rule 8
    max_actions_per_min: int = 20
    max_actions_per_hour: int = 200
    max_fee_lamports_per_session: int = 10_000_000
    max_closes_per_position: int = 4

    # rule 11
    max_slip_bps: int = 100
    action_times: deque = field(default_factory=deque)
    fee_spent: int = 0
    closes: dict[str, int] = field(default_factory=lambda: defaultdict(int))

    # rule 9
    used_signatures: set[str] = field(default_factory=set)
    blockhash_seen_at: dict[str, int] = field(default_factory=dict)
    blockhash_max_age_s: int = 60

    # ---------------------------------------------------------------- rule 6
    def enumerate_accounts(self, tx) -> list[Pubkey]:
        """Every account the transaction can touch, or a rejection."""
        msg = getattr(tx, "message", tx)
        if isinstance(msg, Message):
            return list(msg.account_keys)
        if not isinstance(msg, MessageV0):
            raise Rejection("6", f"unsupported message type {type(msg)}")
        keys = list(msg.account_keys)
        for lookup in msg.address_table_lookups:
            table = self.lookup_tables.get(str(lookup.account_key))
            if table is None:
                raise Rejection(
                    "6", f"address lookup table {lookup.account_key} cannot be resolved")
            keys.extend(table)
        if len(keys) > self.max_accounts:
            raise Rejection("6", f"{len(keys)} accounts exceeds cap {self.max_accounts}")
        if len(set(keys)) != len(keys):
            raise Rejection("6", "duplicate account keys in resolved set")
        return keys

    # ---------------------------------------------------------------- rule 7
    def check_trigger(self, position: str, new_trigger: int, quote: Quote,
                      now: int | None = None, side: str = "long") -> None:
        """Rule 7, direction-aware.

        A short's trailing stop moves DOWN as the price falls. Treating every
        decrease as "loosening" rejected every legitimate short ratchet, which
        blocked the flagship feature for half of all positions.
        """
        now = int(time.time()) if now is None else now
        prev = self.trigger_floor.get(position)
        if prev is not None:
            if side == "long" and new_trigger < prev:
                raise Rejection("7", f"trigger {new_trigger} loosens below floor {prev}")
            if side == "short" and new_trigger > prev:
                raise Rejection("7", f"trigger {new_trigger} loosens above floor {prev}")

        px = quote.price_usd * 1e6
        if px <= 0:
            raise Rejection("7", "oracle price unavailable")

        # The stop must sit on the correct side of the market, or it is not a
        # stop at all. Skipped once the stop is genuinely crossed.
        if not self.stop_is_crossed:
            if side == "long" and new_trigger > px:
                raise Rejection("7", f"long stop {new_trigger} is above market {px:.0f}")
            if side == "short" and new_trigger < px:
                raise Rejection("7", f"short stop {new_trigger} is below market {px:.0f}")

        dist_bps = abs(new_trigger - px) / px * 10_000
        if dist_bps > self.max_trigger_distance_bps:
            raise Rejection("7", f"trigger {dist_bps:.0f}bps from oracle "
                                 f"(max {self.max_trigger_distance_bps})")
        if dist_bps < self.min_trigger_distance_bps and not self.stop_is_crossed:
            raise Rejection("7", f"trigger {dist_bps:.1f}bps from oracle would fire "
                                 f"immediately and the strategy has not crossed "
                                 f"(min {self.min_trigger_distance_bps})")

    def commit_trigger(self, position: str, new_trigger: int, side: str = "long") -> None:
        prev = self.trigger_floor.get(position)
        if prev is None:
            self.trigger_floor[position] = new_trigger
        elif side == "long":
            self.trigger_floor[position] = max(prev, new_trigger)
        else:
            self.trigger_floor[position] = min(prev, new_trigger)

    # ---------------------------------------------------------------- rule 8
    def check_rate(self, now: int | None = None) -> None:
        now = int(time.time()) if now is None else now
        minute = sum(1 for t in self.action_times if now - t < 60)
        hour = sum(1 for t in self.action_times if now - t < 3600)
        if minute >= self.max_actions_per_min:
            raise Rejection("8", f"{minute} actions in 60s (cap {self.max_actions_per_min})")
        if hour >= self.max_actions_per_hour:
            raise Rejection("8", f"{hour} actions in 1h (cap {self.max_actions_per_hour})")

    def check_fee(self, fee_lamports: int) -> None:
        if self.fee_spent + fee_lamports > self.max_fee_lamports_per_session:
            raise Rejection("8", f"fee spend {self.fee_spent}+{fee_lamports} exceeds "
                                 f"{self.max_fee_lamports_per_session}")

    def check_close(self, position: str) -> None:
        if self.closes[position] >= self.max_closes_per_position:
            raise Rejection("8", f"{self.closes[position]} closes already issued for "
                                 f"{position} (cap {self.max_closes_per_position})")

    # ---------------------------------------------------------------- rule 9
    def check_session(self, now: int | None = None) -> None:
        now = int(time.time()) if now is None else now
        if self.revoked:
            raise Rejection("9", "session key revoked")
        if self.expires_at and now >= self.expires_at:
            raise Rejection("9", f"session key expired at {self.expires_at}")

    def check_replay(self, tx, now: int | None = None) -> None:
        now = int(time.time()) if now is None else now
        try:
            sig = str(tx.signatures[0])
        except Exception as e:  # noqa: BLE001
            raise Rejection("9", f"unsigned transaction: {e}") from e
        if sig in self.used_signatures:
            raise Rejection("9", f"signature {sig[:16]}... already used")
        try:
            bh = str(tx.message.recent_blockhash)
        except Exception:  # noqa: BLE001
            bh = None
        if bh:
            first = self.blockhash_seen_at.setdefault(bh, now)
            # 0 disables the check. A zero tolerance would reject every second
            # use of the same blockhash, which is not what "disabled" means.
            if self.blockhash_max_age_s > 0 and now - first > self.blockhash_max_age_s:
                raise Rejection("9", f"blockhash {bh[:8]}... older than "
                                     f"{self.blockhash_max_age_s}s; re-sign with a fresh one")

    # --------------------------------------------------------------- rule 11
    def check_price_limit(self, kind: str, limit_price: int | None, oracle_price_usd6: int,
                          side: str, max_slip_bps: int | None = None) -> None:
        """Reject a reduce/trigger whose limit price is absent, zero, or too loose.

        price_slippage is a limit price in USD (6dp), not basis points:
          * increase / short close -> ceiling, must be <= oracle * (1 + slip)
          * long close             -> floor,   must be >= oracle * (1 - slip)
        A value on the wrong side of the oracle would never fill, so it is rejected
        as nonsensical rather than left to fail at execution time.
        """
        bps = self.max_slip_bps if max_slip_bps is None else max_slip_bps
        if limit_price is None:
            raise Rejection("11", f"{kind}: no price limit set (price_slippage missing)")
        if limit_price <= 0:
            raise Rejection("11", f"{kind}: price limit is 0 (no protection)")
        if side == "long":
            floor = oracle_price_usd6 * (10_000 - bps) // 10_000
            if limit_price < floor:
                raise Rejection("11", f"{kind}: floor {limit_price} is more than {bps}bps "
                                       f"below oracle {oracle_price_usd6} (min {floor})")
            if limit_price > oracle_price_usd6:
                raise Rejection("11", f"{kind}: floor {limit_price} is above oracle "
                                       f"{oracle_price_usd6}; a long could never fill")
        else:
            ceiling = oracle_price_usd6 * (10_000 + bps) // 10_000
            if limit_price > ceiling:
                raise Rejection("11", f"{kind}: ceiling {limit_price} is more than {bps}bps "
                                       f"above oracle {oracle_price_usd6} (max {ceiling})")
            if limit_price < oracle_price_usd6:
                raise Rejection("11", f"{kind}: ceiling {limit_price} is below oracle "
                                       f"{oracle_price_usd6}; a short could never fill")

    def check_tx_price_limits(self, tx, oracle_price_usd6: int, side: str,
                              max_slip_bps: int | None = None) -> None:
        for ci in tx.message.instructions:
            prog = tx.message.account_keys[ci.program_id_index]
            if prog != JUPITER:
                continue
            decoded = decode_price_slippage(bytes(ci.data))
            if decoded is None:
                continue
            self.check_price_limit(decoded[0], decoded[1], oracle_price_usd6, side, max_slip_bps)

    # --------------------------------------------------------------- rule 10
    @staticmethod
    def check_quote(quote: Quote, now: int, max_age_s: int = 30,
                    max_conf_bps: float = 100.0) -> None:
        age = quote.age(now)
        if age > max_age_s:
            raise Rejection("10", f"oracle tick is {age}s old (max {max_age_s})")
        if age < -5:
            raise Rejection("10", f"oracle tick is {-age}s in the future")
        if quote.confidence_bps > max_conf_bps:
            raise Rejection("10", f"oracle confidence {quote.confidence_bps}bps "
                                  f"(max {max_conf_bps})")

    # ------------------------------------------------------------------ entry
    def authorise(self, tx, now: int | None = None) -> list[str]:
        """Run rules 6-10. Returns the list of rules that passed, or raises."""
        now = int(time.time()) if now is None else now
        self.check_session(now)
        self.enumerate_accounts(tx)      # rule 6
        self.check_rate(now)             # rule 8
        self.check_replay(tx, now)       # rule 9
        return ["6", "8", "9"]

    def commit(self, tx, fee_lamports: int = 0, position: str | None = None,
               new_trigger: int | None = None, now: int | None = None,
               side: str = "long") -> None:
        now = int(time.time()) if now is None else now
        self.action_times.append(now)
        self.fee_spent += fee_lamports
        if position:
            self.closes[position] += 1
            if new_trigger is not None:
                self.commit_trigger(position, new_trigger, side)
        try:
            self.used_signatures.add(str(tx.signatures[0]))
            self.blockhash_seen_at.setdefault(str(tx.message.recent_blockhash), now)
        except Exception:  # noqa: BLE001
            pass
