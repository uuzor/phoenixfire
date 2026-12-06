"""keeper_sim: fill Jupiter Perps requests on the fork.

The keeper key is one of the four hardcoded keys the program compares against
(.rodata 0x24e200). We do not have its private key, so the fork runs with
`--skip-signature-verification` and we populate the message with a dummy
signature. Reading `is_signer` from the header is all the program checks.

MARKED: FORK KEEPER. This is not Jupiter's keeper; it reproduces only the
on-chain instruction so the loop can be exercised without funds.
"""
from __future__ import annotations

import base64
import hashlib
import json
import pathlib
import sys
import time
import urllib.request

ROOT = pathlib.Path(__file__).parent.parent
sys.path.insert(0, str(ROOT / "tests"))
sys.path.insert(0, "/workspace/refs")
sys.path.insert(0, str(ROOT / "analysis"))
sys.path.insert(0, str(ROOT / "keeper_sim"))

from solders.hash import Hash
from solders.instruction import AccountMeta, Instruction
from solders.keypair import Keypair
from solders.message import Message
from solders.pubkey import Pubkey
from solders.signature import Signature
from solders.transaction import Transaction

from harness import (CUSTODY_SOL, JUP, PERPETUALS, POOL, TOKEN_PROGRAM,
                     ata, event_authority, pda)  # noqa: E402
from idl_parse import Idl  # noqa: E402
from rpc import acct, call  # noqa: E402

RPC = "http://127.0.0.1:8899"
KEEPER = Pubkey.from_string("DFZcDnmEYNUK1khquZzx5dQYiEyjJ3N5STqaDVLZ88ZU")
IDL = Idl(str("/workspace/refs/jupiter-perps-anchor-idl-parsing/src/idl/jupiter-perpetuals-idl-json.json"))
D = {n: hashlib.sha256(f"global:{n}".encode()).digest()[:8] for n in (
    "increase_position4", "decrease_position4", "close_position_request2",
    "close_position_request3")}


def rpc(method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    req = urllib.request.Request(RPC, data=body, headers={"Content-Type": "application/json"})
    return json.loads(urllib.request.urlopen(req, timeout=60).read())


def fund(pubkey, lamports=10_000_000_000):
    call("surfnet_setAccount", [str(pubkey), {
        "lamports": lamports, "data": "", "owner": "11111111111111111111111111111111",
        "executable": False, "rentEpoch": 0}])


def custody_at(pk):
    """Decode any Custody account, tolerating Surfpool's truncated-clone window."""
    for _ in range(8):
        data = acct(str(pk))["data"]
        if len(data) == 2000:
            return IDL.decode_account("Custody", data)
        time.sleep(0.5)
    raise RuntimeError(f"custody {pk} never reached full size (last {len(data)})")


def custody_sol():
    # Surfpool briefly serves a truncated clone right after a state write.
    for _ in range(8):
        data = acct(str(CUSTODY_SOL))["data"]
        if len(data) == 2000:
            return IDL.decode_account("Custody", data)
        time.sleep(0.5)
    raise RuntimeError(f"custody never reached full size (last {len(data)})")


def _oracle_metas(cust):
    return [
        AccountMeta(Pubkey.from_string(cust["dovesAgOracle"]), False, False),
        AccountMeta(Pubkey.from_string(cust["oracle"]["oracleAccount"]), False, False),
    ]


def send_as_keeper(ixs, payer: Keypair, label="keeper"):
    """Build, dummy-sign and (optionally) submit a keeper instruction."""
    bh = Hash.from_string(rpc("getLatestBlockhash", [{"commitment": "confirmed"}])
                          ["result"]["value"]["blockhash"])
    msg = Message.new_with_blockhash(list(ixs), payer.pubkey(), bh)
    tx = Transaction.populate(msg, [Signature.default()] * msg.header.num_required_signatures)
    raw = base64.b64encode(bytes(tx)).decode()
    r = rpc("sendTransaction", [raw, {"encoding": "base64", "skipPreflight": False,
                                      "preflightCommitment": "confirmed"}])
    if "error" in r:
        logs = r["error"].get("data", {}).get("logs", [])
        return {"ok": False, "sig": None, "err": r["error"].get("message", "")[:200],
                "logs": logs}
    sig = r["result"]
    time.sleep(2.5)
    st = rpc("getTransaction", [sig, {"encoding": "json", "maxSupportedTransactionVersion": 0}])["result"]
    if st is None:
        return {"ok": False, "sig": sig, "err": "not landed", "logs": []}
    return {"ok": st["meta"]["err"] is None, "sig": sig, "err": st["meta"]["err"],
            "logs": st["meta"]["logMessages"] or []}


def increase_ix(owner, pos, req, req_ata, custody=CUSTODY_SOL, collateral=None):
    """custody = the traded asset; collateral = where margin sits (defaults to it)."""
    collateral = collateral or custody
    c_cust, col = custody_at(custody), custody_at(collateral)
    metas = [
        AccountMeta(KEEPER, True, False), AccountMeta(PERPETUALS, False, False),
        AccountMeta(POOL, False, True), AccountMeta(req, False, True),
        AccountMeta(req_ata, False, True), AccountMeta(pos, False, True),
        AccountMeta(custody, False, True),
        *_oracle_metas(c_cust),
        AccountMeta(collateral, False, True),
        *_oracle_metas(col),
        AccountMeta(Pubkey.from_string(col["tokenAccount"]), False, True),
        AccountMeta(TOKEN_PROGRAM, False, False),
        AccountMeta(event_authority(), False, False), AccountMeta(JUP, False, False),
    ]
    return Instruction(JUP, D["increase_position4"], metas)


def decrease_ix(owner, pos, req, req_ata, receiving_ata, custody=CUSTODY_SOL, collateral=None):
    """decrease_position4 (18 accounts, unit params)."""
    collateral = collateral or custody
    c_cust, col = custody_at(custody), custody_at(collateral)
    ta = pda([b"transfer_authority"], JUP)
    metas = [
        AccountMeta(KEEPER, True, False),          # keeper (s)
        AccountMeta(owner, False, True),           # owner (w)
        AccountMeta(ta, False, False),             # transferAuthority
        AccountMeta(PERPETUALS, False, False),
        AccountMeta(POOL, False, True),
        AccountMeta(req, False, True),
        AccountMeta(req_ata, False, True),
        AccountMeta(pos, False, True),
        AccountMeta(custody, False, True),
        *_oracle_metas(c_cust),
        AccountMeta(collateral, False, True),     # collateralCustody
        *_oracle_metas(col),
        AccountMeta(Pubkey.from_string(col["tokenAccount"]), False, True),
        AccountMeta(TOKEN_PROGRAM, False, False),
        AccountMeta(event_authority(), False, False), AccountMeta(JUP, False, False),
    ]
    return Instruction(JUP, D["decrease_position4"], metas)
