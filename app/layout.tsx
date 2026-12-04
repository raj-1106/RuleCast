import type { Metadata } from "next";
import "./globals.css";
import "@solana/wallet-adapter-react-ui/styles.css";
import Providers from "./providers";
import Link from "next/link";
import SiteHeader from "@/components/SiteHeader";
import { ExtLink } from "@/components/shared";
import { PROGRAM_ID, explorerAddr } from "@/lib/constants";

const description = "Paste a tweet or article. RuleCast drafts the rules, hashes them, and opens a prediction market on Solana devnet.";

export const metadata: Metadata = {
  metadataBase: new URL("https://32.236.133.192.sslip.io"),
  title: { default: "RuleCast", template: "%s · RuleCast" },
  description,
  openGraph: { title: "RuleCast", description, type: "website" },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main">Skip to content</a>
        <Providers>
          <SiteHeader />
          <main id="main" className="container">{children}</main>
        </Providers>
        <footer className="site-footer">
          <div className="container">
            <div className="site-footer__top">
              <div className="site-footer__brand">
                <Link href="/" className="wordmark">RuleCast</Link>
                <p>{description}</p>
                <span className="status-pill status-pill--neutral">Devnet only · Mock USDC</span>
              </div>
              <nav aria-label="Footer" className="site-footer__nav">
                <div className="site-footer__group">
                  <h2 className="eyebrow">Product</h2>
                  <ul>
                    <li><Link href="/markets">Markets</Link></li>
                    <li><Link href="/new">Create a market</Link></li>
                    <li><Link href="/audit">Audit log</Link></li>
                    <li><Link href="/stats">Stats</Link></li>
                  </ul>
                </div>
                <div className="site-footer__group">
                  <h2 className="eyebrow">Learn</h2>
                  <ul>
                    <li><Link href="/#how">How it works</Link></li>
                    <li><Link href="/#pm-amm">Why pm-AMM</Link></li>
                  </ul>
                </div>
                <div className="site-footer__group">
                  <h2 className="eyebrow">Project</h2>
                  <ul>
                    <li><ExtLink href="https://github.com/raj-1106/RuleCast">GitHub</ExtLink></li>
                    <li><ExtLink href={explorerAddr(PROGRAM_ID.toBase58())}>pm-AMM program on Solana Explorer</ExtLink></li>
                    <li><ExtLink href="https://www.paradigm.xyz/writing/pm-amm">pm-AMM paper (Paradigm)</ExtLink></li>
                  </ul>
                </div>
              </nav>
            </div>
            <div className="site-footer__base">
              <p>Built for the Solana Perps and Prediction Markets hackathon.</p>
              <p>Built on Solana devnet.</p>
            </div>
          </div>
        </footer>
        <div className="disclosure" role="note" aria-label="Disclosure">
          <span className="disclosure__tag">Devnet only</span>. Mock USDC, no real funds. Resolver is centralized. Audit log is tamper-evident, not trustless.
        </div>
      </body>
    </html>
  );
}
