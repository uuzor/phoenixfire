//! Bracket / OCO.
//!
//! Native primary: `plan` emits one `PlaceLimitOrderWithConditionals`, which
//! installs the entry and both legs atomically. `fallback_plan` keeps the old
//! two-instruction path for venues without the composite. `on_tick` stays as the
//! self-crank fallback when a leg is missing.

use crate::trail::TrailingStop;
use crate::types::{mul_bps, Action, Side, BPS};

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BracketState {
    Open,
    TpHit,
    SlHit,
}

#[derive(Clone, Debug)]
pub struct Bracket {
    pub side: Side,
    /// Entry price. Used by the native entry-with-conditionals instruction.
    pub entry: u64,
    pub tp: u64,
    pub sl: TrailingStop,
    pub size: u64,
    pub state: BracketState,
}

impl Bracket {
    pub fn new(
        side: Side,
        entry: u64,
        tp_bps: u32,
        sl_trail_bps: u32,
        size: u64,
    ) -> Result<Self, &'static str> {
        if tp_bps == 0 || tp_bps as u128 >= BPS {
            return Err("tp_bps out of range"); // A01
        }
        if size == 0 {
            return Err("size must be non-zero");
        }
        let tp = match side {
            Side::Long => mul_bps(entry, BPS + tp_bps as u128),
            Side::Short => mul_bps(entry, BPS - tp_bps as u128),
        };
        Ok(Self {
            side,
            entry,
            tp,
            sl: TrailingStop::new(side, entry, sl_trail_bps, 5, None)?,
            size,
            state: BracketState::Open,
        })
    }

    /// Native primary: one `PlaceLimitOrderWithConditionals` installs the
    /// entry and both legs atomically.
    pub fn plan(&self) -> Vec<Action> {
        let (greater, less) = match self.side {
            Side::Long => (Some(self.tp), Some(self.sl.trigger)),
            Side::Short => (Some(self.sl.trigger), Some(self.tp)),
        };
        vec![Action::PlaceLimitWithConditionals {
            price: self.entry,
            size_usd: self.size,
            post_only: false,
            reduce_only: false,
            greater_trigger: greater,
            less_trigger: less,
        }]
    }

    /// Fallback for venues without an atomic entry+conditionals instruction.
    pub fn fallback_plan(&self) -> Vec<Action> {
        vec![
            Action::PlaceStop {
                trigger: self.sl.trigger,
                limit: None,
                size_usd: self.size,
            },
            Action::PlaceTakeProfit {
                trigger: self.tp,
                size_usd: self.size,
            },
        ]
    }

    pub fn on_tick(&mut self, price: u64) -> Vec<Action> {
        if price == 0 {
            return vec![]; // A06
        }
        if self.state != BracketState::Open {
            return vec![];
        }
        let tp_hit = match self.side {
            Side::Long => price >= self.tp,
            Side::Short => price <= self.tp,
        };
        if tp_hit {
            self.state = BracketState::TpHit;
            return vec![
                Action::ReduceMarket {
                    size_usd: self.size,
                },
                Action::CancelTrigger { id: 1 },
            ];
        }
        if self.sl.crossed(price) {
            self.state = BracketState::SlHit;
            return vec![
                Action::ReduceMarket {
                    size_usd: self.size,
                },
                Action::CancelTrigger { id: 0 },
            ];
        }
        self.sl.on_tick(price).into_iter().collect()
    }
}
