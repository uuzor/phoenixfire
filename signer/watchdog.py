"""Liveness for the exit monitor.

The trailing stop only exists while the monitor process ticks. If that process
dies, the position is unprotected: nothing on-chain enforces the trail, because
ExecuteConditionalOrders is blocked for a delegate. This module records a
heartbeat and raises an alert when it goes stale, so a dead monitor is visible
rather than silent.
"""
import json
import os
import time


class Heartbeat:
    def __init__(self, path=None, max_age=90):
        self.path = path or os.environ.get("PHOENIX_HEARTBEAT", "/tmp/phoenix_monitor.beat")
        self.max_age = max_age

    def beat(self, note=""):
        tmp = f"{self.path}.tmp"
        with open(tmp, "w") as f:
            json.dump({"ts": time.time(), "note": note}, f)
        os.replace(tmp, self.path)

    def read(self):
        try:
            with open(self.path) as f:
                return json.load(f)
        except (OSError, ValueError):
            return None

    def age(self):
        rec = self.read()
        return None if rec is None else time.time() - float(rec["ts"])

    def stale(self):
        age = self.age()
        return age is None or age > self.max_age


class Watchdog:
    """Checks the heartbeat and fires once per outage, not once per poll."""

    def __init__(self, heartbeat, notifier=None):
        self.hb = heartbeat
        self.notifier = notifier
        self.fired = False

    def check(self):
        age = self.hb.age()
        if age is None:
            msg = "no heartbeat file: monitor never started"
        elif age > self.hb.max_age:
            msg = f"monitor silent for {age:.0f}s (max {self.hb.max_age}s)"
        else:
            self.fired = False
            return {"ok": True, "age": age}

        rec = {"ok": False, "msg": msg, "age": age}
        if not self.fired:
            self.fired = True
            if self.notifier:
                self.notifier(rec)
        return rec

    def run_forever(self, interval=10):
        while True:
            self.check()
            time.sleep(interval)
