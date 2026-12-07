use strategy_engine::*;
const P: u64 = 1_000_000;

fn path(pts: &[u64]) -> Vec<u64> {
    pts.iter().map(|x| x * P).collect()
}

#[test]
fn gate_rules() {
    let t = Tick {
        price: 100 * P,
        conf_bps: 10,
        ts: 1000,
    };
    assert!(gate(&t, 1010, 30, 50).is_ok());
    assert_eq!(gate(&t, 1100, 30, 50), Err(Reject::Stale));
    assert_eq!(
        gate(&Tick { conf_bps: 250, ..t }, 1010, 30, 50),
        Err(Reject::WideConfidence)
    );
    assert_eq!(gate(&t, 900, 30, 50), Err(Reject::Future));
    assert_eq!(
        gate(&Tick { price: 0, ..t }, 1010, 30, 50),
        Err(Reject::ZeroPrice)
    );
}

#[test]
fn trail_long_ratchets_up_only_and_fires_on_retrace() {
    let mut ts = TrailingStop::new(Side::Long, 100 * P, 500, 0, None).unwrap(); // 5%
    assert_eq!(ts.trigger, 95 * P);
    let mut last = ts.trigger;
    let mut fired = None;
    for (i, p) in path(&[102, 110, 108, 120, 115, 113, 112])
        .into_iter()
        .enumerate()
    {
        if let Some(Action::UpdateTrigger { trigger }) = ts.on_tick(p) {
            assert!(trigger > last);
            last = trigger;
        }
        assert!(ts.trigger >= last);
        if ts.crossed(p) {
            fired = Some(i);
            break;
        }
    }
    assert_eq!(ts.trigger, 114 * P); // 120 * 0.95
    assert_eq!(fired, Some(5)); // 113 <= 114
}

#[test]
fn trail_short_ratchets_down_only() {
    let mut ts = TrailingStop::new(Side::Short, 100 * P, 500, 0, None).unwrap();
    assert_eq!(ts.trigger, 105 * P);
    for p in path(&[98, 90, 95, 99]) {
        let before = ts.trigger;
        ts.on_tick(p);
        assert!(ts.trigger <= before);
    }
    assert_eq!(ts.trigger, 94_500_000); // 90 * 1.05
    assert!(ts.crossed(95 * P));
}

#[test]
fn trail_never_loosens_on_adverse_ticks() {
    let mut ts = TrailingStop::new(Side::Long, 100 * P, 300, 0, None).unwrap();
    ts.on_tick(110 * P);
    let t = ts.trigger;
    for p in path(&[109, 105, 101, 99, 50]) {
        assert!(ts.on_tick(p).is_none());
        assert_eq!(ts.trigger, t);
    }
}

#[test]
fn trail_activation_and_min_step() {
    let mut ts = TrailingStop::new(Side::Long, 100 * P, 500, 0, Some(110 * P)).unwrap();
    assert!(ts.on_tick(105 * P).is_none() && ts.trigger == 95 * P); // not active yet
    assert!(ts.on_tick(112 * P).is_some());
    let mut st = TrailingStop::new(Side::Long, 100 * P, 500, 100, None).unwrap(); // min step 1%
    assert!(st.on_tick(100_100_000).is_none()); // tiny move: no update spam
    assert!(st.on_tick(104 * P).is_some());
}

#[test]
fn trail_bounds_rejected() {
    assert!(TrailingStop::new(Side::Long, 100 * P, 0, 0, None).is_err());
    assert!(TrailingStop::new(Side::Long, 100 * P, 5001, 0, None).is_err());
}

#[test]
fn trail_extreme_values_no_overflow() {
    let mut ts = TrailingStop::new(Side::Long, u64::MAX / 2, 5000, 0, None).unwrap();
    ts.on_tick(u64::MAX);
    assert!(ts.trigger > 0);
}

