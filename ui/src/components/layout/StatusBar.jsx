import { useMountedWallet } from "@/lib/useMountedWallet";
import { CLUSTER } from "@/lib/network";

function shortKey(key) {
  const s = key?.toBase58?.() ?? "";
  return s ? `${s.slice(0, 4)}...${s.slice(-4)}` : "";
}

export default function StatusBar() {
  const { connected, connecting, publicKey } = useMountedWallet();
  const dot = connected ? "bg-[#00c087]" : connecting ? "bg-[#e2b33c]" : "bg-white/25";
  const label = connected
    ? `${shortKey(publicKey)} · Mainnet`
    : connecting
      ? "Connecting wallet…"
      : "Wallet not connected";

  return (
    <footer className="sticky bottom-0 z-20 hidden border-t border-white/[0.06] bg-[#0a0a0a]/90 backdrop-blur-xl lg:block">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-x-5 gap-y-1 px-3 py-2 text-[10.5px] text-white/35 md:px-6">
        <span className="flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-[#00c087]" />
          Phoenix · {CLUSTER}
        </span>
        <span className="flex items-center gap-1.5">
          <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
          {label}
        </span>
        <span className="ml-auto tracking-[0.18em] text-white/30">STRATIUM</span>
      </div>
    </footer>
  );
}
