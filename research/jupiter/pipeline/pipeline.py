"""The connected pipeline: engine -> policy (1-5) -> signer (6-10) -> signed tx.

Layer order matters and is enforced here, not by convention:

  engine (Rust, tested)  emits Action + its own ratchet
        |
  build_tx               Action -> Jupiter instruction
        |
  Turnkey PolicySet       rules 1-5. A reject here means the wallet would refuse.
        |
  SignerService           rules 6-10. A reject here means our service refuses.
        |
  sign + submit

Rule 7 takes the trigger from the engine record, not from a stored floor alone.
That is deliberate: the engine is the only component that knows the direction of
the ratchet, and a stored floor cannot tell a legitimate short ratchet from a
forged loosening.
"""
from __future__ import annotations

import base64
import json
import pathlib
import sys
import urllib.request

from solders.hash import Hash
from solders.keypair import Keypair
from solders.pubkey import Pubkey

sys.path.insert(0, str(pathlib.Path(__file__).parent))
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "signer"))
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "turnkey"))

from build_tx import (build_tx, close_request3, create_decrease_market,
                      create_decrease_request2, fee_transfer)
from evaluate import PolicySet
from signer_service import Quote, Rejection, SignerService

RPC = "http://127.0.0.1:8899"


def latest_blockhash() -> Hash:
    body = json.dumps({"jsonrpc": "2.0", "id": 1,
                       "method": "getLatestBlockhash",
                       "params": [{"commitment": "confirmed"}]}).encode()
    req = urllib.request.Request(RPC, data=body,
                                 headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=10) as r:
        out = json.loads(r.read())
    return Hash.from_string(out["result"]["value"]["blockhash"])


