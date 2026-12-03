//! Trailing stop.
//!
//! Phoenix has no trailing stop, so the ratchet stays here. The engine decides
//! the trigger price; `phoenix_adapter` emits `CancelStopLoss` + `PlaceStopLoss`.

use crate::types::{mul_bps, Action, Side, BPS};

#[derive(Clone, Debug)]
pub struct TrailingStop {
    pub side: Side,
    pub trail_bps: u32,
    pub min_step_bps: u32,
    pub activation: Option<u64>,
    pub extreme: u64,
    pub trigger: u64,
    pub active: bool,
    /// Consecutive better ticks required before ratcheting. 1 = original
    /// behaviour. Raise it to survive a flash wick (audit A03/A04).
    pub confirm: u32,
    pending: u32,
}

impl TrailingStop {
    pub fn new(
        side: Side,
        entry: u64,
        trail_bps: u32,
        min_step_bps: u32,
        activation: Option<u64>,
    ) -> Result<Self, &'static str> {
        if trail_bps == 0 || trail_bps > 5000 {
            return Err("trail_bps out of range");
        }
        if min_step_bps as u128 > BPS {
            return Err("min_step_bps exceeds 100%");
        }
        let trigger = match side {
            Side::Long => mul_bps(entry, BPS - trail_bps as u128),
            Side::Short => mul_bps(entry, BPS + trail_bps as u128),
        };
        Ok(Self {
            side,
            trail_bps,
            min_step_bps,
            activation,
            extreme: entry,
            trigger,
            active: activation.is_none(),
            confirm: 1,
            pending: 0,
        })
    }

    /// Survive a single wick: only move the stop after `n` consecutive better ticks.
    pub fn with_confirm(mut self, n: u32) -> Self {
        self.confirm = n.max(1);
        self
    }

    /// Initial placement, as a native stop.
    pub fn place_stop(&self, size_usd: u64) -> Action {
        Action::PlaceStop {
            trigger: self.trigger,
            limit: None,
            size_usd,
        }
    }

    pub fn on_tick(&mut self, price: u64) -> Option<Action> {
        if price == 0 {
            return None; // A06: engines apply no gate internally
        }
        if !self.active {
            let hit = match (self.side, self.activation) {
                (Side::Long, Some(a)) => price >= a,
                (Side::Short, Some(a)) => price <= a,
                _ => true,
            };
            if !hit {
                return None;
            }
            self.active = true;
        }
        let better = match self.side {
            Side::Long => price > self.extreme,
            Side::Short => price < self.extreme,
        };
        if !better {
            self.pending = 0;
            return None;
        }
        if self.confirm > 1 {
            self.pending += 1;
            if self.pending < self.confirm {
                return None;
            }
        }
        self.pending = 0;
        self.extreme = price;
        let cand = match self.side {
            Side::Long => mul_bps(price, BPS - self.trail_bps as u128),
            Side::Short => mul_bps(price, BPS + self.trail_bps as u128),
        };
        let step = mul_bps(self.trigger, self.min_step_bps as u128);
        let ok = match self.side {
            Side::Long => cand >= self.trigger.saturating_add(step.max(1)),
            Side::Short => cand.saturating_add(step.max(1)) <= self.trigger,
        };
        if !ok {
            return None;
        }
        self.trigger = cand; // monotonic by construction
        Some(Action::UpdateTrigger { trigger: cand })
    }

    pub fn crossed(&self, price: u64) -> bool {
        match self.side {
            Side::Long => price <= self.trigger,
            Side::Short => price >= self.trigger,
        }
    }
}
