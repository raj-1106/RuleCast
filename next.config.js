/** @type {import('next').NextConfig} */
module.exports = {
  serverExternalPackages: ["@solana/web3.js", "@anchor-lang/core"],
  turbopack: { resolveAlias: { fs: { browser: "./empty.ts" } } },
  async rewrites() {
    return [{ source: "/favicon.ico", destination: "/icon" }];
  },
};
