/**
 * Transaction layer: Rise SDK instruction building, kit->web3 conversion,
 * noble signing, send + confirm. Mirrors ui/src/lib/phoenix.js semantics with
 * one difference: the signer here is a local session key, and delegated
 * (position-authority) orders carry `positionAuthority: <session>`.
 */
import {
  createPhoenixClient,
  Side,
  Direction,
  buildCancelConditionalOrderIx,
  type MarketAddress,
  type Authority,
  type Symbol as PhoenixSymbol,
  type Ticks,
  OrderFlags,
  StopLossOrderKind,
  getPhoenixConditionalOrdersAddress,
  getPhoenixPermissionAddress,
  getPhoenixTraderSubaccountAddress,
  priceUsdToTicksWithMarketParams,
  ticksToUsdWithMarketParams,
  buildCreatePermissionIx,
  buildSetPermissionIx,
  decodeConditionalOrderCollection,
  decodePermission,
  decodeTrader,
  type PhoenixClient,
  PHOENIX_PROGRAM_ADDRESS,
  flight,
} from "@ellipsis-labs/rise";
import {
  ComputeBudgetProgram,
  Connection,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519.js";
import type { SignerConfig } from "./config.js";
import { serviceMarket } from "./markets.js";

export const COMPUTE_UNIT_LIMIT = 1_400_000;
export const PERP_API_URL = "https://perp-api.phoenix.trade";

/** STOP_LOSS (1<<2) | POSITION_AUTHORITY (1<<13): the scoped session grant. */
export const SESSION_PERMISSION_BITS = (1n << 2n) | (1n << 13n);

let clientCache: { key: string; client: PhoenixClient } | null = null;

export function getClient(cfg: SignerConfig): PhoenixClient {
  const key = `${cfg.rpcUrl}|${cfg.builderAuthority}`;
  if (!clientCache || clientCache.key !== key) {
    clientCache = {
      key,
      client: createPhoenixClient({
        apiUrl: PERP_API_URL,
        rpcUrl: cfg.rpcUrl,
        exchangeMetadata: { stream: false },
        flight: {
          builderAuthority: asAuth(cfg.builderAuthority),
          builderPdaIndex: cfg.builderPdaIndex,
          builderSubaccountIndex: cfg.builderSubaccountIndex,
        },
      }),
    };
  }
  return clientCache.client;
}

/**
 * Brand a base58 string as a Rise authority/address. Runtime values are plain
 * strings; the brand exists only so the wrong key cannot be passed silently.
 */
export const asAuth = (s: string): Authority => s as unknown as Authority;

/** Brand a market symbol string. */
export const asSymbol = (s: string): PhoenixSymbol => s as unknown as PhoenixSymbol;

/** Brand a u64 as SDK ticks. */
export const asTicks = (v: bigint): Ticks => v as unknown as Ticks;

export function getConnection(cfg: SignerConfig): Connection {
  return new Connection(cfg.rpcUrl, "confirmed");
}

let plainCache: { key: string; client: PhoenixClient } | null = null;

/** Flight-free client: builds the raw inner instruction so the service can
 * wrap it explicitly with the delegated (root_authority) path. */
export function getPlainClient(cfg: SignerConfig): PhoenixClient {
  const key = cfg.rpcUrl;
  if (!plainCache || plainCache.key !== key) {
    plainCache = {
      key,
      client: createPhoenixClient({
        apiUrl: PERP_API_URL,
        rpcUrl: cfg.rpcUrl,
        exchangeMetadata: { stream: false },
      }),
    };
  }
  return plainCache.client;
}

/** kit-style ix ({ programAddress, accounts: [{address, role}], data }) ->
 * web3.js TransactionInstruction. Roles: 0 readonly, 1 writable,
 * 2 readonly-signer, 3 writable-signer. */
export function kitToWeb3(ix: {
  programAddress: string;
  accounts?: Array<{ address: string; role: number }>;
  data: Uint8Array;
}): TransactionInstruction {
  return new TransactionInstruction({
    programId: new PublicKey(ix.programAddress),
    keys: (ix.accounts ?? []).map((a) => ({
      pubkey: new PublicKey(a.address),
      isSigner: a.role === 2 || a.role === 3,
      isWritable: a.role === 1 || a.role === 3,
    })),
    data: Buffer.from(ix.data),
  });
}

/**
 * Any-shape ix -> web3.js instruction. Accepts the SDK kit shape and the
 * Phoenix API shape ({ programId|programAddress, accounts with
 * pubkey|address + isSigner/isWritable|role flags, data as bytes or a
 * base64 string }).
 */
export function toWeb3(ix: unknown): TransactionInstruction {
  const x = ix as Record<string, unknown>;
  const rawAccounts = (x.accounts ?? []) as Array<Record<string, unknown>>;
  const looksKit =
    typeof x.programAddress === "string" &&
    rawAccounts.every((a) => typeof a.role === "number" && typeof a.address === "string");
  if (looksKit) {
    return kitToWeb3(x as unknown as Parameters<typeof kitToWeb3>[0]);
  }
  const programId = new PublicKey(String(x.programAddress ?? x.programId));
  const keys = rawAccounts.map((a) => {
    const role = Number(a.role ?? -1);
    return {
      pubkey: new PublicKey(String(a.address ?? a.pubkey)),
      isSigner: role === 2 || role === 3 || a.isSigner === true,
      isWritable: role === 1 || role === 3 || a.isWritable === true,
    };
  });
  const d = x.data;
  const bytes: Uint8Array =
    typeof d === "string" ? new Uint8Array(Buffer.from(d, "base64")) : (d as Uint8Array);
  return new TransactionInstruction({ programId, keys, data: Buffer.from(bytes) });
}

export function budgetIx(): TransactionInstruction {
  return ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNIT_LIMIT });
}

