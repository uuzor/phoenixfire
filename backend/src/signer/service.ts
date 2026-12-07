/**
 * Signer service: the only thing that validates and signs.
 *
 * Mirrors signer/phoenix_signer.py as an HTTP API. The agent (or UI) sends
 * intents as JSON; this service validates, builds, signs with the session key
 * and submits. The trader wallet key is never here, so owner-signed paths do
 * not exist: a delegated permission must be usable or the intent is refused.
 *
 * Policy, all enforced here:
 *   * allowlist: place_stop, cancel_stop, ratchet_stop, reduce, place_tp
 *   * market reduces always carry a worst-price cap + cancel_existing
 *   * reduce size must not exceed the on-chain position
 *   * stops must sit on the correct side of the mark, at least minDistanceBps
 *   * ratchets must improve the live stop and go out as one atomic transaction
 *   * rate limit per minute
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { Connection, PublicKey } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import {
  getClient,
  getPlainClient,  getConnection,
  sessionWallet,
  withBudget,
  asAuth,
  asSymbol,
  type LocalSigner,
  sendWithWallet,
  buildDelegatedMarket,
  buildDelegatedConditional,
  buildCancelConditional,
  readTrader,
  readPermission,
  readConditionalLegs,
  type CondLeg,
  markPriceUsd,
  usdToTicks,
  SESSION_PERMISSION_BITS,
} from "./tx.js";
import { serviceMarket } from "./markets.js";
import {
  DEFAULT_POLICY,
  RateLimiter,
  checkPlaceStop,
  checkPlaceTp,
  checkRatchet,
  checkReduce,
  ladderSet,
  type PolicyConfig,
} from "./policy.js";
import type { SignerConfig } from "./config.js";

export interface Intent {
  kind: string;
  /** Trader wallet the intent acts on. Defaults to the service's configured
   * wallet (single-user mode); required in open mode. Delegation is verified
   * on-chain per intent, so a spoofed wallet fails closed. */
  wallet?: string;
  symbol?: string;
  side?: string;
  trigger?: number;
  size?: number;
  size_lots?: number;
  size_usd?: number;
  ref_price?: number;
  reduce_only?: boolean;
  [key: string]: unknown;
}

export interface IntentResult {
  allowed: boolean;
  reason: string;
  sig?: string;
  detail?: string;
  ts: number;
}

interface AlertRec {
  kind: string;
  msg: string;
  ctx: Record<string, unknown>;
  ts: number;
}

const LAMPORTS_PER_SOL = 1_000_000_000;
const SESSION_AUTH_EXPIRY_S = 30 * 24 * 3600;
const SESSION_AUTH_ACTIONS = 500;

export class SignerService {
  readonly sessionKey: string;
  private wallet!: LocalSigner;
  private connection: Connection;
  private policy: PolicyConfig = {
    ...DEFAULT_POLICY,
    exitLadderBps: [...DEFAULT_POLICY.exitLadderBps],
  };
  private limiters = new Map<string, RateLimiter>();
  /** In-memory tracking is per (wallet, symbol): the chain is the source of
   * truth, these maps just remember what this process placed. */
  private liveStops = new Map<string, bigint>();
  private tpLive = new Map<string, bigint>();
  private log: IntentResult[] = [];
  private alerts: AlertRec[] = [];
  private positionSeed = new Map<string, bigint>();

  private trackKey(wallet: string, symbol: string): string {
    return `${wallet}:${symbol}`;
  }

  private seedKey(wallet: string, assetId: number): string {
    return `${wallet}:${assetId}`;
  }

  private limiterFor(wallet: string): RateLimiter {
    let l = this.limiters.get(wallet);
    if (!l) {
      l = new RateLimiter(DEFAULT_POLICY.maxIntentsPerMin);
      this.limiters.set(wallet, l);
    }
    return l;
  }

