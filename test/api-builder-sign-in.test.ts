/**
 * Board 4972accf (API Builder, Stage 1) — lib/outbound/sign-in.ts against a local HTTPS test receiver (fictional).
 *  - each of the five methods sends the right sign-in header;
 *  - token reuse until shortly before expiry; expiry from the reply or fixed;
 *  - 401 → one new token and one more try; 401 twice → the second reply is returned, no third try;
 *  - no token → zero data requests, and the error says the token step failed;
 *  - "Test token" returns only the expiry, never the token; errors never carry a token or reply text.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createEgressClient } from '../lib/outbound/egress';
import {
  SignInError, assertSignInSettings, fetchToken, readPath, secretSlots, sendSignedIn, testTokenStep,
  type CachedToken, type SignInSettings, type TokenCache,
} from '../lib/outbound/sign-in';
import { json, startTestReceiver, type TestReceiver } from './helpers/api-builder-receiver';

let rx: TestReceiver;
beforeAll(async () => { rx = await startTestReceiver(); });
afterAll(async () => { await rx?.close(); });
beforeEach(() => rx.reset());

function memoryCache(initial: CachedToken | null = null): TokenCache & { value: CachedToken | null; puts: number; discards: number } {
  const cache = {
    value: initial, puts: 0, discards: 0,
    get: async () => cache.value,
    put: async (token: CachedToken) => { cache.value = token; cache.puts++; },
    discard: async () => { cache.value = null; cache.discards++; },
  };
  return cache;
}
const data = () => ({ url: rx.url('/hr'), method: 'POST' as const, headers: [] as [string, string][], body: '{"records":[]}' });
const client = () => createEgressClient(rx.policy());
const dataRequests = () => rx.received.filter(r => r.path === '/hr');
const tokenRequests = () => rx.received.filter(r => r.path === '/token');

const custom = (over: Partial<Extract<SignInSettings, { kind: 'custom' }>> = {}): SignInSettings => ({
  kind: 'custom', tokenUrl: rx.url('/token'), method: 'POST', headers: [{ name: 'X-Api-Key', value: '', secret: true }, { name: 'X-Client', value: 'aihr', secret: false }],
  body: '{"grant":"hr"}', bodySecret: false, bodyType: 'json', tokenPath: 'data.access_token', expiry: { kind: 'path', path: 'data.expires_in' },
  sendHeader: 'Authorization', sendPrefix: 'Bearer', ...over,
});

describe('the static methods', () => {
  it('none sends no sign-in header', async () => {
    rx.handle('/hr', (_r, res) => json(res, 200, {}));
    await sendSignedIn({ client: client(), connectionKey: 'c1', settings: { kind: 'none' }, secrets: {}, cache: memoryCache(), request: data() });
    expect(dataRequests()[0].headers.authorization).toBeUndefined();
  });
  it('fixed token puts the prefix and value in the configured header', async () => {
    rx.handle('/hr', (_r, res) => json(res, 200, {}));
    await sendSignedIn({ client: client(), connectionKey: 'c1', settings: { kind: 'fixed', headerName: 'X-Api-Key', prefix: 'Token' }, secrets: { value: 'k-123' }, cache: memoryCache(), request: data() });
    expect(dataRequests()[0].headers['x-api-key']).toBe('Token k-123');
  });
  it('basic sends base64(user:password)', async () => {
    rx.handle('/hr', (_r, res) => json(res, 200, {}));
    await sendSignedIn({ client: client(), connectionKey: 'c1', settings: { kind: 'basic', username: 'hr-feed' }, secrets: { password: 'p@ss' }, cache: memoryCache(), request: data() });
    expect(dataRequests()[0].headers.authorization).toBe(`Basic ${Buffer.from('hr-feed:p@ss').toString('base64')}`);
  });
  it('a missing secret refuses before anything is sent', async () => {
    await expect(sendSignedIn({ client: client(), connectionKey: 'c1', settings: { kind: 'fixed', headerName: 'X-Api-Key', prefix: null }, secrets: {}, cache: memoryCache(), request: data() })).rejects.toMatchObject({ code: 'secret_missing' });
    expect(rx.received).toHaveLength(0);
  });
});

describe('OAuth 2.0 client credentials', () => {
  it('posts the client credentials as HTTP Basic, then sends the Bearer token', async () => {
    rx.handle('/token', (_r, res) => json(res, 200, { access_token: 'oa-1', token_type: 'Bearer', expires_in: 3600 }));
    rx.handle('/hr', (_r, res) => json(res, 202, {}));
    const cache = memoryCache();
    const result = await sendSignedIn({ client: client(), connectionKey: 'o1', settings: { kind: 'oauth2', tokenUrl: rx.url('/token'), clientId: 'aihr', scope: 'hr.write', clientAuth: 'basic' }, secrets: { clientSecret: 's3cret' }, cache, request: data() });
    expect(result.reply.status).toBe(202);
    const [token] = tokenRequests();
    expect(token.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(token.headers.authorization).toBe(`Basic ${Buffer.from('aihr:s3cret').toString('base64')}`);
    expect(Object.fromEntries(new URLSearchParams(token.body))).toEqual({ grant_type: 'client_credentials', scope: 'hr.write' });
    expect(dataRequests()[0].headers.authorization).toBe('Bearer oa-1');
    expect(cache.puts).toBe(1);
  });
  it('can send the client credentials in the body instead', async () => {
    rx.handle('/token', (_r, res) => json(res, 200, { access_token: 'oa-2' }));
    const token = await fetchToken(client(), { kind: 'oauth2', tokenUrl: rx.url('/token'), clientId: 'aihr', scope: null, clientAuth: 'body' }, { clientSecret: 's' }, () => 0);
    expect(Object.fromEntries(new URLSearchParams(tokenRequests()[0].body))).toEqual({ grant_type: 'client_credentials', client_id: 'aihr', client_secret: 's' });
    expect(tokenRequests()[0].headers.authorization).toBeUndefined();
    expect(token.expiresAt.getTime()).toBe(3600_000); // expires_in is optional: one hour
  });
});

describe('custom token API', () => {
  it('sends the configured method, headers (secret and plain) and body, reads the token at its path', async () => {
    rx.handle('/token', (_r, res) => json(res, 200, { data: { access_token: 'cu-1', expires_in: '900' } }));
    rx.handle('/hr', (_r, res) => json(res, 200, {}));
    await sendSignedIn({ client: client(), connectionKey: 'k1', settings: custom(), secrets: { 'header:0': 'api-key-9' }, cache: memoryCache(), request: data() });
    const [token] = tokenRequests();
    expect(token).toMatchObject({ method: 'POST', body: '{"grant":"hr"}' });
    expect(token.headers).toMatchObject({ 'x-api-key': 'api-key-9', 'x-client': 'aihr', 'content-type': 'application/json' });
    expect(dataRequests()[0].headers.authorization).toBe('Bearer cu-1');
  });
  it('a secret body, a fixed lifetime and a header without a prefix', async () => {
    rx.handle('/token', (_r, res) => json(res, 200, { token: 'cu-2' }));
    rx.handle('/hr', (_r, res) => json(res, 200, {}));
    const settings = custom({ headers: [], body: null, bodySecret: true, bodyType: 'form', tokenPath: 'token', expiry: { kind: 'fixed', seconds: 600 }, sendHeader: 'X-Session', sendPrefix: null });
    const cache = memoryCache();
    await sendSignedIn({ client: client(), connectionKey: 'k2', settings, secrets: { body: 'user=feed&pass=x' }, cache, request: data(), now: () => 1_000 });
    expect(tokenRequests()[0]).toMatchObject({ body: 'user=feed&pass=x' });
    expect(tokenRequests()[0].headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(dataRequests()[0].headers['x-session']).toBe('cu-2');
    expect(cache.value!.expiresAt.getTime()).toBe(601_000);
    expect(cache.value!.renewAt.getTime()).toBe(541_000);
  });
  it('reuses a token until shortly before it expires, then fetches a new one', async () => {
    let n = 0;
    rx.handle('/token', (_r, res) => json(res, 200, { data: { access_token: `t${++n}`, expires_in: 600 } }));
    rx.handle('/hr', (_r, res) => json(res, 200, {}));
    const cache = memoryCache();
    let clock = 0;
    const send = () => sendSignedIn({ client: client(), connectionKey: 'k3', settings: custom(), secrets: { 'header:0': 'k' }, cache, request: data(), now: () => clock });
    await send(); clock = 500_000; await send();
    expect(tokenRequests()).toHaveLength(1);
    clock = 541_000; await send();
    expect(tokenRequests()).toHaveLength(2);
    expect(dataRequests().map(r => r.headers.authorization)).toEqual(['Bearer t1', 'Bearer t1', 'Bearer t2']);
  });
  it('401 → discard the token, fetch one new token, try once more', async () => {
    let n = 0, hits = 0;
    rx.handle('/token', (_r, res) => json(res, 200, { data: { access_token: `t${++n}`, expires_in: 600 } }));
    rx.handle('/hr', (_r, res) => json(res, ++hits === 1 ? 401 : 200, {}));
    const cache = memoryCache({ token: 'stale', expiresAt: new Date(Date.now() + 600_000), renewAt: new Date(Date.now() + 540_000) });
    const result = await sendSignedIn({ client: client(), connectionKey: 'k4', settings: custom(), secrets: { 'header:0': 'k' }, cache, request: data() });
    expect(result).toMatchObject({ retriedAfter401: true, tokenFetched: true });
    expect(result.reply.status).toBe(200);
    expect(dataRequests().map(r => r.headers.authorization)).toEqual(['Bearer stale', 'Bearer t1']);
    expect(cache.discards).toBe(1);
  });
  it('401 twice → the second 401 is returned, with no third try', async () => {
    rx.handle('/token', (_r, res) => json(res, 200, { data: { access_token: 'tt', expires_in: 600 } }));
    rx.handle('/hr', (_r, res) => json(res, 401, {}));
    const result = await sendSignedIn({ client: client(), connectionKey: 'k5', settings: custom(), secrets: { 'header:0': 'k' }, cache: memoryCache(), request: data() });
    expect(result.reply.status).toBe(401);
    expect(dataRequests()).toHaveLength(2);
    expect(tokenRequests()).toHaveLength(2);
  });
  it.each([
    ['the token address refuses', (res: import('node:http').ServerResponse) => json(res, 403, { error: 'denied' }), 'token_status'],
    ['the reply is not JSON', (res: import('node:http').ServerResponse) => { res.writeHead(200); res.end('<html>'); }, 'token_unreadable'],
    ['the token is not at its path', (res: import('node:http').ServerResponse) => json(res, 200, { data: { token: 'x' } }), 'token_missing'],
    ['the lifetime is not at its path', (res: import('node:http').ServerResponse) => json(res, 200, { data: { access_token: 'x' } }), 'token_expiry_unreadable'],
  ])('no token (%s) → no data request, and the token step is named', async (_label, answer, code) => {
    rx.handle('/token', (_r, res) => answer(res));
    rx.handle('/hr', (_r, res) => json(res, 200, {}));
    const error = await sendSignedIn({ client: client(), connectionKey: `k-${code}`, settings: custom(), secrets: { 'header:0': 'k' }, cache: memoryCache(), request: data() }).catch(e => e);
    expect(error).toBeInstanceOf(SignInError);
    expect(error).toMatchObject({ code, step: 'token' });
    expect(dataRequests()).toHaveLength(0);
    expect(String(error.message)).not.toMatch(/denied|html|access_token/);
  });
  it('a token address that fails the address checks is a token-step failure, and nothing is sent', async () => {
    const error = await sendSignedIn({ client: client(), connectionKey: 'k6', settings: custom({ tokenUrl: 'http://receiver.test/token' }), secrets: { 'header:0': 'k' }, cache: memoryCache(), request: data() }).catch(e => e);
    expect(error).toMatchObject({ code: 'egress', step: 'token', egress: 'not_https' });
    expect(rx.received).toHaveLength(0);
  });
  it('concurrent requests on one connection share one token fetch', async () => {
    let n = 0;
    rx.handle('/token', (_r, res) => setTimeout(() => json(res, 200, { data: { access_token: `t${++n}`, expires_in: 600 } }), 50));
    rx.handle('/hr', (_r, res) => json(res, 200, {}));
    const cache = memoryCache();
    await Promise.all([1, 2, 3].map(() => sendSignedIn({ client: client(), connectionKey: 'shared', settings: custom(), secrets: { 'header:0': 'k' }, cache, request: data() })));
    expect(tokenRequests()).toHaveLength(1);
    expect(dataRequests()).toHaveLength(3);
  });
  it('Test token returns the expiry only', async () => {
    rx.handle('/token', (_r, res) => json(res, 200, { data: { access_token: 'never-shown', expires_in: 120 } }));
    const result = await testTokenStep(client(), custom(), { 'header:0': 'k' }, () => 0);
    expect(result).toEqual({ expiresAt: new Date(120_000) });
    expect(JSON.stringify(result)).not.toContain('never-shown');
  });
});

describe('settings', () => {
  it('names the secret slots of each method', () => {
    expect(secretSlots({ kind: 'none' })).toEqual([]);
    expect(secretSlots({ kind: 'fixed', headerName: 'X-Key', prefix: null })).toEqual(['value']);
    expect(secretSlots({ kind: 'basic', username: 'u' })).toEqual(['password']);
    expect(secretSlots({ kind: 'oauth2', tokenUrl: 'https://a.example/t', clientId: 'c', scope: null, clientAuth: 'basic' })).toEqual(['clientSecret']);
    expect(secretSlots(custom({ bodySecret: true, body: null }))).toEqual(['header:0', 'body']);
  });
  it.each([
    [{ kind: 'fixed', headerName: 'Host', prefix: null }, 'header_refused'],
    [{ kind: 'fixed', headerName: 'X Key', prefix: null }, 'signIn.header'],
    [{ kind: 'fixed', headerName: 'X-Key', prefix: 'Bearer token' }, 'signIn.header'],
    [{ kind: 'basic', username: 'a:b' }, 'signIn.username'],
    [{ kind: 'oauth2', tokenUrl: 'https://a.example/t', clientId: 'c\r\n', scope: null, clientAuth: 'basic' }, 'signIn.clientId'],
  ] as [SignInSettings, string][])('refuses %j', (settings, message) => {
    expect(() => assertSignInSettings(settings)).toThrow(message);
  });
  it('refuses a bad token path, a lifetime outside 30 s to 24 h, and a GET with a body', () => {
    expect(() => assertSignInSettings(custom({ tokenPath: 'data..token' }))).toThrow('signIn.tokenPath');
    expect(() => assertSignInSettings(custom({ expiry: { kind: 'fixed', seconds: 10 } }))).toThrow('signIn.expiry');
    expect(() => assertSignInSettings(custom({ expiry: { kind: 'fixed', seconds: 90_000 } }))).toThrow('signIn.expiry');
    expect(() => assertSignInSettings(custom({ method: 'GET' }))).toThrow('signIn.body');
    expect(() => assertSignInSettings(custom())).not.toThrow();
  });
  it('reads dotted paths through objects and arrays, never through prototypes', () => {
    expect(readPath({ data: { items: [{ t: 'x' }] } }, 'data.items.0.t')).toBe('x');
    expect(readPath({}, 'constructor')).toBeUndefined();
    expect(readPath({ a: 'b' }, 'a.length')).toBeUndefined();
  });
});
