import { useEffect, useRef, useState } from "react";
import { SESSION_PUBKEY } from "@/lib/phoenix";
import { getSignerStatus } from "@/lib/signer-service";

// Polls the signer service through the same-origin server proxy, so the
// bearer token stays on the server. SSR-safe: initial state is null (server
// and first client render match) and fetching only happens in an effect.
// Polling stays off until a session key is configured. Pass the connected
// wallet to scope the view to that wallet's delegation (open mode); omit it
// for the service default view.
export function useSignerStatus({ enabled = true, intervalMs = 15_000, wallet = null } = {}) {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);
  const timer = useRef(null);

  useEffect(() => {
    if (!enabled || !SESSION_PUBKEY) return undefined;
    let cancelled = false;
    const poll = async () => {
      try {
        const next = await (wallet ? getSignerStatus({ data: { wallet } }) : getSignerStatus());
        if (!cancelled) {
          setStatus(next);
          setError(null);
        }
      } catch (e) {
        if (!cancelled) setError(e?.message ?? String(e));
      }
    };
    poll();
    timer.current = setInterval(poll, intervalMs);
    return () => {
      cancelled = true;
      if (timer.current) clearInterval(timer.current);
    };
  }, [enabled, intervalMs, wallet]);

  return { status, error };
}
