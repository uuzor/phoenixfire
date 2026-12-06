import { createPhoenixWsClient } from "@ellipsis-labs/rise";

// Single shared Phoenix WS connection (public market data only — no auth,
// no keys). Streams: markPrice, l2Book, candles, fills, marketStats.
// wss:// derived from the public HTTPS API host.
export const PHOENIX_WS_URL = "wss://perp-api.phoenix.trade/v1/ws";

let wsClient = null;

export function getWsClient() {
  if (!wsClient) wsClient = createPhoenixWsClient({ url: PHOENIX_WS_URL });
  return wsClient;
}

export function closeWsClient() {
  try {
    wsClient?.close?.();
  } catch {
    /* ignore */
  } finally {
    wsClient = null;
  }
}
