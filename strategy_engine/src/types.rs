//! Shared primitives for every strategy engine.
//!
//! Prices are `u64` with 1e6 decimals. `BPS` is 10_000, so 100% = 10_000 bps.

pub const BPS: u128 = 10_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Side {
    Long,
    Short,
}

#[derive(Clone, Copy, Debug)]
pub struct Tick {
    pub price: u64,
    pub conf_bps: u32,
    pub ts: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Reject {
    Stale,
    WideConfidence,
    Future,
    ZeroPrice,
}

/// Oracle gate. Every engine input passes through this before it is trusted.
pub fn gate(t: &Tick, now: i64, max_age: i64, max_conf_bps: u32) -> Result<(), Reject> {
    if t.price == 0 {
        return Err(Reject::ZeroPrice);
    }
    if t.ts > now {
        return Err(Reject::Future);
    }
    if now - t.ts > max_age {
        return Err(Reject::Stale);
    }
    if t.conf_bps > max_conf_bps {
        return Err(Reject::WideConfidence);
    }
    Ok(())
}

/// What an engine wants done. The adapter turns these into Phoenix instructions.
///
/// The first four variants are the pre-Phoenix vocabulary, kept unchanged so
/// existing call sites and tests do not move. The rest are Phoenix-native
/// intents; each maps to exactly one instruction in `phoenix_adapter`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Action {
    /// Reduce-only: move a native stop to a new price.
    UpdateTrigger { trigger: u64 },
    /// Reduce-only: close `size_usd` (1e6 decimals) at market.
    ReduceMarket { size_usd: u64 },
    /// Needs open authority (user-signed, or a bounded budget account).
    IncreaseMarket { size_usd: u64 },
    /// Reduce-only: cancel a sibling trigger (OCO).
    CancelTrigger { id: u8 },

    /// `PlaceStopLoss`. `limit = None` is a market stop, `Some(p)` a stop-limit.
    PlaceStop {
        trigger: u64,
        limit: Option<u64>,
        size_usd: u64,
    },
    /// `PlacePositionConditionalOrder`, greater-trigger leg.
    PlaceTakeProfit { trigger: u64, size_usd: u64 },
    /// Replace the take-profit leg at a new price (cancel + place).
    UpdateTakeProfit { trigger: u64 },
    /// `PlaceLimitOrder`. `post_only` is native on Phoenix.
    PlaceLimit {
        price: u64,
        size_usd: u64,
        post_only: bool,
        reduce_only: bool,
    },
    /// `CancelOrdersById`.
    CancelOrder { id: u64 },
    /// `CancelAll`.
    CancelAll,
    /// `PlaceTwapOrder`: Flicker runs the schedule, we only decide its shape.
    PlaceTwap {
        total_usd: u64,
        slices: u32,
        interval: i64,
        reduce_only: bool,
    },
    /// `PlaceLimitOrderWithConditionals`: one instruction installs the entry
    /// and both bracket legs atomically. Native primary for bracket/OCO.
    PlaceLimitWithConditionals {
        price: u64,
        size_usd: u64,
        post_only: bool,
        reduce_only: bool,
        greater_trigger: Option<u64>,
        less_trigger: Option<u64>,
    },
    /// `PlaceAttachedConditionalOrder`: attach stop/take-profit legs to an
    /// order that is already resting on the book.
    PlaceAttachedConditional {
        price_in_ticks: u64,
        order_sequence_number: u64,
        greater_trigger: Option<u64>,
        less_trigger: Option<u64>,
    },
    /// `PlaceMultiLimitOrder`: one instruction places every ladder rung.
    PlaceMultiLimit {
        /// `(price, size_usd)` pairs.
        bids: Vec<(u64, u64)>,
        /// `(price, size_usd)` pairs.
        asks: Vec<(u64, u64)>,
    },
    /// Self-crank fallback for `ExecuteConditionalOrders` / `PingConditionalOrders`.
    CrankConditionalOrders,
    /// `WithdrawToTargetLeverage`, native leverage trim.
    WithdrawToTargetLeverage { target_bps: u32 },
}

/// Saturating bps multiply. Never truncates: `as u64` on an out-of-range u128
/// wraps silently, which once put a short's stop at half its entry (audit A02).
pub(crate) fn mul_bps(v: u64, bps: u128) -> u64 {
    ((v as u128 * bps) / BPS).min(u64::MAX as u128) as u64
}
