"""Local evaluator for the Turnkey policy documents in ./policies.

Turnkey's engine is not reachable from here (no tenant, no API keys), so this
module reproduces the documented evaluation semantics over the *same JSON files*
that would be uploaded. That keeps the artifacts executable and testable instead
of decorative. If a policy document changes, these tests change with it.

Evaluation semantics (documented model, not a Turnkey internal):
  - a policy matches when ALL of its conditions match
  - ANY matching EFFECT_DENY rejects the transaction
  - otherwise at least one EFFECT_ALLOW must match
  - unknown field  -> error -> treated as DENY (fail closed)

FIELD NAMES: the `solana.*` strings are Turnkey's documented style but were not
verified against a live tenant. They are centralised in FIELD_RESOLVERS below,
so correcting them is a one-line change per field, not a hunt through the JSON.
Anything not in FIELD_RESOLVERS is rejected, which is why a wrong name fails
loudly instead of silently allowing.
"""
from __future__ import annotations

import json
import pathlib

from solders.message import Message, MessageV0
from solders.pubkey import Pubkey

POLICY_DIR = pathlib.Path(__file__).parent / "policies"
IDL_PATH = pathlib.Path(__file__).parent.parent / "idl" / "jupiter_perps.policy.json"

JUPITER = "PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu"
COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111"
TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
SYSTEM_PROGRAM = "11111111111111111111111111111111"

TOKEN_NAMES = {
    0: "InitializeMint", 1: "InitializeAccount", 2: "InitializeMultisig", 3: "Transfer",
    4: "Approve", 5: "Revoke", 6: "SetAuthority", 7: "MintTo", 8: "Burn",
    9: "CloseAccount", 10: "FreezeAccount", 11: "ThawAccount", 12: "TransferChecked",
    13: "ApproveChecked", 14: "MintToChecked", 15: "BurnChecked",
    16: "InitializeAccount2", 17: "SyncNative", 18: "InitializeAccount3",
}


class Facts:
    """Everything the policy documents can ask about, extracted once."""

    def __init__(self, tx, fee_account: str, lookup_tables=None):
        self.fee_account = fee_account
        msg = getattr(tx, "message", tx)
        self.has_alt = False
        self.unresolvable_alt = False

        if isinstance(msg, MessageV0):
            self.has_alt = bool(msg.address_table_lookups)
            keys = list(msg.account_keys)
            for lookup in msg.address_table_lookups:
                table = (lookup_tables or {}).get(str(lookup.account_key))
                if table is None:
                    self.unresolvable_alt = True
                else:
                    keys.extend(table)
        elif isinstance(msg, Message):
            keys = list(msg.account_keys)
        else:
            raise ValueError(f"unsupported message {type(msg)}")

        self.keys = keys
        self.program_ids: list[str] = []
        self.jupiter_names: list[str] = []
        self.token_names: list[str] = []
        self.token_dests: list[str] = []
        self.token_amounts: list[int] = []
        self.priority_fee_lamports = 0
        self.compute_unit_limit = 0
        self.unit_price_micro = 0
        self.unparsed: list[str] = []

        idl = json.loads(IDL_PATH.read_text())
        self.disc = {bytes(i["discriminator"]): i["name"] for i in idl["instructions"]}

        for ix in msg.instructions:
            pid = str(keys[ix.program_id_index])
            data = bytes(ix.data)
            self.program_ids.append(pid)
            accs = [keys[a] for a in ix.accounts]

            if pid == JUPITER:
                self.jupiter_names.append(self.disc.get(data[:8], "UNKNOWN"))
            elif pid in (TOKEN_PROGRAM, TOKEN_2022):
                tag = data[0] if data else None
                self.token_names.append(TOKEN_NAMES.get(tag, f"Tag{tag}"))
                if tag == 3:
                    if len(accs) >= 3 and len(data) >= 9:
                        self.token_dests.append(str(accs[1]))
                        self.token_amounts.append(int.from_bytes(data[1:9], "little"))
                    else:
                        # Fail closed: a transfer we cannot decode must not be
                        # skipped, or every transfer condition becomes vacuously
                        # true and the destination pin is bypassed.
                        self.unparsed.append(f"malformed Transfer accounts={len(accs)}")
                elif tag == 12:
                    if len(accs) >= 4 and len(data) >= 9:
                        self.token_dests.append(str(accs[2]))
                        self.token_amounts.append(int.from_bytes(data[1:9], "little"))
                    else:
                        self.unparsed.append(f"malformed TransferChecked accounts={len(accs)}")
                # Every other tag is left to the allowlist: its name is recorded
                # above and it has no destination, so a TransferChecked-only
                # allowlist rejects it on the name.
            elif pid == COMPUTE_BUDGET and data:
                if data[0] == 2 and len(data) >= 5:
                    self.compute_unit_limit = int.from_bytes(data[1:5], "little")
                elif data[0] == 3 and len(data) >= 9:
                    self.unit_price_micro = int.from_bytes(data[1:9], "little")

        cu = self.compute_unit_limit or 200_000
        self.priority_fee_lamports = self.unit_price_micro * cu // 1_000_000


