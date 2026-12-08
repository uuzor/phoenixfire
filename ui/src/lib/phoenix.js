// Phoenix execution layer: build owner-signed instructions with the Rise TS
// SDK, Flight-wrap where supported, convert to web3.js, and send with the
// connected wallet (any supported adapter).
//
// Mirrors the backend's phoenix_adapter routing (Action -> NativeIx +
// authority), but builds with the TS SDK directly in the browser:
//   market / limit / stop / take-profit  -> owner-signed, Flight-wrapped
//   post-only limit                      -> owner-signed, native (never wrapped)
//   conditional legs                     -> owner-signed placement; the venue
//                                           crank fires them (never self-crank)
//   trailing / iceberg / chase           -> need a delegated session key; this
//                                           module builds the delegation, the
//                                           session service runs the loop
//
// Nothing here holds a key. The wallet signs; the server never sees one.

import {
  createPhoenixClient,
  Side,
  Direction,
  OrderFlags,
  StopLossOrderKind,
  getPhoenixPermissionAddress,
  buildCreatePermissionIx,
  buildSetPermissionIx,
  buildNativeSolDepositFlow,
  buildSpotDepositFlow,
  buildRegisterTraderIx,
  buildWithdrawNativeSolIx,
  buildWithdrawSpotIx,
  buildCreateAssociatedTokenAccountIdempotent,
  getAssociatedTokenAccountAddress,
  PHOENIX_PROGRAM_ADDRESS,
  PHOENIX_LOG_AUTHORITY_ADDRESS,
  PHOENIX_GLOBAL_CONFIGURATION_ADDRESS,
} from "@ellipsis-labs/rise";
import {
  Connection,
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
  ComputeBudgetProgram,
} from "@solana/web3.js";
import { Buffer } from "buffer";
import { MAINNET_RPC_URL, CLUSTER } from "@/lib/network";

export const BUILDER = {
  authority: "snKHARzz6duNqmDyj7zVP6rvqCYNcD7TGGPXirAUoPm",
  pdaIndex: 0,
  subaccountIndex: 0,
};
export const BUILDER_FEE_BPS = 10;
export const PHOENIX_API_URL = "https://perp-api.phoenix.trade";

// STOP_LOSS (1<<2) | POSITION_AUTHORITY (1<<13): scoped session permission.
export const SESSION_PERMISSION_BITS = (1n << 2n) | (1n << 13n);

let flightClient = null;
let plainClient = null;
let marketsCache = null;

function makeClient(withFlight) {
  const config = {
    apiUrl: PHOENIX_API_URL,
    rpcUrl: MAINNET_RPC_URL,
    exchangeMetadata: { stream: false },
  };
  if (withFlight) {
    config.flight = {
      builderAuthority: BUILDER.authority,
      builderPdaIndex: BUILDER.pdaIndex,
      builderSubaccountIndex: BUILDER.subaccountIndex,
    };
  }
  return createPhoenixClient(config);
}

export function getFlightClient() {
  if (!flightClient) flightClient = makeClient(true);
  return flightClient;
}

export function getPlainClient() {
  if (!plainClient) plainClient = makeClient(false);
  return plainClient;
}

// Instruction-client view of the Phoenix client, for the deposit flows
// (buildNativeSolDepositFlow / buildSpotDepositFlow), which need
// client.addresses but resolve everything else themselves. The full client
// does not expose .addresses, so we attach the three static program
// addresses here — they are constants, not secrets.
export function getIxClient() {
  const client = getPlainClient();
  return {
    ...client,
    addresses: {
      phoenixProgramAddress: PHOENIX_PROGRAM_ADDRESS,
      logAuthorityAddress: PHOENIX_LOG_AUTHORITY_ADDRESS,
      globalConfigurationAddress: PHOENIX_GLOBAL_CONFIGURATION_ADDRESS,
    },
  };
}

