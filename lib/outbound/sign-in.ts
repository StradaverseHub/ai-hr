/**
 * Board 4972accf (API Builder, Stage 1) — how a connection signs in to its receiver.
 *
 * Five methods, one header each (the request's `signIn` pair, which no custom header may repeat):
 *  - none
 *  - fixed token or API key: <header>: <prefix> <value>     (value is a secret)
 *  - basic: Authorization: Basic base64(user:password)       (password is a secret)
 *  - OAuth 2.0 client credentials: POST the token address (form, client id/secret as HTTP Basic or in the body),
 *    read access_token and expires_in, send Authorization: Bearer <token>
 *  - custom token API: call the token address (method, headers, body as configured; any header value and the body
 *    may be secrets), read the token at a dotted path (data.access_token), its lifetime from a path or a fixed number
 *    of seconds, and send it as <header>: <prefix> <token>
 *
 * Tokens are reused until shortly before they expire (TokenCache: the database owner seals them). If the receiver
 * answers 401, the token is discarded, ONE new token is fetched and the request is tried ONCE more. If no token can be
 * obtained, the data request is never sent: the caller records "Sign-in failed, token step".
 *
 * Token replies are read only to find the token and its lifetime. They are never returned, logged or stored.
 * Every network call goes through the EgressClient, so the token address gets the same address checks as the data
 * address, on every attempt.
 */
import { EgressError, type EgressClient, type EgressMethod, type EgressReply, type EgressRequest, assertHeader, headerNameValid } from './egress';

export const SIGN_IN_KINDS = ['none', 'fixed', 'basic', 'oauth2', 'custom'] as const;
export type SignInKind = typeof SIGN_IN_KINDS[number];

/** Non-secret settings, stored in the connection version. Secrets are named slots, stored sealed apart. */
export type SignInSettings =
  | { kind: 'none' }
  | { kind: 'fixed'; headerName: string; prefix: string | null }
  | { kind: 'basic'; username: string }
  | { kind: 'oauth2'; tokenUrl: string; clientId: string; scope: string | null; clientAuth: 'basic' | 'body' }
  | {
      kind: 'custom'; tokenUrl: string; method: 'GET' | 'POST';
      /** A header whose `secret` is true takes its value from the secret slot `header:<index>`. */
      headers: readonly { name: string; value: string; secret: boolean }[];
      body: string | null; bodySecret: boolean; bodyType: 'json' | 'form' | 'text';
      tokenPath: string;
      expiry: { kind: 'path'; path: string } | { kind: 'fixed'; seconds: number };
      sendHeader: string; sendPrefix: string | null;
    };

/** Secret slots by kind: fixed → value; basic → password; oauth2 → clientSecret; custom → header:<i>, body. */
export type SignInSecrets = Readonly<Record<string, string>>;

export function secretSlots(settings: SignInSettings): string[] {
  switch (settings.kind) {
    case 'none': return [];
    case 'fixed': return ['value'];
    case 'basic': return ['password'];
    case 'oauth2': return ['clientSecret'];
    case 'custom': return [...settings.headers.flatMap((header, index) => header.secret ? [`header:${index}`] : []), ...(settings.bodySecret ? ['body'] : [])];
  }
}

export type SignInStep = 'token' | 'data';
export type SignInFailureCode =
  | 'secret_missing' | 'token_status' | 'token_unreadable' | 'token_missing' | 'token_expiry_unreadable' | 'egress';

/** A sign-in failure. `step` says whether the token step or the data step failed; never a token or reply text. */
export class SignInError extends Error {
  constructor(readonly code: SignInFailureCode, readonly step: SignInStep, readonly status: number | null = null, readonly egress: EgressError['code'] | null = null) {
    super(`Sign-in failed at the ${step} step: ${code}${egress ? ` (${egress})` : ''}${status !== null ? ` HTTP ${status}` : ''}`);
    this.name = 'SignInError';
  }
}

/** renewAt: when to stop reusing it, 60 s (or a tenth of its life, if shorter) before it expires. */
export type CachedToken = { token: string; expiresAt: Date; renewAt: Date };
export type TokenCache = {
  get: () => Promise<CachedToken | null>;
  put: (token: CachedToken) => Promise<void>;
  discard: () => Promise<void>;
};

export const TOKEN_EARLY_RENEW_MS = 60_000;
export const TOKEN_MIN_LIFETIME_S = 30;
export const TOKEN_MAX_LIFETIME_S = 24 * 60 * 60;
const TOKEN_TEXT = /^[^\s\0]{1,4000}$/;
const PATH = /^[A-Za-z_][A-Za-z0-9_-]{0,63}(\.([A-Za-z_][A-Za-z0-9_-]{0,63}|\d{1,3})){0,7}$/;

export function tokenPathValid(path: string): boolean { return PATH.test(path); }

function secret(secrets: SignInSecrets, slot: string): string {
  const value = secrets[slot];
  if (typeof value !== 'string' || !value.length) throw new SignInError('secret_missing', 'token');
  return value;
}

