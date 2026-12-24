/**
 * Board 4972accf — a local HTTPS test receiver for the API Builder (fictional data only). The certificate is made for
 * "receiver.test" at test time; `localEgressPolicy` maps every name to 127.0.0.1 and admits loopback ONLY for
 * these tests. Production address rules are tested in test/api-builder-egress.test.ts without connecting.
 */
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:https';
import type { IncomingHttpHeaders, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EgressPolicy } from '../../lib/outbound/egress';

export type ReceivedRequest = { method: string; path: string; headers: IncomingHttpHeaders; body: string };
export type ReceiverHandler = (request: ReceivedRequest, res: ServerResponse) => void;

export type TestReceiver = {
  port: number;
  cert: Buffer;
  received: ReceivedRequest[];
  /** Answer by path; a path without a handler answers 404. */
  handle: (path: string, handler: ReceiverHandler) => void;
  reset: () => void;
  url: (path: string) => string;
  policy: (overrides?: Partial<EgressPolicy>) => EgressPolicy;
  close: () => Promise<void>;
};

export async function startTestReceiver(): Promise<TestReceiver> {
  const directory = await mkdtemp(join(tmpdir(), 'aihr-api-builder-receiver-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes',
    '-keyout', join(directory, 'receiver.key'), '-out', join(directory, 'receiver.pem'),
    '-subj', '/CN=receiver.test', '-addext', 'subjectAltName=DNS:receiver.test,DNS:token.receiver.test', '-days', '2'], { stdio: 'ignore', timeout: 10000 });
  const cert = await readFile(join(directory, 'receiver.pem'));
  const key = await readFile(join(directory, 'receiver.key'));
  const received: ReceivedRequest[] = [];
  const handlers = new Map<string, ReceiverHandler>();
  const server: Server = createServer({ cert, key }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const request = { method: req.method ?? '', path: (req.url ?? '').split('?')[0], headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
      received.push(request);
      const handler = handlers.get(request.path);
      if (handler) handler(request, res); else { res.writeHead(404); res.end(); }
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port, cert, received,
    handle: (path, handler) => { handlers.set(path, handler); },
    reset: () => { received.length = 0; handlers.clear(); },
    url: path => `https://receiver.test:${port}${path}`,
    policy: (overrides = {}) => ({
      lookup: async () => [{ address: '127.0.0.1', family: 4 }],
      allowAddress: address => address === '127.0.0.1',
      ports: [port],
      ownHosts: () => ['hr.example.test'],
      ca: cert,
      ...overrides,
    }),
    close: async () => {
      server.closeAllConnections?.();
      await new Promise(resolve => server.close(resolve));
      await rm(directory, { recursive: true, force: true });
    },
  };
}

/** JSON reply helper. */
export function json(res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(value));
}
