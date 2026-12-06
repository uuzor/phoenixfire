//! The adapter's job is fidelity: every engine intent must become exactly the
//! native Phoenix instruction we intend, signed by the right authority.

use phoenix_adapter::*;
use strategy_engine::*;

const P: u64 = 1_000_000;

fn ctx() -> Ctx {
    Ctx {
        side: Side::Long,
        subaccount: 0,
        position_size_usd: 500,
        execution: ExecutionClass::Venue,
    }
}

#[test]
fn trailing_ratchet_replaces_the_native_stop() {
    let calls = compile(&[Action::UpdateTrigger { trigger: 95 * P }], &ctx());
    assert_eq!(calls.len(), 2, "cancel then place, never an in-place edit");
    assert_eq!(calls[0].ix, NativeIx::CancelConditionalOrder { id: 1 });
    assert_eq!(
        calls[1].ix,
        NativeIx::PlacePositionConditionalOrder {
            greater: None,
            less: Some(95 * P),
            size_usd: 500
        }
    );
}

#[test]
fn stop_limit_carries_the_limit_price() {
    let calls = compile(
        &[Action::PlaceStop {
            trigger: 95 * P,
            limit: Some(94 * P),
            size_usd: 10,
        }],
        &ctx(),
    );
    assert_eq!(
        calls[0].ix,
        NativeIx::PlaceStopLoss {
            trigger: 95 * P,
            limit: Some(94 * P),
            size_usd: 10,
            reduce_only: true
        }
    );
}

#[test]
fn stop_uses_less_for_long_and_greater_for_short() {
    let long = compile(
        &[Action::PlaceStop {
            trigger: 95 * P,
            limit: None,
            size_usd: 10,
        }],
        &ctx(),
    );
    assert_eq!(
        long[0].ix,
        NativeIx::PlacePositionConditionalOrder {
            greater: None,
            less: Some(95 * P),
            size_usd: 10
        }
    );

    let short_ctx = Ctx {
        side: Side::Short,
        ..ctx()
    };
    let short = compile(
        &[Action::PlaceStop {
            trigger: 105 * P,
            limit: None,
            size_usd: 10,
        }],
        &short_ctx,
    );
    assert_eq!(
        short[0].ix,
        NativeIx::PlacePositionConditionalOrder {
            greater: Some(105 * P),
            less: None,
            size_usd: 10
        }
    );
}

#[test]
fn take_profit_uses_greater_for_long_and_less_for_short() {
    let long = compile(
        &[Action::PlaceTakeProfit {
            trigger: 110 * P,
            size_usd: 10,
        }],
        &ctx(),
    );
    assert_eq!(
        long[0].ix,
        NativeIx::PlacePositionConditionalOrder {
            greater: Some(110 * P),
            less: None,
            size_usd: 10
        }
    );

    let short_ctx = Ctx {
        side: Side::Short,
        ..ctx()
    };
    let short = compile(
        &[Action::PlaceTakeProfit {
            trigger: 90 * P,
            size_usd: 10,
        }],
        &short_ctx,
    );
    assert_eq!(
        short[0].ix,
        NativeIx::PlacePositionConditionalOrder {
            greater: None,
            less: Some(90 * P),
            size_usd: 10
        }
    );
}

#[test]
fn bracket_plan_installs_one_native_entry_with_conditionals() {
    let b = Bracket::new(Side::Long, 100 * P, 1000, 500, 500).unwrap();
    let calls = compile(&b.plan(), &ctx());
    assert_eq!(calls.len(), 1, "entry + both legs are one instruction");
    assert_eq!(
        calls[0].ix,
        NativeIx::PlaceLimitWithConditionals {
            price: 100 * P,
            size_usd: 500,
            post_only: false,
            reduce_only: false,
            greater_trigger: Some(b.tp),
            less_trigger: Some(b.sl.trigger),
        }
    );
    // The per-leg path survives only as an explicit fallback.
    assert_eq!(b.fallback_plan().len(), 2);
}