  /** Resolve which trader wallet an intent or status read targets. Unknown
   * or missing wallets are denied, never defaulted silently. */
  private resolveWallet(intentWallet?: string): string {
    const raw = intentWallet ?? this.cfg.defaultWallet;
    if (!raw) throw new Error("no wallet: pass intent.wallet (or set TRADER_WALLET)");
    try {
      return new PublicKey(raw).toBase58();
    } catch {
      throw new Error(`unknown wallet ${String(raw).slice(0, 44)}`);
    }
  }

  constructor(private cfg: SignerConfig) {
    this.sessionKey = new PublicKey(ed25519.getPublicKey(cfg.sessionSecret.slice(0, 32))).toBase58();
    this.wallet = sessionWallet(cfg.sessionSecret, this.sessionKey);
    this.connection = getConnection(cfg);
  }

  // -- introspection ----------------------------------------------------

  async status(forWallet?: string) {
    const wallet = this.resolveWallet(forWallet);
    const client = getClient(this.cfg);
    const [trader, permission, legs] = await Promise.all([
      readTrader(this.connection, client, wallet).catch(() => null),
      readPermission(this.connection, wallet, this.sessionKey).catch(() => null),
      readConditionalLegs(this.connection, client, wallet).catch((): CondLeg[] => []),
    ]);
    const stops: Record<string, string> = {};
    const tps: Record<string, string> = {};
    for (const [k, v] of this.liveStops.entries()) {
      const [w, s] = k.split(":");
      if (w === wallet && s !== undefined) stops[s] = v.toString();
    }
    for (const [k, v] of this.tpLive.entries()) {
      const [w, s] = k.split(":");
      if (w === wallet && s !== undefined) tps[s] = v.toString();
    }
    return {
      ok: true,
      network: this.cfg.forkMode ? "fork" : "mainnet-beta",
      session: this.sessionKey,
      wallet,
      positions:
        trader == null
          ? null
          : Object.fromEntries([...trader.positions.entries()].map(([k, v]) => [String(k), v.toString()])),
      liveStops: stops,
      tpLive: tps,
      onchainLegs: legs,
      permission: permission && {
        bits: permission.bits.toString(),
        expiresAt: permission.expiresAt.toString(),
        actionsLeft: permission.actionsLeft.toString(),
      },
      recent: this.log.slice(-20),
      alerts: this.alerts.slice(-20),
    };
  }

  async health() {
    const bal = await this.connection.getBalance(new PublicKey(this.sessionKey)).catch((): null => null);
    return {
      session: this.sessionKey,
      wallet: this.cfg.defaultWallet,
      sessionLamports: bal === null ? null : bal.toString(),
      fork: this.cfg.forkMode,
    };
  }

  private async sessionBalance(): Promise<bigint | null> {
    try {
      return await this.connection.getBalance(new PublicKey(this.sessionKey));
    } catch {
      return null;
    }
  }

  // -- intent handling --------------------------------------------------

  async handle(raw: unknown): Promise<IntentResult> {
    const intent = (raw ?? {}) as Intent;
    const kind = typeof intent.kind === "string" ? intent.kind : "";
    if (!this.policy.allowed.has(kind)) return this.deny(`kind '${kind}' is not on the allowlist`);
    let wallet: string;
    try {
      wallet = this.resolveWallet(intent.wallet);
    } catch (e) {
      return this.deny(String((e as Error)?.message ?? e));
    }
    if (!this.limiterFor(wallet).take()) return this.deny("rate limit exceeded");

    const symbol = typeof intent.symbol === "string" ? intent.symbol.toUpperCase() : this.cfg.defaultSymbol;
    let market: ReturnType<typeof serviceMarket>;
    try {
      market = serviceMarket(symbol);
    } catch {
      return this.deny(`unknown market ${symbol}`);
    }
    const side = intent.side ?? this.cfg.defaultSide;
    if (side !== "long" && side !== "short") return this.deny("side must be long or short");

    if (this.cfg.forkMode) {
      try {
        await this.patchSlots([symbol]);
      } catch {
        /* best effort; chain errors surface per intent */
      }
    }

    switch (kind) {
      case "place_stop":
        return this.placeStop(intent, wallet, market.symbol, side);
      case "cancel_stop":
        return this.cancelStop(wallet, symbol);
      case "ratchet_stop":
        return this.ratchetStop(intent, wallet, market.symbol, side);
      case "reduce":
        return this.reduce(intent, wallet, market.symbol, side);
      case "place_tp":
        return this.placeTp(intent, wallet, market.symbol, side);
      default:
        return this.deny("unreachable");
    }
  }

