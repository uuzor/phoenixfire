"""Fork harness: drive Jupiter Perps + our probe programs on a Surfpool mainnet fork.

No mocks: the real Jupiter Perps program and real mainnet state are cloned
lazily by Surfpool on first touch.
"""
import json
import time
import urllib.request

from solders.hash import Hash
from solders.instruction import AccountMeta, Instruction
from solders.keypair import Keypair
from solders.message import Message
from solders.pubkey import Pubkey
from solders.signature import Signature
from solders.transaction import Transaction

RPC = "http://127.0.0.1:8899"

JUP = Pubkey.from_string("PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu")
PERP_PROBE = Pubkey.from_string("9FjSFKFyHGzyJa8vG83c2gBEoEouqFxBd1C7qVadtkKp")
JUP_TRAIL = Pubkey.from_string("w5PrzFTfahMy6z7fG2Pb7qSyYLHLZyjh4nkedugHvgP")

PERPETUALS = Pubkey.from_string("H4ND9aYttUVLFmNypZqLjZ52FYiGvdEB45GmwNoKEjTj")
POOL = Pubkey.from_string("5BUwFW4nRbftYTDMbgxykoFWqWHPzahFSNAaaaJtVKsq")
CUSTODY_SOL = Pubkey.from_string("7xS2gz2bTp3fwCC7knJvUWTEU9Tycczu6VhJYKgi1wdz")
CUSTODY_ETH = Pubkey.from_string("7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs")  # mint, not custody
CUSTODY_USDC = Pubkey.from_string("G18jKKXQwBbrHeiK3C9MRXhkHsLHf7XgCSisykV46EZa")
CUSTODY_WBTC = Pubkey.from_string("3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh")  # mint

USDC_MINT = Pubkey.from_string("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")
TOKEN_PROGRAM = Pubkey.from_string("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")
ATA_PROGRAM = Pubkey.from_string("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL")
SYSTEM_PROGRAM = Pubkey.from_string("11111111111111111111111111111111")

# Our own program's instruction discriminators (from target/idl/perp_probe.json).
IX_PROBE_INCREASE = bytes([80, 181, 116, 111, 17, 207, 253, 248])
IX_PROBE_DECREASE = bytes([41, 117, 1, 3, 28, 20, 249, 25])
IX_PROBE_CLOSE = bytes([212, 165, 29, 29, 98, 101, 118, 225])
IX_PROBE_UPDATE_TRIGGER = bytes([228, 170, 138, 40, 11, 92, 233, 205])

# Jupiter's own instruction discriminators (sha256("global:<name>")[..8]).
JUP_IX_INCREASE_MARKET_REQ = bytes([184, 85, 199, 24, 105, 171, 156, 56])
JUP_IX_DECREASE_MARKET_REQ = bytes([74, 198, 195, 86, 193, 99, 1, 79])

SIDE_LONG = 1
SIDE_SHORT = 2


def pda(seeds, program):
    return Pubkey.find_program_address(seeds, program)[0]


def event_authority(program=JUP):
    return pda([b"__event_authority"], program)


def owner_pda(user: Pubkey) -> Pubkey:
    return pda([b"probe-owner", bytes(user)], PERP_PROBE)


def position_pda(owner, pool, custody, collateral_custody, side) -> Pubkey:
    return pda([b"position", bytes(owner), bytes(pool), bytes(custody),
                bytes(collateral_custody), bytes([side])], JUP)


REQUEST_CHANGE_INCREASE = 1
REQUEST_CHANGE_DECREASE = 2


def position_request_pda(position, counter, change=REQUEST_CHANGE_INCREASE) -> Pubkey:
    return pda([b"position_request", bytes(position), counter.to_bytes(8, "little"), bytes([change])], JUP)


def ata(wallet, mint, token_program=TOKEN_PROGRAM):
    return pda([bytes(wallet), bytes(token_program), bytes(mint)], ATA_PROGRAM)


# ------------------------------------------------------------------ rpc glue

