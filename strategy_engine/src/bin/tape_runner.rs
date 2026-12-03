//! Replay a price tape through the engines and emit one JSON line per tick.
//!
//! No dependencies, so this stays inside the tested crate. Input is CSV on
//! stdin, one tick per line:
//!
//!     now_ts,publish_ts,price_usd,conf_bps
//!
//! `publish_ts` is the oracle's own timestamp, so a stale feed is expressible
//! (`now - publish_ts` grows). Rule 10 (`gate`) is applied here, inside the
//! engine, before any strategy sees the price.
//!
//! Config comes from argv:
//!     tape_runner <side> <entry_usd> <trail_bps> <confirm> <max_age_s> <max_conf_bps>
//!
//! Output, one JSON object per line. `trigger` and `crossed` are emitted every
//! tick because the signer needs the engine's own ratchet as its rule-7 floor.
//! Reading a stored floor instead lets a wick walk past the policy check.

use std::io::{self, BufRead};
use strategy_engine::*;

const P: f64 = 1_000_000.0;

fn main() {
    let a: Vec<String> = std::env::args().collect();
    if a.len() != 7 {
        eprintln!(
            "usage: tape_runner <side> <entry_usd> <trail_bps> <confirm> \
                   <max_age_s> <max_conf_bps>"
        );
        std::process::exit(2);
    }
    let side = if a[1] == "short" {
        Side::Short
    } else {
        Side::Long
    };
    let entry_usd: f64 = a[2].parse().expect("entry_usd");
    let trail_bps: u32 = a[3].parse().expect("trail_bps");
    let confirm: u32 = a[4].parse().expect("confirm");
    let max_age: i64 = a[5].parse().expect("max_age_s");
    let max_conf: u32 = a[6].parse().expect("max_conf_bps");

    let entry = (entry_usd * P) as u64;
    let mut ts = match TrailingStop::new(side, entry, trail_bps, 0, None) {
        Ok(t) => t.with_confirm(confirm),
        Err(e) => {
            eprintln!("engine config rejected: {e}");
            std::process::exit(2);
        }
    };
    let side_name = if side == Side::Long { "long" } else { "short" };

    let stdin = io::stdin();
    let mut n: usize = 0;
    for (lineno, line) in stdin.lock().lines().enumerate() {
        let line = match line {
            Ok(l) => l,
            Err(_) => break,
        };
        let line = line.trim().to_string();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let f: Vec<&str> = line.split(',').collect();
        if f.len() != 4 {
            eprintln!("bad tape line {lineno}: {line}");
            continue;
        }
        let i = n;
        n += 1;

        let now: i64 = f[0].trim().parse().expect("now");
        let publish: i64 = f[1].trim().parse().expect("publish_ts");
        let price_usd: f64 = f[2].trim().parse().expect("price_usd");
        let conf: u32 = f[3].trim().parse().expect("conf_bps");

        let tick = Tick {
            price: (price_usd.max(0.0) * P) as u64,
            conf_bps: conf,
            ts: publish,
        };

        // Rule 10 lives here so no strategy can consume an ungated price.
        if let Err(r) = gate(&tick, now, max_age, max_conf) {
            println!(
                "{{\"i\":{i},\"ts\":{now},\"price\":{price_usd},\"gate\":\"{:?}\",\
                 \"trigger\":{},\"crossed\":{},\"actions\":[]}}",
                r,
                ts.trigger,
                ts.crossed(tick.price)
            );
            continue;
        }

        let actions: Vec<String> = ts
            .on_tick(tick.price)
            .into_iter()
            .map(|act| match act {
                Action::UpdateTrigger { trigger } => {
                    format!("{{\"kind\":\"update_trigger\",\"trigger\":{trigger}}}")
                }
                Action::ReduceMarket { size_usd } => {
                    format!("{{\"kind\":\"reduce_market\",\"size_usd\":{size_usd}}}")
                }
                Action::IncreaseMarket { size_usd } => {
                    format!("{{\"kind\":\"increase_market\",\"size_usd\":{size_usd}}}")
                }
                Action::CancelTrigger { id } => {
                    format!("{{\"kind\":\"cancel_trigger\",\"id\":{id}}}")
                }
                // Native intents are not produced by the trailing-stop replay; render
                // them generically so the match stays exhaustive as the enum grows.
                other => format!("{{\"kind\":\"native\",\"detail\":\"{other:?}\"}}"),
            })
            .collect();

        println!(
            "{{\"i\":{i},\"ts\":{now},\"price\":{price_usd},\"gate\":\"ok\",\
             \"side\":\"{side_name}\",\"trigger\":{},\"crossed\":{},\"actions\":[{}]}}",
            ts.trigger,
            ts.crossed(tick.price),
            actions.join(",")
        );
    }
}
