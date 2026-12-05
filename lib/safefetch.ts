import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

const blockList = new net.BlockList();
for (const [a, p] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) blockList.addSubnet(a, p, 'ipv4');
for (const [a, p] of [
  ['::', 96], ['::ffff:0:0:0', 96], ['2002::', 16], ['64:ff9b::', 96], ['100::', 64], ['2001:db8::', 32],
  ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001::', 32], ['64:ff9b:1::', 48],
] as const) blockList.addSubnet(a, p, 'ipv6');

export function isBlockedIp(ip: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) ip = mapped[1];
  const family = net.isIP(ip);
  if (family === 0) return true;
  return blockList.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

// Fixed, not caller-injectable. Some CDNs (e.g. Cloudflare) 403 requests without a User-Agent.
const FETCH_HEADERS = { 'User-Agent': 'RuleCast-Resolver/1.0 (+https://github.com/raj-1106/RuleCast)', Accept: '*/*' };

export interface SafeFetchOpts {
  lookup?: typeof dns.lookup;
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  /** Test injection only; defaults to isBlockedIp. */
  isBlocked?: (ip: string) => boolean;
  /** Checked on the initial URL and every redirect target before it is fetched. */
  allowHost?: (url: string) => boolean;
  /** A final (non-redirect) 404 returns its body instead of throwing. */
  allow404?: boolean;
}

export async function safeFetch(
  url: string,
  opts: SafeFetchOpts = {},
): Promise<{ body: Buffer; finalUrl: string; fetchedAt: string; status: number }> {
  const { maxBytes = 2 * 1024 * 1024, timeoutMs = 10_000, maxRedirects = 3 } = opts;
  const baseLookup = (opts.lookup ?? dns.lookup) as (...a: any[]) => void;
  const isBlocked = opts.isBlocked ?? isBlockedIp;
  const deadline = Date.now() + timeoutMs;

  const lookup = (hostname: string, o: any, cb: Function) => {
    baseLookup(hostname, o, (err: Error | null, addr: any, fam?: number) => {
      if (err) return cb(err);
      const list: { address: string }[] = Array.isArray(addr) ? addr : [{ address: addr }];
      const bad = list.find((x) => isBlocked(x.address));
      if (bad) return cb(new Error(`blocked address ${bad.address} for ${hostname}`));
      cb(null, addr, fam);
    });
  };

  let current = new URL(url);
  for (let hop = 0; ; hop++) {
    if (current.protocol !== 'http:' && current.protocol !== 'https:') throw new Error(`unsupported protocol ${current.protocol}`);
    if (current.username || current.password) throw new Error('credentials in URL not allowed');
    if (opts.allowHost && !opts.allowHost(current.toString())) throw new Error(`source host not allowed: ${current.hostname}`);
    const host = current.hostname.replace(/^\[|\]$/g, '');
    if (net.isIP(host) && isBlocked(host)) throw new Error(`blocked address ${host}`); // literals skip lookup

    const res = await new Promise<{ status: number; location?: string; body: Buffer }>((resolve, reject) => {
      const mod = current.protocol === 'https:' ? https : http;
      const req = mod.request(current, { lookup, method: 'GET', agent: false, headers: FETCH_HEADERS } as any, (r) => {
        const status = r.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          r.resume();
          return resolve({ status, location: r.headers.location, body: Buffer.alloc(0) });
        }
        const chunks: Buffer[] = [];
        let size = 0;
        r.on('data', (c: Buffer) => {
          size += c.length;
          if (size > maxBytes) {
            reject(new Error(`response exceeds maxBytes ${maxBytes}`));
            return void req.destroy();
          }
          chunks.push(c);
        });
        r.on('end', () => resolve({ status, body: Buffer.concat(chunks) }));
        r.on('error', reject);
      });
      const timer = setTimeout(() => {
        reject(new Error('timeout'));
        req.destroy();
      }, Math.max(1, deadline - Date.now()));
      const done = () => clearTimeout(timer);
      req.on('close', done);
      req.on('error', reject);
      req.end();
    });

    if (res.status >= 300 && res.status < 400 && res.location) {
      if (hop >= maxRedirects) throw new Error('too many redirects');
      current = new URL(res.location, current);
      continue;
    }
    if ((res.status < 200 || res.status >= 300) && !(opts.allow404 && res.status === 404)) throw new Error(`HTTP ${res.status}`);
    return { body: res.body, finalUrl: current.toString(), fetchedAt: new Date().toISOString(), status: res.status };
  }
}