#[test]
fn twap_sums_exactly_with_remainder() {
    let mut t = Twap::new(1_000_003, 4, 60, 0, false).unwrap();
    let mut sum = 0u64;
    let mut n = 0;
    for now in (0..=300).step_by(30) {
        for a in t.on_time(now) {
            if let Action::ReduceMarket { size_usd } = a {
                sum += size_usd;
                n += 1;
            }
        }
    }
    assert_eq!(sum, 1_000_003);
    assert_eq!(n, 4);
    assert!(t.finished());
    assert!(t.on_time(10_000).is_empty()); // never over-executes
}

#[test]
fn twap_catches_up_after_downtime_and_entry_flag() {
    let mut t = Twap::new(900, 3, 10, 0, true).unwrap();
    let a = t.on_time(25); // missed two intervals: fires 3 (t=0,10,20)
    assert_eq!(a.len(), 3);
    assert!(a.iter().all(|x| matches!(x, Action::IncreaseMarket { .. })));
    assert!(Twap::new(1, 5, 10, 0, false).is_err());
}

#[test]
fn ladder_each_level_once_never_exceeds_position() {
    let mut l = Ladder::new(
        Side::Long,
        1000,
        &[(110 * P, 3000), (120 * P, 3000), (130 * P, 4000)],
    )
    .unwrap();
    assert!(l.on_tick(105 * P).is_empty());
    assert_eq!(
        l.on_tick(111 * P),
        vec![Action::ReduceMarket { size_usd: 300 }]
    );
    assert!(l.on_tick(111 * P).is_empty()); // no double fire
    let gap = l.on_tick(135 * P); // gap through two levels
    assert_eq!(gap.len(), 2);
    assert_eq!(l.closed, 1000);
    assert!(Ladder::new(Side::Long, 1000, &[(1, 6000), (2, 6000)]).is_err());
}

#[test]
fn ladder_short() {
    let mut l = Ladder::new(Side::Short, 1000, &[(90 * P, 5000)]).unwrap();
    assert!(l.on_tick(95 * P).is_empty());
    assert_eq!(l.on_tick(89 * P).len(), 1);
}

#[test]
fn bracket_tp_cancels_sl() {
    let mut b = Bracket::new(Side::Long, 100 * P, 1000, 500, 500).unwrap();
    b.on_tick(105 * P);
    let a = b.on_tick(111 * P);
    assert_eq!(
        a,
        vec![
            Action::ReduceMarket { size_usd: 500 },
            Action::CancelTrigger { id: 1 }
        ]
    );
    assert!(b.on_tick(50 * P).is_empty()); // OCO: nothing after resolution
}

#[test]
fn bracket_trailing_sl_fires_and_cancels_tp() {
    let mut b = Bracket::new(Side::Long, 100 * P, 5000, 500, 500).unwrap();
    b.on_tick(108 * P);
    let a = b.on_tick(100 * P); // trigger now 102.6
    assert_eq!(
        a,
        vec![
            Action::ReduceMarket { size_usd: 500 },
            Action::CancelTrigger { id: 0 }
        ]
    );
    assert_eq!(b.state, BracketState::SlHit);
}

#[test]
fn no_engine_but_twap_entry_emits_increase() {
    // reduce-only guarantee: trail/ladder/bracket must never emit IncreaseMarket on any path
    let prices = path(&[100, 130, 70, 200, 1, 150]);
    let mut ts = TrailingStop::new(Side::Long, 100 * P, 500, 0, None).unwrap();
    let mut l = Ladder::new(Side::Long, 1000, &[(110 * P, 5000)]).unwrap();
    let mut b = Bracket::new(Side::Long, 100 * P, 2000, 500, 500).unwrap();
    for p in prices {
        let all: Vec<Action> = ts
            .on_tick(p)
            .into_iter()
            .chain(l.on_tick(p))
            .chain(b.on_tick(p))
            .collect();
        assert!(all
            .iter()
            .all(|a| !matches!(a, Action::IncreaseMarket { .. })));
    }
}
