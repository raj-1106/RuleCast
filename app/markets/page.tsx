import MarketRows from "@/components/MarketRows";

export default function Markets() {
  return (
    <>
      <h1 style={{ marginBottom: "var(--s-2)" }}>Markets</h1>
      <p className="section-lede">Every RuleCast market on Solana devnet. Prices are in mock USDC.</p>
      <section aria-label="Market list"><MarketRows /></section>
    </>
  );
}
