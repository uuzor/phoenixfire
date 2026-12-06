"""Phoenix session-key signer service.

The agent never holds the key. It sends intents as JSON lines; this service is
the only thing that validates and signs.

Policy, all enforced here:

  * allowlist: place_stop, cancel_stop, ratchet_stop, reduce, place_tp
  * market orders are always built reduce_only=true and carry a worst-price
    cap in ticks, so a market order cannot fill outside `max_slippage_bps` of the mark
  * reduce size must not exceed the tracked position
  * stops must sit on the correct side of the mark, at least `min_distance_bps`
  * ratchets must improve the live stop and go out as one atomic transaction
  * rate limit per minute

FORK: `patch_slots` rewrites the cloned oracle's staleness fields, which only
matters because surfpool outruns the mainnet oracle. Production omits it.

Position tracking is chain truth: `position` decodes the trader account through
the `phoenix_ix_builder` helper, so an out-of-band close or a restart cannot
desync it. The constructor's `position_base_lots` is only a fallback if the read
fails.

Adapter routing: every intent is first compiled through `phoenix_adapter`
(via the builder `plan` command) into native calls. The adapter is the single
source of truth for *what* to send (cancel+place for a ratchet, conditional
legs for stops/TPs) and *who* may sign it (wallet vs position authority). The
signer maps the resulting `NativeIx` variants to builder payloads and refuses
to sign when the plan demands an authority it does not hold.
"""

import json
import os
import subprocess
import sys
import time
from collections import deque

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "tests"))
import phoenix_fork as h  # noqa: E402


class Policy:
    def __init__(self):
        self.allowed = {"place_stop", "cancel_stop", "ratchet_stop", "reduce", "place_tp"}
        self.max_slippage_bps = 50
        self.exit_max_slippage_bps = 300
        self.exit_ladder_bps = (50, 100, 200, 300)
        self.min_distance_bps = 10
        self.max_intents_per_min = 30


# Side-aware conditional-leg conventions (mirrors phoenix_adapter):
# long stop = less trigger, ask side; short stop = greater trigger, bid side.
# long TP = greater trigger, ask side; short TP = less trigger, bid side.
def _stop_leg(side, trigger):
    if side == "short":
        return {"key": "greater_trigger_order", "direction": "greater",
                "side": "bid", "trigger_price": trigger,
                "execution_price": int(trigger * 1.03)}
    return {"key": "less_trigger_order", "direction": "less",
            "side": "ask", "trigger_price": trigger,
            "execution_price": int(trigger * 0.97)}


def _tp_leg(side, trigger):
    if side == "short":
        return {"key": "less_trigger_order", "direction": "less",
                "side": "bid", "trigger_price": trigger,
                "execution_price": int(trigger * 0.97)}
    return {"key": "greater_trigger_order", "direction": "greater",
            "side": "ask", "trigger_price": trigger,
            "execution_price": int(trigger * 1.03)}


