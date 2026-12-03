"""Validate the policy documents and emit the Turnkey API calls that apply them.

Honest limit: no Turnkey tenant or API key exists in this environment, so nothing
here can be submitted or verified end to end. This script therefore:

  1. validates every document against the shape Turnkey expects, and
  2. prints the exact request payloads / curl commands to run against a tenant.

It does not attempt request stamping. Turnkey requires each request to be signed
with the API key (a `X-Stamp` header); implementing that untested would be worse
than leaving it to a real SDK. Use `@turnkey/sdk-server` or `turnkey_client` in
your deployment.

Run:  python3 turnkey/apply.py            # validate + print
      python3 turnkey/apply.py --json     # machine-readable payloads
"""
import json
import pathlib
import sys

POLICY_DIR = pathlib.Path(__file__).parent / "policies"

VALID_EFFECTS = {"EFFECT_ALLOW", "EFFECT_DENY"}
VALID_CONSENSUS = {"approve", "deny"}
VALID_OPERATORS = {"in", "not in", "==", "!=", ">", ">=", "<", "<=", "present"}

# Field names are Turnkey's documented style but were NOT verified against a live
# tenant. Correcting a name is a one-line edit here plus the matching JSON file.
KNOWN_FIELDS = {
    "solana.program_id",
    "solana.jupiter.instruction_name",
    "solana.token.instruction_name",
    "solana.token.transfer.destination",
    "solana.token.transfer.amount",
    "solana.priority_fee_lamports",
    "solana.compute_unit_limit",
    "solana.address_table_lookup",
}


def validate(doc: dict, path: pathlib.Path) -> list[str]:
    errs = []
    for key in ("policyName", "effect", "consensus", "conditions"):
        if key not in doc:
            errs.append(f"{path.name}: missing {key}")
    if doc.get("effect") not in VALID_EFFECTS:
        errs.append(f"{path.name}: bad effect {doc.get('effect')}")
    if doc.get("consensus") not in VALID_CONSENSUS:
        errs.append(f"{path.name}: bad consensus {doc.get('consensus')}")
    if not doc.get("conditions"):
        errs.append(f"{path.name}: no conditions")
    for c in doc.get("conditions", []):
        if c.get("field") not in KNOWN_FIELDS:
            errs.append(f"{path.name}: unknown field {c.get('field')!r} "
                        f"(add to KNOWN_FIELDS and evaluate.FIELD_RESOLVERS together)")
        if c.get("operator") not in VALID_OPERATORS:
            errs.append(f"{path.name}: bad operator {c.get('operator')!r}")
        if "value" not in c:
            errs.append(f"{path.name}: condition missing value")
    return errs


def payload(doc: dict) -> dict:
    """The parameters block of a create_policy activity."""
    return {
        "type": "ACTIVITY_TYPE_CREATE_POLICY_V3",
        "parameters": {
            "policyName": doc["policyName"],
            "effect": doc["effect"],
            "consensus": doc["consensus"],
            "conditions": doc["conditions"],
            "notes": doc.get("notes", ""),
        },
    }


def main(argv: list[str]) -> int:
    docs = []
    errors = []
    for path in sorted(POLICY_DIR.glob("*.json")):
        doc = json.loads(path.read_text())
        errors += validate(doc, path)
        docs.append((path, doc))

    if errors:
        print("VALIDATION FAILED")
        for e in errors:
            print("  -", e)
        return 1

    if "--json" in argv:
        print(json.dumps([payload(d) for _, d in docs], indent=2))
        return 0

    print(f"{len(docs)} policy documents valid\n")
    for path, doc in docs:
        print(f"{path.name}  [{doc['effect']}]")
        for c in doc["conditions"]:
            print(f"    {c['field']} {c['operator']} {c['value']}")
        print()

    print("Apply with the Turnkey SDK, one create_policy per document:")
    print("  turnkey.request_activity(payload=params, stamp=True)")
    print("\nUnverified: the `solana.*` field names and the EFFECT_/consensus")
    print("spellings. Confirm against your tenant's engine version before rollout.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