#[test]
fn ladder_plan_installs_one_multi_limit() {
    let l = Ladder::new(Side::Long, 1000, &[(110 * P, 3000), (120 * P, 3000)]).unwrap();
    let calls = compile(&l.plan(), &ctx());
    assert_eq!(calls.len(), 1);
    assert_eq!(
        calls[0].ix,
        NativeIx::PlaceMultiLimit {
            bids: vec![],
            asks: vec![(110 * P, 300), (120 * P, 300)],
        }
    );
    assert_eq!(l.fallback_plan().len(), 2);
}

#[test]
fn twap_is_handed_to_phoenix_whole() {
    let t = Twap::new(900, 3, 10, 0, true).unwrap();
    let calls = compile(&[t.as_native()], &ctx());
    assert_eq!(
        calls[0].ix,
        NativeIx::PlaceTwapOrder {
            total_usd: 900,
            slices: 3,
            interval: 10,
            reduce_only: false
        }
    );
}

#[test]
fn post_only_survives_the_mapping() {
    let calls = compile(
        &[Action::PlaceLimit {
            price: 99 * P,
            size_usd: 5,
            post_only: true,
            reduce_only: false,
        }],
        &ctx(),
    );
    assert_eq!(
        calls[0].ix,
        NativeIx::PlaceLimitOrder {
            price: 99 * P,
            size_usd: 5,
            post_only: true,
            reduce_only: false
        }
    );
}

#[test]
fn reduce_only_is_preserved_in_both_directions() {
    let calls = compile(
        &[
            Action::ReduceMarket { size_usd: 10 },
            Action::IncreaseMarket { size_usd: 20 },
        ],
        &ctx(),
    );
    assert_eq!(
        calls[0].ix,
        NativeIx::PlaceMarketOrder {
            size_usd: 10,
            reduce_only: true
        }
    );
    assert_eq!(
        calls[1].ix,
        NativeIx::PlaceMarketOrder {
            size_usd: 20,
            reduce_only: false
        }
    );
}

#[test]
fn withdrawal_is_wallet_only_and_a_position_key_is_refused() {
    let calls = compile(
        &[Action::WithdrawToTargetLeverage { target_bps: 20_000 }],
        &ctx(),
    );
    assert_eq!(calls[0].authority, Authority::Wallet);
    assert_eq!(
        check(&calls[0], Authority::Position),
        Err(AdapterError::WrongAuthority)
    );
    assert_eq!(check(&calls[0], Authority::Wallet), Ok(()));
}

#[test]
fn venue_executed_placements_are_owner_signed() {
    let calls = compile(
        &[
            Action::ReduceMarket { size_usd: 1 },
            Action::PlaceStop {
                trigger: 1,
                limit: None,
                size_usd: 1,
            },
        ],
        &ctx(),
    );
    for c in &calls {
        assert_eq!(c.authority, Authority::Wallet);
        assert_eq!(check(c, Authority::Wallet), Ok(()));
        assert_eq!(
            check(c, Authority::Position),
            Err(AdapterError::WrongAuthority)
        );
    }
}

#[test]
fn hybrid_and_client_classes_use_the_delegated_position_authority() {
    let hybrid = compile(&[Action::UpdateTrigger { trigger: 95 * P }], &ctx());
    assert!(hybrid.iter().all(|c| c.authority == Authority::Position));

    let client_ctx = Ctx {
        execution: ExecutionClass::Client,
        ..ctx()
    };
    let client = compile(
        &[Action::PlaceLimit {
            price: 99 * P,
            size_usd: 5,
            post_only: true,
            reduce_only: false,
        }],
        &client_ctx,
    );
    assert_eq!(client[0].authority, Authority::Position);
}

#[test]
fn subaccount_index_propagates_to_every_call() {
    let c = Ctx {
        subaccount: 7,
        ..ctx()
    };
    let calls = compile(&[Action::CancelAll, Action::CrankConditionalOrders], &c);
    assert!(
        calls.iter().all(|x| x.subaccount == 7),
        "isolated subaccounts must be targeted"
    );
}

