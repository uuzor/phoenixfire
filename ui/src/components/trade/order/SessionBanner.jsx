import { useEffect, useState } from "react";
import { SESSION_PUBKEY, SESSION_PERMISSION_BITS } from "@/lib/phoenix";
import { useMountedWallet } from "@/lib/useMountedWallet";
import { useSignerStatus } from "@/lib/useSignerService";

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

// Live service state via the same-origin server proxy (the bearer token
// stays on the server). Scoped to the connected wallet when one is present
// so each user sees their own delegation, not the operator default.
function ServiceState() {
  const { publicKey } = useMountedWallet();
  const wallet = publicKey?.toBase58?.() ?? null;
  const { status, error } = useSignerStatus({ wallet });
  if (error) return <p className="text-[#ff6b6b]">Signer service unreachable: {String(error).slice(0, 120)}</p>;
  if (!status) return <p className="text-white/30">Checking signer service…</p>;
  if (!status.configured) {
    return (
      <p className="text-white/30">
        Signer service URL not set on the server (operator: set
        <span className="mono"> SIGNER_API_URL</span> +<span className="mono"> SIGNER_API_TOKEN</span> as Worker vars).
      </p>
    );
  }
  if (!status.ok) return <p className="text-[#ff6b6b]">Signer service error: {String(status.error ?? "unknown").slice(0, 120)}</p>;
  const legs = (status.onchainLegs ?? []).length;
  const actions = status.permission?.actionsLeft ?? "?";
  return (
    <p className="text-white/30">
      Service online{status.network ? ` · ${status.network}` : ""} · {legs} live leg{legs === 1 ? "" : "s"} · {actions} delegated actions left.
    </p>
  );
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
      <div className="space-y-1.5 rounded-lg border border-[#00c087]/30 bg-[#00c087]/[0.06] p-2.5 text-[11px] text-white/70">
        <div className="flex items-center justify-between">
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
        <ServiceState />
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
      <p>
        It also attaches a ~$1.00 SOL fee float the session spends on gas
        while you are away. Small, visible on-chain, topped up any time —
        never a deposit into anything.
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
      <ServiceState />
    </div>
  );
}
