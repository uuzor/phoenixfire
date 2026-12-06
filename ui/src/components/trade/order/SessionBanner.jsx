import { useEffect, useState } from "react";
import { SESSION_PUBKEY, SESSION_PERMISSION_BITS } from "@/lib/phoenix";

const PERM_KEY = "stratium.session";

// Session banner for Class B/C strategies. Delegation itself is owner-signed
// (the wallet can do it today); the ratchet/slice loop runs in the operator's
// session service, not in this browser. Authorization state persists locally.
export function sessionKey() {
  try {
    return JSON.parse(localStorage.getItem(PERM_KEY) ?? "null");
  } catch {
    return null;
  }
}

export function useSessionKey(version) {
  const [session, setSession] = useState(null);
  useEffect(() => {
    setSession(sessionKey());
  }, [version]);
  return session;
}

export default function SessionBanner({ onAuthorize, authorizing, error }) {
  const existing = useSessionKey();

  if (!SESSION_PUBKEY) {
    return (
      <div className="rounded-lg border border-[#e2b33c]/30 bg-[#e2b33c]/[0.06] p-2.5 text-[11px] leading-relaxed text-white/70">
        This strategy needs a delegated session key, and no session service is
        configured (operator: set <span className="mono">VITE_SESSION_PUBKEY</span> to
        the signer service key). Forms below are preview-only until then.
      </div>
    );
  }

  if (existing) {
    return (
      <div className="flex items-center justify-between rounded-lg border border-[#00c087]/30 bg-[#00c087]/[0.06] p-2.5 text-[11px] text-white/70">
        <span>
          Session authorized
          <span className="mono text-white/40"> · {(existing.expiresAt * 1000 ? new Date(existing.expiresAt * 1000).toLocaleDateString() : "")}</span>
        </span>
        <button
          type="button"
          onClick={() => {
            try {
              localStorage.removeItem(PERM_KEY);
            } catch {
              /* ignore */
            }
            onAuthorize?.(null);
          }}
          className="text-white/40 hover:text-white/70 hover:underline"
        >
          Revoke locally
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-2 rounded-lg border border-[#e2b33c]/30 bg-[#e2b33c]/[0.06] p-2.5 text-[11px] leading-relaxed text-white/70">
      <p>
        This strategy is executed by a scoped session key (position authority +
        stop-loss permission, expiring, action-budgeted). Authorizing signs a
        delegation from your wallet — the session can trade but can never
        withdraw.
      </p>
      <button
        type="button"
        onClick={() => onAuthorize?.()}
        disabled={authorizing}
        className="w-full rounded-lg bg-white py-2 text-[12px] font-semibold text-black transition-opacity hover:opacity-90 disabled:opacity-40"
      >
        {authorizing ? "Authorizing…" : "Authorize session key"}
      </button>
      {error && <p className="text-[#ff6b6b]">{error}</p>}
      <p className="text-[10.5px] text-white/30">
        Bits {SESSION_PERMISSION_BITS.toString()} · revoke on-chain by re-delegating + zeroing bits.
      </p>
    </div>
  );
}
