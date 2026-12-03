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
//! Authority model (verified against `rise-public`):
//!   * `PlaceStopLoss`, `CancelStopLoss`, conditional orders, limit/market
//!     orders, cancels and TWAP accept the **position authority**, i.e. a
//!     delegated key. `rust/ix/src/place_stop_loss.rs` marks `position_authority`
//!     as a readonly signer.
//!   * `WithdrawFunds` / `WithdrawToTargetLeverage` require the **trader wallet**
//!     as a signer (`rust/ix/src/withdraw_funds.rs`, account 3). A delegated key
//!     can never move funds out, which is the reduce-only guarantee we rely on.

use strategy_engine::{Action, Side};

pub const PHOENIX_PROGRAM_ID: &str = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";

/// Discriminators for the self-crank fallback. Taken from the published
/// instruction fixtures; they are `sha256("global:<snake_case>")[..8]`.
pub const DISC_EXECUTE_CONDITIONAL_ORDERS: [u8; 8] =
    [0x65, 0xd6, 0x6e, 0x00, 0xbe, 0xe2, 0xb1, 0xec];
pub const DISC_PING_CONDITIONAL_ORDERS: [u8; 8] = [0x87, 0xaa, 0xa6, 0x22, 0xd0, 0xe6, 0x5b, 0x40];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Authority {
    /// The trader wallet. Only this can withdraw.
    Wallet,
    /// Delegated position authority. Can trade and manage conditionals.
    Position,
}

#[derive(Clone, Debug, PartialEq, Eq)]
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
    /// Which key must sign this instruction.
    pub fn required_authority(&self) -> Authority {
        match self {
            // Withdrawals are wallet-only. Everything else is position authority.
            NativeIx::WithdrawToTargetLeverage { .. } => Authority::Wallet,
            _ => Authority::Position,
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
}

#[derive(Clone, Debug, PartialEq, Eq)]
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
    let mut push = |ix: NativeIx| {
        let authority = ix.required_authority();
        out.push(NativeCall {
            ix,
            authority,
            subaccount: ctx.subaccount,
        });
    };
    for a in actions {
        match a {
            // Trailing stop ratchet: replace the native stop.
            Action::UpdateTrigger { trigger } => {
                push(NativeIx::CancelStopLoss { id: 0 });
                push(NativeIx::PlaceStopLoss {
                    trigger: *trigger,
                    limit: None,
                    size_usd: ctx.position_size_usd,
                    reduce_only: true,
                });
            }
            Action::ReduceMarket { size_usd } => push(NativeIx::PlaceMarketOrder {
                size_usd: *size_usd,
                reduce_only: true,
            }),
            Action::IncreaseMarket { size_usd } => push(NativeIx::PlaceMarketOrder {
                size_usd: *size_usd,
                reduce_only: false,
            }),
            Action::CancelTrigger { id } => {
                push(NativeIx::CancelConditionalOrder { id: *id as u64 })
            }
            Action::PlaceStop {
                trigger,
                limit,
                size_usd,
            } => push(NativeIx::PlaceStopLoss {
                trigger: *trigger,
                limit: *limit,
                size_usd: *size_usd,
                reduce_only: true,
            }),
            Action::PlaceTakeProfit { trigger, size_usd } => {
                push(conditional_for(ctx.side, *trigger, *size_usd))
            }
            Action::UpdateTakeProfit { trigger } => {
                push(NativeIx::CancelConditionalOrder { id: 1 });
                push(conditional_for(ctx.side, *trigger, ctx.position_size_usd));
            }
            Action::PlaceLimit {
                price,
                size_usd,
                post_only,
                reduce_only,
            } => push(NativeIx::PlaceLimitOrder {
                price: *price,
                size_usd: *size_usd,
                post_only: *post_only,
                reduce_only: *reduce_only,
            }),
            Action::CancelOrder { id } => push(NativeIx::CancelOrdersById { id: *id }),
            Action::CancelAll => push(NativeIx::CancelAll),
            Action::PlaceTwap {
                total_usd,
                slices,
                interval,
                reduce_only,
            } => push(NativeIx::PlaceTwapOrder {
                total_usd: *total_usd,
                slices: *slices,
                interval: *interval,
                reduce_only: *reduce_only,
            }),
            Action::CrankConditionalOrders => {
                push(NativeIx::ExecuteConditionalOrders { match_limit: 100 })
            }
            Action::WithdrawToTargetLeverage { target_bps } => {
                push(NativeIx::WithdrawToTargetLeverage {
                    target_bps: *target_bps,
                })
            }
        }
    }
    out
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
