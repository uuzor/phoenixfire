//! Iceberg.
//!
//! Phoenix has a real order book but no native iceberg, so the slicing lives
//! here. The engine keeps a fixed visible size and replenishes as fills arrive.
//!
//! Invariants:
//!   * `placed` never exceeds `total_usd`;
//!   * `resting` (live, unfilled) never exceeds `display_usd`;
//!   * `placed - filled == resting` at all times.

use crate::types::{Action, Side, BPS};

#[derive(Clone, Debug)]
pub struct Iceberg {
    pub side: Side,
    pub price: u64,
    pub total_usd: u64,
    pub display_usd: u64,
    pub post_only: bool,
    /// Cancel the resting slice if price drifts more than this from `price`.
    pub max_drift_bps: u32,
    pub placed: u64,
    pub filled: u64,
    pub resting: u64,
}

impl Iceberg {
    pub fn new(
        side: Side,
        price: u64,
        total_usd: u64,
        display_usd: u64,
        post_only: bool,
        max_drift_bps: u32,
    ) -> Result<Self, &'static str> {
        if price == 0 {
            return Err("price must be non-zero");
        }
        if total_usd == 0 || display_usd == 0 {
            return Err("size must be non-zero");
        }
        if display_usd > total_usd {
            return Err("display exceeds total");
        }
        Ok(Self {
            side,
            price,
            total_usd,
            display_usd,
            post_only,
            max_drift_bps,
            placed: 0,
            filled: 0,
            resting: 0,
        })
    }

    /// First slice.
    pub fn plan(&mut self) -> Vec<Action> {
        let mut out = vec![];
        out.extend(self.replenish());
        out
    }

    fn replenish(&mut self) -> Vec<Action> {
        let want = self.display_usd.min(self.total_usd - self.placed);
        if want <= self.resting {
            return vec![];
        }
        let delta = want - self.resting;
        self.placed += delta;
        self.resting += delta;
        vec![Action::PlaceLimit {
            price: self.price,
            size_usd: delta,
            post_only: self.post_only,
            reduce_only: self.side == Side::Short,
        }]
    }

    /// Call with the size that just filled. Replenishes to keep the visible
    /// slice at `display_usd`.
    pub fn on_fill(&mut self, filled_delta: u64) -> Vec<Action> {
        let delta = filled_delta
            .min(self.resting)
            .min(self.total_usd - self.filled);
        self.filled += delta;
        self.resting -= delta;
        if self.filled >= self.total_usd {
            return vec![];
        }
        self.replenish()
    }

    /// Cancel the resting slice if the market has moved away from our price.
    pub fn on_tick(&mut self, price: u64) -> Vec<Action> {
        if price == 0 || self.resting == 0 || self.price == 0 {
            return vec![];
        }
        let drift =
            ((price as i128 - self.price as i128).unsigned_abs() * BPS) / self.price as u128;
        if drift > self.max_drift_bps as u128 {
            self.placed -= self.resting;
            self.resting = 0;
            return vec![Action::CancelAll];
        }
        vec![]
    }

    pub fn remaining(&self) -> u64 {
        self.total_usd - self.filled
    }

    pub fn done(&self) -> bool {
        self.filled >= self.total_usd
    }
}
