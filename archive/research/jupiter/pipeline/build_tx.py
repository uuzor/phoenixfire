"""Turn a strategy Action into a real Jupiter Perps transaction.

Action -> instruction -> transaction. No mocks: the discriminators and arg
layouts are the ones measured in Part 1 (see idl/jupiter_perps.policy.json).

Trailing-stop semantics that matter here:

  * a LONG stop is "sell when price falls to the trigger"  -> trigger_above = false
  * a SHORT stop is "buy back when price rises to it"      -> trigger_above = true

Getting that flag backwards inverts the stop, so it is derived from `Side` in one
place (trigger_above_for) rather than passed around.
"""
from __future__ import annotations

from dataclasses import dataclass

from solders.hash import Hash
from solders.instruction import AccountMeta, Instruction
from solders.keypair import Keypair
from solders.message import MessageV0
from solders.pubkey import Pubkey
from solders.transaction import VersionedTransaction

JUPITER = "PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu"
TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"
SYSTEM_PROGRAM = "11111111111111111111111111111111"

# Program-derived constants from the cloned mainnet state.
PERPETUALS = "H4ND9aYttUVLFmNypZqLjZ52FYiGvdEB45GmwNoKEjTj"
POOL = "5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq"

IX_CREATE_DECREASE_REQUEST2 = bytes([105, 64, 201, 82, 250, 14, 109, 77])
IX_CREATE_DECREASE_MARKET = bytes([74, 198, 195, 86, 193, 99, 1, 79])
IX_CLOSE_REQUEST3 = bytes([122, 130, 33, 18, 211, 44, 161, 58])

A_REQUEST_TYPE = 1  # 0 = increase, 1 = decrease

MAX_SLIP_BPS_DEFAULT = 100


def price_limit(oracle_price_usd6: int, side: str, is_increase: bool = False,
                max_slip_bps: int = MAX_SLIP_BPS_DEFAULT) -> int:
    """The `price_slippage` value to embed in a Jupiter request.

    It is a LIMIT PRICE, not basis points (measured on the fork):
      * increase        -> ceiling, oracle * (1 + slip)
      * long  close      -> floor,   oracle * (1 - slip)
      * short close      -> ceiling, oracle * (1 + slip)
    A zero here means "no protection at all", which Jupiter accepts.
    """
    if side not in ("long", "short"):
        raise ValueError(f"unknown side {side}")
    bps = 10_000
    if is_increase or side == "short":
        return oracle_price_usd6 * (bps + max_slip_bps) // bps
    return oracle_price_usd6 * (bps - max_slip_bps) // bps


def trigger_above_for(side: str) -> bool:
    """A long stops out on the way down; a short stops out on the way up."""
    if side not in ("long", "short"):
        raise ValueError(f"unknown side {side}")
    return side == "short"


def _opt_u64(v: int | None) -> bytes:
    return b"\x00" if v is None else b"\x01" + int(v).to_bytes(8, "little")


def _opt_bool(v: bool | None) -> bytes:
    return b"\x00" if v is None else b"\x01" + (b"\x01" if v else b"\x00")


def create_decrease_request2(
    owner: Pubkey,
    receiving_ata: Pubkey,
    position: Pubkey,
    request: Pubkey,
    request_ata: Pubkey,
    custody: Pubkey,
    collateral_custody: Pubkey,
    desired_mint: Pubkey,
    trigger: int,
    side: str,
    size_usd: int = 0,
    collateral_usd: int = 0,
    counter: int = 0,
    oracle_price_usd6: int | None = None,
    max_slip_bps: int = MAX_SLIP_BPS_DEFAULT,
) -> Instruction:
    """create_decrease_position_request2 with a triggerPrice."""
    slip = None if oracle_price_usd6 is None else price_limit(
        oracle_price_usd6, side, is_increase=False, max_slip_bps=max_slip_bps)
    data = (
        IX_CREATE_DECREASE_REQUEST2
        + int(collateral_usd).to_bytes(8, "little")
        + int(size_usd).to_bytes(8, "little")
        + bytes([A_REQUEST_TYPE])
        + _opt_u64(slip)                       # price_slippage (limit price)
        + _opt_u64(None)                       # jupiter_minimum_out
        + _opt_u64(int(trigger))               # trigger_price
        + _opt_bool(trigger_above_for(side))   # trigger_above_threshold
        + _opt_bool(bool(size_usd == 0))       # entire_position
        + int(counter).to_bytes(8, "little")
    )
    # solders order is (pubkey, is_signer, is_writable)
    accounts = [
        AccountMeta(owner, True, True),
        AccountMeta(receiving_ata, False, True),
        AccountMeta(Pubkey.from_string(PERPETUALS), False, False),
        AccountMeta(Pubkey.from_string(POOL), False, True),
        AccountMeta(position, False, False),
        AccountMeta(request, False, True),
        AccountMeta(request_ata, False, True),
        AccountMeta(custody, False, False),
        AccountMeta(Pubkey.new_unique(), False, False),   # doves price acct
        AccountMeta(Pubkey.new_unique(), False, False),   # pythnet price acct
        AccountMeta(collateral_custody, False, False),
        AccountMeta(desired_mint, False, False),
        AccountMeta(Pubkey.from_string(PERPETUALS), False, False),  # referral
        AccountMeta(Pubkey.from_string(TOKEN_PROGRAM), False, False),
        AccountMeta(Pubkey.from_string(ATA_PROGRAM), False, False),
        AccountMeta(Pubkey.from_string(SYSTEM_PROGRAM), False, False),
        AccountMeta(Pubkey.new_unique(), False, False),   # event authority
        AccountMeta(Pubkey.from_string(JUPITER), False, False),
    ]
    return Instruction(Pubkey.from_string(JUPITER), data, accounts)


