import { useCallback, useEffect, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAccountAddress, getTokenAccountDecoder } from "@ellipsis-labs/rise";
import { useMountedWallet } from "@/lib/useMountedWallet";

// Whitelisted Phoenix spot collateral (live registry:
// GET https://perp-api.phoenix.trade/v1/collateral/assets).
// These are the only tokens the venue accepts as margin besides its own
// order-book fills — anything else must arrive via a swap first (see the
// Jupiter referral integration plan, not yet built).
export const COLLATERAL = [
  {
    symbol: "SOL",
    base: "SOL",
    name: "Solana",
    mint: null, // native SOL, not an SPL mint
    decimals: 9,
    logoUri: "https://phoenixcdn.trade/logos/SOL/b82944495839f0a92b535eaa8923ea68283b875e8c444840b9eff4fac8819c01.svg",
    displayColor: "#9945FF",
    maxPerTrader: 1000000000000,
    kind: "native",
  },
  {
    symbol: "USDC",
    base: "USDC",
    name: "USD Coin",
    mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    decimals: 6,
    logoUri: "https://phoenixcdn.trade/logos/USDC/8d920cfe1ed3f3ca888c09a7a65ee356cd3d76005bc764f599201e2f9af38b9a.svg",
    displayColor: "#0B53BF",
    maxPerTrader: null,
    kind: "spl",
  },
  {
    symbol: "cbBTC",
    base: "cbBTC",
    name: "Coinbase Wrapped BTC",
    mint: "cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij",
    decimals: 8,
    logoUri: "https://phoenixcdn.trade/logos/cbBTC/16e88e58cdc54b4770e8ce9f42fe3d1b2b164953b0479298985d6493f59319f6.svg",
    displayColor: "#F7931A",
    maxPerTrader: 100000000,
    kind: "spl",
  },
  {
    symbol: "wETH",
    base: "wETH",
    name: "Wrapped Ether",
    mint: "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs",
    decimals: 8,
    logoUri: "https://phoenixcdn.trade/logos/ETH/b3e3b01e539aed5885ba95670767e8a88bb5c43f1db39c7cbeccec1aeb1899a7.svg",
    displayColor: "#627EEA",
    maxPerTrader: 3500000000,
    kind: "spl",
  },
  {
    symbol: "hSOL",
    base: "hSOL",
    name: "Helius Staked SOL",
    mint: "he1iusmfkpAdwvxLNGV8Y1iSbj4rUy6yMhEA3fotn9A",
    decimals: 9,
    logoUri: "https://phoenixcdn.trade/logos/hSOL/fa66583ea11fec5e7e6385b4cab671151d27955fb8d6c7faf4badb3990372024.svg",
    displayColor: "#e64d2a",
    maxPerTrader: 725000000000,
    kind: "spl",
  },
  {
    symbol: "wHYPE",
    base: "wHYPE",
    name: "Wrapped HYPE",
    mint: "98sMhvDwXj1RQi5c5Mndm3vPe9cBqPrbLaufMXFNMh5g",
    decimals: 9,
    logoUri: "https://phoenixcdn.trade/logos/HYPE/0ba96f4a860cc1ae0486a06c9a426be2ebe84bab967d473157fd3b5a24e28bc1.svg",
    displayColor: "#50D2C1",
    maxPerTrader: 1000000000000,
    kind: "spl",
  },
  {
    symbol: "JitoSOL",
    base: "JitoSOL",
    name: "Jito Staked SOL",
    mint: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn",
    decimals: 9,
    logoUri: "https://phoenixcdn.trade/logos/JitoSOL/2b6b9cd8689247149fb264501f7d2eb6fd0a16efb4775eadd327d2a7796aad52.svg",
    displayColor: "#6bb388",
    maxPerTrader: 650000000000,
    kind: "spl",
  },
];

export function collateralBySymbol(symbol) {
  return COLLATERAL.find((c) => c.symbol === symbol) ?? null;
}

/** Wallet balances for every whitelisted collateral (SOL + SPL ATAs). */
export function useCollateralBalances(enabled = true) {
  const { connection } = useConnection();
  const { publicKey } = useMountedWallet();
  const [balances, setBalances] = useState(null);
  const [loading, setLoading] = useState(false);

  const refetch = useCallback(async () => {
    if (!publicKey || !connection) return;
    setLoading(true);
    try {
      const out = {};
      out.SOL = { raw: BigInt(await connection.getBalance(publicKey)), decimals: 9 };
      await Promise.all(
        COLLATERAL.filter((c) => c.kind === "spl").map(async (c) => {
          try {
            const ata = await getAssociatedTokenAccountAddress(publicKey.toBase58(), c.mint);
            const info = await connection.getAccountInfo(new PublicKey(ata));
            if (!info) {
              out[c.symbol] = { raw: 0n, decimals: c.decimals };
              return;
            }
            const decoded = getTokenAccountDecoder().decode(new Uint8Array(info.data));
            out[c.symbol] = { raw: BigInt(decoded.amount ?? 0), decimals: c.decimals };
          } catch {
            out[c.symbol] = { raw: 0n, decimals: c.decimals };
          }
        }),
      );
      setBalances(out);
    } finally {
      setLoading(false);
    }
  }, [connection, publicKey?.toBase58?.()]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (enabled && publicKey) refetch();
  }, [enabled, refetch, publicKey]);

  return { balances, loading, refetch };
}

export function baseUnitsToUi(raw, decimals) {
  return Number(raw ?? 0n) / 10 ** decimals;
}