class Fork:
    def __init__(self, rpc=RPC, payer: Keypair | None = None):
        self.rpc = rpc
        self.payer = payer

    def _raw(self, method, params):
        req = urllib.request.Request(
            self.rpc, data=json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode(),
            headers={"Content-Type": "application/json", "User-Agent": "Mozilla/5.0"})
        return json.load(urllib.request.urlopen(req, timeout=120))

    def set_account(self, pubkey, lamports, owner=SYSTEM_PROGRAM, data=b"", executable=False):
        r = self._raw("surfnet_setAccount", [str(pubkey), {
            "lamports": lamports, "owner": str(owner),
            "data": data.hex() if isinstance(data, bytes) else data,
            "executable": executable, "rentEpoch": 0}])
        assert "error" not in r, r
        return r

    def set_token_account(self, owner, mint, amount):
        r = self._raw("surfnet_setTokenAccount", [str(owner), str(mint), {"amount": amount}])
        assert "error" not in r, r
        return r

    def time_travel(self, seconds):
        return self._raw("surfnet_timeTravel", [{"absoluteEpoch": None, "absoluteSlot": None,
                                                 "absoluteTimestamp": int(time.time()) + seconds}])

    def account(self, pubkey):
        r = self._raw("getAccountInfo", [str(pubkey), {"encoding": "base64"}])
        return (r.get("result") or {}).get("value")

    def balance(self, pubkey):
        r = self._raw("getBalance", [str(pubkey)])
        return (r.get("result") or {}).get("value", 0)

    def latest_blockhash(self):
        r = self._raw("getLatestBlockhash", [{"commitment": "confirmed"}])
        return r["result"]["value"]["blockhash"]

    def send(self, ixs, signers, label="", skip_preflight=False):
        blockhash = Hash.from_string(self.latest_blockhash())
        signer_list = [self.payer] + [s for s in signers if s.pubkey() != self.payer.pubkey()]
        tx = Transaction.new_signed_with_payer(ixs, self.payer.pubkey(), signer_list, blockhash)
        raw = bytes(tx)
        cfg = {"skipPreflight": skip_preflight, "preflightCommitment": "confirmed",
               "encoding": "base64"}
        import base64
        resp = self._raw("sendTransaction", [base64.b64encode(raw).decode(), cfg])
        if "error" in resp:
            return {"ok": False, "label": label, "sig": None,
                    "err": resp["error"], "logs": [], "raw_err": resp["error"]}
        sig = resp["result"]
        # confirm
        status = None
        for _ in range(60):
            st = self._raw("getSignatureStatuses", [[sig], {"searchTransactionHistory": True}])
            v = st["result"]["value"][0]
            if v and v.get("confirmationStatus") in ("confirmed", "finalized"):
                status = v
                break
            time.sleep(0.25)
        txinfo = self._raw("getTransaction", [sig, {"encoding": "json", "maxSupportedTransactionVersion": 0}])
        meta = (txinfo.get("result") or {}).get("meta") or {}
        logs = meta.get("logMessages") or []
        err = meta.get("err")
        return {"ok": err is None and status is not None, "label": label, "sig": sig,
                "err": err, "logs": logs, "status": status}

    def logs_for(self, sig):
        txinfo = self._raw("getTransaction", [sig, {"encoding": "json", "maxSupportedTransactionVersion": 0}])
        return ((txinfo.get("result") or {}).get("meta") or {}).get("logMessages") or []


# ------------------------------------------------------------------ ix builders

def _b_u64(v):
    return int(v).to_bytes(8, "little")


def _b_opt_u64(v):
    return b"\x00" if v is None else b"\x01" + _b_u64(v)


