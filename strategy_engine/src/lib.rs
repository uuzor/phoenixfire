//! Pure, deterministic strategy engines. No I/O. Prices are `u64` with 1e6
//! decimals.
//!
//! This crate decides *what* to do and *when*. It never builds a transaction.
//! `phoenix_adapter` maps the `Action`s produced here onto Phoenix
//! instructions, so venue plumbing stays out of the strategy layer.
//!
//! Native on Phoenix (adapter only, not reimplemented here): fixed stop-loss and
//! stop-limit, bracket/OCO (`PlaceLimitOrderWithConditionals` /
//! `PlaceAttachedConditionalOrder`), post-only, limit/market/IOC, reduce-only,
//! `PlaceMultiLimitOrder`, and `WithdrawToTargetLeverage`. Native TWAP is the
//! Flicker program's schedule, not a Phoenix instruction.
//!
//! Ours (this crate): trailing stop ratchet, trailing take-profit, iceberg
//! slicing, chase re-quoting, leverage policy, and every oracle/risk gate.

mod bracket;
mod chase;
mod iceberg;
mod ladder;
mod leverage;
mod trail;
mod trailing_tp;
mod twap;
mod types;

pub use bracket::{Bracket, BracketState};
pub use chase::Chase;
pub use iceberg::Iceberg;
pub use ladder::Ladder;
pub use leverage::{AutoLeverage, LeverageError};
pub use trail::TrailingStop;
pub use trailing_tp::{TpState, TrailingTakeProfit};
pub use twap::Twap;
pub use types::{gate, Action, Reject, Side, Tick, BPS};
