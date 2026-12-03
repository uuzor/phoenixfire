//! Auto-leverage.
//!
//! Phoenix has `WithdrawToTargetLeverage`, which takes the target leverage and
//! does the arithmetic on chain. Our job is only to decide *whether* to act and
//! to enforce a hard ceiling before anything is sent.

use crate::types::{Action, BPS};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LeverageError {
    /// Collateral is zero, so leverage is undefined.
    NoCollateral,
    /// Current leverage exceeds the configured ceiling.
    OverMax,
}

#[derive(Clone, Debug)]
pub struct AutoLeverage {
    /// Target leverage in bps, where 10_000 = 1x (so 20_000 = 2x).
    pub target_bps: u32,
    /// Hard ceiling. Anything above this is refused, not trimmed.
    pub max_bps: u32,
    /// Do nothing while within this band around the target.
    pub tolerance_bps: u32,
}

impl AutoLeverage {
    pub fn new(target_bps: u32, max_bps: u32, tolerance_bps: u32) -> Result<Self, &'static str> {
        if target_bps == 0 {
            return Err("target_bps must be non-zero");
        }
        if max_bps < target_bps {
            return Err("max_bps below target");
        }
        if tolerance_bps as u128 >= BPS {
            return Err("tolerance_bps out of range");
        }
        Ok(Self {
            target_bps,
            max_bps,
            tolerance_bps,
        })
    }

    /// Leverage in bps, saturated at `u32::MAX`.
    pub fn current_bps(
        &self,
        notional_usd: u64,
        collateral_usd: u64,
    ) -> Result<u32, LeverageError> {
        if collateral_usd == 0 {
            return Err(LeverageError::NoCollateral);
        }
        let lev = (notional_usd as u128 * BPS) / collateral_usd as u128;
        Ok(lev.min(u32::MAX as u128) as u32)
    }

    /// Collateral needed to sit exactly at the target.
    pub fn required_collateral(&self, notional_usd: u64) -> u64 {
        ((notional_usd as u128 * BPS) / self.target_bps as u128).min(u64::MAX as u128) as u64
    }

    /// `None` means "leave it alone". `Err(OverMax)` must block the trade.
    pub fn plan(
        &self,
        notional_usd: u64,
        collateral_usd: u64,
    ) -> Result<Option<Action>, LeverageError> {
        if notional_usd == 0 {
            return Ok(None);
        }
        let lev = self.current_bps(notional_usd, collateral_usd)?;
        if lev > self.max_bps {
            return Err(LeverageError::OverMax);
        }
        let diff = (lev as i64 - self.target_bps as i64).unsigned_abs() as u128;
        let deviation = (diff * BPS) / self.target_bps as u128;
        if deviation <= self.tolerance_bps as u128 {
            return Ok(None);
        }
        Ok(Some(Action::WithdrawToTargetLeverage {
            target_bps: self.target_bps,
        }))
    }
}