  private deny(reason: string): IntentResult {
    const rec = { allowed: false, reason, ts: Date.now() };
    this.log.push(rec);
    if (this.log.length > 200) this.log.shift();
    return rec;
  }

  private allow(sig: string, detail = ""): IntentResult {
    const rec = { allowed: true, reason: "ok", sig, detail, ts: Date.now() };
    this.log.push(rec);
    if (this.log.length > 200) this.log.shift();
    return rec;
  }

  private alert(msg: string, ctx: Record<string, unknown> = {}): AlertRec {
    const rec = { kind: "alert", msg, ctx, ts: Date.now() };
    this.alerts.push(rec);
    if (this.alerts.length > 100) this.alerts.shift();
    console.error(`[signer:alert] ${msg}`, JSON.stringify(ctx).slice(0, 300));
    return rec;
  }

  private async exposure(wallet: string, assetId: number): Promise<bigint> {
    const client = getClient(this.cfg);
    try {
      const t = await readTrader(this.connection, client, wallet);
      return t.positions.get(assetId) ?? 0n;
    } catch {
      return this.positionSeed.get(this.seedKey(wallet, assetId)) ?? 0n;
    }
  }

  private async permissionUsable(wallet: string): Promise<boolean> {
    const p = await readPermission(this.connection, wallet, this.sessionKey).catch(() => null);
    if (p === null) return false;
    const nowS = BigInt(Math.floor(Date.now() / 1000));
    return (p.bits & SESSION_PERMISSION_BITS) !== 0n && p.expiresAt > nowS && p.actionsLeft !== 0n;
  }

  private async placeStop(intent: Intent, wallet: string, symbol: string, side: "long" | "short"): Promise<IntentResult> {
    const trigU = BigInt(Math.trunc(Number(intent.trigger ?? 0)));
    if (!(trigU > 0n)) return this.deny("trigger must be positive");
    const ref = intent.ref_price != null ? Number(intent.ref_price) : null;
    let mark: number;
    try {
      mark = await markPriceUsd(symbol);
    } catch (e) {
      return this.deny(`mark unavailable: ${(e as Error).message}`);
    }
    const pxU = BigInt(Math.trunc((ref ?? mark) * 1e6));
    const market = serviceMarket(symbol);
    const pos = await this.exposure(wallet, market.assetId);
    const exposure = side === "long" ? pos : -pos;
    const problem = checkPlaceStop({
      side,
      triggerU: trigU,
      markU: pxU,
      exposureLots: exposure,
      condExists: await this.condExists(wallet),
      minDistanceBps: this.policy.minDistanceBps,
    });
    if (problem) return this.deny(problem);
    if (!(await this.permissionUsable(wallet))) {
      return this.deny("delegation not usable (permission missing, expired, or out of actions)");
    }
    try {
      await this.ensureCond(wallet);
      const client = getClient(this.cfg);
      const t = await usdToTicks(client, symbol, Number(trigU) / 1e6);
      const basis = side === "long" ? t : t;
      const exe = side === "long" ? (basis * 97n) / 100n : (basis * 103n) / 100n;
      const ix = await buildDelegatedConditional({
        client,
        plainClient: getPlainClient(this.cfg),
        authority: asAuth(wallet),
        session: this.sessionKey,
        symbol,
        kind: "stop",
        side,
            triggerPriceTicks: t,
        executionPriceTicks: exe,
        builderAuthority: this.cfg.builderAuthority,
        builderPdaIndex: this.cfg.builderPdaIndex,
        builderSubaccountIndex: this.cfg.builderSubaccountIndex,
      });
      const sig = await sendWithWallet({ wallet: this.wallet, ixs: withBudget([ix]), connection: this.connection });
      this.liveStops.set(this.trackKey(wallet, symbol), trigU);
      return this.allow(sig, `stop ${trigU} ${symbol}/${side}`);
    } catch (e) {
      return this.deny(`chain rejected: ${String((e as Error)?.message ?? e).slice(0, 200)}`);
    }
  }

