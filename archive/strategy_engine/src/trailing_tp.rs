//! Trailing take-profit.
//!
//! Phoenix has a fixed take-profit leg but nothing that trails it, so the
//! ratchet lives here. The engine emits `UpdateTakeProfit`, which the adapter
//! turns into cancel-conditional + place-conditional.
//!
//! Semantics: the leg arms once price reaches `activation_bps` of profit, then
//! follows the extreme at `trail_bps` distance and never drops below
//! `lock_bps` of profit. It fires when price retraces to the trigger, so it can
//! only ever close in profit.

use crate::types::{mul_bps, Action, Side, BPS};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum TpState {
    /// Profit target not reached yet.
    Waiting,
    /// Trailing behind the extreme.
    Armed,
    /// Trigger crossed; caller should close.
    Hit,
}

#[derive(Clone, Debug)]
pub struct TrailingTakeProfit {
    pub side: Side,
    pub entry: u64,
    pub activation_bps: u32,
    pub trail_bps: u32,
    pub lock_bps: u32,
    pub extreme: u64,
    pub trigger: u64,
    pub size: u64,
    pub confirm: u32,
    pub state: TpState,
    pending: u32,
}

impl TrailingTakeProfit {
    pub fn new(
        side: Side,
        entry: u64,
        activation_bps: u32,
        trail_bps: u32,
        lock_bps: u32,
        size: u64,
    ) -> Result<Self, &'static str> {
        if entry == 0 {
            return Err("entry must be non-zero");
        }
        if activation_bps == 0 || activation_bps as u128 >= BPS {
            return Err("activation_bps out of range");
        }
        if trail_bps == 0 || trail_bps > 5000 {
            return Err("trail_bps out of range");
        }
        // A lock above the activation point would put the trigger on the wrong
        // side of the arm price and fire instantly.
        if lock_bps > activation_bps {
            return Err("lock_bps must not exceed activation_bps");
        }
        if size == 0 {
            return Err("size must be non-zero");
        }
        let trigger = match side {
            Side::Long => mul_bps(entry, BPS + activation_bps as u128),
            Side::Short => mul_bps(entry, BPS - activation_bps as u128),
        };
        Ok(Self {
            side,
            entry,
            activation_bps,
            trail_bps,
            lock_bps,
            extreme: entry,
            trigger,
            size,
            confirm: 1,
            state: TpState::Waiting,
            pending: 0,
        })
    }

    pub fn with_confirm(mut self, n: u32) -> Self {
        self.confirm = n.max(1);
        self
    }

    /// Initial placement once armed (the adapter treats this as place-or-replace).
    pub fn place(&self) -> Action {
        Action::PlaceTakeProfit {
            trigger: self.trigger,
            size_usd: self.size,
        }
    }

    fn lock_price(&self) -> u64 {
        match self.side {
            Side::Long => mul_bps(self.entry, BPS + self.lock_bps as u128),
            Side::Short => mul_bps(self.entry, BPS - self.lock_bps as u128),
        }
    }

    pub fn on_tick(&mut self, price: u64) -> Option<Action> {
        if price == 0 {
            return None;
        }
        match self.state {
            TpState::Hit => None,
            TpState::Waiting => {
                let armed = match self.side {
                    Side::Long => price >= mul_bps(self.entry, BPS + self.activation_bps as u128),
                    Side::Short => price <= mul_bps(self.entry, BPS - self.activation_bps as u128),
                };
                if !armed {
                    return None;
                }
                self.state = TpState::Armed;
                self.extreme = price;
                self.trigger = self.target_from(price);
                Some(Action::UpdateTakeProfit {
                    trigger: self.trigger,
                })
            }
            TpState::Armed => {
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
                let cand = self.target_from(price);
                // Monotonic: a long's TP only rises, a short's only falls.
                let improved = match self.side {
                    Side::Long => cand > self.trigger,
                    Side::Short => cand < self.trigger,
                };
                if !improved {
                    return None;
                }
                self.trigger = cand;
                Some(Action::UpdateTakeProfit { trigger: cand })
            }
        }
    }

    fn target_from(&self, price: u64) -> u64 {
        let trailed = match self.side {
            Side::Long => mul_bps(price, BPS - self.trail_bps as u128),
            Side::Short => mul_bps(price, BPS + self.trail_bps as u128),
        };
        let lock = self.lock_price();
        match self.side {
            Side::Long => trailed.max(lock),
            Side::Short => trailed.min(lock),
        }
    }

    /// True once the trailing trigger is crossed, i.e. price retraced to it.
    pub fn crossed(&self, price: u64) -> bool {
        if self.state != TpState::Armed {
            return false;
        }
        match self.side {
            Side::Long => price <= self.trigger,
            Side::Short => price >= self.trigger,
        }
    }

    pub fn tick_and_check(&mut self, price: u64) -> (Option<Action>, bool) {
        let a = self.on_tick(price);
        if self.crossed(price) {
            self.state = TpState::Hit;
            return (a, true);
        }
        (a, false)
    }
}
