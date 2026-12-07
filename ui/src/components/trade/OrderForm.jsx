import { useEffect, useMemo, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { useMountedWallet } from "@/lib/useMountedWallet";
import { toast } from "sonner";
import { priceUsdToTicksWithMarketParams, executionPriceFromSlippageBps } from "@ellipsis-labs/rise";
import { fmtNum } from "@/data/demo";
import { MARKETS } from "@/lib/markets";
import { useMarket } from "@/components/market/MarketContext";
import MarketSelector from "@/components/market/MarketSelector";
import TokenIcon from "@/components/shared/TokenIcon";
import LeveragePicker from "@/components/trade/order/LeveragePicker";
import MarginModeControl from "@/components/trade/order/MarginModeControl";
import OrderSideSwitch from "@/components/trade/order/OrderSideSwitch";
import OrderSummary from "@/components/trade/order/OrderSummary";
import OrderTypeSelect from "@/components/trade/order/OrderTypeSelect";
import OrderPreviewModal from "@/components/trade/order/OrderPreviewModal";
import SizeField from "@/components/trade/order/SizeField";
import TpSlFields from "@/components/trade/order/TpSlFields";
import TriggerFields from "@/components/trade/order/TriggerFields";
import TrailingFields from "@/components/trade/order/TrailingFields";
import IcebergFields from "@/components/trade/order/IcebergFields";
import ChaseFields from "@/components/trade/order/ChaseFields";
import FeeBadge, { VENUE_TAKER_FEE, VENUE_MAKER_FEE } from "@/components/trade/order/FeeBadge";
import { sessionKey, useSessionKey } from "@/components/trade/order/SessionBanner";
import { STRATEGIES } from "@/lib/strategies";
import {
  BUILDER_FEE_BPS,
  SESSION_PUBKEY,
  FLOAT_USD_DEFAULT,
  FLOAT_USD_MIN,
  buildDeposit,
  buildMarketOrder,
  buildLimitOrder,
  buildConditionalOrder,
  buildSessionAuthorization,
  feeInfo,
  marketParams,
  sendWithWallet,
  usdToLamports,
} from "@/lib/phoenix";
import { COLLATERAL, baseUnitsToUi, useCollateralBalances } from "@/lib/collateral";

const DEFAULT_SLIPPAGE_BPS = 50;

function shortSig(sig) {
  return sig ? `${sig.slice(0, 6)}…${sig.slice(-6)}` : "";
}

export default function OrderForm({ onPlace, buyingPowerUsd = 0 }) {
  const { market, marks } = useMarket();
  const { connection } = useConnection();
  const wallet = useMountedWallet();
  const connected = wallet.connected;

  const [side, setSide] = useState("long");
  const [type, setType] = useState("market");
  const [leverage, setLeverage] = useState(20);
  const [marginMode, setMarginMode] = useState("cross");
  const [size, setSize] = useState(5000);
  const [limitDraft, setLimitDraft] = useState(null);
  const [postOnly, setPostOnly] = useState(false);
  const [reduceOnly, setReduceOnly] = useState(false);
  const [tpSl, setTpSl] = useState(false);
  const [tp, setTp] = useState("");
  const [sl, setSl] = useState("");
  const [trigger, setTrigger] = useState("");
  const [trailMode, setTrailMode] = useState("stop");
  const [trailDistBps, setTrailDistBps] = useState(200);
  const [trailActivation, setTrailActivation] = useState("");
  const [iceTotal, setIceTotal] = useState(5000);
  const [iceSlice, setIceSlice] = useState(500);
  const [iceLimit, setIceLimit] = useState("");
  const [chaseMax, setChaseMax] = useState(100);
  const [chaseStep, setChaseStep] = useState(25);
  const [marketOpen, setMarketOpen] = useState(false);
  const [phase, setPhase] = useState("idle");
  const [status, setStatus] = useState(null);
  const [preview, setPreview] = useState(null);
  const [sessionVersion, setSessionVersion] = useState(0);
  // Margin source chosen in the confirmation card: "existing" uses whatever
  // collateral is already in the trader account; SOL/USDC bundles a deposit
  // of the required margin atomically with the order (one signature).
  const [marginToken, setMarginToken] = useState("existing");

  useEffect(() => {
    setLimitDraft(null);
    setTp("");
    setSl("");
    setTrigger("");
    setPreview(null);
    setTrigger("");
    setTrailActivation("");
    setIceLimit("");
    setPhase("idle");
    setStatus(null);
  }, [market.symbol, type, side]);

  const session = useSessionKey(sessionVersion);
  const meta = STRATEGIES[type];
  const isLong = side === "long";
  const activeLeverage = Math.min(leverage, market.maxLeverage);
  const notional = Number(type === "iceberg" ? iceTotal : size) || 0;
  const solMark = marks?.SOL?.price ?? MARKETS.find((m) => m.base === "SOL")?.fallbackPrice ?? 0;
  const limitPrice = limitDraft ?? String(market.markPrice);
  const price = type === "limit" ? Number(limitPrice) || market.markPrice : market.markPrice;
  const margin = notional / activeLeverage;

  const feeKind = type === "market" || (type === "limit" && !postOnly)
    ? "direct"
    : type === "limit" && postOnly
      ? "none"
      : type === "iceberg"
        ? "none"
        : type === "chase"
          ? "partial"
          : "t1";
  const wrapped = feeKind === "direct" || feeKind === "t1" || feeKind === "partial";
  const venueFee = notional * (postOnly || type === "iceberg" ? VENUE_MAKER_FEE : VENUE_TAKER_FEE);
  const builderFee = feeKind === "none" ? 0 : (notional * BUILDER_FEE_BPS) / 10_000;

  function fail(message) {
    setPhase("idle");
    setStatus({ ok: false, message });
    return { ok: false, message };
  }

  function validate() {
    if (!connected) return "Connect a wallet to place orders.";
    if (!(notional > 0)) return "Enter a size above zero.";
    if (type === "limit" && !(Number(limitPrice) > 0)) return "Enter a limit price above zero.";
    if ((type === "stop" || type === "take-profit") && !(Number(trigger) > 0))
      return "Enter a trigger price above zero.";
    if (type === "stop" || type === "take-profit") {
      const t = Number(trigger);
      const below = t < market.markPrice;
      if (type === "stop" && (isLong ? !below : below))
        return isLong ? "Long stop must sit below the mark." : "Short stop must sit above the mark.";
      if (type === "take-profit" && (isLong ? below : !below))
        return isLong ? "Long take-profit must sit above the mark." : "Short take-profit must sit below the mark.";
    }
    if (meta.needsSession && !sessionKey()) return "Authorize the session key first.";
    if (type === "trailing" && trailMode === "take-profit" && trailActivation !== "" && !(Number(trailActivation) > 0))
      return "Enter a valid activation price.";
    if (type === "iceberg" && (!(Number(iceTotal) > 0) || !(Number(iceSlice) > 0)))
      return "Enter a total and a slice size above zero.";
    return null;
  }

  async function toBaseUnits(usd, refPrice) {
    return String(usd / refPrice);
  }

  async function ticks(usd) {
    const params = await marketParams(market.symbol);
    return priceUsdToTicksWithMarketParams(usd, params);
  }

  async function buildIxs() {
    const authority = wallet.publicKey.toBase58();
    const symbol = market.symbol.replace("-PERP", "");
    const baseUnits = await toBaseUnits(notional, price);

    if (type === "market") {
      return {
        ixs: [await buildMarketOrder({ authority, symbol, side, direction: reduceOnly ? "exit" : "entry", baseUnits, reduceOnly })],
        detail: `Market ${side} ${fmtNum(notional)} USDC${reduceOnly ? " (reduce-only)" : ""}`,
      };
    }
    if (type === "limit") {
      const ixs = [await buildLimitOrder({ authority, symbol, side, direction: reduceOnly ? "exit" : "entry", priceUsd: String(price), baseUnits, postOnly, reduceOnly })];
      if (tpSl && (tp || sl)) {
        const params = await marketParams(symbol);
        if (tp) {
          const t = await ticks(tp);
          ixs.push(await buildConditionalOrder({
            authority, symbol, kind: "take-profit", side,
            triggerPriceTicks: t,
            executionPriceTicks: isLong ? t : await ticks(Number(tp) * 0.99),
          }));
        }
        if (sl) {
          const t = await ticks(sl);
          ixs.push(await buildConditionalOrder({
            authority, symbol, kind: "stop", side,
            triggerPriceTicks: t,
            executionPriceTicks: isLong
              ? executionPriceFromSlippageBps(t, 1, DEFAULT_SLIPPAGE_BPS)
              : t,
          }));
        }
        void params;
      }
      return { ixs, detail: `Limit ${side} ${fmtNum(notional)} USDC @ ${fmtNum(price, market.dp ?? 2)}${postOnly ? " (post-only)" : ""}` };
    }
    if (type === "stop" || type === "take-profit") {
      const t = await ticks(trigger);
      const ix = await buildConditionalOrder({
        authority, symbol, kind: type === "stop" ? "stop" : "take-profit", side,
        triggerPriceTicks: t,
        executionPriceTicks: type === "stop"
          ? executionPriceFromSlippageBps(t, isLong ? 1 : 0, DEFAULT_SLIPPAGE_BPS)
          : t,
      });
      return { ixs: [ix], detail: `${meta.label} ${side} @ ${fmtNum(Number(trigger), market.dp ?? 2)} (full position)` };
    }
    if (type === "trailing") {
      // Owner-signed initial leg at the current trail position; the session
      // service ratchets it from there.
      const ref = trailMode === "stop"
        ? (isLong ? price * (1 - trailDistBps / 10_000) : price * (1 + trailDistBps / 10_000))
        : Number(trailActivation) || price;
      const t = await ticks(ref);
      const ix = await buildConditionalOrder({
        authority, symbol,
        kind: trailMode === "stop" ? "stop" : "take-profit", side,
        triggerPriceTicks: t,
        executionPriceTicks: trailMode === "stop"
          ? executionPriceFromSlippageBps(t, isLong ? 1 : 0, DEFAULT_SLIPPAGE_BPS)
          : t,
      });
      return { ixs: [ix], detail: `Trailing ${trailMode} ${side}, ${trailDistBps} bps from ${fmtNum(ref, market.dp ?? 2)}` };
    }
    return { ixs: [], detail: "" };
  }

  async function authorizeSession() {
    if (!connected) return fail("Connect a wallet first.");
    if (!SESSION_PUBKEY) return fail("Session service not configured.");
    // Fee float: USD-denominated at delegation time so it survives SOL moves.
    const floatLamports = Math.max(
      usdToLamports(FLOAT_USD_MIN, solMark),
      usdToLamports(FLOAT_USD_DEFAULT, solMark),
    );
    setPhase("signing");
    setStatus({ ok: true, message: "Authorizing session in wallet…" });
    try {
      const balance = await connection.getBalance(wallet.publicKey).catch(() => null);
      // getBalance is bigint under web3.js v2+ — compare as Number.
      if (balance !== null && Number(balance) < floatLamports + 10_000) {
        return fail(`Insufficient SOL: need ~$${FLOAT_USD_DEFAULT.toFixed(2)} for the fee float plus tx fee.`);
      }
      const ixs = await buildSessionAuthorization({
        authority: wallet.publicKey.toBase58(),
        sessionKey: SESSION_PUBKEY,
        expiresAt: Math.floor(Date.now() / 1000) + 30 * 24 * 3600,
        actions: 500,
        floatLamports,
      });
      const sig = await sendWithWallet({ wallet, ixs, connection });
      try {
        localStorage.setItem("stratium.session", JSON.stringify({ sessionKey: SESSION_PUBKEY, expiresAt: Math.floor(Date.now() / 1000) + 30 * 24 * 3600, sig }));
      } catch { /* ignore */ }
      setSessionVersion((v) => v + 1);
      setPhase("idle");
      setStatus({ ok: true, message: `Session authorized + $${FLOAT_USD_DEFAULT.toFixed(2)} fee float attached.`, sig });
      return { ok: true, sig };
    } catch (e) {
      return fail(e?.message ?? String(e));
    }
  }

  function previewRows() {
    const dp = market.dp ?? 2;
    const rows = [
      { label: "Market", value: market.symbol },
      { label: "Side", value: `${isLong ? "Long" : "Short"}${reduceOnly ? " · reduce-only" : ""}`, accent: isLong ? "text-[#00c087]" : "text-[#ff4d4d]" },
      { label: "Type", value: `${meta.label}${postOnly && type === "limit" ? " · post-only" : ""}` },
    ];
    if (type === "limit") rows.push({ label: "Limit price", value: fmtNum(Number(limitPrice) || market.markPrice, dp) });
    if (type === "stop" || type === "take-profit") rows.push({ label: "Trigger", value: fmtNum(Number(trigger), dp) });
    if (type === "trailing") {
      rows.push({ label: "Trail", value: `${trailMode === "stop" ? "Stop" : "Take-profit"} · ${trailDistBps} bps` });
      rows.push({ label: "Activation", value: trailMode === "take-profit" && trailActivation !== "" ? fmtNum(Number(trailActivation), dp) : "immediate" });
    }
    if (type === "limit" && tpSl && (tp || sl)) {
      rows.push({ label: "Bracket", value: [tp ? `TP ${fmtNum(Number(tp), dp)}` : null, sl ? `SL ${fmtNum(Number(sl), dp)}` : null].filter(Boolean).join(" · ") });
    }
    rows.push(
      { label: "Size", value: `${fmtNum(notional)} USDC` },
      { label: "Leverage", value: `${activeLeverage}x ${marginMode}` },
      { label: "Margin", value: `${fmtNum(margin)} USDC` },
      { label: "Est. venue fee", value: `${fmtNum(venueFee)} USDC` },
      { label: "Builder fee", value: `${fmtNum(builderFee)} USDC · ${feeInfo(feeKind).label}` },
      { label: "Route", value: wrapped ? "Flight-wrapped" : "Native" },
    );
    return rows;
  }

  // Margin funding for the confirmation card. "existing" places the order
  // against collateral already in the trader account; SOL/USDC bundles a
  // deposit of exactly the required margin atomically before the order in
  // one signature. Only SOL (via SOL mark) and USDC (1:1) have exact prices
  // here — other whitelisted tokens are deposited via the Deposit modal.
  const { balances: walletBalances, loading: balancesLoading } = useCollateralBalances(connected);
  const fundingOptions = useMemo(() => {
    const balOf = (sym) => {
      const entry = walletBalances?.[sym];
      if (!entry) return null;
      return baseUnitsToUi(entry.raw ?? 0n, entry.decimals ?? 9);
    };
    const needFor = (sym) => {
      if (sym === "SOL") return solMark > 0 ? margin / solMark : null;
      if (sym === "USDC") return margin;
      return null;
    };
    return ["SOL", "USDC"].map((sym) => {
      const metaC = COLLATERAL.find((c) => c.symbol === sym);
      const need = needFor(sym);
      const have = balOf(sym);
      const needBase = need == null ? null : BigInt(Math.max(0, Math.floor(need * 10 ** (metaC?.decimals ?? 9))));
      const haveBase = walletBalances?.[sym] ? BigInt(walletBalances[sym].raw ?? 0n) : null;
      // SOL deposits leave a dust buffer for the tx fee itself.
      const short = needBase == null || haveBase == null ? null : sym === "SOL" ? needBase + 20_000n > haveBase : needBase > haveBase;
      return { symbol: sym, decimals: metaC?.decimals ?? 9, mint: metaC?.mint ?? null, need, have, ok: short === false, short, loading: balancesLoading && have == null };
    });
  }, [walletBalances, balancesLoading, margin, solMark]);

  const fundingChoice = marginToken === "existing" ? null : fundingOptions.find((o) => o.symbol === marginToken) ?? null;
  const fundingProblem = (() => {
    if (!fundingChoice) return null;
    if (fundingChoice.have == null) return null; // balances still loading; rechecked at confirm
    if (fundingChoice.need == null || !(fundingChoice.need > 0)) return null;
    if (fundingChoice.short) return `Insufficient ${fundingChoice.symbol} in wallet for the ${fmtNum(margin)} USDC margin.`;
    return null;
  })();

  async function submit() {
    const problem = validate();
    if (problem) {
      toast.error("Order invalid", { description: problem });
      return fail(problem);
    }
    if (type === "iceberg" || type === "chase") {
      const record = {
        symbol: market.symbol, side, type, size: notional, price,
        leverage: activeLeverage, marginMode, status: "Armed (session)",
        strategy: meta.label, feeKind, wrapped, detail: type === "iceberg"
          ? `Iceberg: ${Math.ceil(notional / (Number(iceSlice) || notional))} slices`
          : `Chase: up to ${chaseMax} bps in ${chaseStep} bps steps`,
        ts: Date.now(),
      };
      onPlace(record);
      toast.success(`${meta.label} armed`, { description: "The session service runs the loop." });
      setStatus({ ok: true, message: "Armed — the session service runs the loop." });
      return { ok: true };
    }
    setPhase("building");
    setStatus({ ok: true, message: "Building instructions…" });
    try {
      const { ixs, detail } = await buildIxs();
      setMarginToken("existing");
      setPreview({ ixs, detail, side, strategy: meta.label, rows: previewRows() });
      setPhase("preview");
      setStatus({ ok: true, message: "Review the order, then confirm." });
      return { ok: true, preview: true };
    } catch (e) {
      const message = /rejected|denied|cancelled/i.test(e?.message ?? "") ? "Signature rejected in wallet." : (e?.message ?? String(e));
      toast.error("Order failed", { description: message.slice(0, 200) });
      return fail(message.slice(0, 300));
    }
  }

  async function confirmPreview() {
    if (!preview) return fail("Nothing to confirm.");
    if (fundingProblem) {
      toast.error("Insufficient balance", { description: fundingProblem });
      return fail(fundingProblem);
    }
    setPhase("signing");
    setStatus({ ok: true, message: "Sign in your wallet…" });
    try {
      let ixs = preview.ixs;
      let detail = preview.detail;
      // Bundle the margin deposit atomically before the order when the user
      // picked a funding token in the confirmation card.
      if (fundingChoice && fundingChoice.need > 0) {
        const amountBaseUnits = BigInt(Math.max(1, Math.floor(fundingChoice.need * 10 ** fundingChoice.decimals)));
        const haveBase = walletBalances?.[fundingChoice.symbol] ? BigInt(walletBalances[fundingChoice.symbol].raw ?? 0n) : null;
        const needBase = fundingChoice.symbol === "SOL" ? amountBaseUnits + 20_000n : amountBaseUnits;
        if (haveBase != null && needBase > haveBase) throw new Error(`Insufficient ${fundingChoice.symbol} in wallet for the margin deposit.`);
        const depositIxs = await buildDeposit({
          authority: wallet.publicKey.toBase58(),
          symbol: fundingChoice.symbol,
          mint: fundingChoice.mint,
          amountBaseUnits,
        });
        ixs = [...depositIxs, ...preview.ixs];
        detail = `Fund ${fmtNum(fundingChoice.need, fundingChoice.symbol === "USDC" ? 2 : 4)} ${fundingChoice.symbol} margin + ${preview.detail}`;
      }
      const sig = await sendWithWallet({ wallet, ixs, connection });
      setPreview(null);
      setPhase("idle");
      setStatus({ ok: true, message: "Confirmed on mainnet.", sig });
      onPlace({
        symbol: market.symbol, side, type, size: notional, price,
        leverage: activeLeverage, marginMode, reduceOnly,
        status: "Confirmed", strategy: meta.label, feeKind, wrapped,
        detail, sig, ts: Date.now(),
      });
      toast.success(`${market.symbol} · ${side} ${fmtNum(notional)} USDC`, {
        description: `${detail} · ${shortSig(sig)}`,
      });
      return { ok: true, sig };
    } catch (e) {
      const message = /rejected|denied|cancelled/i.test(e?.message ?? "") ? "Signature rejected in wallet." : (e?.message ?? String(e));
      toast.error("Order failed", { description: message.slice(0, 200) });
      return fail(message.slice(0, 300));
    }
  }

  function cancelPreview() {
    setPreview(null);
    setPhase("idle");
    setStatus(null);
  }

  const busy = phase === "building" || phase === "signing" || preview !== null;
  const needSession = meta.needsSession;
  const hasSession = !!session;
  const submitLabel = !connected
    ? "Connect a wallet to trade"
    : type === "iceberg" || type === "chase"
      ? hasSession ? `Arm ${meta.label}` : `Authorize session to arm ${meta.label}`
      : needSession && !hasSession
        ? `Authorize session to place ${meta.label}`
        : `Place ${isLong ? "long" : "short"} ${meta.label.toLowerCase()} order`;

  return (
    <section className="flex flex-col overflow-hidden rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-2.5">
      <div className="flex items-center justify-between pb-2">
        <span className="flex items-center gap-1.5 text-[12px] font-medium">
          <TokenIcon base={market.base} glyph={market.icon} tint={market.iconTint} size={18} />
          {market.symbol.replace("-PERP", "")}
        </span>
        <span className={`tnum text-[12px] ${market.live === false ? "text-white/40" : ""}`}>
          {fmtNum(market.markPrice, market.dp)}
          {market.live === false && <span className="ml-1 text-[9px] text-white/30">cached</span>}
        </span>
      </div>

      <OrderSideSwitch value={side} onChange={setSide} />

      <div className="mt-2">
        <OrderTypeSelect value={type} onChange={setType} />
      </div>

      <div className="mt-2 flex items-center gap-1.5">
        <LeveragePicker value={activeLeverage} onChange={setLeverage} maxLeverage={market.maxLeverage} />
        <MarginModeControl value={marginMode} onChange={setMarginMode} />
      </div>

      {type === "limit" && (
        <div className="mt-2">
          <div className="flex items-center justify-between">
            <label className="text-[11px] text-white/40" htmlFor="limit-price">Limit price</label>
            <button type="button" onClick={() => setLimitDraft(String(market.markPrice))} className="text-[10.5px] text-white/40 hover:text-white/70">
              Use mark
            </button>
          </div>
          <div className="relative mt-1">
            <input id="limit-price" inputMode="decimal" value={limitPrice}
              onChange={(event) => setLimitDraft(event.target.value)}
              className="tnum w-full rounded-lg border border-white/10 bg-white/[0.03] py-1.5 pl-3 pr-14 text-[12.5px] text-white outline-none focus:border-white/25" />
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-[10.5px] text-white/35">USDC</span>
          </div>
          <button type="button" onClick={() => setPostOnly(!postOnly)}
            className={`mt-2 flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[10.5px] ${postOnly ? "border-[#00c087]/40 bg-[#00c087]/10 text-[#00c087]" : "border-white/10 text-white/45 hover:border-white/25"}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${postOnly ? "bg-[#00c087]" : "bg-white/20"}`} />
            Post-only (native, no builder fee)
          </button>
        </div>
      )}

      {(type === "stop" || type === "take-profit") && (
        <div className="mt-2">
          <TriggerFields kind={type} side={side} mark={market.markPrice} trigger={trigger} onTrigger={setTrigger} />
        </div>
      )}

      {type !== "trailing" && type !== "iceberg" && type !== "chase" && (
        <div className="mt-2">
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="text-white/35">Est. buying power</span>
            <span className="tnum text-white/70">{fmtNum(buyingPowerUsd)} USDC</span>
          </div>
          <div className="mt-2">
            <SizeField value={size} onChange={setSize} max={Math.floor(buyingPowerUsd)} price={price} market={market} />
          </div>
        </div>
      )}

      {type === "trailing" && (
        <div className="mt-2 space-y-2">
          <TrailingFields mode={trailMode} onMode={setTrailMode} distanceBps={trailDistBps}
            onDistanceBps={setTrailDistBps} activation={trailActivation} onActivation={setTrailActivation}
            session={session} onAuthorize={authorizeSession} authorizing={phase === "signing"} authError={status && !status.ok ? status.message : null} />
          <SizeField value={size} onChange={setSize} max={Math.floor(buyingPowerUsd)} price={price} market={market} />
        </div>
      )}

      {type === "iceberg" && (
        <div className="mt-2">
          <IcebergFields total={iceTotal} onTotal={setIceTotal} slice={iceSlice} onSlice={setIceSlice}
            limitPrice={iceLimit} onLimitPrice={setIceLimit} mark={market.markPrice}
            session={session} onAuthorize={authorizeSession} authorizing={phase === "signing"} authError={status && !status.ok ? status.message : null} />
        </div>
      )}

      {type === "chase" && (
        <div className="mt-2 space-y-2">
          <ChaseFields maxDistanceBps={chaseMax} onMaxDistanceBps={setChaseMax} stepBps={chaseStep}
            onStepBps={setChaseStep} session={session} onAuthorize={authorizeSession}
            authorizing={phase === "signing"} authError={status && !status.ok ? status.message : null} />
          <SizeField value={size} onChange={setSize} max={Math.floor(buyingPowerUsd)} price={price} market={market} />
        </div>
      )}

      {(type === "market" || type === "limit") && (
        <div className="mt-2 flex gap-1.5">
          <button type="button" onClick={() => setReduceOnly(!reduceOnly)}
            className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[10.5px] ${reduceOnly ? "border-[#00c087]/40 bg-[#00c087]/10 text-[#00c087]" : "border-white/10 text-white/45 hover:border-white/25"}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${reduceOnly ? "bg-[#00c087]" : "bg-white/20"}`} />
            Reduce only
          </button>
          {type === "limit" && (
            <button type="button" onClick={() => setTpSl(!tpSl)}
              className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[10.5px] ${tpSl ? "border-[#00c087]/40 bg-[#00c087]/10 text-[#00c087]" : "border-white/10 text-white/45 hover:border-white/25"}`}>
              <span className={`h-1.5 w-1.5 rounded-full ${tpSl ? "bg-[#00c087]" : "bg-white/20"}`} />
              TP / SL
            </button>
          )}
        </div>
      )}

      {tpSl && type === "limit" && (
        <TpSlFields side={side} entry={price} notional={notional} margin={margin}
          tp={tp} sl={sl} onTp={setTp} onSl={setSl} market={market} />
      )}

      <div className="mt-2">
        <FeeBadge feeKind={feeKind} wrapped={wrapped} notional={notional} />
      </div>

      <button type="button" onClick={submit} disabled={busy || !notional}
        className={`mt-2.5 w-full rounded-lg py-2.5 text-[12.5px] font-semibold text-black transition-all active:scale-[0.995] disabled:opacity-40 ${
          isLong ? "bg-[#00c087] hover:bg-[#00d394]" : "bg-[#ff4d4d] hover:bg-[#ff6262]"}`}>
        {busy ? (phase === "building" ? "Building…" : phase === "preview" ? "Reviewing…" : "Check your wallet…") : submitLabel}
      </button>

      {status && (
        <p className={`mt-2 text-[11px] leading-relaxed ${status.ok ? "text-white/50" : "text-[#ff6b6b]"}`}>
          {status.message}
          {status.sig && (
            <>
              {" "}
              <a href={`https://solscan.io/tx/${status.sig}`} target="_blank" rel="noreferrer" className="text-[#4a9eff] hover:underline">
                {shortSig(status.sig)}
              </a>
            </>
          )}
        </p>
      )}

      <OrderSummary notional={notional} margin={margin} venueFee={venueFee}
        venueFeeLabel={postOnly || type === "iceberg" ? "Est. venue fee (maker)" : "Est. venue fee (taker)"}
        builderFee={builderFee} feeKind={feeKind} routeLabel={wrapped ? "Flight-wrapped" : "Native"} />

      {preview && (
        <OrderPreviewModal
          preview={preview}
          signing={phase === "signing"}
          onConfirm={confirmPreview}
          onCancel={cancelPreview}
          marginToken={marginToken}
          onMarginTokenChange={setMarginToken}
          fundingOptions={fundingOptions}
          fundingProblem={fundingProblem}
          marginUsd={margin}
        />
      )}

      <MarketSelector open={marketOpen} onOpenChange={setMarketOpen} />
    </section>
  );
}
