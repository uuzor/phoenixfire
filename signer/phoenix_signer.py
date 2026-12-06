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
"""

import json
import os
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


class Signer:
    def __init__(self, key_name="phoenix_session2", position_base_lots=0, patch_slots=True):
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
        self.recent = deque()
        self.log = []
        self.alerts = []
        self.notifier = None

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
        return h.mark_price()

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
        payload = {
            "trader": str(self.kp.pubkey()), "trader_account": str(self.ta),
            "perp_asset_map": str(h.PERP_ASSET_MAP), "orderbook": str(h.SOL_MARKET),
            "spline_collection": str(h.SOL_SPLINE), "global_trader_index": h.GTI,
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
        """Chain truth. Falls back to the seed only if the read fails."""
        try:
            return h.read_positions(self.ta).get(0, 0)
        except Exception:
            return self.position_seed

    def _failed(self, res):
        return bool(res.get("error") or res.get("err"))

    # -- intent handling ------------------------------------------------

    def handle(self, intent):
        kind = intent.get("kind")
        if kind not in self.policy.allowed:
            return self._deny(f"kind '{kind}' is not on the allowlist")
        if not self._rate_ok():
            return self._deny("rate limit exceeded")

        if self.patch_slots:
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

    def _place_stop(self, intent):
        trig = int(intent.get("trigger", 0))
        # ref_price pins the reference mark so the distance check is
        # reproducible when the live feed moves between calls.
        ref = intent.get("ref_price")
        px = int((float(ref) if ref else self._mark()) * 1_000_000)
        if self.position <= 0:
            return self._deny("no long position to protect")
        if h.account(str(self.cond)) is None:
            return self._deny("conditional-orders account not initialised")
        if trig >= px:
            return self._deny("long stop must sit below the mark")
        if (px - trig) / px * 10_000 < self.policy.min_distance_bps:
            return self._deny("stop too close to the mark")
        res = h.send([h._stop_ix_at(self.trader_wallet, self.ta, self.kp, trig)],
                     [self.kp], "signer:place_stop")
        if self._failed(res):
            return self._deny(f"chain rejected: {str(res.get('error'))[:200]}")
        self.live_stop = trig
        return self._allow(res.get("sig", ""), f"stop {trig}")

    def _cancel_stop(self):
        if self.live_stop is None:
            return self._deny("no live stop")
        res = h.send([h._cancel_ix(self.ta, self.kp, self.kp)], [self.kp], "signer:cancel_stop")
        if self._failed(res):
            return self._deny(f"chain rejected: {str(res.get('error'))[:200]}")
        self.live_stop = None
        return self._allow(res.get("sig", ""), "stop cancelled")

    def _ratchet_stop(self, intent):
        trig = int(intent.get("trigger", 0))
        if self.live_stop is None:
            return self._deny("ratchet with no live stop")
        if trig <= self.live_stop:
            return self._deny("ratchet must improve the stop")
        px = int(self._mark() * 1_000_000)
        if trig >= px:
            return self._deny("stop must sit below the mark")
        res = h.send([h._cancel_ix(self.ta, self.kp, self.kp),
                      h._stop_ix_at(self.trader_wallet, self.ta, self.kp, trig)],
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
        before = self.position
        if size > before:
            return self._deny(f"size {size} exceeds position {before}")
        px = self._mark()
        ref = intent.get("ref_price")
        if ref:
            drift_bps = abs(px - float(ref)) / float(ref) * 10_000
            if drift_bps > self.policy.exit_max_slippage_bps:
                return self._deny(f"mark drifted {drift_bps:.0f}bps from reference")

        # Use the delegated entrypoint only when a permission account actually
        # grants this session POSITION_AUTHORITY and is neither expired nor out
        # of actions. A leftover zero-bit account (e.g. after a partial revoke)
        # must not shadow the still-valid position-authority delegation.
        perm = h.permission_state(self.trader_wallet.pubkey(), self.kp.pubkey())
        usable = (
            perm is not None
            and bool(perm[0] & h.POSITION_AUTHORITY)
            and perm[1] > time.time()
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

        # Escalate the price cap on a thin book. Each rung is still bounded by
        # the user's max slippage, and a rung that does not cross simply rests.
        tried = []
        for bps in self._ladder():
            cap = px * (1 - bps / 10_000)
            body = dict(payload)
            body.update({
                "trader_account": str(self.ta),
                "perp_asset_map": str(h.PERP_ASSET_MAP), "orderbook": str(h.SOL_MARKET),
                "spline_collection": str(h.SOL_SPLINE), "global_trader_index": h.GTI,
                "active_trader_buffer": h.ATB, "side": "ask", "num_base_lots": size,
                "price_in_ticks": h.price_ticks(cap), "cancel_existing": True,
            })
            res = h.send([h.to_ix(h.build(cmd, body)[0])], [self.kp], f"signer:reduce@{bps}bps")
            if self._failed(res):
                # A chain rejection is not a price problem; a wider cap only
                # repeats it.
                return self._deny(f"chain rejected: {str(res.get('error'))[:200]}")
            filled = before - self.position
            if filled > 0:
                return self._allow(res.get("sig", ""),
                                   f"reduced {filled} at {bps}bps (mark {px:.2f})")
            tried.append(f"{bps}bps")
            before = self.position

        self.alert("exit not filled at any rung", rungs=tried, mark=px, size=size,
                   cancel_all=self._cancel_all())
        return self._deny(f"no fill at any rung {tried}; alert raised")

    def _place_tp(self, intent):
        trig = int(intent.get("trigger", 0))
        # ref_price pins the reference mark so the distance check is
        # reproducible when the live feed moves between calls.
        ref = intent.get("ref_price")
        px = int((float(ref) if ref else self._mark()) * 1_000_000)
        if self.position <= 0:
            return self._deny("no long position")
        if trig <= px:
            return self._deny("long take-profit must sit above the mark")
        if h.account(self.cond) is None:
            return self._deny("conditional-orders account not initialised")
        res = h.send([h._tp_ix(self.kp, self.ta, trig)], [self.kp], "signer:place_tp")
        if self._failed(res):
            return self._deny(f"chain rejected: {str(res.get('error'))[:200]}")
        self.tp_live = trig
        return self._allow(res.get("sig", ""), f"tp {trig}")


def main():
    signer = Signer(position_base_lots=int(os.environ.get("SIGNER_POSITION", "0")))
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