  private async cancelStop(wallet: string, symbol: string): Promise<IntentResult> {
    const key = this.trackKey(wallet, symbol);
    if (!this.liveStops.has(key)) return this.deny("no live stop");
    if (!(await this.permissionUsable(wallet))) return this.deny("delegation not usable");
    try {
      const client = getClient(this.cfg);
      // Cancel by on-chain lookup: hardcoded index 1 goes stale after any
      // ratchet/replace cycle (legs live at 1,2,3...). Cancel every live
      // stop leg for this symbol instead.
      const legs = await readConditionalLegs(this.connection, client, wallet);
      const stops = legs.filter((l) => l.kind === "stop" && serviceMarket(symbol).assetId === l.assetId);
      const ixs: unknown[] = [];
      for (const leg of stops) {
        try {
          ixs.push(
            ...(await buildCancelConditional({
              client,
              authority: asAuth(wallet),
              session: this.sessionKey,
              symbol,
              index: leg.index,
              direction: leg.direction,
            })),
          );
        } catch {
          /* leg vanished between read and build; keep going */
        }
      }
      if (ixs.length === 0) return this.deny("no live leg to cancel");
      const sig = await sendWithWallet({ wallet: this.wallet, ixs: withBudget(ixs), connection: this.connection });
      this.liveStops.delete(key);
      return this.allow(sig, "stop cancelled");
    } catch (e) {
      return this.deny(`chain rejected: ${String((e as Error)?.message ?? e).slice(0, 200)}`);
    }
  }

  private async ratchetStop(intent: Intent, wallet: string, symbol: string, side: "long" | "short"): Promise<IntentResult> {
    const trigU = BigInt(Math.trunc(Number(intent.trigger ?? 0)));
    if (!(trigU > 0n)) return this.deny("trigger must be positive");
    const live = this.liveStops.get(this.trackKey(wallet, symbol)) ?? null;
    let mark: number;
    try {
      mark = await markPriceUsd(symbol);
    } catch (e) {
      return this.deny(`mark unavailable: ${(e as Error).message}`);
    }
    const problem = checkRatchet({ side, liveStop: live, triggerU: trigU, markU: BigInt(Math.trunc(mark * 1e6)) });
    if (problem) return this.deny(problem);
    if (!(await this.permissionUsable(wallet))) return this.deny("delegation not usable");
    try {
      const client = getClient(this.cfg);
      // Same on-chain lookup as cancelStop: cancel every live stop leg for
      // this symbol, then place the improved stop atomically.
      const legs = await readConditionalLegs(this.connection, client, wallet);
      const stops = legs.filter((l) => l.kind === "stop" && serviceMarket(symbol).assetId === l.assetId);
      const ixs: unknown[] = [];
      for (const leg of stops) {
        try {
          ixs.push(
            ...(await buildCancelConditional({
              client,
              authority: asAuth(wallet),
              session: this.sessionKey,
              symbol,
              index: leg.index,
              direction: leg.direction,
            })),
          );
        } catch {
          /* leg absent on that side */
        }
      }
      const t = await usdToTicks(client, symbol, Number(trigU) / 1e6);
      const exe = side === "long" ? (t * 97n) / 100n : (t * 103n) / 100n;
      ixs.push(
        await buildDelegatedConditional({
          client,
          plainClient: getPlainClient(this.cfg),
          authority: asAuth(wallet),
          session: asAuth(this.sessionKey),
          symbol: asSymbol(symbol),
          kind: "stop",
          side,
          triggerPriceTicks: t,
          executionPriceTicks: exe,
          builderAuthority: this.cfg.builderAuthority,
          builderPdaIndex: this.cfg.builderPdaIndex,
          builderSubaccountIndex: this.cfg.builderSubaccountIndex,
        }),
      );
      const sig = await sendWithWallet({ wallet: this.wallet, ixs: withBudget(ixs), connection: this.connection });
      this.liveStops.set(this.trackKey(wallet, symbol), trigU);
      return this.allow(sig, `atomic ratchet -> ${trigU}`);
    } catch (e) {
      return this.deny(`chain rejected: ${String((e as Error)?.message ?? e).slice(0, 200)}`);
    }
  }

