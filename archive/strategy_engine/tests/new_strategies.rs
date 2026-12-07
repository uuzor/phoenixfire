//! Tests for the strategies that stay in our layer because Phoenix has no
//! native equivalent: trailing TP, iceberg, chase, auto-leverage.

use strategy_engine::*;

const P: u64 = 1_000_000;

// ---------------- trailing take-profit ----------------

#[test]
fn ttp_stays_idle_until_activation() {
    let mut tp = TrailingTakeProfit::new(Side::Long, 100 * P, 200, 100, 50, 10).unwrap();
    assert_eq!(tp.state, TpState::Waiting);
    assert!(tp.on_tick(101 * P).is_none());
    assert!(!tp.crossed(101 * P), "an unarmed TP must never fire");
}

#[test]
fn ttp_arms_and_trails_the_extreme() {
    let mut tp = TrailingTakeProfit::new(Side::Long, 100 * P, 200, 100, 50, 10).unwrap();
    // 102 arms it; trigger = max(102*0.99, 100*1.005) = 100.98
    let a = tp.on_tick(102 * P).unwrap();
    assert_eq!(
        a,
        Action::UpdateTakeProfit {
            trigger: 100_980_000
        }
    );
    assert_eq!(tp.state, TpState::Armed);

    let a = tp.on_tick(120 * P).unwrap();
    assert_eq!(
        a,
        Action::UpdateTakeProfit {
            trigger: 118_800_000
        }
    );
    assert!(!tp.crossed(119 * P), "still above the 118.8 trail");
    assert!(tp.crossed(118 * P), "retrace through the trail fires");
}

#[test]
fn ttp_never_drops_below_lock() {
    let mut tp = TrailingTakeProfit::new(Side::Long, 100 * P, 200, 500, 50, 10).unwrap();
    tp.on_tick(102 * P); // 102*0.95 = 96.9, clamped up to the 0.5% lock
    assert_eq!(tp.trigger, 100_500_000);
}

#[test]
fn ttp_wick_guard_blocks_a_single_spike() {
    let mut tp = TrailingTakeProfit::new(Side::Long, 100 * P, 200, 100, 0, 10)
        .unwrap()
        .with_confirm(3);
    tp.on_tick(102 * P); // arm
    let before = tp.trigger;
    tp.on_tick(200 * P); // spike, 1 of 3
    tp.on_tick(100 * P); // retrace resets the counter
    tp.on_tick(150 * P); // 1 of 3 again
    assert_eq!(tp.trigger, before, "a wick must not move the take-profit");
}

#[test]
fn ttp_short_mirrors() {
    let mut tp = TrailingTakeProfit::new(Side::Short, 100 * P, 200, 100, 50, 10).unwrap();
    assert!(tp.on_tick(99 * P).is_none());
    tp.on_tick(98 * P); // arms; min(98*1.01, 99.5)
    assert_eq!(tp.trigger, 98_980_000);
    assert!(tp.crossed(99 * P));
}

#[test]
fn ttp_tick_and_check_latches_hit() {
    let mut tp = TrailingTakeProfit::new(Side::Long, 100 * P, 200, 100, 0, 10).unwrap();
    tp.on_tick(110 * P);
    let (_, hit) = tp.tick_and_check(100 * P);
    assert!(hit);
    assert_eq!(tp.state, TpState::Hit);
    assert!(tp.on_tick(200 * P).is_none(), "a hit TP stops emitting");
}

#[test]
fn ttp_rejects_bad_config() {
    assert!(TrailingTakeProfit::new(Side::Long, 100 * P, 0, 100, 0, 10).is_err());
    assert!(TrailingTakeProfit::new(Side::Long, 100 * P, 200, 0, 0, 10).is_err());
    assert!(TrailingTakeProfit::new(Side::Long, 100 * P, 100, 100, 200, 10).is_err());
    assert!(TrailingTakeProfit::new(Side::Long, 100 * P, 200, 100, 0, 0).is_err());
    assert!(TrailingTakeProfit::new(Side::Long, 0, 200, 100, 0, 10).is_err());
}

// ---------------- iceberg ----------------