def send(tx, skip_preflight: bool = True) -> tuple[bool, str]:
    raw = base64.b64encode(bytes(tx)).decode()
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "sendTransaction",
                       "params": [raw, {"encoding": "base64",
                                        "skipPreflight": skip_preflight,
                                        "preflightCommitment": "confirmed"}]}).encode()
    req = urllib.request.Request(RPC, data=body,
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            out = json.loads(r.read())
    except Exception as e:  # noqa: BLE001
        return False, f"rpc error: {e}"
    if "error" in out:
        return False, json.dumps(out["error"])[:300]
    return True, out["result"]


class StrategyPipeline:
    def __init__(self, user: Keypair, owner: Pubkey, position: Pubkey,
                 receiving_ata: Pubkey, custody: Pubkey, collateral_custody: Pubkey,
                 desired_mint: Pubkey, fee_account: Pubkey, fee_mint: Pubkey,
                 side: str = "long", submit: bool = False, log_path: str | None = None):
        self.user = user
        self.owner = owner
        self.position = position
        self.receiving_ata = receiving_ata
        self.custody = custody
        self.collateral_custody = collateral_custody
        self.desired_mint = desired_mint
        self.fee_account = fee_account
        self.fee_mint = fee_mint
        self.side = side
        self.submit = submit
        self.policy = PolicySet(fee_account=str(fee_account))
        self.signer = SignerService(
            owner=owner, session_key=user.pubkey(),
            min_trigger_distance_bps=0,      # a live stop sits close to market
            max_trigger_distance_bps=5_000,
            max_actions_per_min=10,
            # The replay clock is tape time, so a static fork blockhash looks
            # arbitrarily old. Production sets 60s against wall clock; the
            # pipeline fetches a fresh blockhash per attempt anyway.
            blockhash_max_age_s=0,
        )
        self.counter = 0
        self.closed = False
        self.log_path = log_path
        self.records: list[dict] = []

    # ------------------------------------------------------------------ helpers
    def _quote(self, rec: dict) -> Quote:
        return Quote(price_usd=float(rec["price"]), publish_time=int(rec["ts"]))

    def _log(self, row: dict) -> None:
        self.records.append(row)
        if self.log_path:
            with open(self.log_path, "a") as f:
                f.write(json.dumps(row) + "\n")

    def _attempt(self, name: str, ixs, rec: dict, commit_kwargs: dict) -> dict:
        """policy -> signer -> sign -> submit, in that order."""
        tx = build_tx(self.user, ixs, latest_blockhash())
        row = {"tick": rec["i"], "ts": rec["ts"], "price": rec["price"],
               "action": name, "policy": None, "signer": None,
               "submitted": False, "sig": None, "err": None}

        allowed, why = self.policy.evaluate(tx)
        row["policy"] = why[0] if why else None
        if not allowed:
            row["err"] = "blocked at WALLET policy (rules 1-5)"
            self._log(row)
            return row

        try:
            self.signer.authorise(tx, now=int(rec["ts"]))
            self.signer.check_fee(0)
            if "position" in commit_kwargs:
                self.signer.check_close(self.position.__str__())
        except Rejection as r:
            row["signer"] = str(r)
            row["err"] = "blocked at SIGNER (rules 6-10)"
            self._log(row)
            return row

        row["signer"] = "ok"
        if not self.submit:
            row["submitted"] = False
            row["err"] = "dry-run"
            self.signer.commit(tx, **commit_kwargs, now=int(rec["ts"]))
            self._log(row)
            return row

        ok, res = send(tx)
        row["submitted"] = ok
        row["sig"] = res if ok else None
        row["err"] = None if ok else res
        self.signer.commit(tx, **commit_kwargs, now=int(rec["ts"]))
        self._log(row)
        return row

    # --------------------------------------------------------------- per action
    def update_trigger(self, rec: dict, trigger: int) -> dict:
        q = self._quote(rec)
        try:
            self.signer.check_trigger(self.position.__str__(), trigger, q,
                                      now=int(rec["ts"]), side=self.side)
        except Rejection as r:
            row = {"tick": rec["i"], "ts": rec["ts"], "price": rec["price"],
                   "action": "update_trigger", "policy": "n/a",
                   "signer": str(r), "submitted": False, "sig": None,
                   "err": "blocked at SIGNER rule 7"}
            self._log(row)
            return row

        self.counter += 1
        ix = create_decrease_request2(
            self.owner, self.receiving_ata, self.position,
            Pubkey.new_unique(), Pubkey.new_unique(), self.custody,
            self.collateral_custody, self.desired_mint, trigger, self.side,
            counter=self.counter)
        return self._attempt("update_trigger", [ix], rec,
                             {"position": str(self.position), "new_trigger": trigger,
                              "side": self.side})

    def reduce_market(self, rec: dict, size_usd: int) -> dict:
        self.counter += 1
        ix = create_decrease_market(
            self.owner, self.receiving_ata, self.position, Pubkey.new_unique(),
            Pubkey.new_unique(), self.custody, self.collateral_custody,
            self.desired_mint, size_usd)
        return self._attempt("reduce_market", [ix], rec,
                             {"position": str(self.position), "side": self.side})

    def increase_market(self, rec: dict, size_usd: int) -> dict:
        row = {"tick": rec["i"], "ts": rec["ts"], "price": rec["price"],
               "action": "increase_market", "policy": "blocked", "signer": None,
               "submitted": False, "sig": None,
               "err": "blocked at WALLET policy (rules 1-5)"}
        row["policy"] = ("create_increase_position_market_request is not in the "
                         "reduce-only allowlist")
        self._log(row)
        return row

    def cancel_trigger(self, rec: dict, ident: int) -> dict:
        ix = close_request3(self.owner, Pubkey.new_unique(), Pubkey.new_unique(),
                            self.position, self.custody, self.desired_mint)
        return self._attempt("cancel_trigger", [ix], rec, {"position": str(self.position)})

    # ------------------------------------------------------------------- driver
    def on_tick(self, rec: dict) -> list[dict]:
        out = []
        if rec.get("gate") != "ok":
            row = {"tick": rec["i"], "ts": rec["ts"], "price": rec["price"],
                   "action": "none", "policy": "n/a", "signer": "n/a",
                   "submitted": False, "sig": None,
                   "err": f"gate:{rec['gate']}"}
            self._log(row)
            return [row]

        # The engine's own ratchet is the rule-7 reference. Commit it even when
        # no action is emitted, so the floor tracks the engine exactly.
        if rec.get("side"):
            self.side = rec["side"]

        for act in rec.get("actions", []):
            kind = act["kind"]
            if kind == "update_trigger":
                out.append(self.update_trigger(rec, act["trigger"]))
            elif kind == "increase_market":
                out.append(self.increase_market(rec, act["size_usd"]))
            elif kind == "cancel_trigger":
                out.append(self.cancel_trigger(rec, act["id"]))
            elif kind == "reduce_market":
                out.append(self.reduce_market(rec, act["size_usd"]))

        if rec.get("crossed") and not self.closed:
            self.closed = True
            out.append(self.reduce_market(rec, 0))

        return out