  private async reduce(intent: Intent, wallet: string, symbol: string, side: "long" | "short"): Promise<IntentResult> {
    const market = serviceMarket(symbol);
    let sizeLots: bigint;
    if (intent.size_lots != null) {
      sizeLots = BigInt(Math.trunc(Number(intent.size_lots)));
    } else if (intent.size != null || intent.size_usd != null) {
      const usd = Number(intent.size_usd ?? intent.size);
      if (!(usd > 0)) return this.deny("size must be positive");
      let mark: number;
      try {
        mark = await markPriceUsd(symbol);
      } catch (e) {
        return this.deny(`mark unavailable: ${(e as Error).message}`);
      }
      const baseUnits = usd / mark;
      sizeLots = BigInt(Math.floor(baseUnits * 10 ** market.baseLotsDecimals));
      if (sizeLots <= 0n) return this.deny("size below 1 lot");
    } else {
      return this.deny("size_lots (or size_usd) required");
    }
    if (intent.reduce_only === false) return this.deny("reduce intent must not opt out of reduce_only");
    let mark: number;
    try {
      mark = await markPriceUsd(symbol);
    } catch (e) {
      return this.deny(`mark unavailable: ${(e as Error).message}`);
    }
    const ref = intent.ref_price != null ? Number(intent.ref_price) : null;
    const pos = await this.exposure(wallet, market.assetId);
    const before = side === "long" ? pos : -pos;
    const problem = checkReduce({
      sizeLots,
      exposureLots: before,
      markUsd: mark,
      refUsd: ref,
      exitMaxSlippageBps: this.policy.exitMaxSlippageBps,
      reduceOnlyOptOut: false,
    });
    if (problem) return this.deny(problem);
    if (!(await this.permissionUsable(wallet))) return this.deny("delegation not usable");
    try {
      const client = getClient(this.cfg);
      const lotsToBaseUnits = (lots: bigint): string => {
        const dec = market.baseLotsDecimals;
        const whole = lots / 10n ** BigInt(dec);
        const frac = (lots % 10n ** BigInt(dec)).toString().padStart(dec, "0");
        return dec === 0 ? whole.toString() : `${whole}.${frac}`;
      };
      const exitSideIsAsk = side === "long";
      const tried: string[] = [];
      for (const bps of ladderSet(this.policy)) {
        const cap = side === "long" ? mark * (1 - bps / 10_000) : mark * (1 + bps / 10_000);
        const ix = await buildDelegatedMarket({
          client,
          authority: asAuth(wallet),
          session: this.sessionKey,
          symbol,
          bid: !exitSideIsAsk,
          baseUnits: lotsToBaseUnits(sizeLots),
          reduceOnly: true,
          priceLimitUsd: String(cap),
          cancelExisting: true,
        });
        try {
          const sig = await sendWithWallet({ wallet: this.wallet, ixs: withBudget([ix]), connection: this.connection });
          const afterPos = await this.exposure(wallet, market.assetId);
          const after = side === "long" ? afterPos : -afterPos;
          const filled = before - after;
          if (filled > 0n) {
            return this.allow(sig, `reduced ${filled} at ${bps}bps (mark ${mark.toFixed(2)})`);
          }
        } catch (e) {
          const msg = String((e as Error)?.message ?? e);
          // A wrapped IOC errors instead of resting when nothing crosses at
          // the cap (0x6002 OrderIocMinimumNotMet): that IS a price problem,
          // so widen the cap like a resting rung. Anything else is a chain
          // rejection — a wider cap would only repeat it.
          if (!/0x6002|OrderIocMinimumNotMet|MinimumNotMet/.test(msg)) {
            return this.deny(`chain rejected: ${msg.slice(0, 200)}`);
          }
        }
        tried.push(`${bps}bps`);
      }
      this.alert("exit not filled at any rung", { rungs: tried, mark, size: sizeLots.toString() });
      return this.deny(`no fill at any rung ${tried.join(",")}; alert raised`);
    } catch (e) {
      return this.deny(`chain rejected: ${String((e as Error)?.message ?? e).slice(0, 200)}`);
    }
  }

