import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useConnection } from "@solana/wallet-adapter-react";
import { useMountedWallet } from "@/lib/useMountedWallet";
import { toast } from "sonner";
import { priceUsdToTicksWithMarketParams, executionPriceFromSlippageBps } from "@ellipsis-labs/rise";
import { fmtNum } from "@/data/demo";
import { MARKETS, dpForPrice, marketBySymbol } from "@/lib/markets";
import { useMarket } from "@/components/market/MarketContext";
import MarketSelector from "@/components/market/MarketSelector";
import DepositModal from "@/components/shared/DepositModal";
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
  BUILDER,
  SESSION_PUBKEY,
  FLOAT_USD_DEFAULT,
  FLOAT_USD_MIN,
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
import { usePortfolio } from "@/lib/usePortfolio";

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
  // Token the user places the trade with (SOL or USDC). Picked in the form
  // before the preview; submit() refuses to build the preview until the
  // combined trader + wallet balance covers the required margin.
  const [tradeToken, setTradeToken] = useState("SOL");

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

  function fail(message, detail = null) {
    setPhase("idle");
    // Full preflight output goes to the console and the expandable status
    // block — the toast only ever shows the head line.
    if (detail) console.error("[stratium]", detail);
    setStatus({ ok: false, message, detail });
    return { ok: false, message };
  }

  // Venue minimum: 1 base lot per market. The SDK does NOT reject smaller
  // sizes — it builds a 0-lot instruction that fails on-chain and still
  // costs the user a tx fee — so the form blocks them first. For SOL
  // (2 base decimals) that's 0.01 SOL ≈ $0.59 at current marks: a $0.50
  // order cannot exist. Applies to reduce-only too (0 lots never fills).
  const minBase = 10 ** -market.baseLotsDecimals;
  const minNotional = minBase * price;
  const minDp = dpForPrice(minNotional);

  function validate() {
    if (!connected) return "Connect a wallet to place orders.";
    // The builder fee-collector wallet can never trade through its own
    // Flight route: its trader account IS the fee destination, so the fee
    // transfer would go from the account to itself (0x107 AccountDuplicate).
    if (wallet.publicKey?.toBase58() === BUILDER.authority) {
      return "This is the builder fee wallet — it can't pay fees to itself. Connect a different wallet to trade.";
    }
    if (!(notional > 0)) return "Enter a size above zero.";
    if (notional < minNotional) {
      return `Minimum order is ${minBase} ${market.base} (~$${fmtNum(minNotional, minDp)}).`;
    }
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
    if (type === "iceberg" && Number(iceSlice) < minNotional)
      return `Each slice must clear the minimum: ≥$${fmtNum(minNotional, minDp)} (~${minBase} ${market.base}).`;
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

  // Token gate, checked BEFORE the main preview builds. Only TRADER-account
  // collateral counts as margin — wallet funds cannot back a position until
  // deposited (counting the wallet is exactly what let a doomed $0.70 order
  // through to an on-chain MarginInsufficient, 0x5001). Trader spot balances
  // come from the chain (spotCollaterals via the live collateral registry);
  // wallet balances are shown for context only. Reduce-only exits need no
  // new margin and skip the gate.
  const portfolio = usePortfolio();
  const [depositOpen, setDepositOpen] = useState(false);
  const { balances: walletBalances, loading: balancesLoading } = useCollateralBalances(connected);
  const tradeTokenMeta = COLLATERAL.find((c) => c.symbol === tradeToken) ?? { decimals: tradeToken === "SOL" ? 9 : 6 };
  const tokenNeed = tradeToken === "SOL" ? (solMark > 0 ? margin / solMark : null) : margin;
  const traderRaw = portfolio.data?.spotBalances?.[tradeToken];
  const traderHave = typeof traderRaw === "number" ? traderRaw / 10 ** tradeTokenMeta.decimals : (portfolio.loading ? null : 0);
  const walletRaw = walletBalances?.[tradeToken];
  const walletHave = walletRaw ? baseUnitsToUi(walletRaw.raw ?? 0n, walletRaw.decimals ?? tradeTokenMeta.decimals) : (balancesLoading ? null : 0);

  function tokenGate() {
    if (reduceOnly) return null;
    if (!(tokenNeed > 0)) return null;
    if (traderHave == null) return "Reading on-chain balances — try again in a moment.";
    if (traderHave < tokenNeed) {
      const walletNote = walletHave != null && walletHave >= tokenNeed
        ? ` Your wallet holds ${fmtNum(walletHave, 4)} ${tradeToken} — deposit it to trade.`
        : "";
      return `Insufficient ${tradeToken} in your trader account: have ${fmtNum(traderHave, 4)}, need ~${fmtNum(tokenNeed, 4)}.${walletNote}`;
    }
    return null;
  }

  async function submit() {
    const problem = validate();
    if (problem) {
      toast.error("Order invalid", { description: problem });
      return fail(problem);
    }
    // Token gate: no preview until the chosen token covers the margin.
    const gateProblem = tokenGate();
    if (gateProblem) {
      toast.error(`Insufficient ${tradeToken}`, { description: gateProblem });
      return fail(gateProblem);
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
      setPreview({ ixs, detail: `${detail} · via ${tradeToken}`, side, strategy: meta.label, rows: previewRows() });
      setPhase("preview");
      setStatus({ ok: true, message: "Review the order, then confirm." });
      return { ok: true, preview: true };
    } catch (e) {
      const message = /rejected|denied|cancelled/i.test(e?.message ?? "") ? "Signature rejected in wallet." : (e?.message ?? String(e));
      toast.error("Order failed", { description: message.slice(0, 200) });
      return fail(message.slice(0, 300), String(e?.message ?? e));
    }
  }

  async function confirmPreview() {
    if (!preview) return fail("Nothing to confirm.");
    setPhase("signing");
    setStatus({ ok: true, message: "Sign in your wallet…" });
    try {
      const sig = await sendWithWallet({ wallet, ixs: preview.ixs, connection });
      setPreview(null);
      setPhase("idle");
      setStatus({ ok: true, message: "Confirmed on mainnet.", sig });
      onPlace({
        symbol: market.symbol, side, type, size: notional, price,
        leverage: activeLeverage, marginMode, reduceOnly,
        status: "Confirmed", strategy: meta.label, feeKind, wrapped,
        detail: preview.detail, sig, ts: Date.now(),
      });
      toast.success(`${market.symbol} · ${side} ${fmtNum(notional)} USDC`, {
        description: `${preview.detail} · ${shortSig(sig)}`,
      });
      return { ok: true, sig };
    } catch (e) {
      const message = /rejected|denied|cancelled/i.test(e?.message ?? "") ? "Signature rejected in wallet." : (e?.message ?? String(e));
      toast.error("Order failed", { description: message.slice(0, 200) });
      return fail(message.slice(0, 300), String(e?.message ?? e));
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

      {connected && wallet.publicKey?.toBase58() === BUILDER.authority && (
        <div className="mt-2 rounded-lg border border-[#ff6b6b]/30 bg-[#ff6b6b]/[0.07] px-3 py-2.5">
          <p className="text-[11.5px] font-medium text-[#ff6b6b]">Builder wallet connected</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-white/55">
            This wallet collects the Flight builder fees, so its trader account is
            the fee destination — it can&apos;t pay fees to itself. Connect any
            other wallet to trade.
          </p>
        </div>
      )}

      {connected && !portfolio.loading && !portfolio.exists && (
        <div className="mt-2 rounded-lg border border-[#f0b90b]/30 bg-[#f0b90b]/[0.07] px-3 py-2.5">
          <p className="text-[11.5px] font-medium text-[#f0b90b]">No trader collateral yet</p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-white/55">
            Orders need margin inside your Phoenix trader account — your wallet balance alone can't back a trade.
            Fund it in{" "}
            <Link to="/portfolio" className="font-medium text-[#4a9eff] hover:underline">
              Portfolio
            </Link>{" "}
            (takes one deposit), then come back to trade.
          </p>
        </div>
      )}

      <div className="mt-2">
        <OrderTypeSelect value={type} onChange={setType} />
      </div>

      <div className="mt-2 flex items-center gap-1.5">
        <LeveragePicker value={activeLeverage} onChange={setLeverage} maxLeverage={market.maxLeverage} />
        <MarginModeControl value={marginMode} onChange={setMarginMode} />
      </div>

      <div className="mt-2">
        <span className="text-[11px] text-white/40">Trade with</span>
        <div className="mt-1 grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Trade token">
          {["SOL", "USDC"].map((sym) => {
            const active = tradeToken === sym;
            const meta = COLLATERAL.find((c) => c.symbol === sym);
            return (
              <button
                key={sym}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setTradeToken(sym)}
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                  active ? "border-white/25 bg-white/[0.06]" : "border-white/10 hover:border-white/25"
                }`}
              >
                <TokenIcon base={sym} logoUri={meta?.logoUri} tint={meta?.displayColor} size={20} />
                <span>
                  <span className="block text-[12px] font-medium text-white/90">{sym}</span>
                  <span className="block text-[10px] text-white/35">{sym === "SOL" ? "Native" : "Stablecoin"}</span>
                </span>
                <span className={`ml-auto h-1.5 w-1.5 rounded-full ${active ? "bg-[#00c087]" : "bg-white/20"}`} />
              </button>
            );
          })}
        </div>
        <p className="tnum mt-1 text-[10.5px] text-white/35">
          {traderHave == null
            ? "Checking trader balance…"
            : <>Trader {fmtNum(traderHave, 4)} · Wallet {walletHave == null ? "…" : fmtNum(walletHave, 4)} {tradeToken} · need ~{fmtNum(tokenNeed ?? 0, 4)}</>}
          {reduceOnly && " · reduce-only skips this check"}
        </p>
        {connected && traderHave != null && tokenNeed > 0 && traderHave < tokenNeed && !reduceOnly && (
          <button
            type="button"
            onClick={() => setDepositOpen(true)}
            className="mt-1.5 w-full rounded-lg border border-white/15 py-1.5 text-[11px] font-medium text-white/70 transition-colors hover:border-white/30 hover:text-white"
          >
            Deposit {tradeToken} to trader account
          </button>
        )}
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
          <div className="mt-1 flex items-center justify-between text-[10.5px]">
            <span className="text-white/35">Min order (1 lot)</span>
            <span className="tnum text-white/70">{minBase} {market.base} (~${fmtNum(minNotional, minDp)})</span>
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
          <div className="flex items-center justify-between text-[10.5px]">
            <span className="text-white/35">Min order (1 lot)</span>
            <span className="tnum text-white/70">{minBase} {market.base} (~${fmtNum(minNotional, minDp)})</span>
          </div>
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
      {status && !status.ok && status.detail && (
        <details className="mt-1.5 rounded-lg border border-white/10 bg-white/[0.02] px-2.5 py-1.5">
          <summary className="cursor-pointer text-[10.5px] text-white/40 hover:text-white/70">
            Full error output (paste this when reporting)
          </summary>
          <pre className="mt-1.5 max-h-[180px] overflow-auto whitespace-pre-wrap break-words text-[10px] leading-relaxed text-white/55">
            {status.detail}
          </pre>
        </details>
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
        />
      )}

      <MarketSelector open={marketOpen} onOpenChange={setMarketOpen} />
      <DepositModal
        open={depositOpen}
        onOpenChange={setDepositOpen}
        onDone={() => portfolio.refetch?.()}
      />
    </section>
  );
}
