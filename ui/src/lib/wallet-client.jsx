import { useMemo } from "react";
import {
  ConnectionProvider,
  WalletProvider,
} from "@solana/wallet-adapter-react";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-wallets";
import { MAINNET_RPC_URL, assertMainnet } from "@/lib/network";

// Solflare-only. Client-side signing only: the providers hold the RPC endpoint
// and the adapter; no key material ever touches the server (there is no server
// signing path in this app).
export const SOLFLARE_NAME = "Solflare";

export function SolanaWalletProvider({ children }) {
  assertMainnet(MAINNET_RPC_URL);
  const wallets = useMemo(() => [new SolflareWalletAdapter()], []);
  return (
    <ConnectionProvider endpoint={MAINNET_RPC_URL}>
      <WalletProvider wallets={wallets} autoConnect>
        {children}
      </WalletProvider>
    </ConnectionProvider>
  );
}