#[test]
fn self_crank_fallback_is_buildable() {
    let (pid, disc, limit) = self_crank_ix();
    assert_eq!(pid, PHOENIX_PROGRAM_ID);
    assert_eq!(disc, DISC_EXECUTE_CONDITIONAL_ORDERS);
    assert_eq!(limit, 100);

    let calls = compile(&[Action::CrankConditionalOrders], &ctx());
    assert_eq!(
        calls[0].ix,
        NativeIx::ExecuteConditionalOrders { match_limit: 100 }
    );
    // Self-cranking is a position-authority action, not a wallet one.
    assert_eq!(calls[0].authority, Authority::Position);
}

#[test]
fn discriminators_match_the_published_snake_case_preimages() {
    // sha256("global:execute_conditional_orders")[..8]
    assert_eq!(
        DISC_EXECUTE_CONDITIONAL_ORDERS,
        [0x65, 0xd6, 0x6e, 0x00, 0xbe, 0xe2, 0xb1, 0xec]
    );
    // sha256("global:ping_conditional_orders")[..8]
    assert_eq!(
        DISC_PING_CONDITIONAL_ORDERS,
        [0x87, 0xaa, 0xa6, 0x22, 0xd0, 0xe6, 0x5b, 0x40]
    );
}

#[test]
fn every_instruction_names_a_rise_builder_or_is_marked_raw() {
    let all = [
        NativeIx::PlaceStopLoss {
            trigger: 1,
            limit: None,
            size_usd: 1,
            reduce_only: true,
        },
        NativeIx::CancelStopLoss { id: 0 },
        NativeIx::PlacePositionConditionalOrder {
            greater: Some(1),
            less: None,
            size_usd: 1,
        },
        NativeIx::CancelConditionalOrder { id: 0 },
        NativeIx::PlaceTwapOrder {
            total_usd: 1,
            slices: 1,
            interval: 1,
            reduce_only: true,
        },
        NativeIx::PlaceMarketOrder {
            size_usd: 1,
            reduce_only: true,
        },
        NativeIx::PlaceLimitOrder {
            price: 1,
            size_usd: 1,
            post_only: false,
            reduce_only: false,
        },
        NativeIx::PlaceLimitWithConditionals {
            price: 1,
            size_usd: 1,
            post_only: false,
            reduce_only: false,
            greater_trigger: Some(1),
            less_trigger: None,
        },
        NativeIx::PlaceAttachedConditional {
            price_in_ticks: 1,
            order_sequence_number: 1,
            greater_trigger: Some(1),
            less_trigger: None,
        },
        NativeIx::PlaceMultiLimit {
            bids: vec![(1, 1)],
            asks: vec![],
        },
        NativeIx::CancelOrdersById { id: 0 },
        NativeIx::CancelAll,
        NativeIx::WithdrawToTargetLeverage { target_bps: 1 },
        NativeIx::ExecuteConditionalOrders { match_limit: 1 },
        NativeIx::PingConditionalOrders,
    ];
    for ix in &all {
        assert!(!ix.rise_builder().is_empty());
    }
}

#[test]
fn iceberg_plan_compiles_to_one_post_only_limit() {
    let mut ice = Iceberg::new(Side::Long, 100 * P, 1000, 100, true, 50).unwrap();
    let calls = compile(&ice.plan(), &ctx());
    assert_eq!(calls.len(), 1);
    assert_eq!(
        calls[0].ix,
        NativeIx::PlaceLimitOrder {
            price: 100 * P,
            size_usd: 100,
            post_only: true,
            reduce_only: false
        }
    );
}

#[test]
fn chase_requote_compiles_to_cancel_then_place() {
    let mut c = Chase::new(Side::Long, 100, 10, 5, 100, true, 1_000).unwrap();
    c.on_book(99 * P, 100 * P, 0);
    let calls = compile(&c.on_book(99 * P, 100_100_000, 0), &ctx());
    assert_eq!(calls.len(), 2);
    assert_eq!(calls[0].ix, NativeIx::CancelOrdersById { id: 0 });
    assert!(matches!(
        calls[1].ix,
        NativeIx::PlaceLimitOrder {
            post_only: true,
            ..
        }
    ));
}
