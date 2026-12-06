import { useEffect, useState } from "react";
import { HeadContent, Outlet, Scripts, createRootRoute } from "@tanstack/react-router";
import { DefaultCatchBoundary } from "@/components/DefaultCatchBoundary";
import { NotFound } from "@/components/NotFound";
import { Toaster } from "@/components/ui/sonner";
import { SolanaWalletProvider } from "@/lib/wallet";
import appCss from "@/index.css?url";

export const Route = createRootRoute({
  // Per-page <title>/meta come from each route's head(); this is the shared base.
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Stratium — Perps" },
      {
        name: "description",
        content: "Stratium perps terminal: trade BTC-USDC with demo market data on a paper wallet.",
      },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap",
      },
    ],
  }),
  errorComponent: DefaultCatchBoundary,
  notFoundComponent: () => <NotFound />,
  shellComponent: RootDocument,
  component: RootComponent,
});

function RootComponent() {
  // Wallet adapters touch browser APIs: mount the provider client-side only
  // so SSR HTML stays identical between server and first client render.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const body = (
    <>
      <Outlet />
      <Toaster theme="dark" />
    </>
  );
  return mounted ? <SolanaWalletProvider>{body}</SolanaWalletProvider> : body;
}

// The document. There is no index.html: the server renders <html> from here.
function RootDocument({ children }) {
  return (
    <html lang="en" className="dark">
      <head>
        <HeadContent />
      </head>
      {/* No platform scripts: the app is self-contained. */}
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}