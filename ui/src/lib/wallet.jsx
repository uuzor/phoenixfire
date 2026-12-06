import { useEffect, useState } from "react";

export const SOLFLARE_NAME = "Solflare";

// Client-only boundary: wallet-adapter modules crash the workerd SSR runtime
// at import time, so the real provider (./wallet-client.jsx) loads via
// dynamic import inside an effect. SSR and first client render pass children
// through untouched (identical HTML, no hydration mismatch).
export function SolanaWalletProvider({ children }) {
  const [Provider, setProvider] = useState(null);
  useEffect(() => {
    let cancelled = false;
    import("./wallet-client.jsx").then((m) => {
      if (!cancelled) setProvider(() => m.SolanaWalletProvider);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  if (!Provider) return children;
  return <Provider>{children}</Provider>;
}
