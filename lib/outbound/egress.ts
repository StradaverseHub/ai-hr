/**
 * Board 4972accf (API Builder, Stage 1) — THE ONLY PLACE THAT SENDS TO AN ADDRESS A CUSTOMER TYPED.
 *
 * An API Builder connection holds a receiver's web address and, for the token methods, a token address. Both were
 * entered by a tenant administrator, so both are treated as hostile: they could point at this installation, at the
 * cloud metadata service, or at a private office network. Every request to either address goes through `send`
 * below, on every attempt.
 *
 * THE CHECKS (all before a byte leaves):
 *  - https only; no user:password in the address; no fragment; ports 443 and 8443 only.
 *  - Never this installation's own host names (lib/real-auth.ts appOrigin, plus extra names the operator lists).
 *  - EVERY address the name resolves to must be public (lib/public-network.ts isPublicIp). One public and one private
 *    answer refuses: the client would otherwise pick either.
 *  - CHECK AND CONNECT USE THE SAME ADDRESS. statutory-pack/fetch.ts resolves, checks, then lets fetch() resolve again,
 *    and the answer can change in between (DNS rebinding). Here the socket's `lookup` returns the address that was
 *    checked, so there is no second resolution. The certificate is still verified for the host NAME (servername), so
 *    pinning the address never weakens TLS.
 *  - No redirects: a 3xx is returned as a status and never followed.
 *  - Custom headers: a valid token name, no CR/LF/NUL in the value, and never Host, Content-Length,
 *    Transfer-Encoding, Connection or the sign-in header (that one is set by the sign-in method only).
 *  - Connect within 10 s, everything within 30 s, the request body at most 5 MB, and at most 64 KB of the reply is
 *    read. The reply is returned to the caller, which reads a token from it or keeps only its status: it is never
 *    logged or stored (a receiver's reply can repeat employee data).
 *
 * Errors carry a code only: never the address, a header, the body or the reply.
 */
import { request as httpsRequest, type RequestOptions } from 'node:https';
import { promises as dns } from 'node:dns';
import { isIP, type LookupFunction } from 'node:net';
import { isPublicIp } from '../public-network';
import { appOrigin } from '../real-auth';

export const EGRESS_CONNECT_TIMEOUT_MS = 10_000;
export const EGRESS_TOTAL_TIMEOUT_MS = 30_000;
export const EGRESS_MAX_REPLY_BYTES = 64 * 1024;
export const EGRESS_MAX_BODY_BYTES = 5 * 1024 * 1024;
export const EGRESS_PORTS = [443, 8443] as const;

export type EgressCode =
  | 'invalid_url' | 'not_https' | 'credentials_in_url' | 'port_not_allowed' | 'own_host'
  | 'dns' | 'private_address' | 'header_refused' | 'body_too_large'
  | 'connect_timeout' | 'timeout' | 'connection' | 'tls' | 'reply_too_large';

export class EgressError extends Error {
  constructor(readonly code: EgressCode) {
    super(`Outbound request refused or failed: ${code}`);
    this.name = 'EgressError';
  }
}

export type EgressMethod = 'GET' | 'POST' | 'PUT';
export type EgressRequest = {
  url: string;
  method: EgressMethod;
  /** Custom headers first, then the sign-in header (`signInHeader`), then content headers set here. */
  headers: readonly (readonly [string, string])[];
  /** The one header a sign-in method may set; refused when it arrives as a custom header. */
  signIn?: readonly [string, string] | null;
  body?: Buffer | string | null;
  contentType?: string;
  /** The caller needs only the status: once one is received, a reply that is too long, late or cut off keeps it. */
  statusOnly?: boolean;
};
export type EgressReply = {
  status: number;
  /** Seconds from a Retry-After header (delta or HTTP date), or null. */
  retryAfterSeconds: number | null;
  /** At most EGRESS_MAX_REPLY_BYTES. Never log or store it. */
  body: Buffer;
};

/** Header names nobody may set as a custom header: they belong to the transport or to the sign-in method. */
const RESERVED_HEADERS = new Set(['host', 'content-length', 'transfer-encoding', 'connection', 'keep-alive', 'upgrade', 'te', 'trailer', 'proxy-authorization', 'proxy-connection', 'expect']);
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,100}$/;
/** What Node can put on the wire (Latin-1 without control characters); anything else would throw while sending. */
const SAFE_VALUE = /^[\t\x20-\x7e\x80-\xff]{0,4000}$/;

export function headerNameValid(name: string): boolean {
  return TOKEN.test(name);
}

