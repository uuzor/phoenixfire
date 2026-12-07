import { useMemo } from "react";
import {
  ConnectionProvider,
  WalletProvider,
} from "@solana/wallet-adapter-react";
import { PhantomWalletAdapter, SolflareWalletAdapter } from "@solana/wallet-adapter-wallets";
import { MAINNET_RPC_URL, assertMainnet } from "@/lib/network";

// Explicit adapters for the two most-used Solana wallets. Anything else that
// speaks the Wallet Standard (MetaMask with Solana enabled, Backpack, Glow…)
// is picked up automatically: wallet-adapter merges standard-registered
// wallets into the list the picker renders, no per-wallet code needed.
// Client-side signing only: the providers hold the RPC endpoint and the
// adapters; no key material ever touches the server (there is no server
// signing path in this app).
export function SolanaWalletProvider({ children }) {
  assertMainnet(MAINNET_RPC_URL);
  const wallets = useMemo(() => [new SolflareWalletAdapter(), new PhantomWalletAdapter()], []);
  return (
    <ConnectionProvider endpoint={MAINNET_RPC_URL}>
      <WalletProvider wallets={wallets} autoConnect>
        {children}
      </WalletProvider>
    </ConnectionProvider>
  );
}
