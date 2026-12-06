//! Emit real Phoenix instruction bytes as JSON.
//!
//! Instruction construction is delegated to the official `phoenix-rise-ix`
//! encoders, so the bytes are exactly what the Rise SDK would produce. The
//! Python harness signs and submits them, which keeps this crate free of any
//! RPC client and its dependency graph.

use base64::Engine as _;
use phoenix_rise_ix::prelude::*;
use serde::Serialize;
use solana_pubkey::Pubkey;
use strategy_engine::{Action, Side as EngineSide};

#[derive(Serialize)]
struct AccountOut {
    pubkey: String,
    is_signer: bool,
    is_writable: bool,
}

#[derive(Serialize)]
struct IxOut {
    program_id: String,
    accounts: Vec<AccountOut>,
    data: String,
}

fn emit(ix: Instruction) -> IxOut {
    IxOut {
        program_id: ix.program_id.to_string(),
        accounts: ix
            .accounts
            .iter()
            .map(|a| AccountOut {
                pubkey: a.pubkey.to_string(),
                is_signer: a.is_signer,
                is_writable: a.is_writable,
            })
            .collect(),
        data: base64::engine::general_purpose::STANDARD.encode(&ix.data),
    }
}

fn pk(s: &str) -> Pubkey {
    s.parse()
        .unwrap_or_else(|e| panic!("bad pubkey {s:?}: {e:?}"))
}

fn pk_vec(v: &serde_json::Value, key: &str) -> Vec<Pubkey> {
    v[key]
        .as_array()
        .unwrap_or_else(|| panic!("missing {key}"))
        .iter()
        .map(|x| pk(x.as_str().unwrap()))
        .collect()
}

fn opt_pk(v: &serde_json::Value, key: &str) -> Option<Pubkey> {
    v.get(key).and_then(|x| x.as_str()).map(pk)
}

fn account_metas(v: &serde_json::Value, key: &str) -> Vec<AccountMeta> {
    v[key]
        .as_array()
        .unwrap_or_else(|| panic!("missing {key}"))
        .iter()
        .map(|a| AccountMeta {
            pubkey: pk(a["pubkey"].as_str().unwrap()),
            is_signer: a["is_signer"].as_bool().unwrap_or(false),
            is_writable: a["is_writable"].as_bool().unwrap_or(false),
        })
        .collect()
}

fn side_of(s: &str) -> Side {
    match s {
        "bid" => Side::Bid,
        _ => Side::Ask,
    }
}

fn order_flags_of(o: &serde_json::Value) -> OrderFlags {
    if o.get("reduce_only")
        .and_then(|x| x.as_bool())
        .unwrap_or(false)
    {
        OrderFlags::ReduceOnly
    } else {
        OrderFlags::None
    }
}

/// Decode a `TriggerOrderParams` object:
/// `{direction, side, order_kind, trigger_price, execution_price}`.
fn trigger_params(o: &serde_json::Value) -> Result<TriggerOrderParams, String> {
    let direction = match o["direction"].as_str().unwrap_or("greater") {
        "less" => Direction::LessThan,
        _ => Direction::GreaterThan,
    };
    let side = side_of(o["side"].as_str().unwrap_or("ask"));
    let kind = match o["order_kind"].as_str().unwrap_or("market") {
        "limit" => StopLossOrderKind::Limit,
        _ => StopLossOrderKind::IOC,
    };
    Ok(TriggerOrderParams::new(
        direction,
        side,
        kind,
        o["trigger_price"].as_u64().ok_or("trigger_price")?,
        o["execution_price"].as_u64().unwrap_or(0),
    ))
}

fn instruction_from_json(o: &serde_json::Value) -> Result<Instruction, String> {
    Ok(Instruction {
        program_id: pk(o["program_id"].as_str().ok_or("inner program_id")?),
        accounts: account_metas(o, "accounts"),
        data: base64::engine::general_purpose::STANDARD
            .decode(o["data"].as_str().ok_or("inner data")?)
            .map_err(|e| format!("{e}"))?,
    })
}

fn condensed_order(o: &serde_json::Value) -> Result<CondensedOrder, String> {
    Ok(CondensedOrder {
        price_in_ticks: o["price_in_ticks"].as_u64().ok_or("price_in_ticks")?,
        size_in_base_lots: o["size_in_base_lots"].as_u64().ok_or("size_in_base_lots")?,
        last_valid_slot: o["last_valid_slot"].as_u64(),
    })
}

fn engine_side_of(s: &str) -> EngineSide {
    match s {
        "short" => EngineSide::Short,
        _ => EngineSide::Long,
    }
}

fn execution_class_of(s: &str) -> phoenix_adapter::ExecutionClass {
    match s {
        "hybrid" => phoenix_adapter::ExecutionClass::Hybrid,
        "client" => phoenix_adapter::ExecutionClass::Client,
        _ => phoenix_adapter::ExecutionClass::Venue,
    }
}