/** A custom header, or the sign-in header name an administrator configured, is acceptable. */
export function assertHeader(name: string, value: string, options: { reservedName?: string | null } = {}): void {
  const lower = name.toLowerCase();
  if (!TOKEN.test(name) || !SAFE_VALUE.test(value) || RESERVED_HEADERS.has(lower)) throw new EgressError('header_refused');
  if (options.reservedName && lower === options.reservedName.toLowerCase()) throw new EgressError('header_refused');
}

export type EgressPolicy = {
  /** DNS: every address of a name. */
  lookup: (hostname: string) => Promise<readonly { address: string; family: number }[]>;
  /** Is this resolved address acceptable? Production: isPublicIp. */
  allowAddress: (address: string) => boolean;
  ports: readonly number[];
  /** Host names of this installation, lower case. */
  ownHosts: () => readonly string[];
  /** Extra trust roots (tests only: a local test receiver's self-signed certificate). */
  ca?: string | Buffer;
  connectTimeoutMs?: number;
  totalTimeoutMs?: number;
};

export type CheckedDestination = { url: URL; hostname: string; port: number; address: string; family: 4 | 6 };

function bareHost(url: URL): string {
  const host = url.hostname.toLowerCase();
  return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

/** The address checks without resolving the name: shape, scheme, credentials, port and own host. */
export function checkDestinationShape(raw: string, policy: Pick<EgressPolicy, 'ports' | 'ownHosts'>): { url: URL; hostname: string; port: number } {
  let url: URL;
  try { url = new URL(raw); } catch { throw new EgressError('invalid_url'); }
  if (url.protocol !== 'https:') throw new EgressError('not_https');
  if (url.username || url.password) throw new EgressError('credentials_in_url');
  if (url.hash || raw.includes('#')) throw new EgressError('invalid_url');
  const port = url.port === '' ? 443 : Number(url.port);
  if (!policy.ports.includes(port)) throw new EgressError('port_not_allowed');
  const hostname = bareHost(url);
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost')) throw new EgressError('private_address');
  const own = policy.ownHosts().map(host => host.toLowerCase().replace(/\.$/, ''));
  if (own.includes(hostname.replace(/\.$/, ''))) throw new EgressError('own_host');
  return { url, hostname, port };
}

/** Resolve the name and require every answer to be acceptable; the first answer is the address used to connect. */
export async function resolveDestination(raw: string, policy: EgressPolicy): Promise<CheckedDestination> {
  const { url, hostname, port } = checkDestinationShape(raw, policy);
  let answers: readonly { address: string; family: number }[];
  if (isIP(hostname)) answers = [{ address: hostname, family: isIP(hostname) }];
  else {
    let timer: NodeJS.Timeout | undefined;
    try {
      answers = await Promise.race([policy.lookup(hostname),
        new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error('dns timeout')), policy.connectTimeoutMs ?? EGRESS_CONNECT_TIMEOUT_MS); })]);
    } catch { throw new EgressError('dns'); } finally { clearTimeout(timer); }
  }
  if (!answers.length) throw new EgressError('dns');
  if (answers.some(answer => !policy.allowAddress(answer.address))) throw new EgressError('private_address');
  const first = answers[0];
  return { url, hostname, port, address: first.address, family: first.family === 6 ? 6 : 4 };
}

function retryAfter(value: string | string[] | undefined, now: number): number | null {
  const text = Array.isArray(value) ? value[0] : value;
  if (!text) return null;
  if (/^\d{1,7}$/.test(text.trim())) return Number(text.trim());
  const at = Date.parse(text);
  return Number.isFinite(at) ? Math.max(0, Math.ceil((at - now) / 1000)) : null;
}

export type EgressClient = {
  send: (request: EgressRequest) => Promise<EgressReply>;
  check: (raw: string) => Promise<CheckedDestination>;
};

