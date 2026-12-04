"use client";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { DEVNET_RPC } from "@/lib/constants";
import BurnerProvider from "@/components/BurnerProvider";

const wallets: never[] = [];

export default function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ConnectionProvider endpoint={DEVNET_RPC}>
      <WalletProvider wallets={wallets} autoConnect>
        <BurnerProvider>
          <WalletModalProvider>{children}</WalletModalProvider>
        </BurnerProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