  private async placeTp(intent: Intent, wallet: string, symbol: string, side: "long" | "short"): Promise<IntentResult> {
    const trigU = BigInt(Math.trunc(Number(intent.trigger ?? 0)));
    if (!(trigU > 0n)) return this.deny("trigger must be positive");
    const ref = intent.ref_price != null ? Number(intent.ref_price) : null;
    let mark: number;
    try {
      mark = await markPriceUsd(symbol);
    } catch (e) {
      return this.deny(`mark unavailable: ${(e as Error).message}`);
    }
    const pxU = BigInt(Math.trunc((ref ?? mark) * 1e6));
    const market = serviceMarket(symbol);
    const pos = await this.exposure(wallet, market.assetId);
    const problem = checkPlaceTp({
      side,
      triggerU: trigU,
      markU: pxU,
      exposureLots: side === "long" ? pos : -pos,
      condExists: await this.condExists(wallet),
      minDistanceBps: this.policy.minDistanceBps,
    });
    if (problem) return this.deny(problem);
    if (!(await this.permissionUsable(wallet))) return this.deny("delegation not usable");
    try {
      await this.ensureCond(wallet);
      const client = getClient(this.cfg);
      const t = await usdToTicks(client, symbol, Number(trigU) / 1e6);
      const ix = await buildDelegatedConditional({
        client,
        plainClient: getPlainClient(this.cfg),
        authority: asAuth(wallet),
        session: this.sessionKey,
        symbol,
        kind: "take-profit",
        side,
        triggerPriceTicks: t,
        executionPriceTicks: t,
        builderAuthority: this.cfg.builderAuthority,
        builderPdaIndex: this.cfg.builderPdaIndex,
        builderSubaccountIndex: this.cfg.builderSubaccountIndex,
      });
      const sig = await sendWithWallet({ wallet: this.wallet, ixs: withBudget([ix]), connection: this.connection });
      this.tpLive.set(this.trackKey(wallet, symbol), trigU);
      return this.allow(sig, `tp ${trigU} ${symbol}/${side}`);
    } catch (e) {
      return this.deny(`chain rejected: ${String((e as Error)?.message ?? e).slice(0, 200)}`);
    }
  }

  private async condExists(wallet: string): Promise<boolean> {
    try {
      const client = getClient(this.cfg);
      const { getPhoenixConditionalOrdersAddress } = await import("@ellipsis-labs/rise");
      const traderAccount = await client.pda.getTraderAddress({
        authority: asAuth(wallet),
        traderPdaIndex: 0,
        subaccountIndex: 0,
      });
      const cond = await getPhoenixConditionalOrdersAddress({ traderAccount });
      const info = await this.connection.getAccountInfo(new PublicKey(cond));
      return info !== null;
    } catch {
      return false;
    }
  }

  private async ensureCond(wallet: string): Promise<void> {
    if (await this.condExists(wallet)) return;
    const client = getClient(this.cfg);
    const ix = await client.ixs.buildCreateConditionalOrdersAccount({
      authority: asAuth(wallet),
      positionAuthority: asAuth(this.sessionKey),
      payer: asAuth(this.sessionKey),
      capacity: 16,
      traderPdaIndex: 0,
      traderSubaccountIndex: 0,
    });
    await sendWithWallet({ wallet: this.wallet, ixs: withBudget([ix]), connection: this.connection });
  }

  private async cancelAll(wallet: string): Promise<string> {
    const client = getClient(this.cfg);
    const markets = ["SOL", "BTC", "ETH"];
    let last = "";
    for (const symbol of markets) {
      try {
        const ix = await client.ixs.buildCancelAll({
          authority: asAuth(wallet),
          positionAuthority: asAuth(this.sessionKey),
          symbol: asSymbol(symbol),
          traderPdaIndex: 0,
        });
        last = await sendWithWallet({ wallet: this.wallet, ixs: withBudget([ix]), connection: this.connection });
      } catch {
        /* a delegate cannot always cancel; best effort */
      }
    }
    return last;
  }