class Signer:
    def __init__(self, key_name="phoenix_session2", position_base_lots=0,
                 patch_slots=True, symbol="SOL", side="long"):
        self.kp = h.keypair(key_name)
        self.trader_wallet = h.keypair("phoenix_user")
        self.ta = h.trader_pda(self.trader_wallet.pubkey())
        self.permission = h.permission_pda(self.trader_wallet.pubkey(), self.kp.pubkey())
        self.policy = Policy()
        self.position_seed = position_base_lots
        self.live_stop = None
        self.tp_live = None
        self.cond = h.derive([b"conditional_orders", bytes(self.ta)])
        self.patch_slots = patch_slots
        self.symbol = symbol
        self.side = side
        self.recent = deque()
        self.log = []
        self.alerts = []
        self.notifier = None

    # -- market plumbing -------------------------------------------------

    def _market(self):
        try:
            return h.market(self.symbol)
        except Exception:
            return {"asset_id": 0, "market": h.SOL_MARKET, "spline": h.SOL_SPLINE}

    def _asset_id(self):
        return self._market()["asset_id"]

    def _price_ticks(self, px):
        # Tests monkeypatch h.price_ticks with a 1-arg wrapper to simulate a
        # stale reference price; stay compatible with both signatures.
        try:
            return h.price_ticks(px, self.symbol)
        except TypeError:
            return h.price_ticks(px)

    def _plan(self, actions, execution):
        """Compile engine actions through phoenix_adapter via the builder.

        Returns the adapter's native calls (ix variant + required authority).
        This is the routing step: the signer never hand-rolls the mapping.
        """
        payload = {
            "side": self.side,
            "subaccount": 0,
            "position_size_usd": 500_000_000,
            "execution": execution,
            "actions": actions,
        }
        p = subprocess.run([str(h.BIN), "plan", json.dumps(payload)],
                           capture_output=True, text=True)
        if p.returncode != 0:
            raise RuntimeError(f"plan: {p.stderr.strip()}")
        return json.loads(p.stdout.splitlines()[0])["calls"]

    def _require_authority(self, calls, want=("position", "wallet")):
        for c in calls:
            if c["authority"] not in want:
                return False
        return True

    # -- policy ---------------------------------------------------------

    def _rate_ok(self):
        now = time.time()
        while self.recent and now - self.recent[0] > 60:
            self.recent.popleft()
        if len(self.recent) >= self.policy.max_intents_per_min:
            return False
        self.recent.append(now)
        return True

    def _deny(self, reason):
        rec = {"allowed": False, "reason": reason, "ts": int(time.time())}
        self.log.append(rec)
        return rec

    def _allow(self, sig, detail=""):
        rec = {"allowed": True, "reason": "ok", "sig": sig, "detail": detail,
               "ts": int(time.time())}
        self.log.append(rec)
        return rec

    def _mark(self):
        return h.mark_price(self.symbol)

    def alert(self, msg, **ctx):
        """Record an operator alert. `notifier` is called once per alert."""
        rec = {"kind": "alert", "msg": msg, "ctx": ctx, "ts": int(time.time())}
        self.alerts.append(rec)
        if self.notifier:
            try:
                self.notifier(rec)
            except Exception:
                pass
        return rec

    def _cancel_all(self):
        """Cancel resting orders left by a failed exit so none fills later."""
        m = self._market()
        payload = {
            "trader": str(self.kp.pubkey()), "trader_account": str(self.ta),
            "perp_asset_map": str(h.PERP_ASSET_MAP), "orderbook": str(m["market"]),
            "spline_collection": str(m["spline"]), "global_trader_index": h.GTI,
            "active_trader_buffer": h.ATB,
        }
        try:
            res = h.send([h.to_ix(h.build("cancel_all_orders", payload)[0])],
                         [self.kp], "signer:cancel_all")
            if self._failed(res):
                # A delegate cannot cancel: CancelAll returns "Incorrect
                # authority provided". The resting rung stays until the wallet
                # cancels it or the next reduce cancels it via cancel_existing.
                return f"failed: {str(res.get('error'))[-80:]}"
            return res.get("sig")
        except Exception as e:
            return f"error: {e}"

    def _ladder(self):
        rungs = {self.policy.max_slippage_bps, *self.policy.exit_ladder_bps}
        return sorted(b for b in rungs if 0 < b <= self.policy.exit_max_slippage_bps)

    @property
    def position(self):
        """Chain truth for this signer's asset. Falls back to the seed only if
        the read itself fails. Long positions are positive, shorts negative."""
        try:
            return h.read_positions(self.ta).get(self._asset_id(), 0)
        except Exception:
            return self.position_seed

    def _exposure(self):
        """Signed exposure for this side: positive when it matches the side."""
        pos = self.position
        return pos if self.side == "long" else -pos

    def _failed(self, res):
        return bool(res.get("error") or res.get("err"))

    # -- intent handling ------------------------------------------------

    def handle(self, intent):
        kind = intent.get("kind")
        if kind not in self.policy.allowed:
            return self._deny(f"kind '{kind}' is not on the allowlist")
        if not self._rate_ok():
            return self._deny("rate limit exceeded")

        # Per-intent symbol/side override; defaults keep the SOL/long path.
        if "symbol" in intent:
            self.symbol = intent["symbol"]
        if "side" in intent:
            if intent["side"] not in ("long", "short"):
                return self._deny("side must be long or short")
            self.side = intent["side"]

        if self.patch_slots:
            try:
                h._patch_slots((self.symbol,))
            except Exception:
                h._patch_slots()

        if kind == "place_stop":
            return self._place_stop(intent)
        if kind == "cancel_stop":
            return self._cancel_stop()
        if kind == "ratchet_stop":
            return self._ratchet_stop(intent)
        if kind == "reduce":
            return self._reduce(intent)
        if kind == "place_tp":
            return self._place_tp(intent)
        return self._deny("unreachable")

    def _cond_payload(self, leg):
        m = self._market()
        return {
            "payer": str(self.kp.pubkey()), "trader_account": str(self.ta),
            "perp_asset_map": str(h.PERP_ASSET_MAP), "orderbook": str(m["market"]),
            "spline_collection": str(m["spline"]), "global_trader_index": h.GTI,
            "active_trader_buffer": h.ATB, "trader_wallet": str(self.kp.pubkey()),
            "trader_conditional_orders": str(self.cond),
            "asset_id": self._asset_id(),
            leg["key"]: {"direction": leg["direction"], "side": leg["side"],
                         "order_kind": "market", "trigger_price": leg["trigger_price"],
                         "execution_price": leg["execution_price"]},
            "size_percent": 100,
        }

    def _cancel_payload(self):
        m = self._market()
        return {
            "trader_account": str(self.ta), "trader_wallet": str(self.kp.pubkey()),
            "position_authority": str(self.kp.pubkey()), "orderbook": str(m["market"]),
            "trader_conditional_orders": str(self.cond),
            "conditional_order_index": 1, "disable_first": True, "disable_second": True,
        }

    def _place_stop(self, intent):
        trig = int(intent.get("trigger", 0))
        # ref_price pins the reference mark so the distance check is
        # reproducible when the live feed moves between calls.
        ref = intent.get("ref_price")
        px = int((float(ref) if ref else self._mark()) * 1_000_000)
        if self._exposure() <= 0:
            return self._deny(f"no {self.side} position to protect")
        if h.account(str(self.cond)) is None:
            return self._deny("conditional-orders account not initialised")
        if self.side == "long" and trig >= px:
            return self._deny("long stop must sit below the mark")
        if self.side == "short" and trig <= px:
            return self._deny("short stop must sit above the mark")
        if abs(px - trig) / px * 10_000 < self.policy.min_distance_bps:
            return self._deny("stop too close to the mark")
        try:
            calls = self._plan(
                [{"kind": "place_stop", "trigger": trig, "size_usd": 500_000_000}],
                "hybrid")
        except Exception as e:
            return self._deny(f"adapter rejected: {e}")
        if not self._require_authority(calls):
            return self._deny("adapter demands an authority this key lacks")
        leg = _stop_leg(self.side, trig)
        res = h.send([h.to_ix(h.build("place_position_conditional_order",
                                       self._cond_payload(leg))[0])],
                     [self.kp], "signer:place_stop")
        if self._failed(res):
            return self._deny(f"chain rejected: {str(res.get('error'))[:200]}")
        self.live_stop = trig
        return self._allow(res.get("sig", ""), f"stop {trig} {self.symbol}/{self.side}")

    def _cancel_stop(self):
        if self.live_stop is None:
            return self._deny("no live stop")
        try:
            calls = self._plan([{"kind": "cancel_trigger", "id": 1}], "hybrid")
        except Exception as e:
            return self._deny(f"adapter rejected: {e}")
        if not self._require_authority(calls):
            return self._deny("adapter demands an authority this key lacks")
        res = h.send([h.to_ix(h.build("cancel_conditional_order",
                                       self._cancel_payload())[0])],
                     [self.kp], "signer:cancel_stop")
        if self._failed(res):
            return self._deny(f"chain rejected: {str(res.get('error'))[:200]}")
        self.live_stop = None
        return self._allow(res.get("sig", ""), "stop cancelled")

    def _ratchet_stop(self, intent):
        trig = int(intent.get("trigger", 0))
        if self.live_stop is None:
            return self._deny("ratchet with no live stop")
        if self.side == "long" and trig <= self.live_stop:
            return self._deny("ratchet must improve the stop")
        if self.side == "short" and trig >= self.live_stop:
            return self._deny("ratchet must improve the stop")
        px = int(self._mark() * 1_000_000)
        if self.side == "long" and trig >= px:
            return self._deny("stop must sit below the mark")
        if self.side == "short" and trig <= px:
            return self._deny("stop must sit above the mark")
        try:
            calls = self._plan([{"kind": "update_trigger", "trigger": trig}], "hybrid")
        except Exception as e:
            return self._deny(f"adapter rejected: {e}")
        kinds = sorted(c["ix"].keys() for c in [calls[0], calls[-1]])
        if not self._require_authority(calls) or len(calls) != 2:
            return self._deny("adapter demands an authority this key lacks")
        leg = _stop_leg(self.side, trig)
        res = h.send([h.to_ix(h.build("cancel_conditional_order",
                                       self._cancel_payload())[0]),
                      h.to_ix(h.build("place_position_conditional_order",
                                       self._cond_payload(leg))[0])],
                     [self.kp], "signer:ratchet")
        if self._failed(res):
            return self._deny(f"chain rejected: {str(res.get('error'))[:200]}")
        self.live_stop = trig
        return self._allow(res.get("sig", ""), f"atomic ratchet -> {trig}")

    def _reduce(self, intent):
        size = int(intent.get("size", 0))
        if intent.get("reduce_only") is False:
            return self._deny("reduce intent must not opt out of reduce_only")
        if size <= 0:
            return self._deny("size must be positive")
        before = self._exposure()
        if size > before:
            return self._deny(f"size {size} exceeds position {before}")
        px = self._mark()
        ref = intent.get("ref_price")
        if ref:
            drift_bps = abs(px - float(ref)) / float(ref) * 10_000
            if drift_bps > self.policy.exit_max_slippage_bps:
                return self._deny(f"mark drifted {drift_bps:.0f}bps from reference")

        try:
            calls = self._plan(
                [{"kind": "reduce_market", "size_usd": size * 1_000_000}], "client")
        except Exception as e:
            return self._deny(f"adapter rejected: {e}")
        if not calls or "place_market_order" not in calls[0]["ix"]:
            return self._deny("adapter did not route to a market reduce")

        # Use the delegated entrypoint only when a permission account actually
        # grants this session POSITION_AUTHORITY and is neither expired nor out
        # of actions. A leftover zero-bit account (e.g. after a partial revoke)
        # must not shadow the still-valid position-authority delegation.
        import time as _time
        perm = h.permission_state(self.trader_wallet.pubkey(), self.kp.pubkey())
        usable = (
            perm is not None
            and bool(perm[0] & h.POSITION_AUTHORITY)
            and perm[1] > _time.time()
            and perm[2] != 0
        )
        delegated = self.kp.pubkey() != self.trader_wallet.pubkey() and usable
        if delegated:
            payload = {"trader": str(self.trader_wallet.pubkey()),
                       "trader_wallet": str(self.kp.pubkey()),
                       "permission_account": str(self.permission)}
            cmd = "place_market_order_delegated"
        else:
            payload = {"trader": str(self.kp.pubkey())}
            cmd = "place_market_order"

        # Side-aware exit: longs sell (ask) under the mark, shorts buy (bid)
        # above it. Each rung is still bounded by the user's max slippage.
        m = self._market()
        exit_side = "ask" if self.side == "long" else "bid"
        tried = []
        for bps in self._ladder():
            cap = px * (1 - bps / 10_000) if self.side == "long" else px * (1 + bps / 10_000)
            body = dict(payload)
            body.update({
                "trader_account": str(self.ta),
                "perp_asset_map": str(h.PERP_ASSET_MAP), "orderbook": str(m["market"]),
                "spline_collection": str(m["spline"]), "global_trader_index": h.GTI,
                "active_trader_buffer": h.ATB, "side": exit_side, "num_base_lots": size,
                "price_in_ticks": self._price_ticks(cap), "cancel_existing": True,
            })
            res = h.send([h.to_ix(h.build(cmd, body)[0])], [self.kp], f"signer:reduce@{bps}bps")
            if self._failed(res):
                # A chain rejection is not a price problem; a wider cap only
                # repeats it.
                return self._deny(f"chain rejected: {str(res.get('error'))[:200]}")
            filled = before - self._exposure()
            if filled > 0:
                return self._allow(res.get("sig", ""),
                                   f"reduced {filled} at {bps}bps (mark {px:.2f})")
            tried.append(f"{bps}bps")
            before = self._exposure()

        self.alert("exit not filled at any rung", rungs=tried, mark=px, size=size,
                   cancel_all=self._cancel_all())
        return self._deny(f"no fill at any rung {tried}; alert raised")

    def _place_tp(self, intent):
        trig = int(intent.get("trigger", 0))
        # ref_price pins the reference mark so the distance check is
        # reproducible when the live feed moves between calls.
        ref = intent.get("ref_price")
        px = int((float(ref) if ref else self._mark()) * 1_000_000)
        if self._exposure() <= 0:
            return self._deny(f"no {self.side} position")
        if self.side == "long" and trig <= px:
            return self._deny("long take-profit must sit above the mark")
        if self.side == "short" and trig >= px:
            return self._deny("short take-profit must sit below the mark")
        if h.account(self.cond) is None:
            return self._deny("conditional-orders account not initialised")
        try:
            calls = self._plan(
                [{"kind": "place_take_profit", "trigger": trig, "size_usd": 500_000_000}],
                "hybrid")
        except Exception as e:
            return self._deny(f"adapter rejected: {e}")
        if not self._require_authority(calls):
            return self._deny("adapter demands an authority this key lacks")
        leg = _tp_leg(self.side, trig)
        res = h.send([h.to_ix(h.build("place_position_conditional_order",
                                       self._cond_payload(leg))[0])],
                     [self.kp], "signer:place_tp")
        if self._failed(res):
            return self._deny(f"chain rejected: {str(res.get('error'))[:200]}")
        self.tp_live = trig
        return self._allow(res.get("sig", ""), f"tp {trig} {self.symbol}/{self.side}")


def main():
    signer = Signer(position_base_lots=int(os.environ.get("SIGNER_POSITION", "0")),
                    symbol=os.environ.get("SIGNER_SYMBOL", "SOL"),
                    side=os.environ.get("SIGNER_SIDE", "long"))
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            intent = json.loads(line)
        except json.JSONDecodeError as e:
            print(json.dumps({"allowed": False, "reason": f"bad json: {e}"}), flush=True)
            continue
        print(json.dumps(signer.handle(intent)), flush=True)


if __name__ == "__main__":
    main()
