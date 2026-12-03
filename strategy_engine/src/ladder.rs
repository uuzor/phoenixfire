//! Scale-out ladder.
//!
//! Sizing is ours (it is venue-independent); execution is native. `plan` emits
//! one reduce-only limit order per level, which is exactly what Phoenix wants.

use crate::types::{mul_bps, Action, Side, BPS};

#[derive(Clone, Debug)]
pub struct Ladder {
    pub side: Side,
    /// (price, pct_bps_of_original, hit)
    pub levels: Vec<(u64, u32, bool)>,
    pub position: u64,
    pub closed: u64,
}

impl Ladder {
    pub fn new(side: Side, position: u64, levels: &[(u64, u32)]) -> Result<Self, &'static str> {
        if levels.iter().map(|l| l.1 as u64).sum::<u64>() > BPS as u64 {
            return Err("levels exceed 100%");
        }
        Ok(Self {
            side,
            levels: levels.iter().map(|&(p, b)| (p, b, false)).collect(),
            position,
            closed: 0,
        })
    }

    /// Native placement: one reduce-only limit per rung.
    pub fn plan(&self) -> Vec<Action> {
        self.levels
            .iter()
            .map(|&(price, pct, _)| Action::PlaceLimit {
                price,
                size_usd: mul_bps(self.position, pct as u128),
                post_only: false,
                reduce_only: true,
            })
            .collect()
    }

    pub fn on_tick(&mut self, price: u64) -> Vec<Action> {
        if price == 0 {
            return vec![]; // A06
        }
        let mut out = vec![];
        for l in self.levels.iter_mut() {
            let reached = match self.side {
                Side::Long => price >= l.0,
                Side::Short => price <= l.0,
            };
            if !l.2 && reached {
                l.2 = true;
                let size = mul_bps(self.position, l.1 as u128).min(self.position - self.closed);
                self.closed += size;
                if size > 0 {
                    out.push(Action::ReduceMarket { size_usd: size });
                }
            }
        }
        out
    }
}
