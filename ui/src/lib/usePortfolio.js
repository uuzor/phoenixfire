import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useConnection } from "@solana/wallet-adapter-react";
import { useMountedWallet } from "@/lib/useMountedWallet";
import { PublicKey } from "@solana/web3.js";
import {
  decodeTrader,
  decodeConditionalOrderCollection,
  getPhoenixConditionalOrdersAddress,
} from "@ellipsis-labs/rise";
import { getFlightClient } from "@/lib/phoenix";

export const LAMPORTS_PER_SOL = 1_000_000_000;

// web3.js v2+ returns lamport balances as bigint; every consumer divides by
// this constant, which throws ("Cannot mix BigInt and other types") on
// bigint / number. Normalize at the boundary so the UI only sees numbers.
export function lamportsToSol(v) {
  return Number(v ?? 0) / LAMPORTS_PER_SOL;
}
import { MARKETS, marketBySymbol } from "@/lib/markets";

const asNum = (v) => {
  const n = Number(typeof v === "bigint" ? v.toString() : v);
  return Number.isFinite(n) ? n : 0;
};

// Trigger prices are micro-USD (1e6); execution prices are ticks.
export function ticksToUsd(ticks, symbol) {
  const m = marketBySymbol(symbol) || MARKETS[0];
  return (asNum(ticks) * m.tickSize) / 10 ** (6 - m.baseLotsDecimals);
}

function kindSideOf(leg) {
  // Mirrors phoenix_adapter: long stop = less/ask, long TP = greater/ask,
  // short stop = greater/bid, short TP = less/bid. tradeSide 1 = Ask.
  const ask = leg.tradeSide === 1;
  const greater = leg.executionDirection === 0;
  if (!ask) return greater ? { kind: "stop", side: "short" } : { kind: "take-profit", side: "short" };
  return greater ? { kind: "take-profit", side: "long" } : { kind: "stop", side: "long" };
}

async function fetchPortfolio(publicKey, connection) {
  const wallet = publicKey.toBase58();
  const client = getFlightClient();
  const traderAccount = await client.pda.getTraderAddress({
    authority: wallet,
    traderPdaIndex: 0,
    subaccountIndex: 0,
  });
  const [traderInfo, walletLamportsRaw] = await Promise.all([
    connection.getAccountInfo(new PublicKey(traderAccount)),
    connection.getBalance(publicKey),
  ]);
  // getBalance is bigint under web3.js v2+ — normalize to Number here so no
  // downstream arithmetic ever mixes bigint with number.
  const walletLamports = asNum(walletLamportsRaw);
  if (!traderInfo) {
    return { exists: false, walletLamports, positions: {}, legs: [], collateralLamports: 0, spotBalances: {} };
  }
  const trader = decodeTrader(traderInfo.data);
  const positions = {};
  for (const e of trader.positions?.entries ?? []) {
    const lots = asNum(e.value?.baseLotPosition);
    if (lots !== 0) positions[String(e.key)] = lots;
  }
  // Trader spot balances in native base units (SOL lamports, USDC base
  // units), keyed by symbol via the live collateral registry. Powers the
  // trade-token gate in the order form.
  let spotBalances = {};
  try {
    const { getCollateralAssets } = await import("@/lib/market-data");
    const reg = await getCollateralAssets();
    const byIndex = new Map((reg ?? []).map((a) => [Number(a.assetIndex), a.symbol]));
    for (const sc of trader.spotCollaterals ?? []) {
      const sym = byIndex.get(Number(sc.assetIndex));
      if (sym === "SOL" || sym === "USDC") spotBalances[sym] = asNum(sc.balance);
    }
  } catch {
    spotBalances = {};
  }
  if (spotBalances.SOL == null) spotBalances.SOL = asNum(trader.nativeSolCollateral);
  let legs = [];
  try {
    const condAddr = await getPhoenixConditionalOrdersAddress({ traderAccount });
    const condInfo = await connection.getAccountInfo(new PublicKey(condAddr));
    if (condInfo) {
      const col = decodeConditionalOrderCollection(condInfo.data);
      legs = (col.orders ?? [])
        .map((o, i) => ({ o, i }))
        .filter(({ o }) => o.isActive)
        .flatMap(({ o, i }) => {
          const out = [];
          for (const leg of [o.greaterTriggerOrder, o.lessTriggerOrder]) {
            if (leg?.isActive) {
              const { kind, side } = kindSideOf(leg);
              out.push({
                index: i,
                assetId: Number(o.assetId ?? 0),
                kind,
                side,
                direction: leg.executionDirection === 0 ? "greater" : "less",
                triggerUsd: asNum(leg.triggerPrice) / 1e6,
                usePercent: !!o.usePercent,
                percent: Number(o.percent ?? 0),
              });
            }
          }
          return out;
        });
    }
  } catch {
    legs = [];
  }
  return {
    exists: true,
    walletLamports,
    positions,
    legs,
    collateralLamports: asNum(trader.nativeSolCollateral),
    spotBalances,
  };
}

// Live trader state: positions (signed base lots by asset id), open
// conditional legs, SOL collateral, wallet balance. Empty (not error) when
// the wallet never onboarded — the card treats that as "no account yet".
export function usePortfolio() {
  const { publicKey } = useMountedWallet();
  const { connection } = useConnection();
  const key = publicKey?.toBase58() ?? null;

  const query = useQuery({
    queryKey: ["portfolio", key],
    queryFn: () => fetchPortfolio(publicKey, connection),
    enabled: !!publicKey,
    refetchInterval: 20_000,
    staleTime: 10_000,
    retry: 1,
    refetchOnWindowFocus: false,
  });

  return useMemo(
    () => ({
      address: key,
      connected: !!publicKey,
      loading: query.isLoading,
      error: query.error ?? null,
      data: query.data ?? null,
      refetch: query.refetch,
      positions: query.data?.positions ?? {},
      legs: query.data?.legs ?? [],
      exists: query.data?.exists ?? false,
    }),
    [key, publicKey, query],
  );
}
