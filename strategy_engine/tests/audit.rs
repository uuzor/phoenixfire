//! Audit regressions for the strategy engines.
//!
//! Each test pins a defect that the shipped suite does not exercise. The comment
//! records what the code did before the fix, so the test is evidence of a real
//! bug rather than a restatement of current behaviour.
//!
//! Run: cargo test -p strategy_engine --test audit

use strategy_engine::*;

const P: u64 = 1_000_000;

#[test]
fn a01_bracket_rejects_out_of_range_tp() {
    // BEFORE: Bracket::new(Short, _, 20_000, _, _) panicked with
    //         "attempt to subtract with overflow" at lib.rs:143, because
    //         tp_bps was never validated and BPS - tp_bps underflowed.
    assert!(Bracket::new(Side::Short, 100 * P, 20_000, 500, 500).is_err());
    assert!(Bracket::new(Side::Long, 100 * P, 20_000, 500, 500).is_err());
    assert!(Bracket::new(Side::Long, 100 * P, 0, 500, 500).is_err());
    assert!(Bracket::new(Side::Long, 100 * P, 1000, 500, 0).is_err());
    assert!(Bracket::new(Side::Long, 100 * P, 1000, 500, 500).is_ok());
}

#[test]
fn a02_short_trigger_never_falls_below_entry_at_extremes() {
    // BEFORE: TrailingStop::new(Short, u64::MAX, 5000) gave
    //         trigger = 9_223_372_036_854_775_806, i.e. half the entry, because
    //         mul_bps cast an out-of-range u128 with `as u64` and wrapped.
    //         A short's stop must sit ABOVE entry; at half of it, `crossed` is
    //         true on every tick, so it fires immediately.
    let ts = TrailingStop::new(Side::Short, u64::MAX, 5000, 0, None).unwrap();
    assert_eq!(ts.trigger, u64::MAX, "saturating multiply must not wrap");

    // and the normal case is unchanged
    let ok = TrailingStop::new(Side::Short, 100 * P, 500, 0, None).unwrap();
    assert_eq!(ok.trigger, 105 * P);
}

#[test]
fn a03_single_wick_does_not_destroy_a_short_stop() {
    // BEFORE (confirm = 1, still the default): a one-tick spike to 20 ratcheted
    // the trigger to 21, and the next tick at 100 crossed it (100 >= 21). A 5%
    // trailing stop became an instant exit on recovery. A wick that is fresh and
    // confident passes `gate`, so gate alone does not help.
    let mut naive = TrailingStop::new(Side::Short, 100 * P, 500, 0, None).unwrap();
    for p in [100, 100, 20, 100, 95] {
        naive.on_tick(p * P);
    }
    assert_eq!(naive.trigger, 21 * P, "documenting the vulnerable default");
    assert!(naive.crossed(95 * P), "a wick is enough to fire the stop");

    let mut guarded = TrailingStop::new(Side::Short, 100 * P, 500, 0, None)
        .unwrap()
        .with_confirm(3);
    for p in [100, 100, 20, 100, 95] {
        guarded.on_tick(p * P);
    }
    assert_eq!(guarded.trigger, 105 * P, "the wick must not move the stop");
    assert!(!guarded.crossed(95 * P));
}

#[test]
fn a04_single_wick_does_not_destroy_a_long_stop() {
    let mut naive = TrailingStop::new(Side::Long, 100 * P, 500, 0, None).unwrap();
    for p in [100, 100, 200, 100, 95] {
        naive.on_tick(p * P);
    }
    assert_eq!(naive.trigger, 190 * P);
    assert!(naive.crossed(100 * P));

    let mut guarded = TrailingStop::new(Side::Long, 100 * P, 500, 0, None)
        .unwrap()
        .with_confirm(3);
    for p in [100, 100, 200, 100, 95] {
        guarded.on_tick(p * P);
    }
    assert_eq!(
        guarded.trigger,
        95 * P,
        "the wick must not ratchet the stop to 190"
    );
    assert!(guarded.trigger < 190 * P, "ratcheting to 190 is the defect");
}

