import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { isBlockedIp, safeFetch } from '../lib/safefetch';

test('isBlockedIp blocks private/special addresses', () => {
  for (const ip of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '169.254.169.254', '10.1.2.3',
    '172.16.0.1', '192.168.1.1', 'fe80::1', 'fc00::1', '0.0.0.0', 'garbage']) {
    assert.equal(isBlockedIp(ip), true, ip);
  }
});

test('isBlockedIp allows public addresses', () => {
  assert.equal(isBlockedIp('93.184.216.34'), false);
  assert.equal(isBlockedIp('2606:4700::1111'), false);
});

test('safeFetch rejects bad schemes and credentials', async () => {
  await assert.rejects(safeFetch('file:///etc/passwd'));
  await assert.rejects(safeFetch('ftp://x'));
  await assert.rejects(safeFetch('http://user:pw@example.com'));
});

test('safeFetch rejects IP literal and blocked DNS results', async () => {
  await assert.rejects(safeFetch('http://127.0.0.1/'), /blocked/i);
  await assert.rejects(safeFetch('http://[::1]/'), /blocked/i);
  const lookup = ((_h: string, _o: unknown, cb: Function) => cb(null, '10.0.0.5', 4)) as any;
  await assert.rejects(safeFetch('http://evil.test/', { lookup }), /blocked/i);
});

