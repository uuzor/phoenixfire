//! perp_probe — Phase 1 CPI feasibility harness for Jupiter Perps.
//!
//! Each instruction forwards a Jupiter Perps instruction via CPI where the
//! position `owner` is a PDA of this program (signed with invoke_signed).
//! Nothing here holds funds on mainnet; it only ever runs on a fork.
use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::program::invoke_signed;

declare_id!("9FjSFKFyHGzyJa8vG83c2gBEoEouqFxBd1C7qVadtkKp");

pub const JUPITER_PERPS: Pubkey = pubkey!("PERPHjGBqRHArX4DySjwM6UJHiR3sWAatqfdBS2qQJu");
pub const OWNER_SEED: &[u8] = b"probe-owner";

// ---------------------------------------------------------------- borsh helpers

fn b_u64(v: u64) -> Vec<u8> {
    v.to_le_bytes().to_vec()
}
fn b_opt_u64(v: Option<u64>) -> Vec<u8> {
    match v {
        Some(x) => {
            let mut o = vec![1u8];
            o.extend_from_slice(&x.to_le_bytes());
            o
        }
        None => vec![0u8],
    }
}

// Anchor discriminators = sha256("global:<ix_name>")[..8]
const IX_INCREASE_MARKET_REQ: [u8; 8] = [184, 85, 199, 24, 105, 171, 156, 56];
const IX_DECREASE_MARKET_REQ: [u8; 8] = [74, 198, 195, 86, 193, 99, 1, 79];
const IX_UPDATE_DECREASE_REQ2: [u8; 8] = [144, 200, 249, 255, 108, 217, 249, 116];
const IX_CLOSE_REQ2: [u8; 8] = [121, 68, 162, 28, 216, 47, 200, 66];

/// Fixed-shape meta list for the Jupiter instruction we are calling.
fn metas(spec: &[(Pubkey, bool, bool)]) -> Vec<AccountMeta> {
    spec.iter()
        .map(|(k, w, s)| AccountMeta {
            pubkey: *k,
            is_signer: *s,
            is_writable: *w,
        })
        .collect()
}

// ---------------------------------------------------------------- increase

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ProbeIncreaseArgs {
    pub size_usd_delta: u64,
    pub collateral_token_delta: u64,
    pub side: u8,
    pub price_slippage: u64,
    pub jupiter_minimum_out: Option<u64>,
    pub counter: u64,
}

#[derive(Accounts)]
pub struct ProbeIncrease<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    /// CHECK: PDA that becomes the Jupiter position owner; seeds constrain it.
    #[account(mut, seeds = [OWNER_SEED, user.key().as_ref()], bump)]
    pub owner: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    #[account(mut)]
    pub funding_account: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub perpetuals: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub pool: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    #[account(mut)]
    pub position: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    #[account(mut)]
    pub position_request: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    #[account(mut)]
    pub position_request_ata: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub custody: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub collateral_custody: UncheckedAccount<'info>,
    /// CHECK: token mint
    pub input_mint: UncheckedAccount<'info>,
    /// CHECK: token program
    pub token_program: UncheckedAccount<'info>,
    /// CHECK: ata program
    pub associated_token_program: UncheckedAccount<'info>,
    /// CHECK: system program
    pub system_program: UncheckedAccount<'info>,
    /// CHECK: Jupiter event authority PDA
    pub event_authority: UncheckedAccount<'info>,
    /// CHECK: Jupiter program
    pub jupiter_program: UncheckedAccount<'info>,
}