  /** FORK ONLY: rewrite stale slot fields like the Python harness. Never runs
   * against mainnet (guarded by forkMode at the call site). */
  private async patchSlots(symbols: string[]): Promise<void> {
    const SLOT_BACK = 1_000_000n;
    const cur = await this.connection.getSlot("confirmed");
    const inWindow = (v: bigint): boolean => v >= cur - SLOT_BACK && v <= cur + 1000n;
    const targets: string[] = ["2nHGAaEw3D5dd4hVueaUNoygkQFmoeKqRQWnSPqSMFUC"]; // perp asset map
    for (const s of symbols) {
      try {
        targets.push(serviceMarket(s).market);
      } catch {
        /* unknown symbol */
      }
    }
    for (const addr of targets) {
      const info = await this.connection.getAccountInfo(new PublicKey(addr));
      if (!info) continue;
      const d = Buffer.from(info.data);
      let total = 0;
      const view = new DataView(d.buffer, d.byteOffset, d.byteLength);
      const out = Buffer.from(d);
      const outView = new DataView(out.buffer, out.byteOffset, out.byteLength);
      for (let i = 0; i + 8 <= d.length; i += 1) {
        const v = view.getBigUint64(i, true);
        if (inWindow(v)) {
          outView.setBigUint64(i, cur, true);
          total += 1;
        }
      }
      if (total === 0) continue;
      await (this.connection as unknown as {
        _rpcRequest(m: string, p: unknown[]): Promise<{ result: unknown }>;
      })._rpcRequest("surfnet_setAccount", [
        addr,
        { data: out.toString("hex"), owner: info.owner.toBase58(), lamports: info.lamports, executable: false },
      ]);
    }
  }
}

function json(res: ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function authorized(req: IncomingMessage, token: string): boolean {
  const h = req.headers.authorization ?? "";
  const [scheme, cred] = h.split(" ");
  if (scheme !== "Bearer" || !cred) return false;
  const a = Buffer.from(cred);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function createHandler(svc: SignerService, apiToken: string) {
  const pathOf = (url: string | undefined): { path: string; query: URLSearchParams } => {
    try {
      const u = new URL(url ?? "/", "http://x");
      return { path: u.pathname, query: u.searchParams };
    } catch {
      return { path: url ?? "/", query: new URLSearchParams() };
    }
  };
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const { path, query } = pathOf(req.url);
      if (req.method === "GET" && path === "/health") {
        json(res, 200, { ok: true, service: "phoenix-signer", ...(await svc.health()) });
        return;
      }
      if (req.method === "GET" && path === "/status") {
        if (!authorized(req, apiToken)) {
          json(res, 401, { ok: false, error: "unauthorized" });
          return;
        }
        try {
          json(res, 200, await svc.status(query.get("wallet") ?? undefined));
        } catch (e) {
          json(res, 400, { ok: false, error: String((e as Error)?.message ?? e).slice(0, 200) });
        }
        return;
      }
      if (req.method === "POST" && path === "/intent") {
        if (!authorized(req, apiToken)) {
          json(res, 401, { ok: false, error: "unauthorized" });
          return;
        }
        let raw = "";
        req.on("data", (c: Uint8Array) => {
          raw += Buffer.from(c).toString("utf8");
          if (raw.length > 1_000_000) req.destroy();
        });
        req.on("end", () => {
          (async () => {
            try {
              json(res, 200, await svc.handle(JSON.parse(raw || "{}")));
            } catch {
              json(res, 400, { ok: false, error: "bad json" });
            }
          })();
        });
        return;
      }
      json(res, 404, { ok: false, error: "not found" });
    } catch (e) {
      json(res, 500, { ok: false, error: String((e as Error)?.message ?? e).slice(0, 200) });
    }
  };
}

