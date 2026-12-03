//! jup_trail — Architecture A (PDA-owned position + permissionless trailing stop).
//!
//! Design note: Jupiter already ships *static* TP/SL trigger orders
//! (`createDecreasePositionRequest2` with `RequestType::Trigger`). What it does
//! not ship is a *ratcheting* stop. So the flagship feature here is not
//! "CPI a close" — it is "ratchet the trigger price of a native Trigger
//! request", which is reduce-only, needs no keeper of our own, and lets
//! Jupiter's keeper do the execution.
use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke_signed;

declare_id!("w5PrzFTfahMy6z7fG2Pb7qSyYLHLZyjh4nkedugHvgP");

pub const JUPITER_PERPS: Pubkey = pubkey!("PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu");
/// pyth-solana-receiver (PriceUpdateV2 accounts are owned by this program).
pub const PYTH_RECEIVER: Pubkey = pubkey!("rec5EKMGgPKxTGPjLWQ8kGeaJk5rZ8XZbFJvJtHY4Lr");

pub const STRATEGY_SEED: &[u8] = b"strategy";
pub const FEE_VAULT_SEED: &[u8] = b"fee-vault";

pub const MAX_TRAIL_BPS: u16 = 5_000;
pub const MAX_FEE_BPS: u16 = 100;
pub const MAX_ORACLE_AGE_SECS: i64 = 60;
pub const MAX_CONF_BPS: u64 = 200;
pub const BPS_DENOM: u64 = 10_000;

#[error_code]
pub enum TrailError {
    #[msg("caller is not the strategy authority")]
    Unauthorized,
    #[msg("trail_bps out of range")]
    BadTrail,
    #[msg("oracle account is not owned by the Pyth receiver program")]
    BadOracleOwner,
    #[msg("oracle account discriminator mismatch")]
    BadOracleDisc,
    #[msg("oracle feed id does not match the configured market")]
    WrongFeed,
    #[msg("oracle price is stale")]
    StaleOracle,
    #[msg("oracle price non-positive or exponent out of range")]
    BadPrice,
    #[msg("oracle confidence interval too wide")]
    WideConfidence,
    #[msg("trailing stop may only ratchet upward")]
    NonMonotonic,
    #[msg("fee exceeds configured cap")]
    FeeCap,
    #[msg("strategy paused")]
    Paused,
    #[msg("math overflow")]
    MathOverflow,
}

#[account]
pub struct Strategy {
    pub authority: Pubkey,
    pub owner_bump: u8,
    pub feed_id: [u8; 32],
    pub high_water_mark: u64,
    pub trail_bps: u16,
    pub trigger_price: u64,
    pub last_update_slot: u64,
    pub last_update_ts: i64,
    pub fee_bps: u16,
    pub max_fee_lamports: u64,
    pub paused: bool,
    pub bump: u8,
}

impl Strategy {
    // 8 disc + 32 + 1 + 32 + 8 + 2 + 8 + 8 + 8 + 2 + 8 + 1 + 1
    pub const LEN: usize = 8 + 32 + 1 + 32 + 8 + 2 + 8 + 8 + 8 + 2 + 8 + 1 + 1;
}

/// PriceUpdateV2 layout (pyth-solana-receiver), after the 8-byte discriminator.
#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct PriceMessage {
    pub feed_id: [u8; 32],
    pub price: i64,
    pub conf: u64,
    pub exponent: i32,
    pub publish_time: i64,
}

/// sha256("account:PriceUpdateV2")[..8]
pub const PRICE_UPDATE_V2_DISC: [u8; 8] = [34, 241, 35, 99, 157, 126, 244, 205];
/// sha256("global:updateDecreasePositionRequest2")[..8]
pub const IX_UPDATE_DECREASE_REQUEST2: [u8; 8] = [144, 200, 249, 255, 108, 217, 249, 116];

pub fn price_update_disc() -> [u8; 8] {
    PRICE_UPDATE_V2_DISC
}

