/**
 * Shared primitives for every strategy engine.
 *
 * Prices are bigint with 1e6 decimals. BPS is 10_000n, so 100% = 10_000 bps.
 * Ported from strategy_engine/src/types.rs. All u64 quantities are bigint;
 * u32/i64 quantities are number/bigint as noted. Fallible constructors throw
 * Error with the Rust validation message; the one meaningful nullable outcome
 * (AutoLeverage.plan) returns Action | null.
 */
export const BPS = 10000n;
/** Saturating u64 ceiling: mulBps clamps here exactly like the Rust cast. */
export const U64_MAX = (1n << 64n) - 1n;
/** Saturating u32 ceiling for leverage math. */
export const U32_MAX = 0xffff_ffff;
/** Oracle gate. Every engine input passes through this before it is trusted. */
export function gate(tick, now, maxAge, maxConfBps) {
    if (tick.price === 0n) {
        return "ZeroPrice";
    }
    if (tick.ts > now) {
        return "Future";
    }
    if (now - tick.ts > maxAge) {
        return "Stale";
    }
    if (tick.confBps > maxConfBps) {
        return "WideConfidence";
    }
    return null;
}
/**
 * Saturating bps multiply. Clamps at u64::MAX: `as u64` on an out-of-range
 * u128 would wrap silently, which once put a short's stop at half its entry
 * (audit A02). Bigint division truncates toward zero, matching Rust's `/`.
 */
export function mulBps(v, bps) {
    const r = (v * bps) / BPS;
    return r > U64_MAX ? U64_MAX : r;
}
/** u64 saturating add, mirroring Rust's `saturating_add`. */
export function satAdd(a, b) {
    const r = a + b;
    return r > U64_MAX ? U64_MAX : r;
}
//# sourceMappingURL=types.js.map