use strategy_engine::*;
struct Lcg(u64);
impl Lcg {
    fn next(&mut self) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        self.0 >> 33
    }
}

#[test]
fn fuzz_invariants() {
    let mut r = Lcg(42);
    for _ in 0..2000 {
        let side = if r.next() % 2 == 0 {
            Side::Long
        } else {
            Side::Short
        };
        let entry = 1_000_000 + r.next() % 500_000_000;
        let trail = 1 + (r.next() % 5000) as u32;
        let mut ts = TrailingStop::new(side, entry, trail, (r.next() % 50) as u32, None).unwrap();
        let mut lad = Ladder::new(
            side,
            1_000_000,
            &[(entry + entry / 10, 3000), (entry + entry / 5, 3000)],
        )
        .unwrap();
        let mut prev = ts.trigger;
        let mut p = entry;
        for _ in 0..200 {
            let step = (r.next() % (entry / 5)) as i64 - (entry / 10) as i64;
            p = (p as i64 + step).max(1) as u64;
            ts.on_tick(p);
            lad.on_tick(p);
            match side {
                Side::Long => assert!(ts.trigger >= prev),
                Side::Short => assert!(ts.trigger <= prev),
            }
            prev = ts.trigger;
            assert!(lad.closed <= 1_000_000);
        }
    }
    for _ in 0..2000 {
        let slices = 1 + (r.next() % 50) as u32;
        let total = slices as u64 + r.next() % 10_000_000;
        let mut t = Twap::new(total, slices, 1 + (r.next() % 100) as i64, 0, false).unwrap();
        let mut sum = 0u64;
        for now in (0..10_000).step_by(7) {
            for a in t.on_time(now) {
                if let Action::ReduceMarket { size_usd } = a {
                    sum += size_usd;
                }
            }
        }
        assert_eq!(sum, total);
    }
}
