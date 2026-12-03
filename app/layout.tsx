import type { Metadata } from "next";
import "./globals.css";
import "@solana/wallet-adapter-react-ui/styles.css";
import Providers from "./providers";
import Link from "next/link";
import SiteHeader from "@/components/SiteHeader";
import { ExtLink } from "@/components/shared";

const description = "Paste a tweet or article. RuleCast drafts the rules, hashes them, and opens a prediction market on Solana devnet.";

export const metadata: Metadata = {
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
            <p>RuleCast. Prediction markets on Solana devnet, built for the Solana Perps and Prediction Markets hackathon.</p>
            <nav aria-label="Footer">
              <ul>
                <li><Link href="/markets">Markets</Link></li>
                <li><Link href="/new">New market</Link></li>
                <li><Link href="/audit">Audit log</Link></li>
                <li><ExtLink href="https://github.com/raj-1106/RuleCast">GitHub</ExtLink></li>
              </ul>
            </nav>
          </div>
        </footer>
        <div className="disclosure" role="note" aria-label="Disclosure">
          <strong>Devnet only.</strong> Mock USDC, no real funds. The resolver is centralized; the audit log is a tamper-evident record, not a trustless oracle.
        </div>
      </body>
    </html>
  );
}
