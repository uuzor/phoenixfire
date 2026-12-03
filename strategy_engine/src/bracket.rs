//! Bracket / OCO.
//!
//! Phoenix has this natively (`PlacePositionConditionalOrder` with greater/less
//! triggers, or `PlaceLimitOrderWithConditionals`). `plan` installs both legs as
//! native conditional orders; `on_tick` stays as the fallback when a leg is
//! missing or a self-crank is unavailable.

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
            tp,
            sl: TrailingStop::new(side, entry, sl_trail_bps, 5, None)?,
            size,
            state: BracketState::Open,
        })
    }

    /// Native placement: stop leg + take-profit leg, both reduce-only.
    pub fn plan(&self) -> Vec<Action> {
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