export function createEgressClient(policy: EgressPolicy): EgressClient {
  const connectTimeout = policy.connectTimeoutMs ?? EGRESS_CONNECT_TIMEOUT_MS;
  const totalTimeout = policy.totalTimeoutMs ?? EGRESS_TOTAL_TIMEOUT_MS;
  return {
    check: raw => resolveDestination(raw, policy),
    async send(request) {
      for (const [name, value] of request.headers) assertHeader(name, value, { reservedName: request.signIn?.[0] ?? null });
      if (request.signIn) {
        const [name, value] = request.signIn;
        if (!TOKEN.test(name) || !SAFE_VALUE.test(value) || RESERVED_HEADERS.has(name.toLowerCase())) throw new EgressError('header_refused');
      }
      const body = request.body == null ? null : Buffer.isBuffer(request.body) ? request.body : Buffer.from(request.body, 'utf8');
      if (body && body.length > EGRESS_MAX_BODY_BYTES) throw new EgressError('body_too_large');
      const destination = await resolveDestination(request.url, policy);
      // The socket connects to the address checked above: no second resolution between check and connect.
      const pinned: LookupFunction = (_hostname, options, callback) => {
        if ((options as { all?: boolean }).all) (callback as unknown as (error: null, addresses: { address: string; family: number }[]) => void)(null, [{ address: destination.address, family: destination.family }]);
        else callback(null, destination.address, destination.family);
      };
      const headers: Record<string, string> = {};
      const seen = new Set<string>();
      const put = (name: string, value: string) => {
        const lower = name.toLowerCase();
        if (seen.has(lower)) throw new EgressError('header_refused');
        seen.add(lower); headers[name] = value;
      };
      for (const [name, value] of request.headers) put(name, value);
      if (request.signIn) put(request.signIn[0], request.signIn[1]);
      if (!seen.has('user-agent')) put('User-Agent', 'AIHR-API-Builder/1');
      if (!seen.has('accept')) put('Accept', 'application/json');
      if (body) {
        if (!seen.has('content-type')) put('Content-Type', request.contentType ?? 'application/json');
        headers['Content-Length'] = String(body.length);
      }
      const options: RequestOptions = {
        host: destination.hostname,
        servername: isIP(destination.hostname) ? undefined : destination.hostname,
        port: destination.port,
        path: `${destination.url.pathname}${destination.url.search}`,
        method: request.method,
        headers,
        lookup: pinned,
        agent: false,
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
        ...(policy.ca ? { ca: policy.ca } : {}),
      };
      return new Promise<EgressReply>((resolve, reject) => {
        let settled = false, received: Omit<EgressReply, 'body'> | null = null;
        const finish = (error: EgressError | null, reply?: EgressReply) => {
          if (settled) return;
          settled = true;
          clearTimeout(total);
          clearTimeout(connect);
          if (error) {
            req.destroy();
            if (request.statusOnly && received) resolve({ ...received, body: Buffer.alloc(0) }); else reject(error);
          } else resolve(reply!);
        };
        const req = httpsRequest(options, response => {
          const head = received = { status: response.statusCode ?? 0, retryAfterSeconds: retryAfter(response.headers['retry-after'], Date.now()) };
          const chunks: Buffer[] = [];
          let size = 0;
          response.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > EGRESS_MAX_REPLY_BYTES) { response.destroy(); finish(new EgressError('reply_too_large')); return; }
            chunks.push(chunk);
          });
          response.on('end', () => finish(null, { ...head, body: Buffer.concat(chunks) }));
          response.on('error', () => finish(new EgressError('connection')));
        });
        const total = setTimeout(() => finish(new EgressError('timeout')), totalTimeout);
        const connect = setTimeout(() => finish(new EgressError('connect_timeout')), connectTimeout);
        req.on('socket', socket => {
          socket.once('secureConnect', () => clearTimeout(connect));
        });
        req.on('error', (error: NodeJS.ErrnoException) => {
          const code = String(error.code ?? '');
          finish(new EgressError(/CERT|SSL|TLS|SELF_SIGNED|HOSTNAME|ALTNAME|ERR_TLS/i.test(code) || /certificate|tls|ssl/i.test(error.message) ? 'tls' : 'connection'));
        });
        if (body) req.write(body);
        req.end();
      });
    },
  };
}

/** Operator-listed extra host names of this installation (comma separated), besides the sign-in origin's host. */
function productionOwnHosts(): readonly string[] {
  const hosts = new Set<string>();
  const origin = appOrigin();
  if (origin) { try { hosts.add(new URL(origin).hostname.toLowerCase()); } catch { /* unusable origin: nothing to add */ } }
  for (const host of (process.env.API_BUILDER_OWN_HOSTS ?? '').split(',')) if (host.trim()) hosts.add(host.trim().toLowerCase());
  return [...hosts];
}

export const PRODUCTION_EGRESS_POLICY: EgressPolicy = {
  lookup: hostname => dns.lookup(hostname, { all: true, verbatim: true }),
  allowAddress: isPublicIp,
  ports: EGRESS_PORTS,
  ownHosts: productionOwnHosts,
};

/** The production client. Its policy cannot be changed by a caller. */
export const outboundEgress: EgressClient = createEgressClient(PRODUCTION_EGRESS_POLICY);
