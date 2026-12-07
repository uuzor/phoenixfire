import { Link } from "@tanstack/react-router";
import BrandMark from "@/components/layout/BrandMark";

const LINKS = [{ label: "Trade", to: "/trade" }, { label: "Portfolio", to: "/portfolio" }, { label: "Traders", to: "/traders" }];

export default function LandingNav() {
  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-[#0a0a0a]/80 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-[1200px] items-center gap-3 px-5 md:px-8">
        <Link to="/" className="flex shrink-0 items-center gap-2">
          <BrandMark className="h-5 w-5" />
          <span className="text-[15px] font-semibold tracking-tight">Stratium</span>
        </Link>

        <nav className="ml-auto hidden items-center gap-1 sm:flex">
          {LINKS.map((link) => (
            <Link
              key={link.to}
              to={link.to}
              className="rounded-lg px-3 py-2 text-[12.5px] text-white/50 transition-colors hover:bg-white/[0.05] hover:text-white"
            >
              {link.label}
            </Link>
          ))}
        </nav>

        <Link
          to="/trade"
          className="ml-auto inline-flex shrink-0 items-center rounded-full bg-white px-4 py-2 text-[12.5px] font-semibold text-black transition-colors hover:bg-white/90 sm:ml-3"
        >
          Launch app
        </Link>
      </div>
    </header>
  );
}