def probe_increase_ix(user, owner, funding_account, position, position_request,
                      position_request_ata, custody, collateral_custody, input_mint,
                      size_usd_delta, collateral_token_delta, side, price_slippage,
                      counter, jupiter_minimum_out=None, program=PERP_PROBE):
    data = (IX_PROBE_INCREASE
            + _b_u64(size_usd_delta) + _b_u64(collateral_token_delta) + bytes([side])
            + _b_u64(price_slippage) + _b_opt_u64(jupiter_minimum_out) + _b_u64(counter))
    metas = [
        AccountMeta(user, True, True),
        AccountMeta(owner, False, True),
        AccountMeta(funding_account, False, True),
        AccountMeta(PERPETUALS, False, False),
        AccountMeta(POOL, False, False),
        AccountMeta(position, False, True),
        AccountMeta(position_request, False, True),
        AccountMeta(position_request_ata, False, True),
        AccountMeta(custody, False, False),
        AccountMeta(collateral_custody, False, False),
        AccountMeta(input_mint, False, False),
        AccountMeta(TOKEN_PROGRAM, False, False),
        AccountMeta(ATA_PROGRAM, False, False),
        AccountMeta(SYSTEM_PROGRAM, False, False),
        AccountMeta(event_authority(), False, False),
        AccountMeta(JUP, False, False),
    ]
    return Instruction(program, data, metas)


def probe_decrease_ix(user, owner, receiving_account, position, position_request,
                      position_request_ata, custody, collateral_custody, desired_mint,
                      collateral_usd_delta, size_usd_delta, price_slippage,
                      entire_position, counter, jupiter_minimum_out=None, program=PERP_PROBE):
    data = (IX_PROBE_DECREASE
            + _b_u64(collateral_usd_delta) + _b_u64(size_usd_delta) + _b_u64(price_slippage)
            + _b_opt_u64(jupiter_minimum_out) + (b"\x01" if entire_position else b"\x00")
            + _b_u64(counter))
    metas = [
        AccountMeta(user, True, True),
        AccountMeta(owner, False, True),
        AccountMeta(receiving_account, False, True),
        AccountMeta(PERPETUALS, False, False),
        AccountMeta(POOL, False, False),
        AccountMeta(position, False, False),
        AccountMeta(position_request, False, True),
        AccountMeta(position_request_ata, False, True),
        AccountMeta(custody, False, False),
        AccountMeta(collateral_custody, False, False),
        AccountMeta(desired_mint, False, False),
        AccountMeta(TOKEN_PROGRAM, False, False),
        AccountMeta(ATA_PROGRAM, False, False),
        AccountMeta(SYSTEM_PROGRAM, False, False),
        AccountMeta(event_authority(), False, False),
        AccountMeta(JUP, False, False),
    ]
    return Instruction(program, data, metas)


def probe_close_ix(user, owner, owner_ata, position, position_request, position_request_ata,
                   mint, program=PERP_PROBE):
    data = IX_PROBE_CLOSE
    metas = [
        AccountMeta(user, True, True),
        AccountMeta(owner, False, True),
        AccountMeta(owner_ata, False, True),
        AccountMeta(POOL, True, False),
        AccountMeta(position_request, False, True),
        AccountMeta(position_request_ata, False, True),
        AccountMeta(position, False, False),
        AccountMeta(mint, False, False),
        AccountMeta(TOKEN_PROGRAM, False, False),
        AccountMeta(SYSTEM_PROGRAM, False, False),
        AccountMeta(ATA_PROGRAM, False, False),
        AccountMeta(event_authority(), False, False),
        AccountMeta(JUP, False, False),
    ]
    return Instruction(program, data, metas)


def probe_update_trigger_ix(user, owner, position, position_request, custody,
                            doves, pythnet, size_usd_delta, trigger_price, program=PERP_PROBE):
    data = IX_PROBE_UPDATE_TRIGGER + _b_u64(size_usd_delta) + _b_u64(trigger_price)
    metas = [
        AccountMeta(user, True, True),
        AccountMeta(owner, False, True),
        AccountMeta(PERPETUALS, False, False),
        AccountMeta(POOL, False, False),
        AccountMeta(position, False, False),
        AccountMeta(position_request, False, True),
        AccountMeta(custody, False, False),
        AccountMeta(doves, False, False),
        AccountMeta(pythnet, False, False),
        AccountMeta(JUP, False, False),
    ]
    return Instruction(program, data, metas)