#[test]
fn a05_entry_twap_catch_up_is_bounded() {
    // BEFORE: a stalled entry fired every missed slice in one call, which is the
    // opposite of what a TWAP is for and would blow a per-transaction budget.
    let mut greedy = Twap::new(900, 3, 10, 0, true).unwrap();
    assert_eq!(greedy.on_time(25).len(), 3, "documenting the default");

    let mut bounded = Twap::new(900, 3, 10, 0, true).unwrap();
    bounded.max_catchup = 1;
    let mut total = 0u64;
    let mut calls = 0;
    for now in 25..40 {
        let acts = bounded.on_time(now);
        assert!(acts.len() <= 1, "at most one slice per call");
        for a in acts {
            calls += 1;
            if let Action::IncreaseMarket { size_usd } = a {
                total += size_usd;
            }
        }
    }
    assert_eq!(total, 900, "still executes the full size, just paced");
    assert_eq!(calls, 3);
}

#[test]
fn a06_zero_price_moves_nothing() {
    // BEFORE: on_tick(0) on a short set extreme = 0, cand = 0, and the trigger
    // collapsed to 0. crossed() is then true forever. Engines apply no gate
    // internally, so a caller that forgets `gate` is fully exposed.
    let mut ts = TrailingStop::new(Side::Short, 100 * P, 500, 0, None).unwrap();
    assert_eq!(ts.on_tick(0), None);
    assert_eq!(ts.trigger, 105 * P);

    let mut lad = Ladder::new(Side::Short, 1000, &[(90 * P, 5000)]).unwrap();
    assert!(lad.on_tick(0).is_empty());
    assert_eq!(lad.closed, 0);

    let mut br = Bracket::new(Side::Long, 100 * P, 1000, 500, 500).unwrap();
    assert!(br.on_tick(0).is_empty());
    assert_eq!(br.state, BracketState::Open);
}

#[test]
fn a07_ladder_gap_fills_each_level_once() {
    let mut l = Ladder::new(Side::Long, 1000, &[(110 * P, 5000), (120 * P, 5000)]).unwrap();
    let a = l.on_tick(200 * P);
    assert_eq!(a.len(), 2, "a gap through both levels fires both");
    assert_eq!(l.closed, 1000);
    assert!(l.on_tick(300 * P).is_empty(), "never re-fires");
    assert_eq!(l.closed, 1000, "never over-closes");
}

#[test]
fn a08_bracket_resolves_exactly_once() {
    let mut b = Bracket::new(Side::Long, 100 * P, 1000, 500, 500).unwrap();
    let tp = b.on_tick(111 * P);
    assert_eq!(tp.len(), 2);
    assert_eq!(b.state, BracketState::TpHit);
    assert!(
        b.on_tick(50 * P).is_empty(),
        "OCO: the SL cannot fire after the TP"
    );
}

#[test]
fn a09_min_step_above_100pct_is_rejected() {
    // BEFORE: accepted, then silently never updated the stop.
    assert!(TrailingStop::new(Side::Long, 100 * P, 500, 20_000, None).is_err());
    assert!(TrailingStop::new(Side::Long, 100 * P, 500, 10_000, None).is_ok());
}

#[test]
fn a10_twap_params_validated() {
    assert!(Twap::new(1, 5, 10, 0, false).is_err(), "total < slices");
    assert!(Twap::new(100, 0, 10, 0, false).is_err(), "zero slices");
    assert!(Twap::new(100, 2, 0, 0, false).is_err(), "zero interval");
    assert!(Twap::new(100, 2, 10, 0, false).is_ok());
}

#[test]
fn a11_reduce_only_engines_never_emit_increase() {
    // The contract that lets these run under a reduce-only policy: only an
    // explicit entry TWAP may ever ask for open authority.
    let mut ts = TrailingStop::new(Side::Long, 100 * P, 500, 0, None).unwrap();
    let mut lad = Ladder::new(Side::Long, 1000, &[(110 * P, 3000), (130 * P, 3000)]).unwrap();
    let mut br = Bracket::new(Side::Long, 100 * P, 2000, 500, 500).unwrap();
    let mut twap_exit = Twap::new(900, 3, 10, 0, false).unwrap();
    for p in [100, 50, 200, 5, 150, 300, 10] {
        let acts: Vec<Action> = ts
            .on_tick(p * P)
            .into_iter()
            .chain(lad.on_tick(p * P))
            .chain(br.on_tick(p * P))
            .chain(twap_exit.on_time(p as i64))
            .collect();
        assert!(
            acts.iter()
                .all(|a| !matches!(a, Action::IncreaseMarket { .. })),
            "increase emitted by a reduce-only engine at price {p}: {acts:?}"
        );
    }
}
