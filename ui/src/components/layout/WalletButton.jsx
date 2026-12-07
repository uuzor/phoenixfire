import { useEffect, useRef, useState } from "react";
import { WalletReadyState } from "@solana/wallet-adapter-base";
import { Wallet as WalletIcon } from "lucide-react";
import { toast } from "sonner";
import { useMountedWallet } from "@/lib/useMountedWallet";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

const STORED_KEY = "walletName";

function shortKey(key) {
  const s = key?.toBase58?.() ?? "";
  return s ? `${s.slice(0, 4)}...${s.slice(-4)}` : "";
}

function entryReady(entry) {
  const state = entry?.readyState ?? entry?.adapter?.readyState;
  return state === WalletReadyState.Installed || state === WalletReadyState.Loadable;
}

// Any detected wallet (explicit adapters + Wallet Standard auto-discovery:
// MetaMask with Solana enabled, Backpack, Glow…) can connect, authorize the
// session key, and sign. The provider unsets the adapter on ANY connect
// error, so auto-select runs AT MOST ONCE and only for returning users (a
// stored wallet name exists) — an unconditional select would re-trigger
// after every failure and spin the button on "Connecting…" forever.
export default function WalletButton() {
  const {
    wallets,
    wallet,
    select,
    disconnect,
    connected,
    connecting,
    publicKey,
  } = useMountedWallet();
  const [open, setOpen] = useState(false);
  const didAutoSelect = useRef(false);

  useEffect(() => {
    if (didAutoSelect.current || wallet || connected || connecting || !wallets.length) return;
    let stored = null;
    try {
      stored = localStorage.getItem(STORED_KEY);
    } catch {
      stored = null;
    }
    if (!stored) return;
    const found = wallets.find((w) => w.adapter.name === stored);
    if (found) {
      didAutoSelect.current = true;
      select(found.adapter.name);
    }
  }, [wallet, wallets, select, connected, connecting]);

  const choose = (name) => {
    const entry = wallets.find((w) => w.adapter.name === name);
    if (!entry) return;
    setOpen(false);
    if (!entryReady(entry)) {
      toast.error(`${name} not detected`, {
        description: `Install the ${name} extension${name === "MetaMask" ? " with Solana enabled" : ""}, then try again.`,
      });
      return;
    }
    if (!wallet || wallet.adapter.name !== name) select(name);
    // The provider's auto-connect takes exactly one shot at adapter.connect()
    // after select; failures unset the adapter and re-arm this button.
  };

  if (connected) {
    return (
      <button
        type="button"
        onClick={() => disconnect()}
        title={`Disconnect ${wallet?.adapter?.name ?? "wallet"}`}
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
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={connecting}
        className="rounded-full bg-white px-4 py-2 text-[12px] font-medium text-black transition-colors hover:bg-white/90 disabled:opacity-50"
      >
        {connecting ? "Connecting…" : "Connect wallet"}
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          className="max-w-[320px] gap-0 rounded-2xl border-white/10 bg-[#0c0c0c]/95 p-0 text-white shadow-[0_30px_90px_rgba(0,0,0,0.75)] backdrop-blur-xl sm:rounded-2xl"
          aria-label="Choose a wallet"
        >
          <div className="border-b border-white/[0.07] px-4 pb-3 pt-4">
            <DialogTitle className="text-[14px] font-semibold tracking-tight">Connect a wallet</DialogTitle>
            <p className="mt-0.5 text-[11px] text-white/35">
              Sign transactions locally. Stratium never sees your keys.
            </p>
          </div>
          <div className="max-h-[320px] space-y-0.5 overflow-y-auto p-1.5">
            {wallets.length === 0 && (
              <p className="px-2.5 py-4 text-center text-[12px] text-white/40">
                No wallets detected. Install Solflare, Phantom, or MetaMask (with Solana enabled), then try again.
              </p>
            )}
            {wallets.map((entry) => {
              const adapter = entry.adapter;
              const ready = entryReady(entry);
              return (
                <button
                  key={adapter.name}
                  type="button"
                  onClick={() => choose(adapter.name)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-white/[0.05]"
                >
                  {adapter.icon ? (
                    <img src={adapter.icon} alt="" className="h-7 w-7 rounded-full" />
                  ) : (
                    <span className="grid h-7 w-7 place-items-center rounded-full bg-white/[0.06] text-white/50">
                      <WalletIcon className="h-3.5 w-3.5" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12.5px] font-medium text-white/85">{adapter.name}</span>
                    <span className="block text-[10.5px] text-white/35">
                      {ready ? "Detected" : "Not installed"}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
