//! Replay a price tape through the trailing take-profit engine.
//!
//! Config: tp_runner <side> <entry_usd> <activation_bps> <trail_bps> <lock_bps> <confirm> <max_age_s> <max_conf_bps>
//! Input: CSV `now_ts,publish_ts,price_usd,conf_bps`, one tick per line.
//! Output: one JSON object per tick, with the live trigger and any action.

use std::io::{self, BufRead};
use strategy_engine::*;

const P: f64 = 1_000_000.0;

fn main() {
    let a: Vec<String> = std::env::args().collect();
    if a.len() != 9 {
        eprintln!("usage: tp_runner <side> <entry> <activation_bps> <trail_bps> <lock_bps> <confirm> <max_age> <max_conf>");
        std::process::exit(2);
    }
    let side = if a[1] == "short" {
        Side::Short
    } else {
        Side::Long
    };
    let entry = (a[2].parse::<f64>().expect("entry") * P) as u64;
    let act: u32 = a[3].parse().expect("activation_bps");
    let trail: u32 = a[4].parse().expect("trail_bps");
    let lock: u32 = a[5].parse().expect("lock_bps");
    let confirm: u32 = a[6].parse().expect("confirm");
    let max_age: i64 = a[7].parse().expect("max_age");
    let max_conf: u32 = a[8].parse().expect("max_conf");

    let mut tp = match TrailingTakeProfit::new(side, entry, act, trail, lock, 1) {
        Ok(t) => t.with_confirm(confirm),
        Err(e) => {
            eprintln!("engine config rejected: {e}");
            std::process::exit(2);
        }
    };
    let side_name = if side == Side::Long { "long" } else { "short" };

    let stdin = io::stdin();
    for (i, line) in stdin.lock().lines().enumerate() {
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
            eprintln!("bad tape line {i}: {line}");
            continue;
        }

        let now: i64 = f[0].trim().parse().expect("now");
        let publish: i64 = f[1].trim().parse().expect("publish_ts");
        let price_usd: f64 = f[2].trim().parse().expect("price_usd");
        let conf: u32 = f[3].trim().parse().expect("conf_bps");

        let tick = Tick {
            price: (price_usd.max(0.0) * P) as u64,
            conf_bps: conf,
            ts: publish,
        };

        if let Err(r) = gate(&tick, now, max_age, max_conf) {
            println!("{{\"i\":{i},\"ts\":{now},\"price\":{price_usd},\"gate\":\"{:?}\",\"trigger\":{},\"crossed\":{},\"actions\":[]}}",
                r, tp.trigger, tp.crossed(tick.price));
            continue;
        }

        let actions: Vec<String> = tp
            .on_tick(tick.price)
            .into_iter()
            .map(|act| match act {
                Action::UpdateTakeProfit { trigger } => {
                    format!("{{\"kind\":\"update_take_profit\",\"trigger\":{trigger}}}")
                }
                other => format!("{{\"kind\":\"native\",\"detail\":\"{other:?}\"}}"),
            })
            .collect();

        println!("{{\"i\":{i},\"ts\":{now},\"price\":{price_usd},\"gate\":\"ok\",\"side\":\"{side_name}\",\"trigger\":{},\"crossed\":{},\"actions\":[{}]}}",
            tp.trigger, tp.crossed(tick.price), actions.join(","));
    }
}