/** Validate settings as an administrator saves them. Throws a plain Error naming the field. */
export function assertSignInSettings(settings: SignInSettings): void {
  const prefixOk = (prefix: string | null) => prefix === null || /^[A-Za-z][A-Za-z0-9-]{0,30}$/.test(prefix);
  switch (settings.kind) {
    case 'none': return;
    case 'fixed':
      if (!headerNameValid(settings.headerName) || !prefixOk(settings.prefix)) throw new Error('signIn.header');
      assertHeader(settings.headerName, 'x');
      return;
    case 'basic':
      if (!settings.username || settings.username.includes(':') || /[\r\n\0]/.test(settings.username) || settings.username.length > 200) throw new Error('signIn.username');
      return;
    case 'oauth2':
      if (!settings.clientId || /[\r\n\0]/.test(settings.clientId) || settings.clientId.length > 300) throw new Error('signIn.clientId');
      if (settings.scope !== null && (/[\r\n\0]/.test(settings.scope) || settings.scope.length > 500)) throw new Error('signIn.scope');
      return;
    case 'custom':
      if (!headerNameValid(settings.sendHeader) || !prefixOk(settings.sendPrefix)) throw new Error('signIn.header');
      assertHeader(settings.sendHeader, 'x');
      if (!tokenPathValid(settings.tokenPath)) throw new Error('signIn.tokenPath');
      if (settings.expiry.kind === 'path' ? !tokenPathValid(settings.expiry.path) : !(Number.isInteger(settings.expiry.seconds) && settings.expiry.seconds >= TOKEN_MIN_LIFETIME_S && settings.expiry.seconds <= TOKEN_MAX_LIFETIME_S)) throw new Error('signIn.expiry');
      if (settings.headers.length > 10) throw new Error('signIn.headers');
      settings.headers.forEach(header => assertHeader(header.name, header.secret ? 'x' : header.value));
      if (settings.method === 'GET' && (settings.body !== null || settings.bodySecret)) throw new Error('signIn.body');
      if (settings.body !== null && settings.body.length > 8000) throw new Error('signIn.body');
      return;
  }
}

/** Read a dotted path (data.access_token, items.0.token) from parsed JSON. */
export function readPath(value: unknown, path: string): unknown {
  let at: unknown = value;
  for (const part of path.split('.')) {
    if (at === null || typeof at !== 'object') return undefined;
    at = Array.isArray(at) ? (/^\d+$/.test(part) ? at[Number(part)] : undefined) : Object.prototype.hasOwnProperty.call(at, part) ? (at as Record<string, unknown>)[part] : undefined;
  }
  return at;
}

function lifetimeSeconds(raw: unknown): number | null {
  const seconds = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d{1,7}$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  if (!Number.isFinite(seconds)) return null;
  return Math.min(TOKEN_MAX_LIFETIME_S, Math.max(TOKEN_MIN_LIFETIME_S, Math.floor(seconds)));
}

async function egress(client: EgressClient, request: EgressRequest, step: SignInStep): Promise<EgressReply> {
  try { return await client.send(request); } catch (error) {
    if (error instanceof EgressError) throw new SignInError('egress', step, null, error.code);
    throw error;
  }
}

/** Call the token step and return the token with its expiry. Exported for "Test token". */
export async function fetchToken(client: EgressClient, settings: SignInSettings, secrets: SignInSecrets, now: () => number = Date.now): Promise<CachedToken> {
  let request: EgressRequest, tokenPath: string, expiryPath: string | null, fixedSeconds: number | null;
  if (settings.kind === 'oauth2') {
    const clientSecret = secret(secrets, 'clientSecret');
    const form = new URLSearchParams({ grant_type: 'client_credentials' });
    if (settings.scope) form.set('scope', settings.scope);
    if (settings.clientAuth === 'body') { form.set('client_id', settings.clientId); form.set('client_secret', clientSecret); }
    const basic = Buffer.from(`${encodeURIComponent(settings.clientId)}:${encodeURIComponent(clientSecret)}`, 'utf8').toString('base64');
    request = { url: settings.tokenUrl, method: 'POST', headers: [], signIn: settings.clientAuth === 'basic' ? ['Authorization', `Basic ${basic}`] : null, body: form.toString(), contentType: 'application/x-www-form-urlencoded' };
    tokenPath = 'access_token'; expiryPath = 'expires_in'; fixedSeconds = null;
  } else if (settings.kind === 'custom') {
    const headers = settings.headers.map((header, index) => [header.name, header.secret ? secret(secrets, `header:${index}`) : header.value] as const);
    const body = settings.method === 'GET' ? null : settings.bodySecret ? secret(secrets, 'body') : settings.body;
    const contentType = settings.bodyType === 'form' ? 'application/x-www-form-urlencoded' : settings.bodyType === 'text' ? 'text/plain' : 'application/json';
    request = { url: settings.tokenUrl, method: settings.method as EgressMethod, headers, body, contentType };
    tokenPath = settings.tokenPath;
    expiryPath = settings.expiry.kind === 'path' ? settings.expiry.path : null;
    fixedSeconds = settings.expiry.kind === 'fixed' ? settings.expiry.seconds : null;
  } else throw new Error('fetchToken: this sign-in method has no token step');
  const reply = await egress(client, request, 'token');
  if (reply.status < 200 || reply.status > 299) throw new SignInError('token_status', 'token', reply.status);
  let parsed: unknown;
  try { parsed = JSON.parse(reply.body.toString('utf8')); } catch { throw new SignInError('token_unreadable', 'token', reply.status); }
  const token = readPath(parsed, tokenPath);
  if (typeof token !== 'string' || !TOKEN_TEXT.test(token)) throw new SignInError('token_missing', 'token', reply.status);
  let seconds = fixedSeconds;
  if (expiryPath) {
    const raw = readPath(parsed, expiryPath);
    // OAuth 2.0 makes expires_in optional; one hour is the common default. A custom path the reply lacks refuses.
    seconds = raw === undefined && settings.kind === 'oauth2' ? 3600 : lifetimeSeconds(raw);
    if (seconds === null) throw new SignInError('token_expiry_unreadable', 'token', reply.status);
  }
  const life = seconds! * 1000, at = now();
  return { token, expiresAt: new Date(at + life), renewAt: new Date(at + life - Math.min(TOKEN_EARLY_RENEW_MS, life / 10)) };
}

