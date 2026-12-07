const STEPS = [
  {
    n: "01",
    title: "Connect a wallet",
    body: "Solflare, Phantom or MetaMask. Nothing leaves your wallet without your signature — the app never sees a key.",
  },
  {
    n: "02",
    title: "Fund your trader account",
    body: "Deposit SOL, USDC or any whitelisted collateral from the Portfolio page. This is the margin your orders draw on.",
  },
  {
    n: "03",
    title: "Automate or place",
    body: "Authorize a scoped session key and let trailing, iceberg or chase strategies work around the clock — or place a manual order with a full pre-sign review.",
  },
];

export default function HowItWorks() {
  return (
    <section aria-label="How it works" className="border-b border-white/[0.06]">
      <div className="mx-auto w-full max-w-[1200px] px-5 py-16 md:px-8 md:py-20">
        <div className="max-w-[54ch]">
          <p className="text-[11px] uppercase tracking-[0.14em] text-[#00c087]">How it works</p>
          <h2 className="mt-3 text-[clamp(1.7rem,3.6vw,2.4rem)] font-semibold leading-tight tracking-tight">
            Trading in three steps.
          </h2>
        </div>

        <ol className="mt-8 grid gap-3 md:grid-cols-3">
          {STEPS.map((s) => (
            <li
              key={s.n}
              className="rounded-xl border border-white/[0.07] bg-[#0c0c0c] p-5"
            >
              <p className="tnum text-[12px] font-semibold tracking-[0.14em] text-[#00c087]">{s.n}</p>
              <h3 className="mt-3 text-[14px] font-semibold tracking-tight">{s.title}</h3>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-white/45">{s.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
