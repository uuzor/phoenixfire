"""Architecture B: reduce-only session policy, all 10 required rules.

Layering is explicit, because it is the whole point of this exercise:

  WALLET  - rules a hosted policy engine (Privy / Turnkey / Squads) can express.
            These are the ones you can delegate.
  SIGNER  - rules no stateless policy engine can express: anything needing
            history (monotonic triggers, rate limits, replay) or an off-chain
            fact (oracle staleness, trigger-vs-market distance).

Every rejection is prefixed with the layer that should have caught it, so a
failed transaction tells you which component is missing.

Default-deny. An instruction we cannot classify is rejected.
"""
from __future__ import annotations

import time
from collections import defaultdict, deque
from dataclasses import dataclass, field

from solders.message import Message, MessageV0
from solders.pubkey import Pubkey

JUPITER_PERPS = Pubkey.from_string("PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu")
TOKEN_PROGRAM = Pubkey.from_string("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")
TOKEN_2022 = Pubkey.from_string("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb")
SYSTEM_PROGRAM = Pubkey.from_string("11111111111111111111111111111111")
COMPUTE_BUDGET = Pubkey.from_string("ComputeBudget111111111111111111111111111111")

IX = {
    "create_increase_position_market_request": bytes([184, 85, 199, 24, 105, 171, 156, 56]),
    "create_decrease_position_market_request": bytes([74, 198, 195, 86, 193, 99, 1, 79]),
    "create_decrease_position_request2": bytes([105, 64, 201, 82, 250, 14, 109, 77]),
    "update_decrease_position_request2": bytes([144, 200, 249, 255, 108, 217, 249, 116]),
    "close_position_request2": bytes([121, 68, 162, 28, 216, 47, 200, 66]),
    "close_position_request3": bytes([122, 130, 33, 18, 211, 44, 161, 58]),
    "instant_create_tpsl": bytes([117, 98, 66, 127, 30, 50, 73, 185]),
    "instant_update_tpsl": bytes([144, 228, 114, 37, 165, 242, 111, 101]),
    "instant_increase_position": bytes([164, 126, 68, 182, 223, 166, 64, 183]),
    "instant_decrease_position": bytes([46, 23, 240, 44, 30, 138, 94, 140]),
    "instant_decrease_position2": bytes([162, 191, 200, 62, 139, 62, 176, 17]),
    "decrease_position4": bytes([185, 161, 114, 175, 96, 148, 3, 170]),
}
DISC_TO_NAME = {v: k for k, v in IX.items()}

REDUCE_ONLY = {
    "create_decrease_position_market_request",
    "create_decrease_position_request2",
    "update_decrease_position_request2",
    "close_position_request2",
    "close_position_request3",
    "instant_update_tpsl",
    "instant_decrease_position",
    "instant_decrease_position2",
}
INCREASE = {
    "create_increase_position_market_request",
    "instant_create_tpsl",
    "instant_increase_position",
}

TOKEN_TAGS = {
    0: "InitializeMint", 1: "InitializeAccount", 2: "InitializeMultisig", 3: "Transfer",
    4: "Approve", 5: "Revoke", 6: "SetAuthority", 7: "MintTo", 8: "Burn",
    9: "CloseAccount", 10: "FreezeAccount", 11: "ThawAccount", 12: "TransferChecked",
    13: "ApproveChecked", 14: "MintToChecked", 15: "BurnChecked",
    16: "InitializeAccount2", 17: "SyncNative", 18: "InitializeAccount3",
    19: "InitializeMultisig2", 20: "InitializeMint2",
}
TOKEN_ALLOWED = {3, 12}
TOKEN_BANNED_EXPLICIT = {4, 5, 6, 8, 9, 13, 0, 1, 16, 18, 7, 10, 14, 15}

SYSTEM_TAGS = {0: "CreateAccount", 1: "Assign", 2: "Transfer", 3: "CreateAccountWithSeed",
               8: "Allocate", 9: "AllocateWithSeed", 10: "AssignWithSeed"}