// Deposit whitelisted spot collateral into the trader account (owner-signed).
// SOL uses the native flow, everything else the SPL spot flow. The flows
// assume the trader account exists (register-if-needed stays with the
// caller): a first deposit into a fresh wallet fails ReallocTrader with
// "DynamicTrader header is too small" (invalid account data), so this
// prepends a register ix when the account is missing. The venue clamps the
// position limit up to its 32-slot cross-margin minimum; passing 32 avoids
// the warning path entirely. Returns kit-style instructions ready for
// sendWithWallet.
export async function buildDeposit({ authority, symbol, mint, amountBaseUnits, connection = null }) {
  const client = getIxClient();
  const conn = connection ?? getConnection();
  const traderAccount = await client.pda.getTraderAddress({
    authority,
    traderPdaIndex: 0,
    subaccountIndex: 0,
  });
  const pre = [];
  try {
    const info = await conn.getAccountInfo(new PublicKey(String(traderAccount)));
    if (!info) {
      pre.push(
        buildRegisterTraderIx({
          payer: authority,
          trader: authority,
          traderAccount,
          maxPositions: 32n,
          traderPdaIndex: 0,
          traderSubaccountIndex: 0,
        }),
      );
    }
  } catch {
    // Existence check failed — proceed without the register ix; any venue
    // error surfaces through the normal preflight path.
  }
  if (symbol === "SOL") {
    const flow = await buildNativeSolDepositFlow(
      { authority, lamports: BigInt(amountBaseUnits) },
      client,
    );
    return [...pre, ...flow.instructions];
  }
  const flow = await buildSpotDepositFlow(
    { authority, mint, amount: BigInt(amountBaseUnits) },
    client,
  );
  return [...pre, ...flow.instructions];
}

// Withdraw trader collateral back to the wallet (owner-signed, native —
// never Flight-wrapped, there is no builder fee on withdrawals). SOL uses
// the native withdraw ix (destination = wallet); everything else the SPL
// spot withdraw ix (idempotent destination-ATA creation included).
// withoutExcess = margin-checked withdrawal of accounted collateral; the
// venue rejects it if margin would break or the throttle can't absorb it.
export async function buildWithdraw({ authority, symbol, mint, amountBaseUnits }) {
  const client = getPlainClient();
  await client.exchange.ready();
  const snap = client.exchange.snapshot().exchange;
  const traderAccount = await client.pda.getTraderAddress({
    authority,
    traderPdaIndex: 0,
    subaccountIndex: 0,
  });
  const base = {
    trader: authority,
    traderAccount,
    perpAssetMap: snap.perpAssetMap,
    withdrawQueue: snap.withdrawQueue,
    globalTraderIndex: snap.globalTraderIndex,
    activeTraderBuffer: snap.activeTraderBuffer,
  };
  if (symbol === "SOL") {
    return [
      buildWithdrawNativeSolIx({
        ...base,
        destination: authority,
        action: { kind: "withoutExcess", lamports: BigInt(amountBaseUnits) },
      }),
    ];
  }
  const ata = await getAssociatedTokenAccountAddress(authority, mint);
  return [
    await buildCreateAssociatedTokenAccountIdempotent({ payer: authority, owner: authority, mint }),
    await buildWithdrawSpotIx({
      ...base,
      mint,
      destination: ata,
      action: { kind: "withoutExcess", amount: BigInt(amountBaseUnits) },
    }),
  ];
}

// Trader account PDA (subaccount 0) for rent checks and display.
export async function getTraderAddress(authority) {
  const client = getPlainClient();
  return client.pda.getTraderAddress({ authority, traderPdaIndex: 0, subaccountIndex: 0 });
}

// Session service key the UI may delegate to (operator-configured). A pubkey
// is public, so VITE_ is safe. Unset = delegation UI explains the service is
// not configured instead of building a broken transaction.
export const SESSION_PUBKEY =
  (typeof import.meta !== "undefined" && import.meta.env?.VITE_SESSION_PUBKEY) || null;

export function getConnection() {
  return new Connection(MAINNET_RPC_URL, "confirmed");
}

export async function ensureMarkets() {
  if (!marketsCache) {
    const client = getFlightClient();
    const snapshot = await client.exchange.ready();
    marketsCache = snapshot.markets;
  }
  return marketsCache;
}

export async function marketParams(symbol) {
  try {
    const markets = await ensureMarkets();
    const m = markets.find((x) => x.symbol === symbol);
    if (m) return { tickSize: m.tickSize, baseLotsDecimals: m.baseLotsDecimals };
  } catch {
    // Fall through to the static registry.
  }
  const { marketBySymbol } = await import("@/lib/markets");
  const m = marketBySymbol(`${symbol}-PERP`);
  return { tickSize: m.tickSize, baseLotsDecimals: m.baseLotsDecimals };
}

// long entry = Bid, long exit = Ask; short entry = Ask, short exit = Bid.
export function exitSide(side) {
  return side === "long" ? Side.Ask : Side.Bid;
}

export function entrySide(side) {
  return side === "long" ? Side.Bid : Side.Ask;
}

const toStr = (v) => (typeof v === "string" ? v : String(v));