/// Strict, fail-closed oracle read. Returns the price normalised to `exp6`.
pub fn read_pyth_price(
    acc: &UncheckedAccount,
    expected_feed: &[u8; 32],
    now: i64,
    max_age: i64,
) -> Result<u64> {
    require_keys_eq!(*acc.owner, PYTH_RECEIVER, TrailError::BadOracleOwner);
    let data = acc.try_borrow_data()?;
    // 8 disc + 32 write_authority + 1 verification_level + 60 PriceMessage
    require!(data.len() >= 8 + 32 + 1 + 60, TrailError::BadPrice);
    require!(data[..8] == price_update_disc(), TrailError::BadOracleDisc);

    let mut cursor = 8usize;
    cursor += 32; // write_authority
    let vlevel = data[cursor];
    cursor += 1;
    match vlevel {
        0 => cursor += 1, // Partial { num_signatures: u8 }
        1 => {}           // Full
        _ => return err!(TrailError::BadOracleDisc),
    }
    let mut msg = &data[cursor..];
    let pm = PriceMessage::deserialize(&mut msg)?;

    require!(pm.feed_id == *expected_feed, TrailError::WrongFeed);
    require!(pm.publish_time <= now + 5, TrailError::StaleOracle);
    require!(now - pm.publish_time <= max_age, TrailError::StaleOracle);
    require!(pm.price > 0, TrailError::BadPrice);
    require!((-12..=0).contains(&pm.exponent), TrailError::BadPrice);

    let price = pm.price as u64;
    let conf = pm.conf;
    // conf/price must be within MAX_CONF_BPS
    let conf_bps = conf
        .checked_mul(BPS_DENOM)
        .ok_or(TrailError::MathOverflow)?
        .checked_div(price)
        .ok_or(TrailError::MathOverflow)?;
    require!(conf_bps <= MAX_CONF_BPS, TrailError::WideConfidence);

    // normalise to 1e6: price * 10^(6+exponent)
    let shift = 6i32 + pm.exponent;
    if shift >= 0 {
        price
            .checked_mul(10u64.pow(shift as u32))
            .ok_or_else(|| error!(TrailError::MathOverflow))
    } else {
        Ok(price / 10u64.pow((-shift) as u32))
    }
}

pub fn next_trigger(hwm: u64, trail_bps: u16) -> Result<u64> {
    let keep = BPS_DENOM
        .checked_sub(trail_bps as u64)
        .ok_or(TrailError::MathOverflow)?;
    hwm.checked_mul(keep)
        .ok_or_else(|| error!(TrailError::MathOverflow))?
        .checked_div(BPS_DENOM)
        .ok_or_else(|| error!(TrailError::MathOverflow))
}

pub fn fee_for(notional: u64, fee_bps: u16, cap: u64) -> Result<u64> {
    let f = notional
        .checked_mul(fee_bps as u64)
        .ok_or(TrailError::MathOverflow)?
        .checked_div(BPS_DENOM)
        .ok_or_else(|| error!(TrailError::MathOverflow))?;
    Ok(f.min(cap))
}

// ------------------------------------------------------------------ ixs

#[derive(Accounts)]
#[instruction(feed_id: [u8; 32])]
pub struct InitStrategy<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = Strategy::LEN,
        seeds = [STRATEGY_SEED, authority.key().as_ref()],
        bump
    )]
    pub strategy: Account<'info, Strategy>,
    /// CHECK: PDA that owns the Jupiter position
    #[account(seeds = [b"probe-owner", authority.key().as_ref()], bump)]
    pub owner: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn handle_init(
    ctx: Context<InitStrategy>,
    feed_id: [u8; 32],
    trail_bps: u16,
    fee_bps: u16,
    max_fee_lamports: u64,
) -> Result<()> {
    require!(trail_bps > 0 && trail_bps <= MAX_TRAIL_BPS, TrailError::BadTrail);
    require!(fee_bps <= MAX_FEE_BPS, TrailError::FeeCap);
    let s = &mut ctx.accounts.strategy;
    s.authority = ctx.accounts.authority.key();
    s.owner_bump = ctx.bumps.owner;
    s.feed_id = feed_id;
    s.high_water_mark = 0;
    s.trail_bps = trail_bps;
    s.trigger_price = 0;
    s.last_update_slot = Clock::get()?.slot;
    s.last_update_ts = Clock::get()?.unix_timestamp;
    s.fee_bps = fee_bps;
    s.max_fee_lamports = max_fee_lamports;
    s.paused = false;
    s.bump = ctx.bumps.strategy;
    Ok(())
}