test('local server: success, size cap, redirect re-check', async () => {
  let metaHits = 0;
  const server = http.createServer((req, res) => {
    if (req.url === '/ok') return void res.end('hello');
    if (req.url === '/big') return void res.end(Buffer.alloc(5000));
    if (req.url === '/redir') { res.writeHead(302, { location: 'http://169.254.169.254/' }); return void res.end(); }
    if (req.url === '/rel') { res.writeHead(302, { location: '/ok' }); return void res.end(); }
    if (req.url === '/loop') { res.writeHead(302, { location: '/loop' }); return void res.end(); }
    metaHits++;
    res.writeHead(404); res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const lookup = ((_h: string, o: any, cb: Function) =>
    o && o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) as any;
  // test injection: allow loopback only; everything else keeps the real blocklist
  const isBlocked = (ip: string) => ip !== '127.0.0.1' && isBlockedIp(ip);
  const base = `http://good.test:${port}`;
  try {
    const r = await safeFetch(`${base}/ok`, { lookup, isBlocked });
    assert.equal(r.body.toString(), 'hello');
    assert.equal(r.finalUrl, `${base}/ok`);
    assert.ok(!Number.isNaN(Date.parse(r.fetchedAt)));

    assert.equal((await safeFetch(`${base}/rel`, { lookup, isBlocked })).body.toString(), 'hello');
    await assert.rejects(safeFetch(`${base}/big`, { lookup, isBlocked, maxBytes: 1000 }), /size|large|exceed/i);
    await assert.rejects(safeFetch(`${base}/redir`, { lookup, isBlocked }), /blocked/i);
    await assert.rejects(safeFetch(`${base}/loop`, { lookup, isBlocked }), /redirect/i);
    await assert.rejects(safeFetch(`${base}/missing`, { lookup, isBlocked }), /404/);
    // default blocklist still blocks the loopback server
    await assert.rejects(safeFetch(`${base}/ok`, { lookup }), /blocked/i);
  } finally {
    server.close();
  }
});

test('allowHost is checked on every redirect hop', async () => {
  let bHits = 0;
  const b = http.createServer((_req, res) => { bHits++; res.end('from-b'); });
  await new Promise<void>((r) => b.listen(0, '127.0.0.1', r));
  const bPort = (b.address() as AddressInfo).port;
  const a = http.createServer((req, res) => {
    if (req.url === '/ok') return void res.end('from-a');
    res.writeHead(302, { location: `http://other.test:${bPort}/` }); res.end();
  });
  await new Promise<void>((r) => a.listen(0, '127.0.0.1', r));
  const aPort = (a.address() as AddressInfo).port;
  const lookup = ((_h: string, o: any, cb: Function) =>
    o && o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) as any;
  const isBlocked = (ip: string) => ip !== '127.0.0.1' && isBlockedIp(ip);
  const base = { lookup, isBlocked };
  try {
    await assert.rejects(
      safeFetch(`http://good.test:${aPort}/redir`, { ...base, allowHost: (u) => new URL(u).hostname === 'good.test' }),
      /source host not allowed: other\.test/,
    );
    assert.equal(bHits, 0);
    await assert.rejects(safeFetch(`http://nope.test:${aPort}/ok`, { ...base, allowHost: () => false }), /source host not allowed: nope\.test/);
    const r = await safeFetch(`http://good.test:${aPort}/redir`, { ...base, allowHost: () => true });
    assert.equal(r.body.toString(), 'from-b');
    assert.equal((await safeFetch(`http://good.test:${aPort}/redir`, base)).body.toString(), 'from-b');
  } finally {
    a.close(); b.close();
  }
});

test('safeFetch sends fixed User-Agent and Accept on every redirect hop', async () => {
  const seen: { ua?: string; accept?: string }[] = [];
  const server = http.createServer((req, res) => {
    seen.push({ ua: req.headers['user-agent'], accept: req.headers.accept });
    if (req.url === '/a') { res.writeHead(302, { location: '/b' }); return void res.end(); }
    res.end('ok');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const lookup = ((_h: string, o: any, cb: Function) =>
    o && o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) as any;
  const isBlocked = (ip: string) => ip !== '127.0.0.1' && isBlockedIp(ip);
  try {
    await safeFetch(`http://good.test:${port}/a`, { lookup, isBlocked });
    const ua = 'RuleCast-Resolver/1.0 (+https://github.com/raj-1106/RuleCast)';
    assert.deepEqual(seen, [{ ua, accept: '*/*' }, { ua, accept: '*/*' }]);
  } finally {
    server.close();
  }
});

test('isBlockedIp blocks IPv6 forms embedding IPv4', () => {
  for (const ip of ['::127.0.0.1', '::ffff:0:7f00:1', '2002:7f00:1::']) {
    assert.equal(isBlockedIp(ip), true, ip);
  }
});

test('safeFetch rejects IPv6 literals embedding IPv4', async () => {
  for (const u of ['http://[::127.0.0.1]/', 'http://[::ffff:0:7f00:1]/', 'http://[2002:7f00:1::]/']) {
    await assert.rejects(safeFetch(u), /blocked address/i, u);
  }
});

test('safeFetch enforces an overall deadline against slow-drip responses', async () => {
  const srv = http.createServer((_q, res) => {
    res.writeHead(200);
    const t = setInterval(() => res.write('x'), 200);
    res.on('close', () => clearInterval(t));
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const port = (srv.address() as AddressInfo).port;
  const t0 = Date.now();
  try {
    await assert.rejects(safeFetch(`http://127.0.0.1:${port}/`, { timeoutMs: 500, isBlocked: () => false }), /timeout/);
    assert.ok(Date.now() - t0 < 1500, `took ${Date.now() - t0}ms`);
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});

test('isBlockedIp blocks 2001::/32, 64:ff9b:1::/48, NAT64 loopback and hex-mapped loopback', () => {
  for (const ip of ['2001::1', '64:ff9b:1::1', '64:ff9b::7f00:1', '::ffff:7f00:1']) {
    assert.equal(isBlockedIp(ip), true, ip);
  }
});

test('allow404 returns the 404 body with status; other statuses and default still throw', async () => {
  const server = http.createServer((req, res) => {
    if (req.url === '/ok') return void res.end('hello');
    if (req.url === '/nf') { res.writeHead(404); return void res.end('{"message":"Not Found"}'); }
    if (req.url === '/nfredir') { res.writeHead(302, { location: '/nf' }); return void res.end(); }
    if (req.url === '/403') { res.writeHead(403); return void res.end('no'); }
    res.writeHead(500); res.end('err');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;
  const lookup = ((_h: string, o: any, cb: Function) =>
    o && o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4)) as any;
  const isBlocked = (ip: string) => ip !== '127.0.0.1' && isBlockedIp(ip);
  const base = `http://good.test:${port}`;
  try {
    const r = await safeFetch(`${base}/nf`, { lookup, isBlocked, allow404: true });
    assert.equal(r.status, 404);
    assert.equal(r.body.toString(), '{"message":"Not Found"}');
    assert.equal((await safeFetch(`${base}/ok`, { lookup, isBlocked })).status, 200);
    assert.equal((await safeFetch(`${base}/nfredir`, { lookup, isBlocked, allow404: true })).status, 404);
    await assert.rejects(safeFetch(`${base}/nf`, { lookup, isBlocked }), /404/);
    await assert.rejects(safeFetch(`${base}/403`, { lookup, isBlocked, allow404: true }), /403/);
    await assert.rejects(safeFetch(`${base}/500`, { lookup, isBlocked, allow404: true }), /500/);
  } finally {
    server.close();
  }
});