export async function buildMarketOrder({ authority, symbol, side, direction = "entry", baseUnits, reduceOnly = false }) {
  const client = getFlightClient();
  const packet = await client.orderPackets.buildMarketOrderPacket({
    symbol,
    side: direction === "entry" ? entrySide(side) : exitSide(side),
    baseUnits: toStr(baseUnits),
    ...(reduceOnly ? { orderFlags: OrderFlags.ReduceOnly, cancelExisting: true } : {}),
  });
  return client.ixs.buildPlaceMarketOrder({
    authority,
    symbol,
    orderPacket: packet,
    traderPdaIndex: 0,
  });
}

export async function buildLimitOrder({ authority, symbol, side, direction = "entry", priceUsd, baseUnits, postOnly = false, reduceOnly = false }) {
  const client = postOnly ? getPlainClient() : getFlightClient();
  const packet = await client.orderPackets.buildLimitOrderPacket({
    symbol,
    side: direction === "entry" ? entrySide(side) : exitSide(side),
    priceUsd: toStr(priceUsd),
    baseUnits: toStr(baseUnits),
  });
  if (postOnly) {
    return client.ixs.buildPlacePostOnlyOrder({
      authority,
      symbol,
      orderPacket: packet,
      traderPdaIndex: 0,
    });
  }
  return client.ixs.buildPlaceLimitOrder({
    authority,
    symbol,
    orderPacket: packet,
    traderPdaIndex: 0,
    ...(reduceOnly ? { reduceOnly: true } : {}),
  });
}

// kind: "stop" | "take-profit". Direction/side mirror phoenix_adapter:
// long stop = less/ask, long TP = greater/ask, short stop = greater/bid,
// short TP = less/bid. Market IOC legs, whole position by default.
export async function buildConditionalOrder({
  authority,
  symbol,
  kind,
  side,
  triggerPriceTicks,
  executionPriceTicks = null,
  sizePercent = 100,
}) {
  const client = getFlightClient();
  const isLong = side === "long";
  const greater = kind === "take-profit" ? isLong : !isLong;
  const leg = {
    triggerDirection: greater ? Direction.GreaterThan : Direction.LessThan,
    tradeSide: exitSide(side),
    orderKind: StopLossOrderKind.IOC,
    triggerPrice: BigInt(triggerPriceTicks),
    ...(executionPriceTicks != null ? { executionPrice: BigInt(executionPriceTicks) } : {}),
  };
  return client.ixs.buildPlacePositionConditionalOrder({
    authority,
    symbol,
    ...(greater ? { greaterTriggerOrder: leg } : { lessTriggerOrder: leg }),
    sizePercent,
    traderPdaIndex: 0,
  });
}

export async function buildCancelAll({ authority, symbol }) {
  return getFlightClient().ixs.buildCancelAll({
    authority,
    symbol,
    traderPdaIndex: 0,
  });
}

export async function cancelLeg({ authority, symbol, index, direction }) {
  // Server-resolved via the Phoenix API (orderbook/spline/conditional
  // accounts), then wallet-signed like everything else.
  const client = getFlightClient();
  const out = await client.api.orders().cancelConditionalOrder({
    authority,
    symbol,
    conditionalOrderIndex: index,
    executionDirection: direction === "greater" ? "greater_than" : "less_than",
    traderPdaIndex: 0,
  });
  if (!Array.isArray(out) || out.length === 0) {
    throw new Error("Phoenix API returned no cancel instruction");
  }
  return out;
}

// Delegated fee float: the session key pays its own gas while the browser is
// closed, so authorizing attaches a small USD-denominated SOL float in the
// same atomic transaction. $1 covers ~1k intents at 5k lamports each plus
// one-off account rent; $0.50 is the floor (below that rent alone eats it).
export const FLOAT_USD_DEFAULT = 1;
export const FLOAT_USD_MIN = 0.5;

export function usdToLamports(usd, solMark) {
  if (!(usd > 0) || !(solMark > 0)) return 0;
  return Math.floor((usd / solMark) * 1_000_000_000);
}