export function withBudget(ixs: unknown[]): TransactionInstruction[] {
  return [budgetIx(), ...ixs.map(toWeb3)];
}

export interface LocalSigner {
  publicKey: PublicKey;
  signTransaction<T>(tx: T): Promise<T>;
}

/** Session wallet adapter: noble signs the compiled message bytes. */
export function sessionWallet(secret: Uint8Array, address: string): LocalSigner {
  if (secret.length !== 64) throw new Error("session key must be 64 bytes");
  return {
    publicKey: new PublicKey(address),
    signTransaction: async <T>(tx: T): Promise<T> => {
      const v = tx as unknown as VersionedTransaction;
      v.signatures = [ed25519.sign(v.message.serialize(), secret.slice(0, 32))];
      return tx;
    },
  };
}

export async function sendWithWallet(opts: {
  wallet: LocalSigner;
  ixs: TransactionInstruction[];
  connection: Connection;
}): Promise<string> {
  const { blockhash } = await opts.connection.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({
    payerKey: opts.wallet.publicKey,
    recentBlockhash: blockhash,
    instructions: opts.ixs,
  }).compileToV0Message();
  const tx = new VersionedTransaction(message);
  const signed = await opts.wallet.signTransaction(tx);
  const sig = await opts.connection.sendRawTransaction(signed.serialize(), {
    skipPreflight: false,
    preflightCommitment: "confirmed",
  });
  await opts.connection.confirmTransaction(sig, "confirmed");
  return sig;
}

export function exitSideOf(side: "long" | "short") {
  return side === "long" ? Side.Ask : Side.Bid;
}

async function marketParams(client: PhoenixClient, symbol: string) {
  try {
    const snapshot = await client.exchange.ready();
    const m = snapshot.markets.find((x) => x.symbol === symbol);
    if (m) return { tickSize: m.tickSize, baseLotsDecimals: m.baseLotsDecimals };
  } catch {
    /* fall through to the registry */
  }
  const reg = serviceMarket(symbol);
  return { tickSize: reg.tickSize, baseLotsDecimals: reg.baseLotsDecimals };
}

