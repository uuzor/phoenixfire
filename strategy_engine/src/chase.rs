//! Chase.
//!
//! Phoenix has no native chase, but it does have a book, so this is finally
//! implementable: re-quote a limit at a fixed distance from the touch whenever
//! the touch improves by at least `step_bps`.
//!
//! `max_chase_bps` bounds how far the order may travel from the first quote.
//! Without it a one-way market walks the order indefinitely.

use crate::types::{mul_bps, Action, Side, BPS};

#[derive(Clone, Debug)]
pub struct Chase {
    pub side: Side,
    pub size_usd: u64,
    pub offset_bps: u32,
    pub step_bps: u32,
    pub max_chase_bps: u32,
    pub post_only: bool,
    pub expiry_ts: i64,
    pub reference: Option<u64>,
    pub current: Option<u64>,
    pub expired: bool,
}

impl Chase {
    pub fn new(
        side: Side,
        size_usd: u64,
        offset_bps: u32,
        step_bps: u32,
        max_chase_bps: u32,
        post_only: bool,
        expiry_ts: i64,
    ) -> Result<Self, &'static str> {
        if size_usd == 0 {
            return Err("size must be non-zero");
        }
        if offset_bps as u128 >= BPS {
            return Err("offset_bps out of range");
        }
        if step_bps == 0 || step_bps as u128 >= BPS {
            return Err("step_bps out of range");
        }
        if max_chase_bps as u128 >= BPS {
            return Err("max_chase_bps out of range");
        }
        Ok(Self {
            side,
            size_usd,
            offset_bps,
            step_bps,
            max_chase_bps,
            post_only,
            expiry_ts,
            reference: None,
            current: None,
            expired: false,
        })
    }

    fn target(&self, bid: u64, ask: u64) -> u64 {
        match self.side {
            Side::Long => mul_bps(ask, BPS - self.offset_bps as u128),
            Side::Short => mul_bps(bid, BPS + self.offset_bps as u128),
        }
    }

    fn within_bound(&self, target: u64) -> bool {
        let Some(r) = self.reference else { return true };
        match self.side {
            Side::Long => target <= mul_bps(r, BPS + self.max_chase_bps as u128),
            Side::Short => target >= mul_bps(r, BPS.saturating_sub(self.max_chase_bps as u128)),
        }
    }

    pub fn on_time(&mut self, now: i64) -> Vec<Action> {
        if !self.expired && now >= self.expiry_ts {
            self.expired = true;
            return vec![Action::CancelAll];
        }
        vec![]
    }

    pub fn on_book(&mut self, bid: u64, ask: u64, now: i64) -> Vec<Action> {
        let expiry = self.on_time(now);
        if !expiry.is_empty() || self.expired {
            return expiry;
        }
        if bid == 0 || ask == 0 || bid > ask {
            return vec![];
        }
        let target = self.target(bid, ask);
        if self.reference.is_none() {
            self.reference = Some(target);
        }
        if !self.within_bound(target) {
            return vec![];
        }
        let place = |p: u64| Action::PlaceLimit {
            price: p,
            size_usd: self.size_usd,
            post_only: self.post_only,
            reduce_only: false,
        };
        match self.current {
            None => {
                self.current = Some(target);
                vec![place(target)]
            }
            Some(cur) => {
                let better = match self.side {
                    Side::Long => target > cur,
                    Side::Short => target < cur,
                };
                let moved = ((target as i128 - cur as i128).unsigned_abs() * BPS) / cur as u128;
                if better && moved >= self.step_bps as u128 {
                    self.current = Some(target);
                    vec![Action::CancelOrder { id: 0 }, place(target)]
                } else {
                    vec![]
                }
            }
        }
    }
}