#[derive(Accounts)]
pub struct SetTrail<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [STRATEGY_SEED, authority.key().as_ref()], bump = strategy.bump, has_one = authority @ TrailError::Unauthorized)]
    pub strategy: Account<'info, Strategy>,
}

pub fn handle_set_trail(ctx: Context<SetTrail>, trail_bps: u16) -> Result<()> {
    require!(trail_bps > 0 && trail_bps <= MAX_TRAIL_BPS, TrailError::BadTrail);
    let s = &mut ctx.accounts.strategy;
    s.trail_bps = trail_bps;
    // recompute the trigger from the stored high-water mark
    if s.high_water_mark > 0 {
        let t = next_trigger(s.high_water_mark, trail_bps)?;
        require!(t >= s.trigger_price, TrailError::NonMonotonic);
        s.trigger_price = t;
    }
    Ok(())
}

#[derive(Accounts)]
pub struct CrankTrail<'info> {
    /// Permissionless: any signer may crank.
    #[account(mut)]
    pub cranker: Signer<'info>,
    #[account(seeds = [STRATEGY_SEED, strategy.authority.as_ref()], bump = strategy.bump)]
    pub strategy: Account<'info, Strategy>,
    /// CHECK: validated inside read_pyth_price (owner + disc + feed + staleness + conf)
    pub price_update: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned position
    pub position: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned position request (the Trigger order we ratchet)
    #[account(mut)]
    pub position_request: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub perpetuals: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub pool: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub custody: UncheckedAccount<'info>,
    /// CHECK: doves oracle
    pub custody_doves_price_account: UncheckedAccount<'info>,
    /// CHECK: pythnet oracle
    pub custody_pythnet_price_account: UncheckedAccount<'info>,
    /// CHECK: Jupiter program
    pub jupiter_program: UncheckedAccount<'info>,
}

pub fn handle_crank_trail(ctx: Context<CrankTrail>) -> Result<()> {
    require!(!ctx.accounts.strategy.paused, TrailError::Paused);
    require_keys_eq!(ctx.accounts.jupiter_program.key(), JUPITER_PERPS, TrailError::BadOracleOwner);
    let clock = Clock::get()?;

    let s = &ctx.accounts.strategy;
    let price = read_pyth_price(
        &ctx.accounts.price_update,
        &s.feed_id,
        clock.unix_timestamp,
        MAX_ORACLE_AGE_SECS,
    )?;

    let mut hwm = s.high_water_mark;
    let mut new_trigger = s.trigger_price;
    if price > hwm {
        hwm = price;
        new_trigger = next_trigger(hwm, s.trail_bps)?;
    }
    // Ratchet only: never loosen the stop.
    if new_trigger < s.trigger_price {
        return err!(TrailError::NonMonotonic);
    }
    let changed = new_trigger > s.trigger_price;

    if changed {
        // CPI updateDecreasePositionRequest2 so Jupiter's keeper enforces the stop.
        let mut data = IX_UPDATE_DECREASE_REQUEST2.to_vec();
        data.extend(0u64.to_le_bytes()); // sizeUsdDelta = 0 -> keep size
        data.extend(new_trigger.to_le_bytes());

        let a = &ctx.accounts;
        let ix = Instruction {
            program_id: JUPITER_PERPS,
            accounts: vec![
                AccountMeta::new_readonly(a.strategy.authority, true),
                AccountMeta::new_readonly(a.perpetuals.key(), false),
                AccountMeta::new_readonly(a.pool.key(), false),
                AccountMeta::new_readonly(a.position.key(), false),
                AccountMeta::new(a.position_request.key(), false),
                AccountMeta::new_readonly(a.custody.key(), false),
                AccountMeta::new_readonly(a.custody_doves_price_account.key(), false),
                AccountMeta::new_readonly(a.custody_pythnet_price_account.key(), false),
                AccountMeta::new_readonly(a.jupiter_program.key(), false),
            ],
            data,
        };
        let infos = [
            a.strategy.to_account_info(),
            a.perpetuals.to_account_info(),
            a.pool.to_account_info(),
            a.position.to_account_info(),
            a.position_request.to_account_info(),
            a.custody.to_account_info(),
            a.custody_doves_price_account.to_account_info(),
            a.custody_pythnet_price_account.to_account_info(),
            a.jupiter_program.to_account_info(),
        ];
        let authority = a.strategy.authority;
        let seeds: &[&[u8]] = &[STRATEGY_SEED, authority.as_ref(), &[a.strategy.bump]];
        invoke_signed(&ix, &infos, &[seeds])?;
    }

    let s = &mut ctx.accounts.strategy;
    s.high_water_mark = hwm;
    s.trigger_price = new_trigger;
    s.last_update_slot = clock.slot;
    s.last_update_ts = clock.unix_timestamp;
    emit!(TrailUpdated {
        authority: s.authority,
        price,
        high_water_mark: hwm,
        trigger_price: new_trigger,
        ratcheted: changed,
    });
    Ok(())
}

