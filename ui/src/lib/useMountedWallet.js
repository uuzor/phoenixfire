import { useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";

// SSR-safe wallet access. Without a provider (server render, or before the
// client-only SolanaWalletProvider mounts) the adapter logs a
// missing-provider error on every property read. This returns an inert
// disconnected stub until hydration, so SSR stays silent and renders the
// not-connected state.
const STUB = {
  connected: false,
  connecting: false,
  publicKey: null,
  wallet: null,
  wallets: [],
  select: () => {},
  connect: async () => {},
  disconnect: async () => {},
  signTransaction: async () => {
    throw new Error("Wallet not connected");
  },
  signAllTransactions: async () => {
    throw new Error("Wallet not connected");
  },
};

export function useMountedWallet() {
  const wallet = useWallet();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted ? wallet : STUB;
}
