import { Link, useRouterState } from "@tanstack/react-router";
import { Settings } from "lucide-react";
import BrandMark from "@/components/layout/BrandMark";
import SolflareButton from "@/components/layout/SolflareButton";

const NAV = [
  { label: "Trade", to: "/trade" },
  { label: "Portfolio", to: "/portfolio" },
  { label: "Referrals", to: null },
  { label: "The Pot", to: "/pot" },
];

export default function Header() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });

  return (
    <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#0a0a0a]/85 backdrop-blur-xl">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-5 px-3 md:px-6">
        <Link to="/" className="flex shrink-0 items-center gap-2">
          <BrandMark />
          <span className="font-heading text-[15px] font-semibold tracking-tight">Stratium</span>
        </Link>

        <nav className="hidden items-center gap-0.5 lg:flex">
          {NAV.map((item) =>
            item.to ? (
              <Link
                key={item.label}
                to={item.to}
                className={`rounded-lg px-3 py-1.5 text-[13px] transition-colors ${
                  pathname === item.to
                    ? "bg-white/[0.07] text-white"
                    : "text-white/50 hover:bg-white/[0.04] hover:text-white"
                }`}
              >
                {item.label}
              </Link>
            ) : (
              <span
                key={item.label}
                title="Referrals coming soon"
                className="cursor-default rounded-lg px-3 py-1.5 text-[13px] text-white/25"
              >
                {item.label}
              </span>
            ),
          )}
        </nav>

        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Settings"
            className="grid h-8 w-8 place-items-center rounded-lg text-white/45 transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <Settings className="h-4 w-4" />
          </button>
          <SolflareButton />
        </div>
      </div>

    </header>
  );
}