#[derive(Accounts)]
pub struct Pause<'info> {
    pub authority: Signer<'info>,
    #[account(mut, seeds = [STRATEGY_SEED, authority.key().as_ref()], bump = strategy.bump, has_one = authority @ TrailError::Unauthorized)]
    pub strategy: Account<'info, Strategy>,
}

pub fn handle_pause(ctx: Context<Pause>, paused: bool) -> Result<()> {
    ctx.accounts.strategy.paused = paused;
    Ok(())
}

#[event]
pub struct TrailUpdated {
    pub authority: Pubkey,
    pub price: u64,
    pub high_water_mark: u64,
    pub trigger_price: u64,
    pub ratcheted: bool,
}

#[program]
pub mod jup_trail {
    use super::*;

    pub fn init_strategy(
        ctx: Context<InitStrategy>,
        feed_id: [u8; 32],
        trail_bps: u16,
        fee_bps: u16,
        max_fee_lamports: u64,
    ) -> Result<()> {
        handle_init(ctx, feed_id, trail_bps, fee_bps, max_fee_lamports)
    }

    pub fn set_trailing_stop(ctx: Context<SetTrail>, trail_bps: u16) -> Result<()> {
        handle_set_trail(ctx, trail_bps)
    }

    pub fn crank_trail(ctx: Context<CrankTrail>) -> Result<()> {
        handle_crank_trail(ctx)
    }

    pub fn set_paused(ctx: Context<Pause>, paused: bool) -> Result<()> {
        handle_pause(ctx, paused)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn trigger_ratchets_up_only() {
        // 150 -> 145 at 3.33%? use 100 bps
        assert_eq!(next_trigger(150_000_000, 100).unwrap(), 148_500_000);
        assert_eq!(next_trigger(200_000_000, 100).unwrap(), 198_000_000);
        assert!(next_trigger(200_000_000, 100).unwrap() > next_trigger(150_000_000, 100).unwrap());
    }

    #[test]
    fn trigger_at_max_trail_is_half() {
        assert_eq!(next_trigger(1_000, MAX_TRAIL_BPS).unwrap(), 500);
    }

    #[test]
    fn trail_zero_rejected_by_bounds() {
        // bounds are enforced in the handler; math with 0 is identity
        assert_eq!(next_trigger(1_000, 0).unwrap(), 1_000);
    }

    #[test]
    fn fee_capped() {
        assert_eq!(fee_for(1_000_000, 10, 5_000).unwrap(), 1_000);
        assert_eq!(fee_for(100_000_000, 10, 5_000).unwrap(), 5_000);
    }

    #[test]
    fn fee_rounding_cannot_exceed_notional() {
        for n in [0u64, 1, 9, 10, 99, 100, u64::MAX / 20_000] {
            let f = fee_for(n, MAX_FEE_BPS, u64::MAX).unwrap();
            assert!(f <= n);
        }
    }

    #[test]
    fn next_trigger_overflow_guard() {
        assert!(next_trigger(u64::MAX, 1).is_err());
    }

    #[test]
    fn bps_bounds() {
        assert!(MAX_TRAIL_BPS < BPS_DENOM as u16);
    }
}
