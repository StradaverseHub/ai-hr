/**
 * Board 4972accf (API Builder, Stage 1) — lib/outbound/egress.ts, the only client that sends to a customer-entered
 * address. A real local HTTPS receiver with a certificate made for "receiver.test"; the policy's lookup maps that
 * name to 127.0.0.1 and its allowAddress admits loopback ONLY for these transport tests. The production policy's
 * address rules are tested separately, without connecting.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  EGRESS_MAX_BODY_BYTES, EGRESS_MAX_REPLY_BYTES, EgressError, PRODUCTION_EGRESS_POLICY, checkDestinationShape,
  createEgressClient, resolveDestination, type EgressPolicy,
} from '../lib/outbound/egress';
import { isPublicIp } from '../lib/public-network';

let directory: string, cert: Buffer, key: Buffer, server: Server, port: number;
const seen: { method: string; url: string; headers: Record<string, string | string[] | undefined>; body: string }[] = [];
let respond: (url: string, res: import('node:http').ServerResponse) => void = (_url, res) => { res.writeHead(200); res.end('{"ok":true}'); };

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'aihr-api-builder-egress-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-keyout', join(directory, 'receiver.key'), '-out', join(directory, 'receiver.pem'),
    '-subj', '/CN=receiver.test', '-addext', 'subjectAltName=DNS:receiver.test', '-days', '2'], { stdio: 'ignore', timeout: 10000 });
  cert = await readFile(join(directory, 'receiver.pem'));
  key = await readFile(join(directory, 'receiver.key'));
  server = createServer({ cert, key }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      respond(req.url ?? '', res);
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server?.closeAllConnections?.();
  await new Promise(resolve => server?.close(resolve));
  if (directory) await rm(directory, { recursive: true, force: true });
});

function local(overrides: Partial<EgressPolicy> = {}): EgressPolicy {
  return {
    lookup: async () => [{ address: '127.0.0.1', family: 4 }],
    allowAddress: address => address === '127.0.0.1',
    ports: [port],
    ownHosts: () => ['hr.example.test'],
    ca: cert,
    ...overrides,
  };
}
const url = (path = '/hr') => `https://receiver.test:${port}${path}`;
async function refusal(promise: Promise<unknown>): Promise<string> {
  try { await promise; } catch (error) {
    expect(error).toBeInstanceOf(EgressError);
    // Errors carry a code only: never the address, a header value or the body.
    expect((error as Error).message).not.toMatch(/receiver|127\.0|secret|Bearer/);
    return (error as EgressError).code;
  }
  throw new Error('expected a refusal');
}

describe('the address shape', () => {
  const policy = { ports: [443, 8443], ownHosts: () => ['hr.example.test'] };
  it.each([
    ['http://receiver.example/hr', 'not_https'],
    ['https://user:pass@receiver.example/hr', 'credentials_in_url'],
    ['https://receiver.example/hr#part', 'invalid_url'],
    ['https://receiver.example:8080/hr', 'port_not_allowed'],
    ['https://localhost/hr', 'private_address'],
    ['https://api.localhost/hr', 'private_address'],
    ['https://HR.example.test/hooks', 'own_host'],
    ['https://hr.example.test./hooks', 'own_host'],
    ['not a url', 'invalid_url'],
    ['ftp://receiver.example/hr', 'not_https'],
  ])('%s → %s', async (raw, code) => {
    expect(await refusal(Promise.resolve().then(() => checkDestinationShape(raw, policy)))).toBe(code);
  });
  it('accepts https on 443 and 8443', () => {
    expect(checkDestinationShape('https://receiver.example/hr?a=1', policy).port).toBe(443);
    expect(checkDestinationShape('https://receiver.example:8443/hr', policy).port).toBe(8443);
  });
});

describe('every resolved address must be public (production rule)', () => {
  const production = (answers: { address: string; family: number }[]): EgressPolicy => ({ ...PRODUCTION_EGRESS_POLICY, lookup: async () => answers, ownHosts: () => [] });
  it.each([
    ['10.0.0.5'], ['127.0.0.1'], ['169.254.169.254'], ['172.16.4.4'], ['192.168.1.1'], ['100.64.0.1'], ['0.0.0.0'],
    ['::1'], ['fe80::1'], ['fc00::1'], ['::ffff:127.0.0.1'], ['::ffff:10.0.0.1'], ['64:ff9b::a00:1'],
  ])('%s is refused', async address => {
    expect(await refusal(resolveDestination('https://receiver.example/hr', production([{ address, family: address.includes(':') ? 6 : 4 }])))).toBe('private_address');
  });
  it('one public and one private answer refuses', async () => {
    expect(await refusal(resolveDestination('https://receiver.example/hr', production([{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }])))).toBe('private_address');
  });
  it('an IP literal is checked the same way, and a public one passes', async () => {
    expect(await refusal(resolveDestination('https://169.254.169.254/latest', production([])))).toBe('private_address');
    expect(await refusal(resolveDestination('https://[::1]/hr', production([])))).toBe('private_address');
    expect((await resolveDestination('https://93.184.216.34/hr', production([]))).address).toBe('93.184.216.34');
  });
  it('a name server that never answers refuses in time', async () => {
    expect(await refusal(resolveDestination(url(), local({ connectTimeoutMs: 50, lookup: () => new Promise(() => {}) })))).toBe('dns');
  });
  it('no answer or a lookup failure refuses', async () => {
    expect(await refusal(resolveDestination('https://receiver.example/hr', production([])))).toBe('dns');
    expect(await refusal(resolveDestination('https://receiver.example/hr', { ...PRODUCTION_EGRESS_POLICY, ownHosts: () => [], lookup: async () => { throw new Error('ENOTFOUND receiver.example'); } }))).toBe('dns');
  });
  it('the production policy is https on 443/8443 with the strict public-address check', () => {
    expect(PRODUCTION_EGRESS_POLICY.ports).toEqual([443, 8443]);
    expect(PRODUCTION_EGRESS_POLICY.allowAddress).toBe(isPublicIp);
    expect(PRODUCTION_EGRESS_POLICY.ca).toBeUndefined();
  });
  it('the operator can list more own host names', () => {
    const before = process.env.API_BUILDER_OWN_HOSTS;
    process.env.API_BUILDER_OWN_HOSTS = 'Hr.Example.Com, api.example.com';
    try {
      expect(PRODUCTION_EGRESS_POLICY.ownHosts()).toEqual(expect.arrayContaining(['hr.example.com', 'api.example.com']));
    } finally { if (before === undefined) delete process.env.API_BUILDER_OWN_HOSTS; else process.env.API_BUILDER_OWN_HOSTS = before; }
  });
});

describe('sending', () => {
  it('posts the body with the custom and sign-in headers, verifying the certificate for the host name', async () => {
    seen.length = 0;
    respond = (_u, res) => { res.writeHead(202, { 'content-type': 'application/json' }); res.end('{"accepted":1}'); };
    const reply = await createEgressClient(local()).send({ url: url('/hr/employees?source=aihr'), method: 'POST', headers: [['X-Tenant-Ref', 'abc']], signIn: ['Authorization', 'Bearer t0k3n'], body: '{"records":[]}' });
    expect(reply.status).toBe(202);
    expect(reply.body.toString()).toBe('{"accepted":1}');
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ method: 'POST', url: '/hr/employees?source=aihr', body: '{"records":[]}' });
    expect(seen[0].headers).toMatchObject({ 'x-tenant-ref': 'abc', authorization: 'Bearer t0k3n', 'content-type': 'application/json', 'content-length': '14', host: `receiver.test:${port}` });
  });

  it('check and connect use the same address: the name is resolved once per request', async () => {
    let calls = 0;
    const policy = local({ lookup: async () => (++calls === 1 ? [{ address: '127.0.0.1', family: 4 }] : [{ address: '10.9.9.9', family: 4 }]) });
    respond = (_u, res) => { res.writeHead(200); res.end(); };
    expect((await createEgressClient(policy).send({ url: url(), method: 'PUT', headers: [], body: '{}' })).status).toBe(200);
    expect(calls).toBe(1);
  });

  it('a certificate that is not for the host name fails as tls, and nothing is received', async () => {
    seen.length = 0;
    expect(await refusal(createEgressClient(local()).send({ url: `https://other.test:${port}/hr`, method: 'POST', headers: [], body: '{}' }))).toBe('tls');
    expect(await refusal(createEgressClient(local({ ca: undefined })).send({ url: url(), method: 'POST', headers: [], body: '{}' }))).toBe('tls');
    expect(seen).toHaveLength(0);
  });

  it('never follows a redirect', async () => {
    seen.length = 0;
    respond = (_u, res) => { res.writeHead(302, { location: 'https://169.254.169.254/latest/meta-data' }); res.end(); };
    const reply = await createEgressClient(local()).send({ url: url(), method: 'POST', headers: [], body: '{}' });
    expect(reply.status).toBe(302);
    expect(seen).toHaveLength(1);
  });

  it('reads Retry-After as seconds or a date', async () => {
    respond = (_u, res) => { res.writeHead(429, { 'retry-after': '120' }); res.end(); };
    expect((await createEgressClient(local()).send({ url: url(), method: 'POST', headers: [], body: '{}' })).retryAfterSeconds).toBe(120);
    respond = (_u, res) => { res.writeHead(503, { 'retry-after': new Date(Date.now() + 90_000).toUTCString() }); res.end(); };
    const seconds = (await createEgressClient(local()).send({ url: url(), method: 'POST', headers: [], body: '{}' })).retryAfterSeconds!;
    expect(seconds).toBeGreaterThanOrEqual(88);
    expect(seconds).toBeLessThanOrEqual(91);
  });

  it('reads at most 64 KB of a reply', async () => {
    respond = (_u, res) => { res.writeHead(200); res.end('x'.repeat(EGRESS_MAX_REPLY_BYTES + 10)); };
    expect(await refusal(createEgressClient(local()).send({ url: url(), method: 'POST', headers: [], body: '{}' }))).toBe('reply_too_large');
    respond = (_u, res) => { res.writeHead(200); res.end('x'.repeat(EGRESS_MAX_REPLY_BYTES)); };
    expect((await createEgressClient(local()).send({ url: url(), method: 'POST', headers: [], body: '{}' })).body.length).toBe(EGRESS_MAX_REPLY_BYTES);
  });

  it('keeps a received status when only the status is needed', async () => {
    respond = (_url, res) => { res.writeHead(202); res.end('x'.repeat(EGRESS_MAX_REPLY_BYTES * 3)); };
    const reply = await createEgressClient(local()).send({ url: url(), method: 'POST', headers: [], body: '{}', statusOnly: true });
    expect(reply.status).toBe(202);
    expect(reply.body.length).toBeLessThanOrEqual(EGRESS_MAX_REPLY_BYTES);
    respond = (_url, res) => { res.writeHead(200); res.end('{"ok":true}'); };
  });
  it('refuses a header value the wire cannot carry instead of failing while sending', async () => {
    expect(await refusal(createEgressClient(local()).send({ url: url(), method: 'POST', headers: [['X-Name', '\u4e2d\u6587']], body: '{}' }))).toBe('header_refused');
  });
  it('a receiver that never answers times out', async () => {
    respond = () => { /* never answers */ };
    expect(await refusal(createEgressClient(local({ totalTimeoutMs: 300 })).send({ url: url(), method: 'POST', headers: [], body: '{}' }))).toBe('timeout');
  });

  it('refuses a body over 5 MB before connecting', async () => {
    let calls = 0;
    expect(await refusal(createEgressClient(local({ lookup: async () => { calls++; return [{ address: '127.0.0.1', family: 4 }]; } })).send({ url: url(), method: 'POST', headers: [], body: Buffer.alloc(EGRESS_MAX_BODY_BYTES + 1) }))).toBe('body_too_large');
    expect(calls).toBe(0);
  });
});

