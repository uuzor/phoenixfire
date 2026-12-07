import { fmtNum } from "@/data/demo";
import { marketByAssetId } from "@/lib/markets";

// Real open positions from the trader account: signed base lots by asset,
// notionals at live marks. Asset ids resolve against the live venue registry
// (registered by MarketContext), so every listed market displays by name.
export default function PositionsPanel({ positions, marks }) {
  const rows = Object.entries(positions ?? {}).filter(([, lots]) => lots !== 0);
  if (!rows.length) {
    return (
      <p className="px-4 py-10 text-center text-[12px] text-white/30">
        No open positions.
      </p>
    );
  }
  const markOf = (base) => marks?.[base]?.price ?? 0;
  return (
    <table className="w-full border-collapse">
      <thead>
        <tr className="text-[11px] text-white/35">
          <th className="px-4 py-2.5 text-left font-normal">Market</th>
          <th className="px-4 py-2.5 text-right font-normal">Side</th>
          <th className="px-4 py-2.5 text-right font-normal">Size (lots)</th>
          <th className="px-4 py-2.5 text-right font-normal">Notional</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([assetId, lots]) => {
          const m = marketByAssetId(assetId);
          const base = m?.base ?? `asset ${assetId}`;
          const px = markOf(m?.base);
          const decimals = m?.baseLotsDecimals ?? 2;
          const baseUnits = Math.abs(lots) / 10 ** decimals;
          return (
            <tr key={assetId} className="border-t border-white/[0.05] text-[12px] hover:bg-white/[0.02]">
              <td className="px-4 py-3 text-white/85">{m?.symbol ?? base}</td>
              <td className={`px-4 py-3 text-right ${lots > 0 ? "text-[#00c087]" : "text-[#ff6b6b]"}`}>
                {lots > 0 ? "Long" : "Short"}
              </td>
              <td className="tnum px-4 py-3 text-right text-white/85">{fmtNum(Math.abs(lots), 2)}</td>
              <td className="tnum px-4 py-3 text-right text-white/85">${fmtNum(baseUnits * px)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