#[test]
fn iceberg_places_display_and_tops_up_partial_fill() {
    let mut ice = Iceberg::new(Side::Long, 100 * P, 1000, 100, true, 50).unwrap();
    let a = ice.plan();
    assert_eq!(
        a,
        vec![Action::PlaceLimit {
            price: 100 * P,
            size_usd: 100,
            post_only: true,
            reduce_only: false
        }]
    );
    assert_eq!(ice.resting, 100);

    // 40 of the visible 100 fills: we top up exactly 40 to stay at 100 visible
    let a = ice.on_fill(40);
    assert_eq!(
        a,
        vec![Action::PlaceLimit {
            price: 100 * P,
            size_usd: 40,
            post_only: true,
            reduce_only: false
        }]
    );
    assert_eq!(ice.resting, 100);
    assert_eq!(ice.filled, 40);
    assert_eq!(ice.placed, 140);
    assert_eq!(ice.placed - ice.filled, ice.resting);
}

#[test]
fn iceberg_never_exceeds_total_and_finishes_exactly() {
    let mut ice = Iceberg::new(Side::Long, 100 * P, 250, 100, false, 50).unwrap();
    ice.plan();
    let mut guard = 0;
    while !ice.done() && guard < 20 {
        let resting = ice.resting;
        ice.on_fill(resting);
        guard += 1;
    }
    assert!(ice.done());
    assert_eq!(ice.filled, 250);
    assert_eq!(ice.placed, 250, "never over-places past the total");
    assert_eq!(ice.remaining(), 0);
}

#[test]
fn iceberg_clamps_an_oversized_fill() {
    let mut ice = Iceberg::new(Side::Short, 100 * P, 1000, 100, false, 50).unwrap();
    ice.plan();
    ice.on_fill(500); // only 100 was live
    assert_eq!(ice.filled, 100);
    assert_eq!(ice.resting, 100);
}

#[test]
fn iceberg_sell_side_is_reduce_only() {
    let mut ice = Iceberg::new(Side::Short, 100 * P, 1000, 100, false, 50).unwrap();
    let a = ice.plan();
    assert!(matches!(
        a[0],
        Action::PlaceLimit {
            reduce_only: true,
            ..
        }
    ));
}

#[test]
fn iceberg_cancels_on_price_drift_and_rolls_back() {
    let mut ice = Iceberg::new(Side::Long, 100 * P, 1000, 100, true, 50).unwrap();
    ice.plan();
    assert!(ice.on_tick(100 * P).is_empty());
    assert_eq!(ice.on_tick(101 * P), vec![Action::CancelAll]); // 100 bps drift > 50
    assert_eq!(ice.resting, 0);
    assert_eq!(ice.placed, 0);
    assert!(
        ice.on_tick(101 * P).is_empty(),
        "already flat, no repeat cancel"
    );
}

#[test]
fn iceberg_rejects_bad_config() {
    assert!(Iceberg::new(Side::Long, 0, 1000, 100, false, 50).is_err());
    assert!(Iceberg::new(Side::Long, 100 * P, 0, 100, false, 50).is_err());
    assert!(Iceberg::new(Side::Long, 100 * P, 100, 200, false, 50).is_err());
}

// ---------------- chase ----------------

#[test]
fn chase_places_then_requotes_only_past_step() {
    let mut c = Chase::new(Side::Long, 100, 10, 5, 100, true, 1_000).unwrap();
    let a = c.on_book(99 * P, 100 * P, 0);
    assert_eq!(
        a,
        vec![Action::PlaceLimit {
            price: 99_900_000,
            size_usd: 100,
            post_only: true,
            reduce_only: false
        }]
    );
    // 2 bps improvement is below the 5 bps step
    assert!(c.on_book(99 * P, 100_020_000, 0).is_empty());
    // 10 bps improvement re-quotes
    let a = c.on_book(99 * P, 100_100_000, 0);
    assert_eq!(a.len(), 2);
    assert_eq!(a[0], Action::CancelOrder { id: 0 });
    assert!(matches!(
        a[1],
        Action::PlaceLimit {
            price: 99_999_900,
            ..
        }
    ));
}

#[test]
fn chase_respects_max_chase_bound() {
    let mut c = Chase::new(Side::Long, 100, 0, 1, 50, false, 1_000).unwrap();
    c.on_book(99 * P, 100 * P, 0); // reference 100
    assert_eq!(c.on_book(99 * P, 100_400_000, 0).len(), 2); // +40 bps, allowed
    assert!(c.on_book(99 * P, 101 * P, 0).is_empty()); // +100 bps, refused
}