describe('headers', () => {
  const client = () => createEgressClient(local());
  it.each([
    ['Host', 'evil.example'], ['Content-Length', '1'], ['Transfer-Encoding', 'chunked'], ['Connection', 'close'],
    ['X-Ok', 'line\r\nInjected: 1'], ['X-Ok', 'nul\0'], ['Bad Name', 'v'], ['X:Colon', 'v'], ['', 'v'],
  ])('refuses %s: %s before connecting', async (name, value) => {
    seen.length = 0;
    expect(await refusal(client().send({ url: url(), method: 'POST', headers: [[name, value]], body: '{}' }))).toBe('header_refused');
    expect(seen).toHaveLength(0);
  });
  it('the sign-in header cannot also arrive as a custom header, in any case', async () => {
    expect(await refusal(client().send({ url: url(), method: 'POST', headers: [['authorization', 'Bearer other']], signIn: ['Authorization', 'Bearer t'], body: '{}' }))).toBe('header_refused');
  });
  it('a header given twice is refused', async () => {
    expect(await refusal(client().send({ url: url(), method: 'POST', headers: [['X-A', '1'], ['x-a', '2']], body: '{}' }))).toBe('header_refused');
  });
});

/** Drift guard: API Builder reaches the network only through lib/outbound/egress.ts (address checks, pinned address,
 * no redirects, size and time caps). No other API Builder source opens a socket, resolves a name or calls fetch. */
describe('API Builder sends only through the egress client', () => {
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? files(join(dir, entry.name)) : /\.tsx?$/.test(entry.name) ? [join(dir, entry.name)] : []);
  const NETWORK = /from\s+['"](?:node:)?(?:https?|http2|tls|net|dns|undici)['"]|require\(\s*['"](?:node:)?(?:https?|http2|tls|net|dns|undici)['"]|\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b/;
  it('finds the network only in lib/outbound/egress.ts', () => {
    const sources = ['core/api-builder', 'lib/outbound', 'app/admin/settings/api-builder'].flatMap(files);
    expect(sources.length).toBeGreaterThan(20);
    expect(sources.filter(file => NETWORK.test(readFileSync(file, 'utf8')))).toEqual(['lib/outbound/egress.ts']);
  });
  it('the guard sees a direct call', () => {
    for (const source of ["import https from 'node:https';", "import { lookup } from 'dns';", 'await fetch(url);', "const net = require('node:net');"])
      expect(NETWORK.test(source), source).toBe(true);
  });
});