pub fn handle_probe_increase(ctx: Context<ProbeIncrease>, args: ProbeIncreaseArgs) -> Result<()> {
    require_keys_eq!(ctx.accounts.jupiter_program.key(), JUPITER_PERPS, ProbeError::WrongProgram);

    let mut data = IX_INCREASE_MARKET_REQ.to_vec();
    data.extend(b_u64(args.size_usd_delta));
    data.extend(b_u64(args.collateral_token_delta));
    data.push(args.side);
    data.extend(b_u64(args.price_slippage));
    data.extend(b_opt_u64(args.jupiter_minimum_out));
    data.extend(b_u64(args.counter));

    let a = &ctx.accounts;
    let spec: Vec<(Pubkey, bool, bool)> = vec![
        (a.owner.key(), true, true),
        (a.funding_account.key(), true, false),
        (a.perpetuals.key(), false, false),
        (a.pool.key(), false, false),
        (a.position.key(), true, false),
        (a.position_request.key(), true, false),
        (a.position_request_ata.key(), true, false),
        (a.custody.key(), false, false),
        (a.collateral_custody.key(), false, false),
        (a.input_mint.key(), false, false),
        (JUPITER_PERPS, false, false), // referral = None -> program id placeholder
        (a.token_program.key(), false, false),
        (a.associated_token_program.key(), false, false),
        (a.system_program.key(), false, false),
        (a.event_authority.key(), false, false),
        (a.jupiter_program.key(), false, false),
    ];
    let ix = Instruction {
        program_id: JUPITER_PERPS,
        accounts: metas(&spec),
        data,
    };

    let infos = [
        a.owner.to_account_info(),
        a.funding_account.to_account_info(),
        a.perpetuals.to_account_info(),
        a.pool.to_account_info(),
        a.position.to_account_info(),
        a.position_request.to_account_info(),
        a.position_request_ata.to_account_info(),
        a.custody.to_account_info(),
        a.collateral_custody.to_account_info(),
        a.input_mint.to_account_info(),
        a.jupiter_program.to_account_info(), // referral placeholder slot
        a.token_program.to_account_info(),
        a.associated_token_program.to_account_info(),
        a.system_program.to_account_info(),
        a.event_authority.to_account_info(),
        a.jupiter_program.to_account_info(),
        a.user.to_account_info(),
    ];
    let user_key = a.user.key();
    let seeds: &[&[u8]] = &[OWNER_SEED, user_key.as_ref(), &[ctx.bumps.owner]];
    invoke_signed(&ix, &infos, &[seeds])?;
    msg!("probe_increase: CPI to createIncreasePositionMarketRequest OK");
    Ok(())
}

// ---------------------------------------------------------------- decrease (market)

#[derive(AnchorSerialize, AnchorDeserialize, Clone)]
pub struct ProbeDecreaseArgs {
    pub collateral_usd_delta: u64,
    pub size_usd_delta: u64,
    pub price_slippage: u64,
    pub jupiter_minimum_out: Option<u64>,
    pub entire_position: bool,
    pub counter: u64,
}

#[derive(Accounts)]
pub struct ProbeDecrease<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    /// CHECK: PDA owner
    #[account(seeds = [OWNER_SEED, user.key().as_ref()], bump)]
    pub owner: UncheckedAccount<'info>,
    /// CHECK: where proceeds land — the test varies this to hunt fund loss
    #[account(mut)]
    pub receiving_account: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub perpetuals: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub pool: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub position: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    #[account(mut)]
    pub position_request: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    #[account(mut)]
    pub position_request_ata: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub custody: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub collateral_custody: UncheckedAccount<'info>,
    /// CHECK: mint
    pub desired_mint: UncheckedAccount<'info>,
    /// CHECK: token program
    pub token_program: UncheckedAccount<'info>,
    /// CHECK: ata program
    pub associated_token_program: UncheckedAccount<'info>,
    /// CHECK: system program
    pub system_program: UncheckedAccount<'info>,
    /// CHECK: event authority
    pub event_authority: UncheckedAccount<'info>,
    /// CHECK: Jupiter program
    pub jupiter_program: UncheckedAccount<'info>,
}

pub fn handle_probe_decrease(ctx: Context<ProbeDecrease>, args: ProbeDecreaseArgs) -> Result<()> {
    require_keys_eq!(ctx.accounts.jupiter_program.key(), JUPITER_PERPS, ProbeError::WrongProgram);

    let mut data = IX_DECREASE_MARKET_REQ.to_vec();
    data.extend(b_u64(args.collateral_usd_delta));
    data.extend(b_u64(args.size_usd_delta));
    data.extend(b_u64(args.price_slippage));
    data.extend(b_opt_u64(args.jupiter_minimum_out));
    data.push(1); // Option<bool> = Some(..)
    data.push(if args.entire_position { 1 } else { 0 });
    data.extend(b_u64(args.counter));

    let a = &ctx.accounts;
    let spec: Vec<(Pubkey, bool, bool)> = vec![
        (a.owner.key(), true, true),
        (a.receiving_account.key(), true, false),
        (a.perpetuals.key(), false, false),
        (a.pool.key(), false, false),
        (a.position.key(), false, false),
        (a.position_request.key(), true, false),
        (a.position_request_ata.key(), true, false),
        (a.custody.key(), false, false),
        (a.collateral_custody.key(), false, false),
        (a.desired_mint.key(), false, false),
        (JUPITER_PERPS, false, false), // referral = None -> program id placeholder
        (a.token_program.key(), false, false),
        (a.associated_token_program.key(), false, false),
        (a.system_program.key(), false, false),
        (a.event_authority.key(), false, false),
        (a.jupiter_program.key(), false, false),
    ];
    let ix = Instruction { program_id: JUPITER_PERPS, accounts: metas(&spec), data };

    let infos = [
        a.owner.to_account_info(),
        a.receiving_account.to_account_info(),
        a.perpetuals.to_account_info(),
        a.pool.to_account_info(),
        a.position.to_account_info(),
        a.position_request.to_account_info(),
        a.position_request_ata.to_account_info(),
        a.custody.to_account_info(),
        a.collateral_custody.to_account_info(),
        a.desired_mint.to_account_info(),
        a.jupiter_program.to_account_info(), // referral placeholder slot
        a.token_program.to_account_info(),
        a.associated_token_program.to_account_info(),
        a.system_program.to_account_info(),
        a.event_authority.to_account_info(),
        a.jupiter_program.to_account_info(),
        a.user.to_account_info(),
    ];
    let user_key = a.user.key();
    let seeds: &[&[u8]] = &[OWNER_SEED, user_key.as_ref(), &[ctx.bumps.owner]];
    invoke_signed(&ix, &infos, &[seeds])?;
    msg!("probe_decrease: CPI to createDecreasePositionMarketRequest OK");
    Ok(())
}