export async function usdToTicks(
  client: PhoenixClient,
  symbol: string,
  priceUsd: number | string,
): Promise<bigint> {
  const params = await marketParams(client, symbol);
  return priceUsdToTicksWithMarketParams(priceUsd, params);
}

/** Delegated market order (session signs, user owns the account). */
export async function buildDelegatedMarket(opts: {
  client: PhoenixClient;
  authority: string;
  session: string;
  symbol: string;
  bid: boolean;
  baseUnits: string;
  reduceOnly: boolean;
  priceLimitUsd?: string;
  cancelExisting?: boolean;
}) {
  const side = opts.bid ? Side.Bid : Side.Ask;
  const packet = await opts.client.orderPackets.buildMarketOrderPacket({
    symbol: opts.symbol,
    side,
    baseUnits: opts.baseUnits,
    orderFlags: opts.reduceOnly ? OrderFlags.ReduceOnly : OrderFlags.None,
    cancelExisting: opts.cancelExisting ?? false,
    ...(opts.priceLimitUsd !== undefined ? { priceLimitUsd: opts.priceLimitUsd } : {}),
  });
  return opts.client.ixs.buildPlaceMarketOrder({
    authority: asAuth(opts.authority),
    positionAuthority: asAuth(opts.session),
    symbol: asSymbol(opts.symbol),
    orderPacket: packet,
    traderPdaIndex: 0,
  });
}

/** Delegated conditional leg (stop or take-profit). */
export async function buildDelegatedConditional(opts: {
  client: PhoenixClient;
  plainClient: PhoenixClient;
  authority: string;
  session: string;
  symbol: string;
  kind: "stop" | "take-profit";
  side: "long" | "short";
  triggerPriceTicks: bigint;
  executionPriceTicks?: bigint;
  sizePercent?: number;
  builderAuthority: string;
  builderPdaIndex: number;
  builderSubaccountIndex: number;
}) {
  const isLong = opts.side === "long";
  const greater = opts.kind === "take-profit" ? isLong : !isLong;
  const leg = {
    triggerDirection: greater ? Direction.GreaterThan : Direction.LessThan,
    tradeSide: isLong ? Side.Ask : Side.Bid,
    orderKind: StopLossOrderKind.IOC,
    triggerPrice: asTicks(opts.triggerPriceTicks),
    ...(opts.executionPriceTicks !== undefined ? { executionPrice: asTicks(opts.executionPriceTicks) } : {}),
  };
  const base = {
    authority: asAuth(opts.authority),
    positionAuthority: asAuth(opts.session),
    // Delegated placement: the session pays fees and is the trader wallet,
    // exactly like the backend harness (payer=session, trader_wallet=session).
    // Without this the SDK defaults payer to the user, demanding a second
    // signature the service can never produce.
    payer: asAuth(opts.session),
    symbol: asSymbol(opts.symbol),
    sizePercent: opts.sizePercent ?? 100,
    traderPdaIndex: 0,
  };
  const inner = greater
    ? await opts.plainClient.ixs.buildPlacePositionConditionalOrder({ ...base, greaterTriggerOrder: leg })
    : await opts.plainClient.ixs.buildPlacePositionConditionalOrder({ ...base, lessTriggerOrder: leg });
  // The SDK's conditional path always wraps owner-signed (demanding the
  // user's signature too). Wrap manually with usePositionAuthority=true so
  // only the session key must sign — the backend's wrap_flight with
  // root_authority set.
  const exchange = opts.client.exchange;
  if (!exchange) throw new Error("exchange metadata unavailable for Flight wrap");
  await exchange.ready();
  const rootAuthority = exchange.snapshot().exchange.currentAuthorities.rootAuthority;
  return flight.wrapInstructionWithFlight({
    phoenixInstruction: inner,
    signer: asAuth(opts.session),
    usePositionAuthority: true,
    phoenixProgramAddress: PHOENIX_PROGRAM_ADDRESS,
    flight: {
      builderAuthority: asAuth(opts.builderAuthority),
      builderPdaIndex: opts.builderPdaIndex,
      builderSubaccountIndex: opts.builderSubaccountIndex,
    },
    resolveFeeCollectorTraderAddress: (pdaIndex, subaccountIndex) =>
      getPhoenixTraderSubaccountAddress({
        authority: asAuth(opts.builderAuthority),
        traderPdaIndex: pdaIndex,
        subaccountIndex,
      }),
    resolveRootAuthority: async () => rootAuthority as unknown as Authority,
  });
}