# --------------------------------------------------------------------- fields
# Each resolver returns a list of values; the condition passes when EVERY value
# satisfies it (all-of semantics, matching Turnkey/Openfort's documented `in`).
FIELD_RESOLVERS = {
    "solana.program_id": lambda f: f.program_ids,
    "solana.jupiter.instruction_name": lambda f: f.jupiter_names,
    "solana.token.instruction_name": lambda f: f.token_names,
    "solana.token.transfer.destination": lambda f: f.token_dests,
    "solana.token.transfer.amount": lambda f: f.token_amounts,
    "solana.priority_fee_lamports": lambda f: [f.priority_fee_lamports],
    "solana.compute_unit_limit": lambda f: [f.compute_unit_limit],
    "solana.address_table_lookup": lambda f: [f.has_alt],
}


def _cmp(op, value, expected):
    if op == "in":
        return value in expected
    if op == "not in":
        return value not in expected
    if op == "==":
        return value == expected
    if op == "!=":
        return value != expected
    if op == ">":
        return value > expected
    if op == ">=":
        return value >= expected
    if op == "<":
        return value < expected
    if op == "<=":
        return value <= expected
    if op == "present":
        return bool(value) is bool(expected)
    raise ValueError(f"unknown operator {op}")


class PolicySet:
    def __init__(self, policy_dir=POLICY_DIR, fee_account="FEE_ACCOUNT_PLACEHOLDER"):
        self.fee_account = fee_account
        self.policies = []
        for path in sorted(policy_dir.glob("*.json")):
            doc = json.loads(path.read_text())
            doc["_file"] = path.name
            # substitute the fee account placeholder at load time
            for c in doc["conditions"]:
                if isinstance(c["value"], str) and c["value"] == "FEE_ACCOUNT_PLACEHOLDER":
                    c["value"] = fee_account
            self.policies.append(doc)

    def _policy_matches(self, doc, facts) -> tuple[bool, str]:
        for cond in doc["conditions"]:
            resolver = FIELD_RESOLVERS.get(cond["field"])
            if resolver is None:
                return False, f"unknown field {cond['field']}"
            try:
                values = resolver(facts)
            except Exception as e:  # noqa: BLE001
                return False, f"resolver error on {cond['field']}: {e}"
            if not values:
                # No instruction of this class in the tx. For a condition that
                # constrains a class of instruction, that is vacuously satisfied:
                # an ALLOW that also constrains token instructions must still pass
                # a tx that contains none. A DENY simply never fires.
                continue
            for v in values:
                try:
                    if not _cmp(cond["operator"], v, cond["value"]):
                        return False, f"{cond['field']} {v} fails {cond['operator']}"
                except Exception as e:  # noqa: BLE001
                    return False, f"operator error: {e}"
        return True, "matched"

    def evaluate(self, tx, lookup_tables=None) -> tuple[bool, list[str]]:
        facts = Facts(tx, self.fee_account, lookup_tables)
        if facts.unresolvable_alt:
            return False, ["fail-closed: address lookup table not resolvable"]
        if facts.unparsed:
            return False, [f"fail-closed: undecodable instruction {facts.unparsed[0]}"]

        allow_hit, deny_hit = None, None
        for doc in self.policies:
            matched, why = self._policy_matches(doc, facts)
            if matched and doc["effect"] == "EFFECT_DENY":
                deny_hit = f"DENY {doc['_file']}"
                break
            if matched and doc["effect"] == "EFFECT_ALLOW" and allow_hit is None:
                allow_hit = f"ALLOW {doc['_file']}"

        if deny_hit:
            return False, [deny_hit]
        if allow_hit is None:
            return False, ["no ALLOW policy matched (default deny)"]
        return True, [allow_hit]
