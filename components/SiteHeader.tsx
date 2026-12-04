"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname } from "next/navigation";

const WalletMultiButton = dynamic(() => import("@solana/wallet-adapter-react-ui").then((m) => m.WalletMultiButton), {
  ssr: false,
  loading: () => <span className="wallet-adapter-button" aria-hidden style={{ visibility: "hidden" }}>Select Wallet</span>,
});

const links = [
  { href: "/markets", label: "Markets" },
  { href: "/new", label: "Create a market" },
  { href: "/audit", label: "Audit" },
  { href: "/stats", label: "Stats" },
];

export default function SiteHeader() {
  const path = usePathname();
  return (
    <header className="site-header">
      <Link href="/" className="wordmark">RuleCast</Link>
      <div className="wallet"><WalletMultiButton /></div>
      <nav aria-label="Main">
        <ul className="site-nav">
          {links.map((l) => (
            <li key={l.href}>
              <Link href={l.href} aria-current={(l.href === "/markets" ? path.startsWith("/markets") || path.startsWith("/m/") : path.startsWith(l.href)) ? "page" : undefined}>
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}