def create_decrease_market(
    owner: Pubkey, receiving_ata: Pubkey, position: Pubkey,
    request: Pubkey, request_ata: Pubkey, custody: Pubkey,
    collateral_custody: Pubkey, desired_mint: Pubkey, size_usd: int,
    side: str = "long", oracle_price_usd6: int | None = None,
    max_slip_bps: int = MAX_SLIP_BPS_DEFAULT,
) -> Instruction:
    slip = price_limit(oracle_price_usd6, side, max_slip_bps=max_slip_bps) if oracle_price_usd6 else 0
    data = (
        IX_CREATE_DECREASE_MARKET
        + int(0).to_bytes(8, "little")          # collateral_usd_delta
        + int(size_usd).to_bytes(8, "little")   # size_usd_delta
        + int(slip).to_bytes(8, "little")       # price_slippage (limit price, not bps)
        + _opt_u64(None)                        # jupiter_minimum_out
        + _opt_bool(size_usd == 0)              # entire_position: OPTION<bool>
        + int(0).to_bytes(8, "little")          # counter
    )
    accounts = [
        AccountMeta(owner, True, True),
        AccountMeta(receiving_ata, False, True),
        AccountMeta(Pubkey.from_string(PERPETUALS), False, False),
        AccountMeta(Pubkey.from_string(POOL), False, True),
        AccountMeta(position, False, False),
        AccountMeta(request, False, True),
        AccountMeta(request_ata, False, True),
        AccountMeta(custody, False, False),
        AccountMeta(collateral_custody, False, False),
        AccountMeta(desired_mint, False, False),
        AccountMeta(Pubkey.from_string(PERPETUALS), False, False),
        AccountMeta(Pubkey.from_string(TOKEN_PROGRAM), False, False),
        AccountMeta(Pubkey.from_string(ATA_PROGRAM), False, False),
        AccountMeta(Pubkey.from_string(SYSTEM_PROGRAM), False, False),
        AccountMeta(Pubkey.new_unique(), False, False),
        AccountMeta(Pubkey.from_string(JUPITER), False, False),
    ]
    return Instruction(Pubkey.from_string(JUPITER), data, accounts)


def close_request3(owner: Pubkey, request: Pubkey, request_ata: Pubkey,
                   position: Pubkey, custody: Pubkey, mint: Pubkey) -> Instruction:
    """Cancel an unfilled request. keeper is Option, so owner can call it alone."""
    accounts = [
        AccountMeta(owner, True, True),          # keeper slot: we pass the owner
        AccountMeta(owner, True, True),
        AccountMeta(Pubkey.new_unique(), False, True),   # owner_ata
        AccountMeta(Pubkey.from_string(POOL), False, True),
        AccountMeta(request, False, True),
        AccountMeta(request_ata, False, True),
        AccountMeta(position, False, True),
        AccountMeta(custody, False, True),
        AccountMeta(mint, False, False),
        AccountMeta(Pubkey.from_string(TOKEN_PROGRAM), False, False),
        AccountMeta(Pubkey.from_string(SYSTEM_PROGRAM), False, False),
        AccountMeta(Pubkey.from_string(ATA_PROGRAM), False, False),
        AccountMeta(Pubkey.new_unique(), False, False),
        AccountMeta(Pubkey.from_string(JUPITER), False, False),
    ]
    return Instruction(Pubkey.from_string(JUPITER), IX_CLOSE_REQUEST3, accounts)


def fee_transfer(source_ata: Pubkey, mint: Pubkey, fee_account: Pubkey,
                 authority: Pubkey, amount: int, decimals: int = 6) -> Instruction:
    data = bytes([12]) + int(amount).to_bytes(8, "little") + bytes([decimals])
    return Instruction(
        Pubkey.from_string(TOKEN_PROGRAM), data,
        [AccountMeta(source_ata, False, True), AccountMeta(mint, False, False),
         AccountMeta(fee_account, False, True), AccountMeta(authority, True, False)],
    )


def build_tx(payer: Keypair, ixs: list[Instruction], blockhash: Hash,
             extra_signers: list[Keypair] | None = None) -> VersionedTransaction:
    msg = MessageV0.try_compile(payer.pubkey(), ixs, [], blockhash)
    signers = [payer] + (extra_signers or [])
    return VersionedTransaction(msg, signers)