#[test]
fn chase_expires_and_stops_quoting() {
    let mut c = Chase::new(Side::Long, 100, 10, 5, 100, false, 100).unwrap();
    c.on_book(99 * P, 100 * P, 0);
    assert!(c.on_time(99).is_empty());
    assert_eq!(c.on_time(100), vec![Action::CancelAll]);
    assert!(c.expired);
    assert!(c.on_book(99 * P, 100 * P, 101).is_empty());
}

#[test]
fn chase_short_chases_down() {
    let mut c = Chase::new(Side::Short, 100, 10, 5, 100, false, 1_000).unwrap();
    let a = c.on_book(100 * P, 101 * P, 0);
    assert_eq!(
        a,
        vec![Action::PlaceLimit {
            price: 100_100_000,
            size_usd: 100,
            post_only: false,
            reduce_only: false
        }]
    );
    let a = c.on_book(99 * P, 100 * P, 0);
    assert_eq!(a.len(), 2, "a lower bid is an improvement for a seller");
}

#[test]
fn chase_rejects_bad_config() {
    assert!(Chase::new(Side::Long, 0, 10, 5, 100, false, 1).is_err());
    assert!(Chase::new(Side::Long, 100, 10_000, 5, 100, false, 1).is_err());
    assert!(Chase::new(Side::Long, 100, 10, 0, 100, false, 1).is_err());
    assert!(Chase::new(Side::Long, 100, 10, 5, 10_000, false, 1).is_err());
}

// ---------------- auto-leverage ----------------

#[test]
fn leverage_trims_to_target() {
    let al = AutoLeverage::new(20_000, 50_000, 100).unwrap(); // 2x target, 5x cap, 1% band
    assert_eq!(
        al.plan(300, 100).unwrap(),
        Some(Action::WithdrawToTargetLeverage { target_bps: 20_000 })
    );
    assert_eq!(al.plan(201, 100).unwrap(), None, "within the band");
    assert_eq!(al.required_collateral(300), 150);
}

#[test]
fn leverage_blocks_over_max() {
    let al = AutoLeverage::new(20_000, 50_000, 100).unwrap();
    assert_eq!(al.plan(600, 100), Err(LeverageError::OverMax));
    assert_eq!(al.plan(100, 0), Err(LeverageError::NoCollateral));
    assert_eq!(
        al.plan(0, 100).unwrap(),
        None,
        "flat position needs nothing"
    );
}

#[test]
fn leverage_rejects_bad_config() {
    assert!(AutoLeverage::new(0, 50_000, 100).is_err());
    assert!(AutoLeverage::new(60_000, 50_000, 100).is_err());
    assert!(AutoLeverage::new(20_000, 50_000, 10_000).is_err());
}

// ---------------- oracle spikes + reduce-only across all engines ----------------

#[test]
fn spike_never_triggers_a_reduce_from_a_trailing_engine() {
    // A spike can ratchet a stop, but must not itself produce a close.
    let mut ts = TrailingStop::new(Side::Long, 100 * P, 500, 0, None)
        .unwrap()
        .with_confirm(3);
    let mut tp = TrailingTakeProfit::new(Side::Long, 100 * P, 200, 100, 0, 10)
        .unwrap()
        .with_confirm(3);
    for p in [100, 1_000, 100, 1_000, 100] {
        let a = ts.on_tick(p * P);
        let b = tp.on_tick(p * P);
        assert!(a
            .map(|x| !matches!(x, Action::ReduceMarket { .. }))
            .unwrap_or(true));
        assert!(b
            .map(|x| !matches!(x, Action::ReduceMarket { .. }))
            .unwrap_or(true));
    }
}

#[test]
fn zero_price_is_ignored_everywhere() {
    let mut ts = TrailingStop::new(Side::Long, 100 * P, 500, 0, None).unwrap();
    let mut tp = TrailingTakeProfit::new(Side::Long, 100 * P, 200, 100, 0, 10).unwrap();
    let mut ice = Iceberg::new(Side::Long, 100 * P, 1000, 100, false, 50).unwrap();
    ice.plan();
    assert!(ts.on_tick(0).is_none());
    assert!(tp.on_tick(0).is_none());
    assert!(ice.on_tick(0).is_empty());
}
