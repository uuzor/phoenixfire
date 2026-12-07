import { useEffect, useRef } from "react";
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { toast } from "sonner";
import { useMountedWallet } from "@/lib/useMountedWallet";
import { SOLFLARE_NAME } from "@/lib/wallet";

function shortKey(key) {
  const s = key?.toBase58?.() ?? "";
  return s ? `${s.slice(0, 4)}...${s.slice(-4)}` : "";
}

const STORED_NAME_KEY = "walletName";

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

  // Solflare-only: pin the adapter instead of showing a wallet picker.
  // Auto-select runs AT MOST ONCE and only for returning users (a stored
  // wallet name exists). Reason: the provider unsets the adapter on ANY
  // connect error, so an unconditional `if (!wallet) select(...)` re-selects
  // after every failure and the provider's auto-connect retries forever —
  // the button sticks on "Connecting…". New users connect via the click
  // handler below, which selects explicitly and lets auto-connect take one
  // shot; failures then simply re-arm the button for a manual retry.
  const didAutoSelect = useRef(false);
  useEffect(() => {
    if (didAutoSelect.current || wallet || connected || connecting) return;
    if (!wallets.length) return;
    let stored = null;
    try {
      stored = localStorage.getItem(STORED_NAME_KEY);
    } catch {
      stored = null;
    }
    if (!stored) return;
    const found = wallets.find((w) => w.adapter.name === SOLFLARE_NAME);
    if (found) {
      didAutoSelect.current = true;
      select(found.adapter.name);
    }
  }, [wallet, wallets, select, connected, connecting]);

  const handleConnect = () => {
    (async () => {
      const found = !wallet ? wallets.find((w) => w.adapter.name === SOLFLARE_NAME) : null;
      const adapter = wallet?.adapter ?? found?.adapter ?? null;
      if (!adapter) throw new Error("Solflare adapter not ready yet");
      if (adapter.readyState !== WalletReadyState.Installed && adapter.readyState !== WalletReadyState.Loadable) {
        toast.error("Solflare not detected", {
          description: "Install the Solflare extension, then try again.",
        });
        throw new Error("wallet not ready");
      }
      if (!wallet) {
        // Select first; the provider's auto-connect then takes exactly one
        // shot at adapter.connect(). Never call connect() on a stale null
        // wallet here — it throws WalletNotSelectedError.
        select(found.adapter.name);
      } else {
        await connect();
      }
    })().catch(() => {
      /* provider surfaces the error state; the button re-arms for retry */
    });
  };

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
      onClick={handleConnect}
      disabled={connecting}
      className="rounded-full bg-white px-4 py-2 text-[12px] font-medium text-black transition-colors hover:bg-white/90 disabled:opacity-50"
    >
      {connecting ? "Connecting…" : "Connect Solflare"}
    </button>
  );
}