// ---------------------------------------------------------------- update trigger (trailing primitive)

#[derive(Accounts)]
pub struct ProbeUpdateTrigger<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    /// CHECK: PDA owner
    #[account(seeds = [OWNER_SEED, user.key().as_ref()], bump)]
    pub owner: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub perpetuals: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub pool: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub position: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    #[account(mut)]
    pub position_request: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub custody: UncheckedAccount<'info>,
    /// CHECK: doves oracle
    pub custody_doves_price_account: UncheckedAccount<'info>,
    /// CHECK: pythnet oracle
    pub custody_pythnet_price_account: UncheckedAccount<'info>,
    /// CHECK: Jupiter program
    pub jupiter_program: UncheckedAccount<'info>,
}

pub fn handle_probe_update_trigger(
    ctx: Context<ProbeUpdateTrigger>,
    size_usd_delta: u64,
    trigger_price: u64,
) -> Result<()> {
    require_keys_eq!(ctx.accounts.jupiter_program.key(), JUPITER_PERPS, ProbeError::WrongProgram);

    let mut data = IX_UPDATE_DECREASE_REQ2.to_vec();
    data.extend(b_u64(size_usd_delta));
    data.extend(b_u64(trigger_price));

    let a = &ctx.accounts;
    let spec: Vec<(Pubkey, bool, bool)> = vec![
        (a.owner.key(), false, true),
        (a.perpetuals.key(), false, false),
        (a.pool.key(), false, false),
        (a.position.key(), false, false),
        (a.position_request.key(), true, false),
        (a.custody.key(), false, false),
        (a.custody_doves_price_account.key(), false, false),
        (a.custody_pythnet_price_account.key(), false, false),
        (a.jupiter_program.key(), false, false),
    ];
    let ix = Instruction { program_id: JUPITER_PERPS, accounts: metas(&spec), data };

    let infos = [
        a.owner.to_account_info(),
        a.perpetuals.to_account_info(),
        a.pool.to_account_info(),
        a.position.to_account_info(),
        a.position_request.to_account_info(),
        a.custody.to_account_info(),
        a.custody_doves_price_account.to_account_info(),
        a.custody_pythnet_price_account.to_account_info(),
        a.jupiter_program.to_account_info(),
        a.user.to_account_info(),
    ];
    let user_key = a.user.key();
    let seeds: &[&[u8]] = &[OWNER_SEED, user_key.as_ref(), &[ctx.bumps.owner]];
    invoke_signed(&ix, &infos, &[seeds])?;
    msg!("probe_update_trigger: CPI OK");
    Ok(())
}

// ---------------------------------------------------------------- close request

#[derive(Accounts)]
pub struct ProbeClose<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    /// CHECK: PDA owner
    #[account(seeds = [OWNER_SEED, user.key().as_ref()], bump)]
    pub owner: UncheckedAccount<'info>,
    /// CHECK: owner ata
    #[account(mut)]
    pub owner_ata: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    #[account(mut)]
    pub pool: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    #[account(mut)]
    pub position_request: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    #[account(mut)]
    pub position_request_ata: UncheckedAccount<'info>,
    /// CHECK: Jupiter-owned
    pub position: UncheckedAccount<'info>,
    /// CHECK: mint
    pub mint: UncheckedAccount<'info>,
    /// CHECK: token program
    pub token_program: UncheckedAccount<'info>,
    /// CHECK: system program
    pub system_program: UncheckedAccount<'info>,
    /// CHECK: ata program
    pub associated_token_program: UncheckedAccount<'info>,
    /// CHECK: event authority
    pub event_authority: UncheckedAccount<'info>,
    /// CHECK: Jupiter program
    pub jupiter_program: UncheckedAccount<'info>,
}

