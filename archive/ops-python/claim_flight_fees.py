"""Flight builder fee claim helper.

Fee settlement (locked model):

  * Every Flight-wrapped fill that is NOT a resting post-only and NOT a TWAP
    slice accrues a builder fee. Market-order fills and the crossing portion of
    a limit placement pay **direct**; limit-rest fills and conditional
    (stop/TP/bracket/ladder) fills pend **T+1**.
  * Accrued fees land in the builder trader account as collateral:
    PDA ["trader", builder_authority, [pda_index, subaccount]] against Phoenix,
    here (snKHARzz..., 0, 0). They are withdrawn with the standard
    `withdraw_funds` instruction **signed by the builder authority**.
  * `claim_fees` is a different path: the **risk authority** sweeps protocol
    fees from the global vault to a destination token account. Builders do not
    call it; it is included here only so the two paths are never confused.

Usage (builder authority key in keys/):

  python3 tools/claim_flight_fees.py --dry-run --amount 0
  python3 tools/claim_flight_fees.py --amount 1000 --destination <TOKEN_ACCT>

Required context (pass explicitly; nothing is inferred from mainnet):

  --builder-keypair   key name in keys/ (default: phoenix_trader)
  --global-vault      Phoenix global vault for the canonical mint
  --token-account     builder's token account (withdraw destination)
  --withdraw-queue    withdraw queue from the global config
  --perp-asset-map    PERP_ASSET_MAP (default: mainnet value)
  --global-trader-index / --active-trader-buffer JSON lists (or defaults)
  --amount            base-unit amount to withdraw
  --destination       (claim_fees only) fee destination token account

With --dry-run the script prints the instruction without submitting.
"""

import argparse
import base64
import json
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "tests"))
import phoenix_fork as h  # noqa: E402
from solders.pubkey import Pubkey

PHX = h.PHX
PERP_ASSET_MAP = str(h.PERP_ASSET_MAP)


def main():
    ap = argparse.ArgumentParser(description="Flight builder fee claim")
    ap.add_argument("--builder-keypair", default="phoenix_trader")
    ap.add_argument("--builder-pda-index", type=int, default=0)
    ap.add_argument("--builder-subaccount-index", type=int, default=0)
    ap.add_argument("--global-vault", required=False, default=None)
    ap.add_argument("--token-account", required=False, default=None)
    ap.add_argument("--withdraw-queue", required=False, default=None)
    ap.add_argument("--perp-asset-map", default=PERP_ASSET_MAP)
    ap.add_argument("--global-trader-index", default=None)
    ap.add_argument("--active-trader-buffer", default=None)
    ap.add_argument("--amount", type=int, default=0)
    ap.add_argument("--destination", default=None,
                    help="claim_fees destination (risk-authority path only)")
    ap.add_argument("--claim-protocol-fees", action="store_true",
                    help="build claim_fees instead of withdraw_funds")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    builder = h.keypair(args.builder_keypair)
    bta = Pubkey.find_program_address(
        [b"trader", bytes(builder.pubkey()),
         bytes([args.builder_pda_index, args.builder_subaccount_index])],
        PHX)[0]
    print(f"builder authority: {builder.pubkey()}")
    print(f"builder trader account: {bta}")

    gti = json.loads(pathlib.Path(args.global_trader_index).read_text()) \
        if args.global_trader_index else h.GTI
    atb = json.loads(pathlib.Path(args.active_trader_buffer).read_text()) \
        if args.active_trader_buffer else h.ATB

    if args.claim_protocol_fees:
        if not args.destination or not args.global_vault:
            ap.error("--claim-protocol-fees needs --global-vault and --destination")
        ix = h.to_ix(h.build("claim_fees", {
            "authority": str(builder.pubkey()),
            "global_vault": args.global_vault,
            "destination": args.destination,
            "amount": args.amount,
        })[0])
        print("NOTE: claim_fees must be signed by the risk authority. "
              "The builder authority can only construct it, not execute it.")
    else:
        if not args.global_vault or not args.token_account or not args.withdraw_queue:
            ap.error("withdraw_funds needs --global-vault, --token-account, --withdraw-queue")
        ix = h.to_ix(h.build("withdraw_funds", {
            "trader": str(builder.pubkey()),
            "trader_account": str(bta),
            "perp_asset_map": args.perp_asset_map,
            "global_vault": args.global_vault,
            "trader_token_account": args.token_account,
            "global_trader_index": gti,
            "active_trader_buffer": atb,
            "withdraw_queue": args.withdraw_queue,
            "amount": args.amount,
        })[0])

    if args.dry_run:
        print(json.dumps({"program_id": str(ix.program_id),
                          "accounts": [{"pubkey": str(a.pubkey),
                                        "is_signer": a.is_signer,
                                        "is_writable": a.is_writable}
                                       for a in ix.accounts],
                          "data": base64.b64encode(bytes(ix.data)).decode()},
                         indent=1))
        return 0
    res = h.send([ix], [builder], "ClaimFlightFees")
    print(json.dumps({k: v for k, v in res.items() if k != "logs"}, indent=1))
    return 0 if not (res.get("error") or res.get("err")) else 1


if __name__ == "__main__":
    sys.exit(main())
