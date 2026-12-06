//! Thin Phoenix adapter: `strategy_engine::Action` -> native Phoenix instruction.
//!
//! Nothing here decides anything. It translates an intent into the instruction
//! Phoenix already provides, and records which authority is allowed to sign it.
//!
//! The `NativeIx` variants are named after the real Phoenix instructions so the
//! mapping stays obvious. `rise_builder` names the Rise SDK constructor that
//! produces each one; wiring the SDK in is a mechanical swap behind this enum,
//! which is why the crate has no Solana dependency and stays unit-testable.
//!
//! Authority model (locked 2026-12-06):
//!   * **Venue-executed** (Class A): the trader wallet signs placement. No
//!     delegation, no session key. Phoenix (or Flicker) owns execution after
//!     that, so no monitor is needed.
//!   * **Hybrid / client-executed** (Classes B and C): a scoped position
//!     authority signs ratchets, slices, and cancels.
//!   * `WithdrawFunds` / `WithdrawToTargetLeverage` require the **trader wallet**
//!     as a signer, so a delegated key can never move funds out.

use serde::Serialize;
use strategy_engine::{Action, Side};

pub const PHOENIX_PROGRAM_ID: &str = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";

/// Discriminators for the self-crank fallback. Taken from the published
/// instruction fixtures; they are `sha256("global:<snake_case>")[..8]`.
pub const DISC_EXECUTE_CONDITIONAL_ORDERS: [u8; 8] =
    [0x65, 0xd6, 0x6e, 0x00, 0xbe, 0xe2, 0xb1, 0xec];
pub const DISC_PING_CONDITIONAL_ORDERS: [u8; 8] = [0x87, 0xaa, 0xa6, 0x22, 0xd0, 0xe6, 0x5b, 0x40];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Authority {
    /// The trader wallet. Only this can withdraw.
    Wallet,
    /// Delegated position authority. Can trade and manage conditionals.
    Position,
}

/// Who owns execution for a strategy. This is the load-bearing classification:
/// it decides whether a session key is needed at all.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ExecutionClass {
    /// Phoenix (or Flicker) owns execution after placement. Owner-signed.
    Venue,
    /// Phoenix executes each resting order; we only move it (trailing).
    Hybrid,
    /// Our loop composes primitives and must keep running (iceberg, chase).
    Client,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum NativeIx {
    PlaceStopLoss {
        trigger: u64,
        limit: Option<u64>,
        size_usd: u64,
        reduce_only: bool,
    },
    CancelStopLoss {
        id: u64,
    },
    PlacePositionConditionalOrder {
        greater: Option<u64>,
        less: Option<u64>,
        size_usd: u64,
    },
    CancelConditionalOrder {
        id: u64,
    },
    PlaceTwapOrder {
        total_usd: u64,
        slices: u32,
        interval: i64,
        reduce_only: bool,
    },
    PlaceMarketOrder {
        size_usd: u64,
        reduce_only: bool,
    },
    PlaceLimitOrder {
        price: u64,
        size_usd: u64,
        post_only: bool,
        reduce_only: bool,
    },
    /// `PlaceLimitOrderWithConditionals`: atomic entry + bracket legs.
    PlaceLimitWithConditionals {
        price: u64,
        size_usd: u64,
        post_only: bool,
        reduce_only: bool,
        greater_trigger: Option<u64>,
        less_trigger: Option<u64>,
    },
    /// `PlaceAttachedConditionalOrder`: attach legs to a resting order.
    PlaceAttachedConditional {
        price_in_ticks: u64,
        order_sequence_number: u64,
        greater_trigger: Option<u64>,
        less_trigger: Option<u64>,
    },
    /// `PlaceMultiLimitOrder`: every ladder rung in one instruction.
    PlaceMultiLimit {
        bids: Vec<(u64, u64)>,
        asks: Vec<(u64, u64)>,
    },
    CancelOrdersById {
        id: u64,
    },
    CancelAll,
    WithdrawToTargetLeverage {
        target_bps: u32,
    },
    ExecuteConditionalOrders {
        match_limit: u64,
    },
    PingConditionalOrders,
}

impl NativeIx {
    /// Withdrawals are always wallet-only. Every other instruction can be
    /// owner-signed (venue-executed) or position-authority-signed (hybrid /
    /// client-executed).
    pub fn is_wallet_only(&self) -> bool {
        matches!(self, NativeIx::WithdrawToTargetLeverage { .. })
    }