pub fn handle_probe_close(ctx: Context<ProbeClose>) -> Result<()> {
    require_keys_eq!(ctx.accounts.jupiter_program.key(), JUPITER_PERPS, ProbeError::WrongProgram);

    let data = IX_CLOSE_REQ2.to_vec();
    let a = &ctx.accounts;
    // keeper (optional signer) omitted -> owner must sign
    let spec: Vec<(Pubkey, bool, bool)> = vec![
        (a.owner.key(), true, true),
        (a.owner_ata.key(), true, false),
        (a.pool.key(), true, false),
        (a.position_request.key(), true, false),
        (a.position_request_ata.key(), true, false),
        (a.position.key(), false, false),
        (a.mint.key(), false, false),
        (a.token_program.key(), false, false),
        (a.system_program.key(), false, false),
        (a.associated_token_program.key(), false, false),
        (a.event_authority.key(), false, false),
        (a.jupiter_program.key(), false, false),
    ];
    let ix = Instruction { program_id: JUPITER_PERPS, accounts: metas(&spec), data };

    let infos = [
        a.owner.to_account_info(),
        a.owner_ata.to_account_info(),
        a.pool.to_account_info(),
        a.position_request.to_account_info(),
        a.position_request_ata.to_account_info(),
        a.position.to_account_info(),
        a.mint.to_account_info(),
        a.token_program.to_account_info(),
        a.system_program.to_account_info(),
        a.associated_token_program.to_account_info(),
        a.event_authority.to_account_info(),
        a.jupiter_program.to_account_info(),
        a.user.to_account_info(),
    ];
    let user_key = a.user.key();
    let seeds: &[&[u8]] = &[OWNER_SEED, user_key.as_ref(), &[ctx.bumps.owner]];
    invoke_signed(&ix, &infos, &[seeds])?;
    msg!("probe_close: CPI to closePositionRequest2 OK");
    Ok(())
}

// ---------------------------------------------------------------- noop (control)

#[derive(Accounts)]
pub struct Noop<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
}

pub fn handle_noop(_ctx: Context<Noop>) -> Result<()> {
    Ok(())
}

#[error_code]
pub enum ProbeError {
    #[msg("jupiter_program account is not the Jupiter Perps program")]
    WrongProgram,
}


/// Generic CPI proxy: forwards `remaining_accounts` verbatim to Jupiter and signs
/// for the `owner` PDA. Research harness only — used to probe instruction layouts
/// without a rebuild per attempt.
#[derive(Accounts)]
pub struct ProbeRaw<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    /// CHECK: PDA that owns the position
    #[account(mut, seeds = [b"probe-owner", user.key().as_ref()], bump)]
    pub owner: UncheckedAccount<'info>,
}

pub fn handle_probe_raw(ctx: Context<ProbeRaw>, disc: [u8; 8], data: Vec<u8>) -> Result<()> {
    let mut metas = Vec::with_capacity(ctx.remaining_accounts.len());
    let mut infos = Vec::with_capacity(ctx.remaining_accounts.len());
    let owner_key = ctx.accounts.owner.key();
    for ai in ctx.remaining_accounts.iter() {
        metas.push(AccountMeta {
            pubkey: ai.key(),
            is_signer: ai.is_signer || ai.key() == owner_key,
            is_writable: ai.is_writable,
        });
        infos.push(ai.to_account_info());
    }
    let mut full = disc.to_vec();
    full.extend_from_slice(&data);
    let ix = Instruction { program_id: JUPITER_PERPS, accounts: metas, data: full };
    let user_key = ctx.accounts.user.key();
    let seeds: &[&[u8]] = &[b"probe-owner", user_key.as_ref(), &[ctx.bumps.owner]];
    invoke_signed(&ix, &infos, &[seeds])?;
    msg!("probe_raw: CPI OK disc={:?}", disc);
    Ok(())
}

#[program]
pub mod perp_probe {
    use super::*;

    pub fn probe_raw(ctx: Context<ProbeRaw>, disc: [u8; 8], data: Vec<u8>) -> Result<()> {
        handle_probe_raw(ctx, disc, data)
    }

    pub fn noop(ctx: Context<Noop>) -> Result<()> {
        handle_noop(ctx)
    }
    pub fn probe_increase(ctx: Context<ProbeIncrease>, args: ProbeIncreaseArgs) -> Result<()> {
        handle_probe_increase(ctx, args)
    }
    pub fn probe_decrease(ctx: Context<ProbeDecrease>, args: ProbeDecreaseArgs) -> Result<()> {
        handle_probe_decrease(ctx, args)
    }
    pub fn probe_update_trigger(
        ctx: Context<ProbeUpdateTrigger>,
        size_usd_delta: u64,
        trigger_price: u64,
    ) -> Result<()> {
        handle_probe_update_trigger(ctx, size_usd_delta, trigger_price)
    }
    pub fn probe_close(ctx: Context<ProbeClose>) -> Result<()> {
        handle_probe_close(ctx)
    }
}