/** Cancel a conditional slot with the local instruction builder (no API call,
 * so it works on the fork where the Phoenix API has no state). Disables both
 * legs of the slot, mirroring the harness cleanup. The session signs as
 * position authority (the ix marks traderWallet a readonly signer). */
export async function buildCancelConditional(opts: {
  client: PhoenixClient;
  authority: string;
  session: string;
  symbol: string;
  index: number;
  direction: "greater" | "less";
}): Promise<unknown[]> {
  const traderAccount = await opts.client.pda.getTraderAddress({
    authority: asAuth(opts.authority),
    traderPdaIndex: 0,
    subaccountIndex: 0,
  });
  const traderConditionalOrders = await getPhoenixConditionalOrdersAddress({ traderAccount });
  const ix = buildCancelConditionalOrderIx({
    traderAccount,
    traderWallet: asAuth(opts.session),
    orderbook: serviceMarket(opts.symbol).market as unknown as MarketAddress,
    traderConditionalOrders,
    conditionalOrderIndex: opts.index,
    disableFirst: true,
    disableSecond: true,
  });
  return [ix];
}

/** Delegation bundle: DelegateTrader + permission create/set. All owner-signed. */
export async function buildDelegation(opts: {
  client: PhoenixClient;
  authority: string;
  session: string;
  expiresAt: bigint;
  actions: bigint;
}): Promise<unknown[]> {
  const permissionPda = await getPhoenixPermissionAddress(asAuth(opts.authority), asAuth(opts.session));
  const delegateIx = await opts.client.ixs.buildDelegateTrader({
    traderWallet: asAuth(opts.authority),
    traderPdaIndex: 0,
    traderSubaccountIndex: 0,
    newPositionAuthority: asAuth(opts.session),
  });
  const createIx = buildCreatePermissionIx({
    payer: asAuth(opts.authority),
    permissionAuthority: asAuth(opts.authority),
    delegatedKey: asAuth(opts.session),
    permissionPda,
  });
  const setIx = buildSetPermissionIx({
    permissionAuthority: asAuth(opts.authority),
    delegatedKey: asAuth(opts.session),
    permissionPda,
    permission: SESSION_PERMISSION_BITS,
    expiresAtTimestamp: opts.expiresAt,
    allowedSignerActions: opts.actions,
  });
  return [delegateIx, createIx, setIx];
}

export interface TraderState {
  exists: boolean;
  positions: Map<number, bigint>;
  collateralLamports: bigint;
}

export async function readTrader(
  connection: Connection,
  client: PhoenixClient,
  wallet: string,
): Promise<TraderState> {
  const traderAccount = await client.pda.getTraderAddress({
    authority: asAuth(wallet),
    traderPdaIndex: 0,
    subaccountIndex: 0,
  });
  const info = await connection.getAccountInfo(new PublicKey(traderAccount));
  if (!info) return { exists: false, positions: new Map(), collateralLamports: 0n };
  const trader = decodeTrader(info.data);
  const positions = new Map<number, bigint>();
  for (const e of trader.positions?.entries ?? []) {
    const lots = BigInt(e.value?.baseLotPosition?.toString() ?? "0");
    if (lots !== 0n) positions.set(Number(e.key), lots);
  }
  return {
    exists: true,
    positions,
    collateralLamports: BigInt(trader.nativeSolCollateral?.toString() ?? "0"),
  };
}

export interface PermissionState {
  bits: bigint;
  expiresAt: bigint;
  actionsLeft: bigint;
}

