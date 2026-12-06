import { useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { useMountedWallet } from "@/lib/useMountedWallet";
import { toast } from "sonner";
import { fmtNum } from "@/data/demo";
import { useMarket } from "@/components/market/MarketContext";
import { MARKETS } from "@/lib/markets";
import { buildCancelAll, cancelLeg, sendWithWallet } from "@/lib/phoenix";
import { PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { Buffer } from "buffer";

function LegsTable({ legs, onCancel, cancelling }) {
  if (!legs.length) return null;
  const symbolOf = (assetId) => MARKETS.find((m) => m.assetId === assetId)?.symbol ?? `asset ${assetId}`;
  return (
    <div className="border-t border-white/[0.05]">
      <p className="px-4 pb-1 pt-3 text-[11px] uppercase tracking-[0.08em] text-white/30">
        On-chain conditional legs
      </p>
      <table className="w-full border-collapse">
        <tbody>
          {legs.map((leg, i) => (
            <tr key={`${leg.index}-${leg.direction}-${i}`} className="text-[12px] hover:bg-white/[0.02]">
              <td className="px-4 py-2.5 capitalize text-white/60">
                {leg.kind} <span className="text-white/30">· {leg.side}</span>
              </td>
              <td className="px-4 py-2.5 text-white/60">{symbolOf(leg.assetId)}</td>
              <td className="tnum px-4 py-2.5 text-right text-white/85">
                {fmtNum(leg.triggerUsd, 2)}
              </td>
              <td className="px-4 py-2.5 text-right">
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={() => onCancel(leg)}
                  className="text-[11px] text-[#ff6b6b]/80 hover:text-[#ff6b6b] disabled:opacity-40"
                >
                  Cancel
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function OrdersPanel({ orders, legs = [] }) {
  const { market } = useMarket();
  const { connection } = useConnection();
  const wallet = useMountedWallet();
  const [cancelling, setCancelling] = useState(false);
  const [cancellingLeg, setCancellingLeg] = useState(null);

  async function toWeb3(ix) {
    const { kitToWeb3 } = await import("@/lib/phoenix");
    try {
      return kitToWeb3(ix);
    } catch {
      return new TransactionInstruction({
        programId: new PublicKey(ix.programAddress ?? ix.programId),
        keys: (ix.accounts ?? []).map((a) => ({
          pubkey: new PublicKey(typeof a.address === "string" ? a.address : String(a.address ?? a.pubkey)),
          isSigner: a.role === 2 || a.role === 3 || a.isSigner === true,
          isWritable: a.role === 1 || a.role === 3 || a.isWritable === true,
        })),
        data: Buffer.from(ix.data),
      });
    }
  }

  async function cancelAll() {
    if (!wallet.connected) return;
    setCancelling(true);
    try {
      const ix = await buildCancelAll({
        authority: wallet.publicKey.toBase58(),
        symbol: market.symbol,
      });
      await sendWithWallet({ wallet, ixs: [ix], connection });
      toast.success("Cancel-all sent", { description: market.symbol });
    } catch (e) {
      toast.error("Cancel-all failed", { description: String(e?.message ?? e).slice(0, 200) });
    } finally {
      setCancelling(false);
    }
  }

  async function cancelOneLeg(leg) {
    if (!wallet.connected) return;
    const key = `${leg.index}-${leg.direction}`;
    setCancellingLeg(key);
    try {
      const symbol = MARKETS.find((m) => m.assetId === leg.assetId)?.symbol ?? market.symbol;
      const { budgetIx } = await import("@/lib/phoenix");
      const ixs = await cancelLeg({
        authority: wallet.publicKey.toBase58(),
        symbol,
        index: leg.index,
        direction: leg.direction,
      });
      const { blockhash } = await connection.getLatestBlockhash("confirmed");
      const message = new TransactionMessage({
        payerKey: wallet.publicKey,
        recentBlockhash: blockhash,
        instructions: [budgetIx(), ...(await Promise.all(ixs.map(toWeb3)))],
      }).compileToV0Message();
      const signed = await wallet.signTransaction(new VersionedTransaction(message));
      const sig = await connection.sendRawTransaction(signed.serialize(), {
        skipPreflight: false,
        preflightCommitment: "confirmed",
      });
      await connection.confirmTransaction(sig, "confirmed");
      toast.success("Leg cancelled", { description: `${symbol} #${leg.index} · ${sig.slice(0, 6)}…${sig.slice(-6)}` });
    } catch (e) {
      toast.error("Cancel failed", { description: String(e?.message ?? e).slice(0, 200) });
    } finally {
      setCancellingLeg(null);
    }
  }

  if (!orders.length && !legs.length) {
    return (
      <p className="px-4 py-10 text-center text-[12px] text-white/30">
        No open orders. Place an order to see it here.
      </p>
    );
  }

  return (
    <div>
      <div className="flex items-center justify-end px-4 pt-2">
        <button
          type="button"
          onClick={cancelAll}
          disabled={!wallet.connected || cancelling}
          className="text-[11px] text-white/45 hover:text-white disabled:opacity-40"
        >
          {cancelling ? "Cancelling…" : `Cancel all ${market.symbol}`}
        </button>
      </div>
      {!!orders.length && (
      <table className="w-full border-collapse">
        <thead>
          <tr className="text-[11px] text-white/35">
            <th className="px-4 py-2.5 text-left font-normal">Side</th>
            <th className="px-4 py-2.5 text-left font-normal">Type</th>
            <th className="px-4 py-2.5 text-right font-normal">Size</th>
            <th className="px-4 py-2.5 text-right font-normal">Price</th>
            <th className="px-4 py-2.5 text-right font-normal">Fee</th>
            <th className="px-4 py-2.5 text-right font-normal">Status</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr
              key={order.id}
              className="border-t border-white/[0.05] text-[12px] transition-colors hover:bg-white/[0.02]"
            >
              <td className="px-4 py-3">
                <span
                  className={`capitalize ${
                    order.side === "long" ? "text-[#00c087]" : "text-[#ff6b6b]"
                  }`}
                >
                  {order.side}
                </span>
                {order.reduceOnly && <span className="ml-2 text-[10px] text-white/30">reduce</span>}
              </td>
              <td className="px-4 py-3 capitalize text-white/60">{order.strategy ?? order.type}</td>
              <td className="tnum px-4 py-3 text-right text-white/85">{fmtNum(order.size)} USDC</td>
              <td className="tnum px-4 py-3 text-right text-white/85">{fmtNum(order.price)}</td>
              <td className="px-4 py-3 text-right text-[11px] text-white/45">
                {order.feeKind === "direct" ? "direct" : order.feeKind === "t1" ? "T+1" : order.feeKind === "partial" ? "partial" : "—"}
              </td>
              <td className="px-4 py-3 text-right">
                {order.sig ? (
                  <a
                    href={`https://solscan.io/tx/${order.sig}`}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10.5px] text-[#4a9eff] hover:underline"
                  >
                    {order.sig.slice(0, 6)}…{order.sig.slice(-6)}
                  </a>
                ) : (
                  <span className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 text-[10.5px] text-white/55">
                    {order.status}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      )}
      <LegsTable legs={legs} onCancel={cancelOneLeg} cancelling={!!cancellingLeg} />
    </div>
  );
}