    /// Which key must sign this instruction under a given execution class.
    pub fn required_authority(&self, class: ExecutionClass) -> Authority {
        if self.is_wallet_only() || class == ExecutionClass::Venue {
            Authority::Wallet
        } else {
            Authority::Position
        }
    }

    /// The Rise SDK constructor that builds this instruction.
    pub fn rise_builder(&self) -> &'static str {
        match self {
            NativeIx::PlaceStopLoss { .. } => "create_place_stop_loss_ix",
            NativeIx::CancelStopLoss { .. } => "create_cancel_stop_loss_ix",
            NativeIx::PlacePositionConditionalOrder { .. } => {
                "create_place_position_conditional_order_ix"
            }
            NativeIx::CancelConditionalOrder { .. } => "create_cancel_conditional_order_ix",
            NativeIx::PlaceTwapOrder { .. } => "create_place_twap_order_ix",
            NativeIx::PlaceMarketOrder { .. } => "create_place_market_order_ix",
            NativeIx::PlaceLimitOrder { .. } => "create_place_limit_order_ix",
            NativeIx::PlaceLimitWithConditionals { .. } => {
                "create_place_limit_order_with_conditionals_ix"
            }
            NativeIx::PlaceAttachedConditional { .. } => {
                "create_place_attached_conditional_order_ix"
            }
            NativeIx::PlaceMultiLimit { .. } => "create_place_multi_limit_order_ix",
            NativeIx::CancelOrdersById { .. } => "create_cancel_orders_by_id_ix",
            NativeIx::CancelAll => "create_cancel_all_ix",
            NativeIx::WithdrawToTargetLeverage { .. } => "create_withdraw_to_target_leverage_ix",
            NativeIx::ExecuteConditionalOrders { .. } => "raw only (no SDK builder published)",
            NativeIx::PingConditionalOrders => "raw only (no SDK builder published)",
        }
    }
}

