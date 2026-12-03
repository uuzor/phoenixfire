"""Build the trimmed, empirically-corrected Anchor IDL for Jupiter Perps.

Why trimmed: policy engines (Turnkey Smart Contract Interfaces, Privy
`solana_instruction_data`) want only the instructions the policy references,
with accounts in their original order. A full published IDL is both too large
and, for this program, wrong.

Why corrected: the published IDL disagrees with the deployed program in ways we
measured on-chain (see RESULTS.md). Shipping the published IDL to a policy engine
makes it mis-decode the decrease request, which is the instruction carrying
`triggerPrice`.

    published                deployed (measured)
    entirePosition  bool     ->  Option<bool>
    Position        202 B    ->  216 B
    close_position_request3   absent -> present, keeper is Option<Pubkey>
"""
import json
import pathlib

PROGRAM = "PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu"


def acct(name, writable=False, signer=False, optional=False):
    a = {"name": name, "writable": writable}
    if signer:
        a["signer"] = True
    if optional:
        a["optional"] = True
    return a


# Account orders copied from the codama client and cross-checked against the fork:
# the 16-account decrease-market layout in tests/phase1_decrease4.py matches
# index for index.
DECREASE_MARKET = [
    acct("owner", True, True), acct("receiving_account", True), acct("perpetuals"),
    acct("pool", True), acct("position"), acct("position_request", True),
    acct("position_request_ata", True), acct("custody"), acct("collateral_custody"),
    acct("desired_mint"), acct("referral", optional=True), acct("token_program"),
    acct("associated_token_program"), acct("system_program"), acct("event_authority"),
    acct("program"),
]

DECREASE_TRIGGER = [
    acct("owner", True, True), acct("receiving_account", True), acct("perpetuals"),
    acct("pool", True), acct("position"), acct("position_request", True),
    acct("position_request_ata", True), acct("custody"),
    acct("custody_doves_price_account"), acct("custody_pythnet_price_account"),
    acct("collateral_custody"), acct("desired_mint"),
    acct("referral", optional=True), acct("token_program"),
    acct("associated_token_program"), acct("system_program"), acct("event_authority"),
    acct("program"),
]

UPDATE_TRIGGER = [
    acct("owner", signer=True), acct("perpetuals"), acct("pool"),
    acct("position"), acct("position_request", True), acct("custody"),
    acct("custody_doves_price_account"), acct("custody_pythnet_price_account"),
]

CLOSE2 = [
    acct("keeper", True, True), acct("owner", True, True), acct("owner_ata", True),
    acct("pool", True), acct("position_request", True), acct("position_request_ata", True),
    acct("position"), acct("mint"), acct("token_program"), acct("system_program"),
    acct("associated_token_program"), acct("event_authority"), acct("program"),
]

# keeper is Option in the deployed program: the owner can cancel with keeper=None.
CLOSE3 = [
    acct("keeper", writable=True, optional=True), acct("owner", True, True),
    acct("owner_ata", True), acct("pool", True), acct("position_request", True),
    acct("position_request_ata", True), acct("position", True), acct("custody", True),
    acct("mint"), acct("token_program"), acct("system_program"),
    acct("associated_token_program"), acct("event_authority"), acct("program"),
]

INSTRUCTIONS = [
    {
        "name": "create_decrease_position_market_request",
        "discriminator": [74, 198, 195, 86, 193, 99, 1, 79],
        "accounts": DECREASE_MARKET,
        "args": [
            {"name": "collateral_usd_delta", "type": "u64"},
            {"name": "size_usd_delta", "type": "u64"},
            {"name": "price_slippage", "type": "u64"},
            {"name": "jupiter_minimum_out", "type": {"option": "u64"}},
            # CORRECTED: published IDL says "bool". The deployed program rejects a
            # bare 0x01 here with InstructionDidNotDeserialize (measured, Phase 1).
            {"name": "entire_position", "type": {"option": "bool"}},
            {"name": "counter", "type": "u64"},
        ],
    },
    {
        "name": "create_decrease_position_request2",
        "discriminator": [105, 64, 201, 82, 250, 14, 109, 77],
        "accounts": DECREASE_TRIGGER,
        "args": [
            {"name": "collateral_usd_delta", "type": "u64"},
            {"name": "size_usd_delta", "type": "u64"},
            {"name": "request_type", "type": "u8"},
            {"name": "price_slippage", "type": {"option": "u64"}},
            {"name": "jupiter_minimum_out", "type": {"option": "u64"}},
            {"name": "trigger_price", "type": {"option": "u64"}},
            {"name": "trigger_above_threshold", "type": {"option": "bool"}},
            {"name": "entire_position", "type": {"option": "bool"}},
            {"name": "counter", "type": "u64"},
        ],
    },
    {
        "name": "update_decrease_position_request2",
        "discriminator": [144, 200, 249, 255, 108, 217, 249, 116],
        "accounts": UPDATE_TRIGGER,
        "args": [
            {"name": "size_usd_delta", "type": {"option": "u64"}},
            {"name": "trigger_price", "type": {"option": "u64"}},
            {"name": "trigger_above_threshold", "type": "option<bool>"},
        ],
    },
    {
        "name": "close_position_request2",
        "discriminator": [121, 68, 162, 28, 216, 47, 200, 66],
        "accounts": CLOSE2,
        "args": [],
    },
    {
        "name": "close_position_request3",
        "discriminator": [122, 130, 33, 18, 211, 44, 161, 58],
        "accounts": CLOSE3,
        "args": [],
    },
]

IDL = {
    "address": PROGRAM,
    "metadata": {"name": "perpetuals", "version": "0.1.0", "spec": "0.1.0"},
    "instructions": INSTRUCTIONS,
    "accounts": [
        {
            "name": "Position",
            "discriminator": [],
            # CORRECTED: 202 in the published IDL; the account is 216 bytes on chain.
            "_empirical_size_bytes": 216,
            "_note": "field-level layout beyond the published 202 bytes not recovered",
        }
    ],
    "types": [],
    "_provenance": {
        "entire_position": "Option<bool> - measured on the fork; bare bool => 102",
        "position_size": "216 bytes - measured via getAccountInfo",
        "close_position_request3": "present in binary; keeper is Option<Pubkey>",
        "update_decrease_position_request2_args": "ASSUMED - not exercised on chain",
    },
}


def main() -> None:
    out = pathlib.Path(__file__).parent / "jupiter_perps.policy.json"
    out.write_text(json.dumps(IDL, indent=2))
    print(f"wrote {out} ({len(INSTRUCTIONS)} instructions, {out.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
