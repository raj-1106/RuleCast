import type { Metadata } from "next";
import "./globals.css";
import "@solana/wallet-adapter-react-ui/styles.css";
import Providers from "./providers";
import SiteHeader from "@/components/SiteHeader";

const description = "Any tweet becomes a tradable market in one click.";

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
        <div className="disclosure" role="note" aria-label="Disclosure">
          <strong>Devnet only.</strong> Mock USDC, no real funds. The resolver is centralized; the audit log is a tamper-evident record, not a trustless oracle.
        </div>
      </body>
    </html>
  );
}