@dataclass
class Decision:
    allowed: bool
    reasons: list[str] = field(default_factory=list)

    def __bool__(self) -> bool:
        return self.allowed


@dataclass
class SessionPolicy:
    user: Pubkey
    session_key: Pubkey
    fee_account: Pubkey
    allowed_atas: set[str] = field(default_factory=set)

    # wallet-expressible limits
    max_fee_lamports: int = 2_000_000
    max_ix_per_tx: int = 6
    expires_at: int = 0
    revoked: bool = False

    # compute budget
    max_cu_limit: int = 400_000
    max_priority_fee_micro_lamports: int = 200_000
    max_priority_fee_lamports: int = 2_000_000

    # signer-service-only state
    trigger_floor: dict[str, int] = field(default_factory=dict)
    oracle_price_usd: float = 0.0
    max_trigger_distance_bps: int = 5_000
    min_trigger_distance_bps: int = 25
    max_actions_per_min: int = 20
    max_actions_per_hour: int = 200
    max_closes_per_position: int = 4
    close_counts: dict[str, int] = field(default_factory=lambda: defaultdict(int))
    action_times: deque = field(default_factory=deque)
    used_signatures: set[str] = field(default_factory=set)
    spent_fee_lamports: int = 0
    budget_lamports: int = 0
    lookup_tables: dict[str, list[Pubkey]] = field(default_factory=dict)

    def with_lookup_tables(self, tables):
        self.lookup_tables = tables
        return self

    # ------------------------------------------------------------------ decode
    def _resolve(self, msg):
        if isinstance(msg, Message):
            return list(msg.account_keys), list(msg.instructions)
        if not isinstance(msg, MessageV0):
            raise ValueError(f"unsupported message type {type(msg)}")
        keys = list(msg.account_keys)
        for lookup in msg.address_table_lookups:
            table = self.lookup_tables.get(str(lookup.account_key))
            if table is None:
                raise ValueError(
                    f"[WALLET] address lookup table {lookup.account_key} not resolvable; "
                    f"refusing to sign")
            keys.extend(table)
        return keys, list(msg.instructions)

    @staticmethod
    def _token_transfer(data, accs):
        if len(data) >= 9 and data[0] == 3 and len(accs) >= 3:
            return accs[0], accs[1], int.from_bytes(data[1:9], "little")
        if len(data) >= 10 and data[0] == 12 and len(accs) >= 4:
            return accs[0], accs[2], int.from_bytes(data[1:9], "little")
        return None

    @staticmethod
    def _compute_budget(data):
        if not data:
            return ("other", None)
        tag = data[0]
        if tag == 2 and len(data) >= 5:
            return ("cu", int.from_bytes(data[1:5], "little"))
        if tag == 3 and len(data) >= 9:
            return ("price", int.from_bytes(data[1:9], "little"))
        return ("other", tag)

    @staticmethod
    def _trigger_price(name, data):
        """Extract triggerPrice from create_decrease_position_request2.

        Layout assumption (fail-closed if wrong):
          collateralUsdDelta u64, sizeUsdDelta u64, requestType u8,
          priceSlippage Option<u64>, jupiterMinimumOut Option<u64>,
          triggerPrice Option<u64>, triggerAbove Option<bool>,
          entirePosition Option<bool>, counter u64
        """
        if name != "create_decrease_position_request2":
            return None
        body = data[8:]
        try:
            off = 8 + 8 + 1
            for _ in range(2):
                off += 1 if body[off] == 0 else 9
            if body[off] == 0:
                return ("none", None)
            return ("set", int.from_bytes(body[off + 1: off + 9], "little"))
        except (IndexError, ValueError):
            return None

    # ------------------------------------------------------------------ policy
    def evaluate(self, tx, now: int | None = None) -> Decision:
        now = int(time.time()) if now is None else now

        # R9 expiry / revocation
        if self.revoked:
            return Decision(False, ["[WALLET] session key revoked"])
        if self.expires_at and now >= self.expires_at:
            return Decision(False, [f"[WALLET] session key expired at {self.expires_at}"])

        msg = getattr(tx, "message", tx)
        try:
            keys, ixs = self._resolve(msg)
        except ValueError as e:
            return Decision(False, [str(e)])

        # R9 replay
        try:
            sig = str(tx.signatures[0]) if getattr(tx, "signatures", None) else None
        except Exception:
            sig = None
        if sig and sig in self.used_signatures:
            return Decision(False, [f"[SIGNER] replay: signature {sig[:16]}... already used"])

        reasons: list[str] = []

        # R8 rate limits
        win_min = [t for t in self.action_times if now - t < 60]
        win_hour = [t for t in self.action_times if now - t < 3600]
        if len(win_min) >= self.max_actions_per_min:
            reasons.append(f"[SIGNER] rate limit: {len(win_min)} actions in the last minute "
                           f"(cap {self.max_actions_per_min})")
        if len(win_hour) >= self.max_actions_per_hour:
            reasons.append(f"[SIGNER] rate limit: {len(win_hour)} actions in the last hour "
                           f"(cap {self.max_actions_per_hour})")

        if len(ixs) > self.max_ix_per_tx:
            reasons.append(f"[WALLET] {len(ixs)} instructions exceeds cap {self.max_ix_per_tx}")

        fee_total = 0
        fee_transfers = 0
        saw_reduce = False

        for idx, ix in enumerate(ixs):
            pid = keys[ix.program_id_index]
            data = bytes(ix.data)
            accs = [keys[a] for a in ix.accounts]

            # R4 compute budget
            if pid == COMPUTE_BUDGET:
                kind, val = self._compute_budget(data)
                if kind == "cu" and val > self.max_cu_limit:
                    reasons.append(f"[WALLET] ix[{idx}] CU limit {val} > cap {self.max_cu_limit}")
                elif kind == "price":
                    if val > self.max_priority_fee_micro_lamports:
                        reasons.append(f"[WALLET] ix[{idx}] priority fee {val} uLam/CU > cap "
                                       f"{self.max_priority_fee_micro_lamports}")
                    total = val * self.max_cu_limit // 1_000_000
                    if total > self.max_priority_fee_lamports:
                        reasons.append(f"[WALLET] ix[{idx}] priority fee totals {total} lamports "
                                       f"> cap {self.max_priority_fee_lamports}")
                continue

            # R1/R2 Jupiter program + discriminator allowlist
            if pid == JUPITER_PERPS:
                name = DISC_TO_NAME.get(data[:8])
                if name is None:
                    reasons.append(f"[WALLET] ix[{idx}] unknown Jupiter instruction {data[:8].hex()}")
                    continue
                if name in INCREASE:
                    reasons.append(f"[WALLET] ix[{idx}] {name} adds risk and is not permitted")
                    continue
                if name not in REDUCE_ONLY:
                    reasons.append(f"[WALLET] ix[{idx}] {name} is not in the reduce-only allowlist")
                    continue
                saw_reduce = True

                # R5 receiving_account pinned to a user-owned ATA
                if name == "create_decrease_position_market_request" and len(accs) > 1:
                    if str(accs[1]) not in self.allowed_atas:
                        reasons.append(f"[WALLET] ix[{idx}] receiving_account {accs[1]} "
                                       f"is not a user-owned ATA")

                # R7 trigger bounds
                parsed = self._trigger_price(name, data)
                if name == "create_decrease_position_request2":
                    if parsed is None:
                        reasons.append(f"[SIGNER] ix[{idx}] could not parse trigger price; refusing")
                    elif parsed[0] == "set":
                        trig = parsed[1]
                        pk = str(accs[4]) if len(accs) > 4 else "?"
                        floor = self.trigger_floor.get(pk, 0)
                        if trig < floor:
                            reasons.append(f"[SIGNER] ix[{idx}] trigger {trig} loosens the stop "
                                           f"below floor {floor}")
                        if self.oracle_price_usd > 0:
                            px = self.oracle_price_usd * 1e6
                            dist_bps = abs(trig - px) / px * 10_000
                            if dist_bps > self.max_trigger_distance_bps:
                                reasons.append(
                                    f"[SIGNER] ix[{idx}] trigger is {dist_bps:.0f} bps from oracle "
                                    f"(cap {self.max_trigger_distance_bps})")
                            if dist_bps < self.min_trigger_distance_bps:
                                reasons.append(
                                    f"[SIGNER] ix[{idx}] trigger is {dist_bps:.1f} bps from oracle "
                                    f"(min {self.min_trigger_distance_bps}); would fire immediately")

                # R8 per-position close count
                if name in ("close_position_request2", "close_position_request3",
                            "create_decrease_position_market_request"):
                    pk = str(accs[4]) if len(accs) > 4 else "?"
                    if self.close_counts[pk] >= self.max_closes_per_position:
                        reasons.append(f"[SIGNER] ix[{idx}] {self.close_counts[pk]} closes already "
                                       f"issued for this position (cap "
                                       f"{self.max_closes_per_position})")
                continue

            # R3 token program
            if pid in (TOKEN_PROGRAM, TOKEN_2022):
                if not data:
                    reasons.append(f"[WALLET] ix[{idx}] empty token instruction")
                    continue
                tag = data[0]
                if tag in TOKEN_BANNED_EXPLICIT or tag not in TOKEN_ALLOWED:
                    reasons.append(f"[WALLET] ix[{idx}] token instruction "
                                   f"{TOKEN_TAGS.get(tag, tag)} is banned")
                    continue
                parsed = self._token_transfer(data, accs)
                if parsed is None:
                    reasons.append(f"[WALLET] ix[{idx}] malformed token transfer")
                    continue
                _src, dst, amount = parsed
                fee_transfers += 1
                if fee_transfers > 1:
                    reasons.append(f"[WALLET] ix[{idx}] duplicate fee transfer")
                    continue
                if str(dst) != str(self.fee_account):
                    reasons.append(f"[WALLET] ix[{idx}] token transfer destination {dst} "
                                   f"is not the fee account")
                    continue
                if amount > self.max_fee_lamports:
                    reasons.append(f"[WALLET] ix[{idx}] fee {amount} exceeds cap "
                                   f"{self.max_fee_lamports}")
                    continue
                fee_total += amount
                continue

            if pid == SYSTEM_PROGRAM:
                tag = data[0] if data else None
                reasons.append(f"[WALLET] ix[{idx}] SystemProgram {SYSTEM_TAGS.get(tag, tag)} "
                               f"is never permitted")
                continue

            reasons.append(f"[WALLET] ix[{idx}] program {pid} is not allowlisted")

        if not saw_reduce and not reasons:
            reasons.append("[WALLET] transaction contains no reduce-only Jupiter instruction")

        if self.budget_lamports and self.spent_fee_lamports + fee_total > self.budget_lamports:
            reasons.append(f"[SIGNER] fee budget: {self.spent_fee_lamports}+{fee_total} "
                           f"> {self.budget_lamports}")

        if reasons:
            return Decision(False, reasons)

        self.action_times.append(now)
        self.spent_fee_lamports += fee_total
        for idx, ix in enumerate(ixs):
            if keys[ix.program_id_index] != JUPITER_PERPS:
                continue
            data = bytes(ix.data)
            name = DISC_TO_NAME.get(data[:8])
            accs = [keys[a] for a in ix.accounts]
            pk = str(accs[4]) if len(accs) > 4 else "?"
            if name in ("close_position_request2", "close_position_request3",
                        "create_decrease_position_market_request"):
                self.close_counts[pk] += 1
            parsed = self._trigger_price(name, data)
            if parsed and parsed[0] == "set":
                self.trigger_floor[pk] = max(self.trigger_floor.get(pk, 0), parsed[1])
        return Decision(True, [])

    def record_use(self, tx) -> None:
        try:
            self.used_signatures.add(str(tx.signatures[0]))
        except Exception:
            pass