/// Per-position context. One `Ctx` per position the adapter manages.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Ctx {
    pub side: Side,
    pub subaccount: u8,
    /// Size of the position being managed; `UpdateTrigger` carries no size.
    pub position_size_usd: u64,
    /// Default execution class for actions that do not imply one themselves.
    pub execution: ExecutionClass,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct NativeCall {
    pub ix: NativeIx,
    pub authority: Authority,
    pub subaccount: u8,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AdapterError {
    /// The signing key is not allowed to submit this instruction.
    WrongAuthority,
}

/// Compile engine intents into native calls.
pub fn compile(actions: &[Action], ctx: &Ctx) -> Vec<NativeCall> {
    let mut out = vec![];
    let mut push = |ix: NativeIx, class: ExecutionClass| {
        let authority = ix.required_authority(class);
        out.push(NativeCall {
            ix,
            authority,
            subaccount: ctx.subaccount,
        });
    };
    for a in actions {
        let class = action_class(a, ctx.execution);
        match a {
            // Trailing stop ratchet: replace the native stop. Stops are
            // conditional orders now; the legacy stop-loss instruction is
            // deprecated (see rise-public README).
            Action::UpdateTrigger { trigger } => {
                push(NativeIx::CancelConditionalOrder { id: 1 }, class);
                push(
                    stop_for(ctx.side, *trigger, ctx.position_size_usd),
                    class,
                );
            }
            Action::ReduceMarket { size_usd } => push(
                NativeIx::PlaceMarketOrder {
                    size_usd: *size_usd,
                    reduce_only: true,
                },
                class,
            ),
            Action::IncreaseMarket { size_usd } => push(
                NativeIx::PlaceMarketOrder {
                    size_usd: *size_usd,
                    reduce_only: false,
                },
                class,
            ),
            Action::CancelTrigger { id } => {
                push(NativeIx::CancelConditionalOrder { id: *id as u64 }, class)
            }
            Action::PlaceStop {
                trigger,
                limit,
                size_usd,
            } => {
                // Market stops use the live conditional-order account. The
                // legacy `PlaceStopLoss` instruction is deprecated, but it is
                // the only builder that carries a stop-limit price today, so a
                // `limit` keeps that path rather than silently dropping it.
                if limit.is_some() {
                    push(
                        NativeIx::PlaceStopLoss {
                            trigger: *trigger,
                            limit: *limit,
                            size_usd: *size_usd,
                            reduce_only: true,
                        },
                        class,
                    )
                } else {
                    push(stop_for(ctx.side, *trigger, *size_usd), class)
                }
            }
            Action::PlaceTakeProfit { trigger, size_usd } => {
                push(conditional_for(ctx.side, *trigger, *size_usd), class)
            }
            Action::UpdateTakeProfit { trigger } => {
                push(NativeIx::CancelConditionalOrder { id: 1 }, class);
                push(
                    conditional_for(ctx.side, *trigger, ctx.position_size_usd),
                    class,
                );
            }
            Action::PlaceLimit {
                price,
                size_usd,
                post_only,
                reduce_only,
            } => push(
                NativeIx::PlaceLimitOrder {
                    price: *price,
                    size_usd: *size_usd,
                    post_only: *post_only,
                    reduce_only: *reduce_only,
                },
                class,
            ),
            Action::PlaceLimitWithConditionals {
                price,
                size_usd,
                post_only,
                reduce_only,
                greater_trigger,
                less_trigger,
            } => push(
                NativeIx::PlaceLimitWithConditionals {
                    price: *price,
                    size_usd: *size_usd,
                    post_only: *post_only,
                    reduce_only: *reduce_only,
                    greater_trigger: *greater_trigger,
                    less_trigger: *less_trigger,
                },
                class,
            ),
            Action::PlaceAttachedConditional {
                price_in_ticks,
                order_sequence_number,
                greater_trigger,
                less_trigger,
            } => push(
                NativeIx::PlaceAttachedConditional {
                    price_in_ticks: *price_in_ticks,
                    order_sequence_number: *order_sequence_number,
                    greater_trigger: *greater_trigger,
                    less_trigger: *less_trigger,
                },
                class,
            ),
            Action::PlaceMultiLimit { bids, asks } => push(
                NativeIx::PlaceMultiLimit {
                    bids: bids.clone(),
                    asks: asks.clone(),
                },
                class,
            ),
            Action::CancelOrder { id } => push(NativeIx::CancelOrdersById { id: *id }, class),
            Action::CancelAll => push(NativeIx::CancelAll, class),
            Action::PlaceTwap {
                total_usd,
                slices,
                interval,
                reduce_only,
            } => push(
                NativeIx::PlaceTwapOrder {
                    total_usd: *total_usd,
                    slices: *slices,
                    interval: *interval,
                    reduce_only: *reduce_only,
                },
                class,
            ),
            Action::CrankConditionalOrders => push(
                NativeIx::ExecuteConditionalOrders { match_limit: 100 },
                class,
            ),
            Action::WithdrawToTargetLeverage { target_bps } => push(
                NativeIx::WithdrawToTargetLeverage {
                    target_bps: *target_bps,
                },
                class,
            ),
        }
    }
    out
}

/// Trailing actions are always hybrid: Phoenix executes the resting order, but
/// a session key has to move it. Everything else uses the context's class.
fn action_class(action: &Action, default: ExecutionClass) -> ExecutionClass {
    match action {
        Action::UpdateTrigger { .. }
        | Action::UpdateTakeProfit { .. }
        | Action::CrankConditionalOrders => ExecutionClass::Hybrid,
        _ => default,
    }
}

fn conditional_for(side: Side, trigger: u64, size_usd: u64) -> NativeIx {
    // A long takes profit upward (greater trigger); a short takes it downward.
    match side {
        Side::Long => NativeIx::PlacePositionConditionalOrder {
            greater: Some(trigger),
            less: None,
            size_usd,
        },
        Side::Short => NativeIx::PlacePositionConditionalOrder {
            greater: None,
            less: Some(trigger),
            size_usd,
        },
    }
}

fn stop_for(side: Side, trigger: u64, size_usd: u64) -> NativeIx {
    // A long stop is below the mark (less-than trigger); a short stop is above
    // it (greater-than trigger). Both are reduce-only conditional legs.
    match side {
        Side::Long => NativeIx::PlacePositionConditionalOrder {
            greater: None,
            less: Some(trigger),
            size_usd,
        },
        Side::Short => NativeIx::PlacePositionConditionalOrder {
            greater: Some(trigger),
            less: None,
            size_usd,
        },
    }
}

/// Guard a call before it is signed. Mirrors the on-chain requirement so a
/// delegated key can never be used to withdraw.
pub fn check(call: &NativeCall, signer: Authority) -> Result<(), AdapterError> {
    if call.authority == signer {
        Ok(())
    } else {
        Err(AdapterError::WrongAuthority)
    }
}

/// Self-crank fallback: build the raw instruction header for
/// `ExecuteConditionalOrders` when Phoenix's own cranker has not fired.
pub fn self_crank_ix() -> (&'static str, [u8; 8], u64) {
    (PHOENIX_PROGRAM_ID, DISC_EXECUTE_CONDITIONAL_ORDERS, 100)
}