fn action_from_json(o: &serde_json::Value) -> Result<Action, String> {
    match o["kind"].as_str().ok_or("action kind")? {
        "update_trigger" => Ok(Action::UpdateTrigger {
            trigger: o["trigger"].as_u64().ok_or("trigger")?,
        }),
        "reduce_market" => Ok(Action::ReduceMarket {
            size_usd: o["size_usd"].as_u64().ok_or("size_usd")?,
        }),
        "increase_market" => Ok(Action::IncreaseMarket {
            size_usd: o["size_usd"].as_u64().ok_or("size_usd")?,
        }),
        "cancel_trigger" => Ok(Action::CancelTrigger {
            id: o["id"].as_u64().ok_or("id")? as u8,
        }),
        "place_stop" => Ok(Action::PlaceStop {
            trigger: o["trigger"].as_u64().ok_or("trigger")?,
            limit: o.get("limit").and_then(|x| x.as_u64()),
            size_usd: o["size_usd"].as_u64().ok_or("size_usd")?,
        }),
        "place_take_profit" => Ok(Action::PlaceTakeProfit {
            trigger: o["trigger"].as_u64().ok_or("trigger")?,
            size_usd: o["size_usd"].as_u64().ok_or("size_usd")?,
        }),
        "update_take_profit" => Ok(Action::UpdateTakeProfit {
            trigger: o["trigger"].as_u64().ok_or("trigger")?,
        }),
        "place_limit" => Ok(Action::PlaceLimit {
            price: o["price"].as_u64().ok_or("price")?,
            size_usd: o["size_usd"].as_u64().ok_or("size_usd")?,
            post_only: o.get("post_only").and_then(|x| x.as_bool()).unwrap_or(false),
            reduce_only: o.get("reduce_only").and_then(|x| x.as_bool()).unwrap_or(false),
        }),
        "cancel_order" => Ok(Action::CancelOrder {
            id: o["id"].as_u64().ok_or("id")?,
        }),
        "cancel_all" => Ok(Action::CancelAll),
        "place_twap" => Ok(Action::PlaceTwap {
            total_usd: o["total_usd"].as_u64().ok_or("total_usd")?,
            slices: o["slices"].as_u64().ok_or("slices")? as u32,
            interval: o["interval"].as_i64().ok_or("interval")?,
            reduce_only: o.get("reduce_only").and_then(|x| x.as_bool()).unwrap_or(false),
        }),
        "crank" => Ok(Action::CrankConditionalOrders),
        "withdraw_target" => Ok(Action::WithdrawToTargetLeverage {
            target_bps: o["target_bps"].as_u64().ok_or("target_bps")? as u32,
        }),
        other => Err(format!("unknown action {other}")),
    }
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() < 3 {
        eprintln!("usage: phoenix_ix_builder <command> <json>");
        std::process::exit(2);
    }
    let payload = if args[2] == "-" {
        let mut buf = String::new();
        std::io::Read::read_to_string(&mut std::io::stdin(), &mut buf).expect("stdin");
        buf
    } else {
        args[2].clone()
    };
    let v: serde_json::Value = serde_json::from_str(&payload).expect("json");
    let s = |k: &str| v[k].as_str().unwrap_or_else(|| panic!("missing {k}"));
    let u = |k: &str| v[k].as_u64().unwrap_or_else(|| panic!("missing {k}"));

    let result: Result<Vec<IxOut>, String> = (|| {
        match args[1].as_str() {
            "register_trader" => {
                let pda_index = v["pda_index"].as_u64().unwrap_or(0) as u8;
                let sub = v["subaccount_index"].as_u64().unwrap_or(0) as u8;
                let trader = pk(s("trader"));
                let (trader_account, _bump) = Pubkey::find_program_address(
                    &[b"trader", trader.as_ref(), &[pda_index, sub]],
                    &PHOENIX_PROGRAM_ID,
                );
                let params = RegisterTraderParams::builder()
                    .payer(pk(s("payer")))
                    .trader(trader)
                    .trader_account(trader_account)
                    .max_positions(u("max_positions"))
                    .trader_pda_index(pda_index)
                    .subaccount_index(sub)
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_register_trader_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "place_stop_loss" => {
                let trader_account = pk(s("trader_account"));
                let asset_id = u("asset_id");
                let stop_loss_account =
                    get_stop_loss_address(&trader_account, asset_id).map_err(|e| format!("{e}"))?;
                let side = match s("side") {
                    "bid" => Side::Bid,
                    _ => Side::Ask,
                };
                let direction = match s("direction") {
                    "less" => Direction::LessThan,
                    _ => Direction::GreaterThan,
                };
                let kind = match v["order_kind"].as_str().unwrap_or("market") {
                    "limit" => StopLossOrderKind::Limit,
                    _ => StopLossOrderKind::IOC,
                };
                let gti: Vec<Pubkey> = v["global_trader_index"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let atb: Vec<Pubkey> = v["active_trader_buffer"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let params = PlaceStopLossParams::builder()
                    .funder(pk(s("funder")))
                    .trader_account(trader_account)
                    .position_authority(pk(s("position_authority")))
                    .perp_asset_map(pk(s("perp_asset_map")))
                    .orderbook(pk(s("orderbook")))
                    .spline_collection(pk(s("spline_collection")))
                    .global_trader_index(gti)
                    .active_trader_buffer(atb)
                    .stop_loss_account(stop_loss_account)
                    .asset_id(asset_id)
                    .trigger_price(u("trigger_price"))
                    .execution_price(v["execution_price"].as_u64().unwrap_or(0))
                    .trade_side(side)
                    .execution_direction(direction)
                    .order_kind(kind)
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_place_stop_loss_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "cancel_stop_loss" => {
                let direction = match s("direction") {
                    "less" => Direction::LessThan,
                    _ => Direction::GreaterThan,
                };
                let params = CancelStopLossParams::builder()
                    .funder(pk(s("funder")))
                    .trader_account(pk(s("trader_account")))
                    .position_authority(pk(s("position_authority")))
                    .asset_id(u("asset_id"))
                    .execution_direction(direction)
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_cancel_stop_loss_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "raw" => {
                // Raw instruction from a discriminator name + u64 payload, used for
                // ExecuteConditionalOrders which has no published SDK builder.
                let disc: [u8; 8] = if let Some(h) = v["disc_hex"].as_str() {
                    let mut d = [0u8; 8];
                    for i in 0..8 {
                        d[i] = u8::from_str_radix(&h[2 * i..2 * i + 2], 16).expect("hex");
                    }
                    d
                } else {
                    match s("disc") {
                        "execute_conditional_orders" => {
                            [0x65, 0xd6, 0x6e, 0x00, 0xbe, 0xe2, 0xb1, 0xec]
                        }
                        "ping_conditional_orders" => {
                            [0x87, 0xaa, 0xa6, 0x22, 0xd0, 0xe6, 0x5b, 0x40]
                        }
                        other => panic!("unknown disc {other}"),
                    }
                };
                let mut data = disc.to_vec();
                if let Some(m) = v["match_limit"].as_u64() {
                    data.extend_from_slice(&m.to_le_bytes());
                }
                let accounts: Vec<AccountMeta> = v["accounts"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|a| AccountMeta {
                        pubkey: pk(a["pubkey"].as_str().unwrap()),
                        is_signer: a["is_signer"].as_bool().unwrap_or(false),
                        is_writable: a["is_writable"].as_bool().unwrap_or(false),
                    })
                    .collect();
                Ok(vec![emit(Instruction {
                    program_id: *PHOENIX_PROGRAM_ID,
                    accounts,
                    data,
                })])
            }
            "place_market_order_open" => {
                let gti: Vec<Pubkey> = v["global_trader_index"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let atb: Vec<Pubkey> = v["active_trader_buffer"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let side = match s("side") {
                    "bid" => Side::Bid,
                    _ => Side::Ask,
                };
                let params = MarketOrderParams::builder()
                    .trader(pk(s("trader")))
                    .trader_account(pk(s("trader_account")))
                    .perp_asset_map(pk(s("perp_asset_map")))
                    .orderbook(pk(s("orderbook")))
                    .spline_collection(pk(s("spline_collection")))
                    .global_trader_index(gti)
                    .active_trader_buffer(atb)
                    .side(side)
                    .num_base_lots(u("num_base_lots"))
                    .order_flags(OrderFlags::None)
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_place_market_order_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "place_market_order" => {
                let gti: Vec<Pubkey> = v["global_trader_index"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let atb: Vec<Pubkey> = v["active_trader_buffer"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let side = match s("side") {
                    "bid" => Side::Bid,
                    _ => Side::Ask,
                };
                // Reduce-only is not negotiable: the builder always sets it, so an
                // agent cannot talk its way into an exposure-increasing order.
                let flags = OrderFlags::ReduceOnly;
                let mut mb = MarketOrderParams::builder()
                    .trader(pk(s("trader")))
                    .trader_account(pk(s("trader_account")))
                    .perp_asset_map(pk(s("perp_asset_map")))
                    .orderbook(pk(s("orderbook")))
                    .spline_collection(pk(s("spline_collection")))
                    .global_trader_index(gti)
                    .active_trader_buffer(atb)
                    .side(side)
                    .num_base_lots(u("num_base_lots"))
                    .order_flags(flags);
                if let Some(px) = v.get("price_in_ticks").and_then(|x| x.as_u64()) {
                    mb = mb.price_in_ticks(px);
                }
                if v.get("cancel_existing")
                    .and_then(|x| x.as_bool())
                    .unwrap_or(false)
                {
                    mb = mb.cancel_existing(true);
                }
                let params = mb.build().map_err(|e| format!("{e}"))?;
                create_place_market_order_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "place_market_order_delegated" => {
                let gti: Vec<Pubkey> = v["global_trader_index"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let atb: Vec<Pubkey> = v["active_trader_buffer"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let side = match s("side") {
                    "bid" => Side::Bid,
                    _ => Side::Ask,
                };
                let mut mb = MarketOrderParams::builder()
                    .trader(pk(s("trader")))
                    .trader_account(pk(s("trader_account")))
                    .perp_asset_map(pk(s("perp_asset_map")))
                    .orderbook(pk(s("orderbook")))
                    .spline_collection(pk(s("spline_collection")))
                    .global_trader_index(gti)
                    .active_trader_buffer(atb)
                    .side(side)
                    .num_base_lots(u("num_base_lots"))
                    .order_flags(OrderFlags::ReduceOnly);
                if let Some(px) = v.get("price_in_ticks").and_then(|x| x.as_u64()) {
                    mb = mb.price_in_ticks(px);
                }
                if v.get("cancel_existing")
                    .and_then(|x| x.as_bool())
                    .unwrap_or(false)
                {
                    mb = mb.cancel_existing(true);
                }
                let mop = mb.build().map_err(|e| format!("{e}"))?;
                let params = MarketOrderDelegatedParams::builder()
                    .market_order(mop)
                    .trader_wallet(pk(s("trader_wallet")))
                    .permission_account(pk(s("permission_account")))
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_place_market_order_delegated_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            // FORK-ONLY PROBE. Same as the delegated market order but with
            // OrderFlags::None, used only to test whether the position-authority
            // bit lets a session key increase exposure. Never wire this into the
            // product path.
            "probe_market_order_delegated_open" => {
                let gti: Vec<Pubkey> = v["global_trader_index"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let atb: Vec<Pubkey> = v["active_trader_buffer"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let side = match s("side") {
                    "bid" => Side::Bid,
                    _ => Side::Ask,
                };
                let mut mb = MarketOrderParams::builder()
                    .trader(pk(s("trader")))
                    .trader_account(pk(s("trader_account")))
                    .perp_asset_map(pk(s("perp_asset_map")))
                    .orderbook(pk(s("orderbook")))
                    .spline_collection(pk(s("spline_collection")))
                    .global_trader_index(gti)
                    .active_trader_buffer(atb)
                    .side(side)
                    .num_base_lots(u("num_base_lots"))
                    .order_flags(OrderFlags::None);
                if let Some(px) = v.get("price_in_ticks").and_then(|x| x.as_u64()) {
                    mb = mb.price_in_ticks(px);
                }
                if v.get("cancel_existing")
                    .and_then(|x| x.as_bool())
                    .unwrap_or(false)
                {
                    mb = mb.cancel_existing(true);
                }
                let mop = mb.build().map_err(|e| format!("{e}"))?;
                let params = MarketOrderDelegatedParams::builder()
                    .market_order(mop)
                    .trader_wallet(pk(s("trader_wallet")))
                    .permission_account(pk(s("permission_account")))
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_place_market_order_delegated_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "cancel_all_orders" => {
                let gti: Vec<Pubkey> = v["global_trader_index"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let atb: Vec<Pubkey> = v["active_trader_buffer"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let params = CancelAllParams::builder()
                    .trader(pk(s("trader")))
                    .trader_account(pk(s("trader_account")))
                    .perp_asset_map(pk(s("perp_asset_map")))
                    .orderbook(pk(s("orderbook")))
                    .spline_collection(pk(s("spline_collection")))
                    .global_trader_index(gti)
                    .active_trader_buffer(atb)
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_cancel_all_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "cancel_orders_by_id" => {
                let order_ids: Vec<CancelId> = v["order_ids"]
                    .as_array()
                    .unwrap_or_else(|| panic!("missing order_ids"))
                    .iter()
                    .map(|o| {
                        CancelId::new(
                            o["price_in_ticks"].as_u64().expect("price_in_ticks"),
                            o["order_sequence_number"]
                                .as_u64()
                                .expect("order_sequence_number"),
                        )
                    })
                    .collect();
                let params = CancelOrdersByIdParams::builder()
                    .trader(pk(s("trader")))
                    .trader_account(pk(s("trader_account")))
                    .perp_asset_map(pk(s("perp_asset_map")))
                    .orderbook(pk(s("orderbook")))
                    .spline_collection(pk(s("spline_collection")))
                    .global_trader_index(pk_vec(&v, "global_trader_index"))
                    .active_trader_buffer(pk_vec(&v, "active_trader_buffer"))
                    .order_ids(order_ids)
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_cancel_orders_by_id_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "place_limit_order_with_conditionals" => {
                let side = side_of(s("side"));
                let flags = order_flags_of(&v);
                let price = u("price_in_ticks");
                let lots = u("num_base_lots");
                let client_order_id = v["client_order_id"].as_u64().unwrap_or(0) as u128;
                let cancel_existing = v
                    .get("cancel_existing")
                    .and_then(|x| x.as_bool())
                    .unwrap_or(false);
                let packet = if v["post_only"].as_bool().unwrap_or(false) {
                    OrderPacket::post_only(
                        side,
                        price,
                        lots,
                        client_order_id.to_le_bytes(),
                        v["slide"].as_bool().unwrap_or(false),
                        None,
                        flags,
                        cancel_existing,
                    )
                } else {
                    OrderPacket::limit(
                        side,
                        price,
                        lots,
                        SelfTradeBehavior::Abort,
                        None,
                        client_order_id.to_le_bytes(),
                        None,
                        flags,
                        cancel_existing,
                    )
                };
                let mut b = PlaceLimitOrderWithConditionalsParams::builder()
                    .trader_wallet(pk(s("trader_wallet")))
                    .trader_account(pk(s("trader_account")))
                    .perp_asset_map(pk(s("perp_asset_map")))
                    .orderbook(pk(s("orderbook")))
                    .spline_collection(pk(s("spline_collection")))
                    .global_trader_index(pk_vec(&v, "global_trader_index"))
                    .active_trader_buffer(pk_vec(&v, "active_trader_buffer"))
                    .payer(pk(s("payer")))
                    .order_packet(packet)
                    .slot(v["slot"].as_u64().unwrap_or(0));
                if let Some(cond) = opt_pk(&v, "trader_conditional_orders") {
                    b = b.trader_conditional_orders(cond);
                }
                if let Some(o) = v.get("greater_trigger_order").filter(|x| !x.is_null()) {
                    b = b.greater_trigger_order(trigger_params(o)?);
                }
                if let Some(o) = v.get("less_trigger_order").filter(|x| !x.is_null()) {
                    b = b.less_trigger_order(trigger_params(o)?);
                }
                let params = b.build().map_err(|e| format!("{e}"))?;
                create_place_limit_order_with_conditionals_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "place_attached_conditional_order" => {
                let mut b = PlaceAttachedConditionalOrderParams::builder()
                    .trader_account(pk(s("trader_account")))
                    .trader_wallet(pk(s("trader_wallet")))
                    .orderbook(pk(s("orderbook")))
                    .payer(pk(s("payer")))
                    .global_trader_index(pk_vec(&v, "global_trader_index"))
                    .active_trader_buffer(pk_vec(&v, "active_trader_buffer"))
                    .order_id(FifoOrderId {
                        price_in_ticks: u("price_in_ticks"),
                        order_sequence_number: u("order_sequence_number"),
                    })
                    .asset_id(u("asset_id") as u32);
                if let Some(cond) = opt_pk(&v, "trader_conditional_orders") {
                    b = b.trader_conditional_orders(cond);
                }
                if let Some(o) = v.get("greater_trigger_order").filter(|x| !x.is_null()) {
                    b = b.greater_trigger_order(trigger_params(o)?);
                }
                if let Some(o) = v.get("less_trigger_order").filter(|x| !x.is_null()) {
                    b = b.less_trigger_order(trigger_params(o)?);
                }
                let params = b.build().map_err(|e| format!("{e}"))?;
                create_place_attached_conditional_order_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "place_multi_limit_order" => {
                let bids: Vec<CondensedOrder> = v["bids"]
                    .as_array()
                    .map(|xs| xs.iter().map(condensed_order).collect::<Result<_, _>>())
                    .transpose()?
                    .unwrap_or_default();
                let asks: Vec<CondensedOrder> = v["asks"]
                    .as_array()
                    .map(|xs| xs.iter().map(condensed_order).collect::<Result<_, _>>())
                    .transpose()?
                    .unwrap_or_default();
                let mut b = MultiLimitOrderParams::builder()
                    .trader(pk(s("trader")))
                    .trader_account(pk(s("trader_account")))
                    .perp_asset_map(pk(s("perp_asset_map")))
                    .orderbook(pk(s("orderbook")))
                    .spline_collection(pk(s("spline_collection")))
                    .global_trader_index(pk_vec(&v, "global_trader_index"))
                    .active_trader_buffer(pk_vec(&v, "active_trader_buffer"))
                    .bids(bids)
                    .asks(asks)
                    .slide(v["slide"].as_bool().unwrap_or(false))
                    .symbol(v["symbol"].as_str().unwrap_or("SOL"));
                if let Some(id) = v["client_order_id"].as_u64() {
                    b = b.client_order_id(id as u128);
                }
                let params = b.build().map_err(|e| format!("{e}"))?;
                create_place_multi_limit_order_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "withdraw_to_target_leverage" => {
                let mut b = WithdrawToTargetLeverageParams::builder()
                    .trader(pk(s("trader")))
                    .src_trader_account(pk(s("src_trader_account")))
                    .dst_trader_account(pk(s("dst_trader_account")))
                    .perp_asset_map(pk(s("perp_asset_map")))
                    .global_trader_index(pk_vec(&v, "global_trader_index"))
                    .active_trader_buffer(pk_vec(&v, "active_trader_buffer"))
                    .target_leverage_bps(u("target_leverage_bps"));
                if let Some(permission) = opt_pk(&v, "permission_account") {
                    b = b.permission_account(permission);
                }
                let params = b.build().map_err(|e| format!("{e}"))?;
                create_withdraw_to_target_leverage_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "create_twap_account" => {
                let mut b = CreateTwapAccountParams::builder()
                    .twap_account(pk(s("twap_account")))
                    .trader_account(pk(s("trader_account")))
                    .payer(pk(s("payer")))
                    .market_id(u("market_id") as u32);
                if let Some(p) = opt_pk(&v, "twap_global_state") {
                    b = b.twap_global_state(p);
                }
                if let Some(p) = opt_pk(&v, "phoenix_program_id") {
                    b = b.phoenix_program_id(p);
                }
                if let Some(p) = opt_pk(&v, "twap_log_authority") {
                    b = b.twap_log_authority(p);
                }
                if let Some(p) = opt_pk(&v, "flicker_program_id") {
                    b = b.flicker_program_id(p);
                }
                let params = b.build().map_err(|e| format!("{e}"))?;
                create_twap_account_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "place_twap_order" => {
                let p = &v["child_order_packet"];
                let mut pb = TwapIocOrderPacket::builder()
                    .side(side_of(p["side"].as_str().unwrap_or("ask")))
                    .num_base_lots(p["num_base_lots"].as_u64().ok_or("num_base_lots")?);
                if let Some(x) = p["price_in_ticks"].as_u64() {
                    pb = pb.price_in_ticks(x);
                }
                if let Some(x) = p["num_quote_lots"].as_u64() {
                    pb = pb.num_quote_lots(x);
                }
                pb = pb
                    .min_base_lots_to_fill(p["min_base_lots_to_fill"].as_u64().unwrap_or(0))
                    .min_quote_lots_to_fill(p["min_quote_lots_to_fill"].as_u64().unwrap_or(0))
                    .order_flags(order_flags_of(p))
                    .cancel_existing(p["cancel_existing"].as_bool().unwrap_or(false));
                if let Some(x) = p["self_trade_behavior"].as_str() {
                    pb = pb.self_trade_behavior(match x {
                        "cancel_provide" => SelfTradeBehavior::CancelProvide,
                        "decrement_take" => SelfTradeBehavior::DecrementTake,
                        _ => SelfTradeBehavior::Abort,
                    });
                }
                if let Some(x) = p["match_limit"].as_u64() {
                    pb = pb.match_limit(x);
                }
                if let Some(x) = p["client_order_id"].as_u64() {
                    pb = pb.client_order_id(x as u128);
                }
                if let Some(x) = p["last_valid_slot"].as_u64() {
                    pb = pb.last_valid_slot(x);
                }
                if let Some(x) = p["dust_order_size"].as_u64() {
                    pb = pb.dust_order_size(x);
                }
                if let Some(x) = p["n_dust_orders"].as_u64() {
                    pb = pb.n_dust_orders(x);
                }
                let packet = pb.build().map_err(|e| format!("{e}"))?;
                let mut b = PlaceTwapOrderParams::builder()
                    .twap_account(pk(s("twap_account")))
                    .authority(pk(s("authority")))
                    .cooldown_slots(u("cooldown_slots"))
                    .n_child_orders(u("n_child_orders"))
                    .child_order_max_slippage_bps(u("child_order_max_slippage_bps"))
                    .child_order_packet(packet)
                    .transfer_accounts(account_metas(&v, "transfer_accounts"))
                    .order_accounts(account_metas(&v, "order_accounts"));
                if let Some(p) = opt_pk(&v, "twap_global_state") {
                    b = b.twap_global_state(p);
                }
                if let Some(p) = opt_pk(&v, "phoenix_program_id") {
                    b = b.phoenix_program_id(p);
                }
                if let Some(p) = opt_pk(&v, "hawkeye_program_id") {
                    b = b.hawkeye_program_id(p);
                }
                if let Some(p) = opt_pk(&v, "twap_log_authority") {
                    b = b.twap_log_authority(p);
                }
                if let Some(p) = opt_pk(&v, "flicker_program_id") {
                    b = b.flicker_program_id(p);
                }
                if let Some(x) = v["child_order_min_price_in_ticks"].as_u64() {
                    b = b.child_order_min_price_in_ticks(x);
                }
                if let Some(x) = v["child_order_max_price_in_ticks"].as_u64() {
                    b = b.child_order_max_price_in_ticks(x);
                }
                if let Some(x) = v["child_order_collateral_quote_lots_to_transfer"].as_u64() {
                    b = b.child_order_collateral_quote_lots_to_transfer(x);
                }
                if let Some(x) = v["last_valid_slot"].as_u64() {
                    b = b.last_valid_slot(x);
                }
                let params = b.build().map_err(|e| format!("{e}"))?;
                create_place_twap_order_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "execute_twap_order" => {
                let mut b = ExecuteTwapOrderParams::builder()
                    .twap_account(pk(s("twap_account")))
                    .transfer_accounts(account_metas(&v, "transfer_accounts"))
                    .order_accounts(account_metas(&v, "order_accounts"));
                if let Some(p) = opt_pk(&v, "twap_global_state") {
                    b = b.twap_global_state(p);
                }
                if let Some(p) = opt_pk(&v, "phoenix_program_id") {
                    b = b.phoenix_program_id(p);
                }
                if let Some(p) = opt_pk(&v, "hawkeye_program_id") {
                    b = b.hawkeye_program_id(p);
                }
                if let Some(p) = opt_pk(&v, "twap_log_authority") {
                    b = b.twap_log_authority(p);
                }
                if let Some(p) = opt_pk(&v, "flicker_program_id") {
                    b = b.flicker_program_id(p);
                }
                let params = b.build().map_err(|e| format!("{e}"))?;
                create_execute_twap_order_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "cancel_twap_order" => {
                let mut b = CancelTwapOrderParams::builder()
                    .twap_account(pk(s("twap_account")))
                    .authority(pk(s("authority")));
                if let Some(p) = opt_pk(&v, "twap_global_state") {
                    b = b.twap_global_state(p);
                }
                if let Some(p) = opt_pk(&v, "phoenix_program_id") {
                    b = b.phoenix_program_id(p);
                }
                if let Some(p) = opt_pk(&v, "twap_log_authority") {
                    b = b.twap_log_authority(p);
                }
                if let Some(p) = opt_pk(&v, "flicker_program_id") {
                    b = b.flicker_program_id(p);
                }
                let params = b.build().map_err(|e| format!("{e}"))?;
                create_cancel_twap_order_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "wrap_flight" => {
                let builder_authority = pk(s("builder_authority"));
                let builder_trader_account = match opt_pk(&v, "builder_trader_account") {
                    Some(p) => p,
                    None => {
                        let pda_index = v["builder_pda_index"].as_u64().unwrap_or(0) as u8;
                        let sub = v["builder_subaccount_index"].as_u64().unwrap_or(0) as u8;
                        Pubkey::find_program_address(
                            &[b"trader", builder_authority.as_ref(), &[pda_index, sub]],
                            &PHOENIX_PROGRAM_ID,
                        )
                        .0
                    }
                };
                let inner = instruction_from_json(&v["inner_instruction"])?;
                let mut b = ProxyInstructionParams::builder()
                    .builder_authority(builder_authority)
                    .builder_trader_account(builder_trader_account)
                    .trader_wallet(pk(s("trader_wallet")))
                    .inner_instruction(inner);
                if let Some(fee) = v["fee_bps_override"].as_u64() {
                    b = b.fee_bps_override(fee);
                }
                // Owner-signed orders leave this unset. Position-authority-signed
                // orders must set it so Flight appends the collateral-transfer tail.
                if let Some(root) = opt_pk(&v, "root_authority") {
                    b = b.root_authority(root);
                }
                let params = b.build().map_err(|e| format!("{e}"))?;
                create_proxy_instruction_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "create_permission" => {
                let payer = pk(s("payer"));
                let authority = pk(s("authority"));
                let user = pk(s("user"));
                let permission =
                    get_permission_address(&authority, &user).map_err(|e| format!("{e}"))?;
                let data = PhoenixInstruction::CreatePermission.discriminant().to_vec();
                let accounts = vec![
                    AccountMeta::readonly(*PHOENIX_PROGRAM_ID),
                    AccountMeta::readonly(*PHOENIX_LOG_AUTHORITY),
                    AccountMeta::readonly_signer(payer),
                    AccountMeta::writable(permission),
                    AccountMeta::readonly(authority),
                    AccountMeta::readonly(user),
                    AccountMeta::readonly(SYSTEM_PROGRAM_ID),
                ];
                Ok(vec![emit(Instruction {
                    program_id: *PHOENIX_PROGRAM_ID,
                    accounts,
                    data,
                })])
            }
            "set_permission" | "revoke_permission" => {
                let authority = pk(s("authority"));
                let user = pk(s("user"));
                let permission_bits = if args[1] == "revoke_permission" {
                    0
                } else {
                    u("permission")
                };
                let permission =
                    get_permission_address(&authority, &user).map_err(|e| format!("{e}"))?;
                let mut data = PhoenixInstruction::SetPermission.discriminant().to_vec();
                data.extend_from_slice(&permission_bits.to_le_bytes());
                match v["expires_at"].as_i64() {
                    Some(ts) => {
                        data.push(1);
                        data.extend_from_slice(&ts.to_le_bytes());
                    }
                    None => data.push(0),
                }
                match v["actions"].as_i64() {
                    Some(n) => {
                        data.push(1);
                        data.extend_from_slice(&n.to_le_bytes());
                    }
                    None => data.push(0),
                }
                let accounts = vec![
                    AccountMeta::readonly(*PHOENIX_PROGRAM_ID),
                    AccountMeta::readonly(*PHOENIX_LOG_AUTHORITY),
                    AccountMeta::writable(permission),
                    AccountMeta::readonly_signer(authority),
                    AccountMeta::readonly(user),
                ];
                Ok(vec![emit(Instruction {
                    program_id: *PHOENIX_PROGRAM_ID,
                    accounts,
                    data,
                })])
            }
            "create_conditional_orders_account" => {
                let params = CreateConditionalOrdersAccountParams::builder()
                    .payer(pk(s("payer")))
                    .trader_wallet(pk(s("trader_wallet")))
                    .trader_account(pk(s("trader_account")))
                    .trader_conditional_orders(pk(s("trader_conditional_orders")))
                    .capacity(v["capacity"].as_u64().unwrap_or(16) as u8)
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_create_conditional_orders_account_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "market_info" => {
                let raw = base64::engine::general_purpose::STANDARD
                    .decode(s("data"))
                    .map_err(|e| format!("{e}"))?;
                let map =
                    phoenix_rise_accounts::perp_asset_map::PerpAssetMap::try_from_account_bytes(
                        &raw,
                    )
                    .map_err(|e| format!("{e:?}"))?;
                let rows: Vec<String> = map.iter().filter_map(|m| m.ok()).map(|m| {
                let smp = m.metadata.static_market_params();
                format!("{{\"asset_id\":{},\"symbol\":\"{:?}\",\"tick_size\":{},\"base_lot_decimals\":{},\"market\":\"{}\"}}",
                    smp.asset_id(), m.symbol, smp.tick_size.as_inner(), smp.base_lot_decimals,
                    Pubkey::new_from_array(smp.market_account))
            }).collect();
                println!("{{\"markets\":[{}]}}", rows.join(","));
                Ok(vec![])
            }
            "spline_info" => {
                let raw = base64::engine::general_purpose::STANDARD
                    .decode(s("data"))
                    .map_err(|e| format!("{e}"))?;
                let c =
                    phoenix_rise_accounts::owned::SplineCollection::try_from_account_bytes(&raw)
                        .map_err(|e| format!("{e:?}"))?;
                let rows: Vec<String> = c
                    .active_splines()
                    .map(|sp| {
                        format!(
                "{{\"trader\":\"{}\",\"mid_price\":{},\"bid_width\":{},\"ask_width\":{}}}",
                sp.trader, sp.mid_price.as_inner(), sp.bid_base_width.as_inner(),
                sp.ask_base_width.as_inner())
                    })
                    .collect();
                println!(
                    "{{\"num_active\":{},\"splines\":[{}]}}",
                    c.num_active,
                    rows.join(",")
                );
                Ok(vec![])
            }
            "read_trader" => {
                let raw = base64::engine::general_purpose::STANDARD
                    .decode(s("data"))
                    .map_err(|e| format!("{e}"))?;
                let t = phoenix_rise_accounts::owned::Trader::try_from_account_bytes(&raw)
                    .map_err(|e| format!("{e:?}"))?;
                let parts: Vec<String> = t
                    .position_entries()
                    .map(|e| {
                        format!(
                            "{{\"asset_id\":{},\"base_lots\":{}}}",
                            e.asset_id,
                            e.position.base_lot_position.as_i128()
                        )
                    })
                    .collect();
                println!("{{\"positions\":[{}]}}", parts.join(","));
                Ok(vec![])
            }
            "cancel_conditional_order" => {
                let params = CancelConditionalOrderParams::builder()
                    .trader_account(pk(s("trader_account")))
                    .trader_wallet(pk(s("trader_wallet")))
                    .position_authority(pk(s("position_authority")))
                    .orderbook(pk(s("orderbook")))
                    .trader_conditional_orders(pk(s("trader_conditional_orders")))
                    .conditional_order_index(
                        v["conditional_order_index"].as_u64().unwrap_or(0) as u8
                    )
                    .disable_first(v["disable_first"].as_bool().unwrap_or(true))
                    .disable_second(v["disable_second"].as_bool().unwrap_or(true))
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_cancel_conditional_order_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "place_position_conditional_order" => {
                let gti: Vec<Pubkey> = v["global_trader_index"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let atb: Vec<Pubkey> = v["active_trader_buffer"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let mk = |key: &str| -> Result<TriggerOrderParams, String> {
                    let o = &v[key];
                    let direction = match o["direction"].as_str().unwrap_or("greater") {
                        "less" => Direction::LessThan,
                        _ => Direction::GreaterThan,
                    };
                    let side = match o["side"].as_str().unwrap_or("ask") {
                        "bid" => Side::Bid,
                        _ => Side::Ask,
                    };
                    let kind = match o["order_kind"].as_str().unwrap_or("market") {
                        "limit" => StopLossOrderKind::Limit,
                        _ => StopLossOrderKind::IOC,
                    };
                    Ok(TriggerOrderParams::new(
                        direction,
                        side,
                        kind,
                        o["trigger_price"].as_u64().ok_or("trigger_price")?,
                        o["execution_price"].as_u64().ok_or("execution_price")?,
                    ))
                };
                let mut b = PlacePositionConditionalOrderParams::builder()
                    .payer(pk(s("payer")))
                    .trader_account(pk(s("trader_account")))
                    .perp_asset_map(pk(s("perp_asset_map")))
                    .orderbook(pk(s("orderbook")))
                    .spline_collection(pk(s("spline_collection")))
                    .global_trader_index(gti)
                    .active_trader_buffer(atb)
                    .trader_wallet(pk(s("trader_wallet")))
                    .trader_conditional_orders(pk(s("trader_conditional_orders")))
                    .asset_id(u("asset_id") as u32);
                if v.get("greater_trigger_order")
                    .map(|x| !x.is_null())
                    .unwrap_or(false)
                {
                    b = b.greater_trigger_order(mk("greater_trigger_order")?);
                }
                if v.get("less_trigger_order")
                    .map(|x| !x.is_null())
                    .unwrap_or(false)
                {
                    b = b.less_trigger_order(mk("less_trigger_order")?);
                }
                if let Some(n) = v.get("size_base_lots").and_then(|x| x.as_u64()) {
                    b = b.size_base_lots(n);
                }
                if let Some(n) = v.get("size_percent").and_then(|x| x.as_u64()) {
                    b = b.size_percent(n as u8);
                }
                let params = b.build().map_err(|e| format!("{e}"))?;
                create_place_position_conditional_order_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "withdraw_native_sol" => {
                let gti: Vec<Pubkey> = v["global_trader_index"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let atb: Vec<Pubkey> = v["active_trader_buffer"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let params = WithdrawNativeSolParams::builder()
                    .trader(pk(s("trader")))
                    .trader_account(pk(s("trader_account")))
                    .perp_asset_map(pk(s("perp_asset_map")))
                    .destination(pk(s("destination")))
                    .withdraw_queue(pk(s("withdraw_queue")))
                    .global_trader_index(gti)
                    .active_trader_buffer(atb)
                    .action(WithdrawNativeSolAction::WithExcess {
                        amount: u("amount"),
                    })
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_withdraw_native_sol_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "update_spline_price" => {
                let accounts = SplineUpdateAccounts::builder()
                    .signer(pk(s("signer")))
                    .trader_account(pk(s("trader_account")))
                    .spline_collection(pk(s("spline_collection")))
                    .build()
                    .map_err(|e| format!("{e}"))?;
                let mut b = UpdateSplinePriceParams::builder()
                    .new_mid_price(u("new_mid_price"))
                    .refresh_regions(true);
                if let Some(slot) = v["user_update_slot"].as_u64() {
                    b = b.user_update_slot(slot);
                }
                let params = b.build().map_err(|e| format!("{e}"))?;
                create_update_spline_price_ix(accounts, params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "register_builder" => {
                let params = RegisterBuilderParams::builder()
                    .trader_authority(pk(s("trader_authority")))
                    .trader_account(pk(s("trader_account")))
                    .trader_pda_index(u("trader_pda_index") as u8)
                    .subaccount_index(u("subaccount_index") as u8)
                    .fee_bps(u("fee_bps"))
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_register_builder_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "set_onboarder_signer" => {
                let params = SetOnboarderSignerParams::builder()
                    .builder_authority(pk(s("builder_authority")))
                    .signer(pk(s("signer")))
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_set_onboarder_signer_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "onboard_trader" => {
                let gti: Vec<Pubkey> = v["global_trader_index"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let atb: Vec<Pubkey> = v["active_trader_buffer"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let params = OnboardTraderParams::builder()
                    .builder_authority(pk(s("builder_authority")))
                    .onboarder_signer(pk(s("onboarder_signer")))
                    .payer(pk(s("payer")))
                    .trader_wallet(pk(s("trader_wallet")))
                    .risk_authority(pk(s("risk_authority")))
                    .market_authority(pk(s("market_authority")))
                    .max_positions(u("max_positions") as u32)
                    .trader_preference_bits(u("trader_preference_bits") as u32)
                    .global_trader_index(gti)
                    .active_trader_buffer(atb)
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_onboard_trader_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "delegate_trader" => {
                let params = DelegateTraderParams::builder()
                    .trader_wallet(pk(s("trader_wallet")))
                    .trader_account(pk(s("trader_account")))
                    .new_position_authority(pk(s("new_position_authority")))
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_delegate_trader_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "place_limit_order" => {
                let side = match s("side") {
                    "bid" => Side::Bid,
                    _ => Side::Ask,
                };
                let gti: Vec<Pubkey> = v["global_trader_index"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let atb: Vec<Pubkey> = v["active_trader_buffer"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let params = LimitOrderParams::builder()
                    .trader(pk(s("trader")))
                    .trader_account(pk(s("trader_account")))
                    .perp_asset_map(pk(s("perp_asset_map")))
                    .orderbook(pk(s("orderbook")))
                    .spline_collection(pk(s("spline_collection")))
                    .global_trader_index(gti)
                    .active_trader_buffer(atb)
                    .side(side)
                    .price_in_ticks(u("price_in_ticks"))
                    .num_base_lots(u("num_base_lots"))
                    .symbol("SOL")
                    .subaccount_index(0)
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_place_limit_order_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "set_caps" => {
                // SetTraderCapabilitiesDelegated with the full capability vector.
                // The authority signs, so a wallet can grant itself.
                let authority = pk(s("authority"));
                let permission = get_permission_address(&authority, &pk(s("delegated_key")))
                    .map_err(|e| format!("{e}"))?;
                let mut data = PhoenixInstruction::SetTraderCapabilitiesDelegated
                    .discriminant()
                    .to_vec();
                data.extend_from_slice(&[
                    6, 0, 0, 0, // Vec length
                    0, 1, // PlaceLimitOrder
                    1, 1, // PlaceMarketOrder
                    3, 1, // RiskReducingTrade
                    2, 1, // RiskIncreasingTrade
                    4, 1, // DepositCollateral
                    5, 1, // WithdrawCollateral
                ]);
                let mut accounts = vec![
                    AccountMeta::readonly(*PHOENIX_PROGRAM_ID),
                    AccountMeta::readonly(*PHOENIX_LOG_AUTHORITY),
                    AccountMeta::readonly(*PHOENIX_GLOBAL_CONFIGURATION),
                    AccountMeta::readonly_signer(authority),
                    AccountMeta::writable(permission),
                    AccountMeta::writable(pk(s("trader_account"))),
                ];
                for k in ["global_trader_index", "active_trader_buffer"] {
                    for x in v[k].as_array().unwrap() {
                        accounts.push(AccountMeta::writable(pk(x.as_str().unwrap())));
                    }
                }
                Ok(vec![emit(Instruction {
                    program_id: *PHOENIX_PROGRAM_ID,
                    accounts,
                    data,
                })])
            }
            "deposit_native_sol" => {
                let gti: Vec<Pubkey> = v["global_trader_index"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let atb: Vec<Pubkey> = v["active_trader_buffer"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let sync = SyncNativeParams::builder()
                    .trader_account(pk(s("trader_account")))
                    .global_trader_index(gti)
                    .active_trader_buffer(atb)
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_deposit_native_sol_ixs(
                    pk(s("payer")),
                    pk(s("trader_wallet")),
                    u("lamports"),
                    sync,
                )
                .map(|ixs| ixs.into_iter().map(emit).collect())
                .map_err(|e| format!("{e}"))
            }
            "withdraw_funds" => {
                // Builder-fee path: fees land in the builder trader account as
                // collateral; the builder authority withdraws them with the
                // standard withdraw_funds instruction (wallet-signed).
                let gti: Vec<Pubkey> = v["global_trader_index"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let atb: Vec<Pubkey> = v["active_trader_buffer"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let params = WithdrawFundsParams::builder()
                    .trader(pk(s("trader")))
                    .trader_account(pk(s("trader_account")))
                    .perp_asset_map(pk(s("perp_asset_map")))
                    .global_vault(pk(s("global_vault")))
                    .trader_token_account(pk(s("trader_token_account")))
                    .global_trader_index(gti)
                    .active_trader_buffer(atb)
                    .withdraw_queue(pk(s("withdraw_queue")))
                    .amount(u("amount"))
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_withdraw_funds_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "claim_fees" => {
                // Protocol-fee path: the risk authority sweeps accrued fees
                // from the global vault to a destination token account.
                let params = ClaimFeesParams::builder()
                    .authority(pk(s("authority")))
                    .global_vault(pk(s("global_vault")))
                    .destination(pk(s("destination")))
                    .amount(u("amount"))
                    .build()
                    .map_err(|e| format!("{e}"))?;
                create_claim_fees_ix(params)
                    .map(|i| vec![emit(i)])
                    .map_err(|e| format!("{e}"))
            }
            "execute_conditional_orders" => {
                // Keeper path, mirroring
                // ConditionalOrderKeeperAccounts::build in rise-public: the
                // permission defaults to the signer when the signer IS the
                // market authority, else to permission_pda(market_authority,
                // signer). A trader/owner can never grant this to themselves;
                // only the market authority (or Phoenix's keeper) can crank.
                let signer = pk(s("signer"));
                let market_authority = pk(s("market_authority"));
                let trader_account = pk(s("trader_account"));
                let permission = match opt_pk(&v, "permission_account") {
                    Some(p) => p,
                    None if signer == market_authority => signer,
                    None => get_permission_address(&market_authority, &signer)
                        .map_err(|e| format!("{e}"))?,
                };
                let orderbook = pk(s("orderbook"));
                let spline = match opt_pk(&v, "spline_collection") {
                    Some(p) => p,
                    None => get_spline_collection_address(&orderbook)
                        .map_err(|e| format!("{e}"))?,
                };
                let cond = match opt_pk(&v, "trader_conditional_orders") {
                    Some(p) => p,
                    None => get_conditional_orders_address(&trader_account)
                        .map_err(|e| format!("{e}"))?,
                };
                let gti: Vec<Pubkey> = v["global_trader_index"]
                    .as_array()
                    .ok_or("global_trader_index")?
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let atb: Vec<Pubkey> = v["active_trader_buffer"]
                    .as_array()
                    .ok_or("active_trader_buffer")?
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let index = v["conditional_order_index"].as_u64().unwrap_or(1) as u8;
                if index == 0 || index > 191 {
                    return Err("BUILD_ERROR: conditional_order_index out of range".to_string());
                }
                let dir_byte: u8 = match v["direction"].as_str().unwrap_or("less") {
                    "greater" => 0,
                    _ => 1,
                };
                let mut data =
                    PhoenixInstruction::ExecuteConditionalOrders.discriminant().to_vec();
                data.push(index);
                data.push(dir_byte);
                let mut accounts = vec![
                    AccountMeta::readonly(*PHOENIX_PROGRAM_ID),
                    AccountMeta::readonly(*PHOENIX_LOG_AUTHORITY),
                    AccountMeta::writable(*PHOENIX_GLOBAL_CONFIGURATION),
                    AccountMeta::readonly_signer(signer),
                    AccountMeta::writable(permission),
                    AccountMeta::writable(trader_account),
                    AccountMeta::writable(pk(s("perp_asset_map"))),
                ];
                for x in gti {
                    accounts.push(AccountMeta::writable(x));
                }
                for x in atb {
                    accounts.push(AccountMeta::writable(x));
                }
                accounts.push(AccountMeta::writable(orderbook));
                accounts.push(AccountMeta::writable(spline));
                accounts.push(AccountMeta::writable(cond));
                Ok(vec![emit(Instruction {
                    program_id: *PHOENIX_PROGRAM_ID,
                    accounts,
                    data,
                })])
            }
            "ping_conditional_orders" => {
                let signer = pk(s("signer"));
                let market_authority = pk(s("market_authority"));
                let trader_account = pk(s("trader_account"));
                let permission = match opt_pk(&v, "permission_account") {
                    Some(p) => p,
                    None if signer == market_authority => signer,
                    None => get_permission_address(&market_authority, &signer)
                        .map_err(|e| format!("{e}"))?,
                };
                let orderbook = pk(s("orderbook"));
                let cond = match opt_pk(&v, "trader_conditional_orders") {
                    Some(p) => p,
                    None => get_conditional_orders_address(&trader_account)
                        .map_err(|e| format!("{e}"))?,
                };
                let gti: Vec<Pubkey> = v["global_trader_index"]
                    .as_array()
                    .ok_or("global_trader_index")?
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let atb: Vec<Pubkey> = v["active_trader_buffer"]
                    .as_array()
                    .ok_or("active_trader_buffer")?
                    .iter()
                    .map(|x| pk(x.as_str().unwrap()))
                    .collect();
                let mut accounts = vec![
                    AccountMeta::readonly(*PHOENIX_PROGRAM_ID),
                    AccountMeta::readonly(*PHOENIX_LOG_AUTHORITY),
                    AccountMeta::writable(*PHOENIX_GLOBAL_CONFIGURATION),
                    AccountMeta::readonly_signer(signer),
                    AccountMeta::writable(permission),
                    AccountMeta::writable(orderbook),
                    AccountMeta::writable(trader_account),
                ];
                for x in gti {
                    accounts.push(AccountMeta::writable(x));
                }
                for x in atb {
                    accounts.push(AccountMeta::writable(x));
                }
                accounts.push(AccountMeta::writable(cond));
                Ok(vec![emit(Instruction {
                    program_id: *PHOENIX_PROGRAM_ID,
                    accounts,
                    data: PhoenixInstruction::PingConditionalOrders
                        .discriminant()
                        .to_vec(),
                })])
            }
            "plan" => {
                // Single source of truth for Action -> NativeIx. The runtime
                // signer calls this instead of hand-rolling builder payloads.
                let ctx = phoenix_adapter::Ctx {
                    side: engine_side_of(v["side"].as_str().unwrap_or("long")),
                    subaccount: v["subaccount"].as_u64().unwrap_or(0) as u8,
                    position_size_usd: v["position_size_usd"].as_u64().unwrap_or(0),
                    execution: execution_class_of(
                        v["execution"].as_str().unwrap_or("venue"),
                    ),
                };
                let actions: Vec<Action> = v["actions"]
                    .as_array()
                    .ok_or("actions")?
                    .iter()
                    .map(action_from_json)
                    .collect::<Result<Vec<_>, _>>()?;
                let calls = phoenix_adapter::compile(&actions, &ctx);
                println!(
                    "{}",
                    serde_json::to_string(&serde_json::json!({"calls": calls})).unwrap()
                );
                Ok(vec![])
            }
            other => Err(format!("unknown command {other}")),
        }
    })();

    match result {
        Ok(out) => println!(
            "{}",
            serde_json::to_string(&serde_json::json!({"ixs": out})).unwrap()
        ),
        Err(e) => {
            eprintln!("BUILD_ERROR: {e}");
            std::process::exit(1);
        }
    }
}
