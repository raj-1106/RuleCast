export const DEFAULT_SOURCE_HOSTS = [
  "github.com", "raw.githubusercontent.com", "gist.githubusercontent.com", "api.coingecko.com",
  "hermes.pyth.network", "apnews.com", "bbc.com", "bbc.co.uk", "coindesk.com", "theblock.co", "messivsronaldo.app",
];

// ALLOWED_SOURCE_HOSTS is a comma-separated hostname list; unset/blank means the defaults.
export function allowedSourceHosts(env = process.env.ALLOWED_SOURCE_HOSTS): string[] {
  const list = (env ?? "").split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);
  return list.length ? list : DEFAULT_SOURCE_HOSTS;
}

// Exact host or a subdomain of an allowed host; never a substring match.
export function isAllowedSourceHost(url: string, env = process.env.ALLOWED_SOURCE_HOSTS): boolean {
  let h: string;
  try {
    h = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return false;
  }
  return allowedSourceHosts(env).some((e) => h === e || h.endsWith("." + e));
}