export async function readPermission(
  connection: Connection,
  authority: string,
  session: string,
): Promise<PermissionState | null> {
  const pda = await getPhoenixPermissionAddress(asAuth(authority), asAuth(session));
  const info = await connection.getAccountInfo(new PublicKey(pda));
  if (!info) return null;
  const p = decodePermission(info.data);
  return {
    bits: BigInt(p.permission.toString()),
    expiresAt: BigInt(p.expiresAtTimestamp.toString()),
    actionsLeft: BigInt(p.allowedSignerActions.toString()),
  };
}

export interface CondLeg {
  index: number;
  assetId: number;
  kind: "stop" | "take-profit";
  side: "long" | "short";
  direction: "greater" | "less";
  triggerUsd: number;
}

export async function readConditionalLegs(
  connection: Connection,
  client: PhoenixClient,
  traderWallet: string,
): Promise<CondLeg[]> {
  const traderAccount = await client.pda.getTraderAddress({
    authority: asAuth(traderWallet),
    traderPdaIndex: 0,
    subaccountIndex: 0,
  });
  const condAddr = await getPhoenixConditionalOrdersAddress({ traderAccount });
  const info = await connection.getAccountInfo(new PublicKey(condAddr));
  if (!info) return [];
  const col = decodeConditionalOrderCollection(info.data);
  const out: CondLeg[] = [];
  // Asset id -> symbol for tick-accurate USD display.
  const { SERVICE_MARKETS } = await import("./markets.js");
  let tickBySymbol = new Map<string, { tickSize: number; baseLotsDecimals: number }>();
  try {
    const snap = await client.exchange.ready();
    for (const m of snap.markets ?? []) {
      const mm = m as unknown as { symbol?: string; tickSize?: number; baseLotsDecimals?: number };
      if (mm.symbol !== undefined && mm.tickSize !== undefined && mm.baseLotsDecimals !== undefined) {
        tickBySymbol.set(mm.symbol, { tickSize: mm.tickSize, baseLotsDecimals: mm.baseLotsDecimals });
      }
    }
  } catch {
    tickBySymbol = new Map();
  }
  (col.orders ?? []).forEach((o, i) => {
    if (!o.isActive) return;
    const assetId = Number(o.assetId ?? 0);
    const reg = SERVICE_MARKETS.find((x) => x.assetId === assetId) ?? SERVICE_MARKETS[0];
    const snap = reg ? tickBySymbol.get(reg.symbol) : undefined;
    const params = {
      tickSize: snap?.tickSize ?? reg?.tickSize ?? 100,
      baseLotsDecimals: snap?.baseLotsDecimals ?? reg?.baseLotsDecimals ?? 2,
    };
    const legs = [o.greaterTriggerOrder, o.lessTriggerOrder];
    for (const leg of legs) {
      if (!leg || !leg.isActive) continue;
      const ask = leg.tradeSide === Side.Ask;
      const greater = leg.executionDirection === Direction.GreaterThan;
      const kind = greater === ask ? ("take-profit" as const) : ("stop" as const);
      const side = ask ? ("long" as const) : ("short" as const);
      out.push({
        index: i,
        assetId,
        kind,
        side,
        direction: greater ? ("greater" as const) : ("less" as const),
        triggerUsd: Number(ticksToUsdWithMarketParams(BigInt(leg.triggerPrice), params)),
      });
    }
  });
  return out;
}

export async function markPriceUsd(symbol: string): Promise<number> {
  const res = await fetch(`https://perp-api.phoenix.trade/v1/market/${symbol}/mark-price`);
  if (!res.ok) throw new Error(`mark price HTTP ${res.status} for ${symbol}`);
  const json = (await res.json()) as {
    markPrice?: { price?: number } | number;
    mark_price?: number;
  };
  const raw =
    json?.markPrice && typeof json.markPrice === "object" ? json.markPrice.price : json?.markPrice;
  const price = Number(raw ?? json?.mark_price);
  if (!Number.isFinite(price) || price <= 0) throw new Error(`bad mark price for ${symbol}`);
  return price;
}