// Owner-signed delegation for Class B/C: DelegateTrader + create/set the
// scoped permission (STOP_LOSS | POSITION_AUTHORITY, expiry, action budget)
// in one transaction. The wallet signs; the session key never touches this.
// Optionally appends a SystemProgram transfer of the fee float to the session
// address — atomic with the delegation, so funding cannot land without the
// grant (or vice versa). The float is spent on gas only and stays visible
// on-chain; top-ups are plain transfers, no re-delegation needed.
export async function buildSessionAuthorization({ authority, sessionKey, expiresAt, actions, floatLamports = 0 }) {
  const client = getFlightClient();
  const permissionPda = await getPhoenixPermissionAddress(authority, sessionKey);
  const delegateIx = await client.ixs.buildDelegateTrader({
    traderWallet: authority,
    traderPdaIndex: 0,
    traderSubaccountIndex: 0,
    newPositionAuthority: sessionKey,
  });
  const createIx = buildCreatePermissionIx({
    payer: authority,
    permissionAuthority: authority,
    delegatedKey: sessionKey,
    permissionPda,
  });
  const setIx = buildSetPermissionIx({
    permissionAuthority: authority,
    delegatedKey: sessionKey,
    permissionPda,
    permission: SESSION_PERMISSION_BITS,
    expiresAtTimestamp: BigInt(expiresAt),
    allowedSignerActions: BigInt(actions),
  });
  const ixs = [delegateIx, createIx, setIx];
  if (floatLamports > 0) {
    // SystemProgram.transfer converted to kit shape so it flows through the
    // same withBudget/sendWithWallet path as the Phoenix instructions.
    const tix = SystemProgram.transfer({
      fromPubkey: new PublicKey(authority),
      toPubkey: new PublicKey(sessionKey),
      // web3.js v2+ types lamports as bigint; BigInt() accepts both number
      // and bigint inputs so this is safe either way.
      lamports: BigInt(floatLamports),
    });
    ixs.push({
      programAddress: tix.programId.toBase58(),
      accounts: tix.keys.map((k) => ({
        address: k.pubkey.toBase58(),
        role: (k.isWritable ? 1 : 0) | (k.isSigner ? 2 : 0),
      })),
      data: tix.data,
    });
  }
  return ixs;
}

// kit-style ix ({ programAddress, accounts: [{address, role}], data }) ->
// web3.js TransactionInstruction. Roles: 0 readonly, 1 writable,
// 2 readonly-signer, 3 writable-signer.
export function kitToWeb3(ix) {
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

export function isFlightWrapped(ix) {
  return String(ix.programAddress) === "F1ightu9cujFYo34k9CabifLrJT8qzfDVM2Q7BqhJn2W";
}

// 1.4M compute units: the harness-verified budget for Flight-wrapped
// placements (the default 200k budget fails with "Computational budget
// exceeded"). Applied to every transaction this app sends.
export const COMPUTE_UNIT_LIMIT = 1_400_000;

export function withBudget(ixs) {
  return [budgetIx(), ...ixs.map(kitToWeb3)];
}

export function budgetIx() {
  return ComputeBudgetProgram.setComputeUnitLimit({ units: COMPUTE_UNIT_LIMIT });
}

export async function sendWithWallet({ wallet, ixs, connection = null }) {
  const conn = connection ?? getConnection();
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({
    payerKey: wallet.publicKey,
    recentBlockhash: blockhash,
    instructions: withBudget(ixs),
  }).compileToV0Message();
  const signed = await wallet.signTransaction(new VersionedTransaction(message));
  const sig = await conn.sendRawTransaction(signed.serialize(), {
    skipPreflight: false,
    preflightCommitment: "confirmed",
  });
  await conn.confirmTransaction(sig, "confirmed");
  return sig;
}

// The signature covers the blockhash, so a slow approval (>~60s) or a
// lagging RPC kills the transaction with #7050008 and the ONLY remedy is a
// fresh signature. Name it plainly so users just hit confirm again instead
// of assuming something deeper broke. Nothing is submitted in this state.
export function friendlySendError(e) {
  const raw = e?.message ?? String(e);
  if (/7050008|blockhash not found|blockhash.*(expir|stale)|expired.*blockhash/i.test(raw)) {
    return "Signature window expired — the network moved on before your approval landed. Nothing was submitted; just confirm again for a fresh transaction.";
  }
  if (/rejected|denied|cancelled/i.test(raw)) return "Signature rejected in wallet.";
  return raw;
}

export function estimateBuilderFeeUsd(notionalUsd) {
  return (Number(notionalUsd) || 0) * (BUILDER_FEE_BPS / 10_000);
}

export function feeInfo(kind) {
  if (kind === "direct")
    return { label: "Builder fee · direct", detail: `${BUILDER_FEE_BPS} bps on fill, settled immediately` };
  if (kind === "t1")
    return { label: "Builder fee · T+1", detail: `${BUILDER_FEE_BPS} bps, claimed next day via withdraw_funds` };
  return { label: "No builder fee", detail: "Flight does not wrap this path" };
}

export { CLUSTER };
