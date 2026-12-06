import { createServerEntry, createStartHandler, defaultStreamHandler } from "@tanstack/react-start/server";

// Plain TanStack Start worker entry (no platform middleware).
const fetch = createStartHandler(defaultStreamHandler);

export default createServerEntry({ fetch });
