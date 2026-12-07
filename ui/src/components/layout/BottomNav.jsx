import { Link, useRouterState } from "@tanstack/react-router";
import { LineChart, Users, Wallet } from "lucide-react";

const TABS = [
  { label: "Trade", to: "/trade", icon: LineChart },
  { label: "Traders", to: "/traders", icon: Users },
  { label: "Portfolio", to: "/portfolio", icon: Wallet },
];

export default function BottomNav() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const isActive = (to) => pathname === to || pathname.startsWith(`${to}/`);

  return (
    <nav className="fixed inset-x-0 bottom-0 z-40 px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:hidden">
      <div className="mx-auto flex max-w-md items-center gap-1 rounded-2xl border border-white/[0.08] bg-[#111111]/95 p-1.5 shadow-[0_-10px_30px_rgba(0,0,0,0.55)] backdrop-blur-xl">
        {TABS.map(({ label, to, icon: Icon }) => {
          const active = isActive(to);
          return (
            <Link
              key={to}
              to={to}
              aria-current={active ? "page" : undefined}
              className={`flex flex-1 flex-col items-center gap-1 rounded-xl py-1.5 text-[10.5px] transition-colors ${
                active
                  ? "bg-white/[0.07] text-white"
                  : "text-white/40 active:bg-white/[0.04] active:text-white/70"
              }`}
            >
              <Icon
                className={`h-[18px] w-[18px] ${active ? "text-[#00c087]" : ""}`}
                strokeWidth={active ? 2.2 : 1.8}
              />
              {label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}