function usable(token: CachedToken | null, now: number): token is CachedToken {
  return Boolean(token) && now < token!.renewAt.getTime() && now < token!.expiresAt.getTime();
}

/** The sign-in header for a request, without a token step (none, fixed, basic). */
function staticHeader(settings: SignInSettings, secrets: SignInSecrets): readonly [string, string] | null {
  switch (settings.kind) {
    case 'none': return null;
    case 'fixed': { const value = secret(secrets, 'value'); return [settings.headerName, settings.prefix ? `${settings.prefix} ${value}` : value]; }
    case 'basic': return ['Authorization', `Basic ${Buffer.from(`${settings.username}:${secret(secrets, 'password')}`, 'utf8').toString('base64')}`];
    default: return null;
  }
}

function tokenHeader(settings: SignInSettings, token: string): readonly [string, string] {
  if (settings.kind === 'oauth2') return ['Authorization', `Bearer ${token}`];
  if (settings.kind === 'custom') return [settings.sendHeader, settings.sendPrefix ? `${settings.sendPrefix} ${token}` : token];
  throw new Error('tokenHeader: no token method');
}

const inFlight = new Map<string, Promise<CachedToken>>();

/**
 * One token fetch per connection key at a time in this process: concurrent runs that share a connection wait for the
 * same fetch instead of each asking the token address.
 */
async function freshToken(key: string, client: EgressClient, settings: SignInSettings, secrets: SignInSecrets, cache: TokenCache, now: () => number): Promise<CachedToken> {
  const running = inFlight.get(key);
  if (running) return running;
  const promise = (async () => {
    const token = await fetchToken(client, settings, secrets, now);
    await cache.put(token);
    return token;
  })();
  inFlight.set(key, promise);
  try { return await promise; } finally { inFlight.delete(key); }
}

export type SignedSendResult = { reply: EgressReply; tokenFetched: boolean; retriedAfter401: boolean };

/**
 * Send one data request with the connection's sign-in. A token method fetches (or reuses) a token first; with no
 * token, nothing is sent. A 401 with a token method discards the token, fetches one new token and tries once more.
 */
export async function sendSignedIn(options: {
  client: EgressClient; connectionKey: string; settings: SignInSettings; secrets: SignInSecrets; cache: TokenCache;
  request: Omit<EgressRequest, 'signIn'>; now?: () => number;
}): Promise<SignedSendResult> {
  const { client, settings, secrets, cache, request } = options;
  const now = options.now ?? Date.now;
  if (settings.kind !== 'oauth2' && settings.kind !== 'custom') {
    const header = staticHeader(settings, secrets);
    return { reply: await egress(client, { ...request, signIn: header, statusOnly: true }, 'data'), tokenFetched: false, retriedAfter401: false };
  }
  let tokenFetched = false;
  let token = await cache.get();
  if (!usable(token, now())) { token = await freshToken(options.connectionKey, client, settings, secrets, cache, now); tokenFetched = true; }
  const first = await egress(client, { ...request, signIn: tokenHeader(settings, token.token), statusOnly: true }, 'data');
  if (first.status !== 401) return { reply: first, tokenFetched, retriedAfter401: false };
  await cache.discard();
  const renewed = await freshToken(options.connectionKey, client, settings, secrets, cache, now);
  const second = await egress(client, { ...request, signIn: tokenHeader(settings, renewed.token), statusOnly: true }, 'data');
  return { reply: second, tokenFetched: true, retriedAfter401: true };
}

/** "Test token": the token step alone. Returns only that it worked and when the token expires, never the token. */
export async function testTokenStep(client: EgressClient, settings: SignInSettings, secrets: SignInSecrets, now: () => number = Date.now): Promise<{ expiresAt: Date }> {
  if (settings.kind !== 'oauth2' && settings.kind !== 'custom') throw new Error('testTokenStep: this sign-in method has no token step');
  const { expiresAt } = await fetchToken(client, settings, secrets, now);
  return { expiresAt };
}
