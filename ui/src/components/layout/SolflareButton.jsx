import { useEffect } from "react";
import { useMountedWallet } from "@/lib/useMountedWallet";
import { SOLFLARE_NAME } from "@/lib/wallet";

function shortKey(key) {
  const s = key?.toBase58?.() ?? "";
  return s ? `${s.slice(0, 4)}...${s.slice(-4)}` : "";
}

export default function SolflareButton() {
  const {
    wallets,
    wallet,
    select,
    connect,
    disconnect,
    connected,
    connecting,
    publicKey,
  } = useMountedWallet();

  // Solflare-only: pin the adapter once instead of showing a wallet picker.
  useEffect(() => {
    if (!wallet) {
      const found = wallets.find((w) => w.adapter.name === SOLFLARE_NAME);
      if (found) select(found.adapter.name);
    }
  }, [wallet, wallets, select]);

  if (connected) {
    return (
      <button
        type="button"
        onClick={() => disconnect()}
        title="Disconnect Solflare"
        className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1.5 transition-colors hover:border-white/25"
      >
        <span className="h-1.5 w-1.5 rounded-full bg-[#00c087]" />
        <span className="mono text-[11px] tracking-tight text-white/70">
          {shortKey(publicKey)}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={() => connect().catch(() => {})}
      disabled={connecting}
      className="rounded-full bg-white px-4 py-2 text-[12px] font-medium text-black transition-colors hover:bg-white/90 disabled:opacity-50"
    >
      {connecting ? "Connecting…" : "Connect Solflare"}
    </button>
  );
}
