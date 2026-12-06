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
    s.parse().unwrap_or_else(|e| panic!("bad pubkey {s:?}: {e:?}"))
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
            create_register_trader_ix(params).map(|i| vec![emit(i)]).map_err(|e| format!("{e}"))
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
            create_place_stop_loss_ix(params).map(|i| vec![emit(i)]).map_err(|e| format!("{e}"))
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
            create_cancel_stop_loss_ix(params).map(|i| vec![emit(i)]).map_err(|e| format!("{e}"))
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
            } else { match s("disc") {
                "execute_conditional_orders" => [0x65, 0xd6, 0x6e, 0x00, 0xbe, 0xe2, 0xb1, 0xec],
                "ping_conditional_orders" => [0x87, 0xaa, 0xa6, 0x22, 0xd0, 0xe6, 0x5b, 0x40],
                other => panic!("unknown disc {other}"),
            } };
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
            let gti: Vec<Pubkey> = v["global_trader_index"].as_array().unwrap()
                .iter().map(|x| pk(x.as_str().unwrap())).collect();
            let atb: Vec<Pubkey> = v["active_trader_buffer"].as_array().unwrap()
                .iter().map(|x| pk(x.as_str().unwrap())).collect();
            let side = match s("side") { "bid" => Side::Bid, _ => Side::Ask };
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
            let gti: Vec<Pubkey> = v["global_trader_index"].as_array().unwrap()
                .iter().map(|x| pk(x.as_str().unwrap())).collect();
            let atb: Vec<Pubkey> = v["active_trader_buffer"].as_array().unwrap()
                .iter().map(|x| pk(x.as_str().unwrap())).collect();
            let side = match s("side") { "bid" => Side::Bid, _ => Side::Ask };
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
            if v.get("cancel_existing").and_then(|x| x.as_bool()).unwrap_or(false) {
                mb = mb.cancel_existing(true);
            }
            let params = mb.build().map_err(|e| format!("{e}"))?;
            create_place_market_order_ix(params)
                .map(|i| vec![emit(i)])
                .map_err(|e| format!("{e}"))
        }
        "place_market_order_delegated" => {
            let gti: Vec<Pubkey> = v["global_trader_index"].as_array().unwrap()
                .iter().map(|x| pk(x.as_str().unwrap())).collect();
            let atb: Vec<Pubkey> = v["active_trader_buffer"].as_array().unwrap()
                .iter().map(|x| pk(x.as_str().unwrap())).collect();
            let side = match s("side") { "bid" => Side::Bid, _ => Side::Ask };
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
            if v.get("cancel_existing").and_then(|x| x.as_bool()).unwrap_or(false) {
                mb = mb.cancel_existing(true);
            }
            let mop = mb.build().map_err(|e| format!("{e}"))?;
            let params = MarketOrderDelegatedParams::builder()
                .market_order(mop)
                .trader_wallet(pk(s("trader_wallet")))
                .permission_account(pk(s("permission_account")))
                .build().map_err(|e| format!("{e}"))?;
            create_place_market_order_delegated_ix(params)
                .map(|i| vec![emit(i)])
                .map_err(|e| format!("{e}"))
        }
        // FORK-ONLY PROBE. Same as the delegated market order but with
        // OrderFlags::None, used only to test whether the position-authority
        // bit lets a session key increase exposure. Never wire this into the
        // product path.
        "probe_market_order_delegated_open" => {
            let gti: Vec<Pubkey> = v["global_trader_index"].as_array().unwrap()
                .iter().map(|x| pk(x.as_str().unwrap())).collect();
            let atb: Vec<Pubkey> = v["active_trader_buffer"].as_array().unwrap()
                .iter().map(|x| pk(x.as_str().unwrap())).collect();
            let side = match s("side") { "bid" => Side::Bid, _ => Side::Ask };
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
            if v.get("cancel_existing").and_then(|x| x.as_bool()).unwrap_or(false) {
                mb = mb.cancel_existing(true);
            }
            let mop = mb.build().map_err(|e| format!("{e}"))?;
            let params = MarketOrderDelegatedParams::builder()
                .market_order(mop)
                .trader_wallet(pk(s("trader_wallet")))
                .permission_account(pk(s("permission_account")))
                .build().map_err(|e| format!("{e}"))?;
            create_place_market_order_delegated_ix(params)
                .map(|i| vec![emit(i)])
                .map_err(|e| format!("{e}"))
        }
        "cancel_all_orders" => {
            let gti: Vec<Pubkey> = v["global_trader_index"].as_array().unwrap()
                .iter().map(|x| pk(x.as_str().unwrap())).collect();
            let atb: Vec<Pubkey> = v["active_trader_buffer"].as_array().unwrap()
                .iter().map(|x| pk(x.as_str().unwrap())).collect();
            let params = CancelAllParams::builder()
                .trader(pk(s("trader")))
                .trader_account(pk(s("trader_account")))
                .perp_asset_map(pk(s("perp_asset_map")))
                .orderbook(pk(s("orderbook")))
                .spline_collection(pk(s("spline_collection")))
                .global_trader_index(gti)
                .active_trader_buffer(atb)
                .build().map_err(|e| format!("{e}"))?;
            create_cancel_all_ix(params)
                .map(|i| vec![emit(i)])
                .map_err(|e| format!("{e}"))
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
                .decode(s("data")).map_err(|e| format!("{e}"))?;
            let map = phoenix_rise_accounts::perp_asset_map::PerpAssetMap::try_from_account_bytes(&raw)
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
                .decode(s("data")).map_err(|e| format!("{e}"))?;
            let c = phoenix_rise_accounts::owned::SplineCollection::try_from_account_bytes(
                &raw).map_err(|e| format!("{e:?}"))?;
            let rows: Vec<String> = c.active_splines().map(|sp| format!(
                "{{\"trader\":\"{}\",\"mid_price\":{},\"bid_width\":{},\"ask_width\":{}}}",
                sp.trader, sp.mid_price.as_inner(), sp.bid_base_width.as_inner(),
                sp.ask_base_width.as_inner())).collect();
            println!("{{\"num_active\":{},\"splines\":[{}]}}", c.num_active, rows.join(","));
            Ok(vec![])
        }
        "read_trader" => {
            let raw = base64::engine::general_purpose::STANDARD
                .decode(s("data")).map_err(|e| format!("{e}"))?;
            let t = phoenix_rise_accounts::owned::Trader::try_from_account_bytes(&raw)
                .map_err(|e| format!("{e:?}"))?;
            let parts: Vec<String> = t.position_entries()
                .map(|e| format!("{{\"asset_id\":{},\"base_lots\":{}}}",
                    e.asset_id, e.position.base_lot_position.as_i128()))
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
                .conditional_order_index(v["conditional_order_index"].as_u64().unwrap_or(0) as u8)
                .disable_first(v["disable_first"].as_bool().unwrap_or(true))
                .disable_second(v["disable_second"].as_bool().unwrap_or(true))
                .build()
                .map_err(|e| format!("{e}"))?;
            create_cancel_conditional_order_ix(params)
                .map(|i| vec![emit(i)])
                .map_err(|e| format!("{e}"))
        }
        "place_position_conditional_order" => {
            let gti: Vec<Pubkey> = v["global_trader_index"].as_array().unwrap()
                .iter().map(|x| pk(x.as_str().unwrap())).collect();
            let atb: Vec<Pubkey> = v["active_trader_buffer"].as_array().unwrap()
                .iter().map(|x| pk(x.as_str().unwrap())).collect();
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
                    direction, side, kind,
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
            if v.get("greater_trigger_order").map(|x| !x.is_null()).unwrap_or(false) {
                b = b.greater_trigger_order(mk("greater_trigger_order")?);
            }
            if v.get("less_trigger_order").map(|x| !x.is_null()).unwrap_or(false) {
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
            let gti: Vec<Pubkey> = v["global_trader_index"].as_array().unwrap()
                .iter().map(|x| pk(x.as_str().unwrap())).collect();
            let atb: Vec<Pubkey> = v["active_trader_buffer"].as_array().unwrap()
                .iter().map(|x| pk(x.as_str().unwrap())).collect();
            let params = WithdrawNativeSolParams::builder()
                .trader(pk(s("trader")))
                .trader_account(pk(s("trader_account")))
                .perp_asset_map(pk(s("perp_asset_map")))
                .destination(pk(s("destination")))
                .withdraw_queue(pk(s("withdraw_queue")))
                .global_trader_index(gti)
                .active_trader_buffer(atb)
                .action(WithdrawNativeSolAction::WithExcess { amount: u("amount") })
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
            let gti: Vec<Pubkey> = v["global_trader_index"].as_array().unwrap()
                .iter().map(|x| pk(x.as_str().unwrap())).collect();
            let atb: Vec<Pubkey> = v["active_trader_buffer"].as_array().unwrap()
                .iter().map(|x| pk(x.as_str().unwrap())).collect();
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
            let permission =
                get_permission_address(&authority, &pk(s("delegated_key"))).map_err(|e| format!("{e}"))?;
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
            create_deposit_native_sol_ixs(pk(s("payer")), pk(s("trader_wallet")), u("lamports"), sync)
                .map(|ixs| ixs.into_iter().map(emit).collect())
                .map_err(|e| format!("{e}"))
        }
        other => Err(format!("unknown command {other}")),
    }
})();

    match result {
        Ok(out) => println!("{}", serde_json::to_string(&serde_json::json!({"ixs": out})).unwrap()),
        Err(e) => {
            eprintln!("BUILD_ERROR: {e}");
            std::process::exit(1);
        }
    }
}
