//! TWAP.
//!
//! Native TWAP is the Flicker program (`PlaceTWAPOrder` / `ExecuteTWAPOrder` /
//! `CancelTWAPOrder`), so this engine is only a *decision* layer: it owns the
//! slice schedule and can either emit per-slice market actions (the fallback) or
//! a single `PlaceTwap` intent that the adapter hands to Flicker.

use crate::types::Action;

#[derive(Clone, Debug)]
pub struct Twap {
    pub total: u64,
    pub slices: u32,
    pub interval: i64,
    pub start: i64,
    pub done: u32,
    pub executed: u64,
    pub entry: bool,
    /// Max slices one `on_time` call may emit. Default = all, matching the
    /// original catch-up behaviour. Set it to 1 for entries: catching up a
    /// stalled entry dumps the remaining size at once, which is what TWAP exists
    /// to avoid (audit A05).
    pub max_catchup: u32,
}

impl Twap {
    pub fn new(
        total: u64,
        slices: u32,
        interval: i64,
        start: i64,
        entry: bool,
    ) -> Result<Self, &'static str> {
        if slices == 0 || interval <= 0 || total < slices as u64 {
            return Err("bad twap params");
        }
        Ok(Self {
            total,
            slices,
            interval,
            start,
            done: 0,
            executed: 0,
            entry,
            max_catchup: slices,
        })
    }

    /// Hand the whole schedule to Phoenix instead of stepping it ourselves.
    pub fn as_native(&self) -> Action {
        Action::PlaceTwap {
            total_usd: self.total,
            slices: self.slices,
            interval: self.interval,
            reduce_only: !self.entry,
        }
    }

    pub fn on_time(&mut self, now: i64) -> Vec<Action> {
        let mut out = vec![];
        while self.done < self.slices
            && (out.len() as u32) < self.max_catchup
            && now >= self.start + self.interval * self.done as i64
        {
            let size = if self.done + 1 == self.slices {
                self.total - self.executed
            } else {
                self.total / self.slices as u64
            };
            self.executed += size;
            self.done += 1;
            out.push(if self.entry {
                Action::IncreaseMarket { size_usd: size }
            } else {
                Action::ReduceMarket { size_usd: size }
            });
        }
        out
    }

    pub fn finished(&self) -> bool {
        self.done == self.slices
    }
}
