import { createStart } from "@tanstack/react-start";

// No platform middleware: server functions and routes are plain TanStack Start.
// Authentication is the connected Solana wallet (client-side); the server never
// holds keys. Read-only chain data goes through server functions that use the
// public RPC endpoint configured in src/lib/network.js.
export const startInstance = createStart(() => ({}));
