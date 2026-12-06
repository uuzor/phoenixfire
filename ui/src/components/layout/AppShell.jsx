import Header from "@/components/layout/Header";
import BottomNav from "@/components/layout/BottomNav";
import StatusBar from "@/components/layout/StatusBar";
import { MarketProvider } from "@/components/market/MarketContext";

export default function AppShell({ children, subbar = null }) {
  return (
    <MarketProvider>
      <div className="flex min-h-screen flex-col bg-[#0a0a0a] text-white">
        <Header />
        {subbar}
        <main className="mx-auto w-full max-w-[1600px] flex-1 px-3 pb-24 pt-3 md:px-6 md:pt-4 lg:pb-4">
          {children}
        </main>
        <StatusBar />
        <BottomNav />
      </div>
    </MarketProvider>
  );
}