/**
 * Board 4972accf (API Builder, stage 1) — the parts of the services that need no database: API Builder's own sealing
 * key, the settings checks, the digests an approval binds, the made-up test employees and how a receiver's answer
 * becomes a run outcome (against the local HTTPS test receiver). The database rules, approvals and runs are in
 * test/api-builder-db.test.ts.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { encryptSecret } from '../lib/ai/crypto';
import { open, seal, secretBoxReady, SecretBoxError } from '../lib/outbound/secret-box';
import { createEgressClient } from '../lib/outbound/egress';
import { ApiBuilderError, approvalDigest, canonicalJson, coversAll, sameCompanies } from '../core/api-builder/access';
import { connectionCovers, connectionDigest, keptSecretIds, normaliseConnectionSettings, type ConnectionSettings } from '../core/api-builder/connections';
import { apiActionStatus } from '../app/admin/settings/api-builder/labels';
import { actionDigest, normaliseActionSettings, type ActionSettings } from '../core/api-builder/actions';
import { deliverBody, sampleRecords } from '../core/api-builder/run';
import { json, startTestReceiver, type TestReceiver } from './helpers/api-builder-receiver';

const company = '0d6b8a52-2f0e-4c1b-8d1e-5a1f00000001', other = '0d6b8a52-2f0e-4c1b-8d1e-5a1f00000002';
const connection: ConnectionSettings = {
  baseUrl: 'https://receiver.example.test/api/', receiverName: 'Fictional Receiver Sdn Bhd', receiverCountry: 'MY', purpose: 'Directory sync', signIn: { kind: 'none' },
};
const action: ActionSettings = {
  companyIds: [company], connectionId: randomUUID(), population: 'current', fields: [{ id: 'profile.personal_details.employeecode', key: 'employeeId' }],
  method: 'POST', path: '/employees', headers: [], shape: 'envelope', batchSize: 500,
};
const code = (fn: () => unknown) => { try { fn(); } catch (error) { return error instanceof ApiBuilderError ? `${error.code}:${error.detail ?? ''}` : String(error); } return 'ok'; };

describe('API Builder sealing key', () => {
  beforeAll(() => { vi.stubEnv('AI_CONFIG_SECRET', 'fictional-api-builder-passphrase-0123456789'); });
  afterAll(() => { vi.unstubAllEnvs(); });
  it('is off without a usable passphrase', () => {
    vi.stubEnv('AI_CONFIG_SECRET', 'short');
    expect(secretBoxReady()).toBe(false);
    expect(() => seal('x', 'aad')).toThrow(SecretBoxError);
    vi.stubEnv('AI_CONFIG_SECRET', 'fictional-api-builder-passphrase-0123456789');
  });
  it('is ready with the installation passphrase, and a value opens only with the same AAD', () => {
    expect(secretBoxReady()).toBe(true);
    const token = seal('client-secret-value', 'aad:a');
    expect(token).not.toContain('client-secret-value');
    expect(open(token, 'aad:a')).toBe('client-secret-value');
    expect(() => open(token, 'aad:b')).toThrow(SecretBoxError);
    expect(seal('x', 'aad:a')).not.toBe(seal('x', 'aad:a'));
  });
  it('is separate from the AI provider key: an AI-sealed value never opens here', () => {
    expect(() => open(encryptSecret('provider-key', 'aad:a'), 'aad:a')).toThrow(SecretBoxError);
  });
  it('refuses a tampered value', () => {
    const raw = Buffer.from(seal('value', 'aad'), 'base64url');
    raw[raw.length - 1] ^= 1;
    expect(() => open(raw.toString('base64url'), 'aad')).toThrow(SecretBoxError);
  });
});

describe('connection settings', () => {
  it('normalise the address (no trailing slash) and keep the rest', () => {
    expect(normaliseConnectionSettings(connection)).toEqual({ ...connection, baseUrl: 'https://receiver.example.test/api' });
  });
  it.each([
    [{ baseUrl: 'http://receiver.example.test' }, 'invalid:baseUrl'],
    [{ baseUrl: 'https://receiver.example.test:22' }, 'invalid:baseUrl'],
    [{ baseUrl: 'https://user:pw@receiver.example.test' }, 'invalid:baseUrl'],
    [{ baseUrl: 'https://localhost' }, 'invalid:baseUrl'],
    [{ baseUrl: 'https://receiver.example.test/?token=1' }, 'invalid:baseUrl'],
    [{ receiverCountry: 'Malaysia' }, 'invalid:receiverCountry'],
    [{ purpose: ' ' }, 'invalid:purpose'],
    [{ signIn: { kind: 'basic', username: 'a:b' } }, 'invalid:signIn.username'],
    [{ signIn: { kind: 'oauth2', tokenUrl: 'http://token.example.test', clientId: 'id', scope: null, clientAuth: 'basic' } }, 'invalid:signIn.tokenUrl'],
  ] as [Partial<ConnectionSettings>, string][])('refuses %j', (change, expected) => {
    expect(code(() => normaliseConnectionSettings({ ...connection, ...change }))).toBe(expected);
  });
  it('the digest changes with any setting and not with key order', () => {
    const base = connectionDigest(connection, {});
    expect(connectionDigest({ purpose: connection.purpose, signIn: connection.signIn, receiverCountry: 'MY', receiverName: connection.receiverName, baseUrl: connection.baseUrl }, {})).toBe(base);
    expect(connectionDigest({ ...connection, receiverCountry: 'SG' }, {})).not.toBe(base);
    expect(connectionDigest({ ...connection, signIn: { kind: 'fixed', headerName: 'X-Api-Key', prefix: null } }, {})).not.toBe(base);
    expect(connectionDigest(connection, { value: company }), 'a replaced secret is a change to approve').not.toBe(connectionDigest(connection, { value: other }));
  });
  it('a saved secret is kept only while the addresses, the method and the header stay the same', () => {
    const fixed = { kind: 'fixed', headerName: 'X-Api-Key', prefix: null } as const;
    const oauth = { kind: 'oauth2', tokenUrl: 'https://token.example.test/t', clientId: 'id', scope: null, clientAuth: 'basic' } as const;
    const custom = (names: string[]) => ({ kind: 'custom', tokenUrl: 'https://token.example.test/t', method: 'POST', headers: names.map(name => ({ name, value: '', secret: true })), body: null, bodySecret: false,
      bodyType: 'json', tokenPath: 'token', expiry: { kind: 'fixed', seconds: 60 }, sendHeader: 'Authorization', sendPrefix: null }) as const;
    const before = { baseUrl: connection.baseUrl, signIn: fixed, secretIds: { value: company } };
    expect(keptSecretIds(before, { ...connection, signIn: fixed, purpose: 'Another purpose' }, {})).toEqual({ value: company });
    expect(keptSecretIds(before, { ...connection, signIn: fixed }, { value: 'new' })).toEqual({});
    expect(keptSecretIds(before, { ...connection, signIn: { kind: 'none' }, baseUrl: 'https://other.example.test' }, {})).toEqual({});
    expect(code(() => keptSecretIds(before, { ...connection, signIn: fixed, baseUrl: 'https://other.example.test' }, {}))).toBe('invalid:secretReenter');
    expect(keptSecretIds(before, { ...connection, signIn: fixed, baseUrl: 'https://other.example.test' }, { value: 'new' })).toEqual({});
    const token = { baseUrl: connection.baseUrl, signIn: oauth, secretIds: { clientSecret: company } };
    expect(code(() => keptSecretIds(token, { ...connection, signIn: { ...oauth, tokenUrl: 'https://other.example.test/t' } }, {}))).toBe('invalid:secretReenter');
    const headers = { baseUrl: connection.baseUrl, signIn: custom(['X-One', 'X-Two']), secretIds: { 'header:0': company, 'header:1': other } };
    expect(keptSecretIds(headers, { ...connection, signIn: custom(['x-one', 'X-Two']) }, {})).toEqual({ 'header:0': company, 'header:1': other });
    expect(code(() => keptSecretIds(headers, { ...connection, signIn: custom(['X-Two']) }, {})), 'a removed header never shifts a secret onto another').toBe('invalid:secretReenter');
  });
  it('covers an action only with every one of its companies', () => {
    expect(connectionCovers({ companyIds: [company, other] }, [company])).toBe(true);
    expect(connectionCovers({ companyIds: [company] }, [company, other])).toBe(false);
  });
  it('an action reads as approved only while both the action and its connection are as approved', () => {
    const status = (change: object) => apiActionStatus({ pausedAt: null, pending: false, approvedVersionId: 'a', approvedConnectionVersionId: 'c', currentVersion: { id: 'a' }, connectionVersionId: 'c', ...change });
    expect(status({})).toBe('approved');
    expect(status({ connectionVersionId: 'c2' })).toBe('changed');
    expect(status({ currentVersion: { id: 'a2' } })).toBe('changed');
    expect(status({ approvedVersionId: null, approvedConnectionVersionId: null })).toBe('draft');
  });
});

describe('action settings', () => {
  it('accept a plain action', () => {
    expect(normaliseActionSettings(action)).toEqual(action);
  });
  it.each([
    [{ companyIds: [] }, 'invalid:companies'],
    [{ companyIds: [company, company] }, 'invalid:companies'],
    [{ fields: [] }, 'invalid:fields.empty'],
    [{ fields: [{ id: 'profile.identity_and_passport.icnumber', key: 'ic' }] }, 'invalid:fields.notAllowed'],
    [{ path: 'employees' }, 'invalid:path'],
    [{ path: '/a//b' }, 'invalid:path'],
    [{ path: '/a b' }, 'invalid:path'],
    [{ headers: [{ name: 'Authorization', value: 'x' }] }, 'invalid:headers'],
    [{ headers: [{ name: 'X-Delivery-Id', value: 'x' }] }, 'invalid:headers'],
    [{ headers: [{ name: 'Host', value: 'x' }] }, 'invalid:headers'],
    [{ headers: [{ name: 'X-A', value: '1' }, { name: 'x-a', value: '2' }] }, 'invalid:headers'],
    [{ batchSize: 0 }, 'invalid:batchSize'],
    [{ batchSize: 1001 }, 'invalid:batchSize'],
  ] as [Partial<ActionSettings>, string][])('refuses %j', (change, expected) => {
    expect(code(() => normaliseActionSettings({ ...action, ...change }))).toBe(expected);
  });
  it('the digest ignores company order and changes with fields, names, path or companies', () => {
    const base = actionDigest({ ...action, companyIds: [company, other] });
    expect(actionDigest({ ...action, companyIds: [other, company] })).toBe(base);
    expect(actionDigest({ ...action, companyIds: [company] })).not.toBe(base);
    expect(actionDigest({ ...action, companyIds: [company, other], fields: [{ id: 'profile.personal_details.employeecode', key: 'staffNo' }] })).not.toBe(base);
    expect(actionDigest({ ...action, companyIds: [company, other], path: '/people' })).not.toBe(base);
  });
});

describe('approval digest and company rules', () => {
  it('binds both versions', () => {
    const a = 'a'.repeat(64), b = 'b'.repeat(64);
    expect(approvalDigest(a, b)).toMatch(/^[0-9a-f]{64}$/);
    expect(approvalDigest(a, b)).not.toBe(approvalDigest(b, a));
    expect(approvalDigest(a, b)).not.toBe(approvalDigest(a, 'c'.repeat(64)));
  });
  it('a person reaches an object only with the permission in every one of its companies', () => {
    expect(coversAll([company, other], [company])).toBe(true);
    expect(coversAll([company], [company, other])).toBe(false);
    expect(coversAll([company], [])).toBe(false);
    expect(sameCompanies([company, other], [other, company])).toBe(true);
  });
  it('canonical JSON sorts keys at every level and keeps array order', () => {
    expect(canonicalJson({ b: 1, a: { d: [2, 1], c: null } })).toBe('{"a":{"c":null,"d":[2,1]},"b":1}');
  });
});

describe('made-up test employees', () => {
  it('three records with the action names, a stable record id and no real data', () => {
    const records = sampleRecords('a'.repeat(64), [{ id: 'profile.personal_details.employeecode', key: 'employeeId' }, { id: 'employment.employment_dates_and_service.joindate', key: 'joined' }]);
    expect(records).toHaveLength(3);
    expect(records[0]).toEqual({ recordId: expect.stringMatching(/^[a-z2-7]{26}$/), employeeId: 'Sample employeeId 1', joined: '2026-01-15' });
    expect(new Set(records.map(r => r.recordId)).size).toBe(3);
  });
});

describe('delivery outcomes against a receiver', () => {
  let receiver: TestReceiver;
  beforeAll(async () => { receiver = await startTestReceiver(); });
  afterAll(async () => { await receiver.close(); });
  const send = (path: string, signIn: ConnectionSettings['signIn'] = { kind: 'none' }, secrets: Record<string, string> = {}) => deliverBody({
    client: createEgressClient(receiver.policy()), tenantId: randomUUID(),
    connection: { ...connection, signIn, id: randomUUID(), versionNo: 1, secretIds: {}, digest: 'd'.repeat(64), createdBy: randomUUID(), createdAt: new Date(), baseUrl: receiver.url('') },
    secrets, action: { method: 'POST', path, headers: [{ name: 'X-Tenant-Ref', value: 'abc' }] }, body: '{"records":[]}', deliveryId: '11111111-2222-8333-8444-555555555555',
  });

  it('2xx is accepted, with the delivery id and custom header sent', async () => {
    receiver.handle('/ok', (_req, res) => json(res, 202, { ok: true }));
    expect(await send('/ok')).toEqual({ accepted: true, status: 202, reason: 'accepted', step: null });
    const last = receiver.received.at(-1)!;
    expect(last.headers['x-delivery-id']).toBe('11111111-2222-8333-8444-555555555555');
    expect(last.headers['x-tenant-ref']).toBe('abc');
    expect(last.headers['content-type']).toMatch(/^application\/json/);
  });
  it('a refusal is the data step with its status; a redirect is not followed', async () => {
    receiver.handle('/bad', (_req, res) => json(res, 422, { error: 'nope' }));
    expect(await send('/bad')).toEqual({ accepted: false, status: 422, reason: 'http_422', step: 'data' });
    receiver.handle('/moved', (_req, res) => { res.writeHead(302, { location: 'https://elsewhere.example.test/' }); res.end(); });
    expect(await send('/moved')).toEqual({ accepted: false, status: 302, reason: 'http_302', step: 'data' });
  });
  it('an accepted batch stays accepted when the reply is too long or its status is outside the known range is kept as unknown', async () => {
    receiver.handle('/long', (_req, res) => { res.writeHead(200); res.end('x'.repeat(200_000)); });
    expect(await send('/long')).toEqual({ accepted: true, status: 200, reason: 'accepted', step: null });
    receiver.handle('/odd', (_req, res) => { res.writeHead(799); res.end(); });
    expect(await send('/odd')).toEqual({ accepted: false, status: null, reason: 'http_799', step: 'data' });
  });
  it('a missing secret stops at the token step with nothing sent', async () => {
    const before = receiver.received.length;
    expect(await send('/ok', { kind: 'oauth2', tokenUrl: receiver.url('/token'), clientId: 'id', scope: null, clientAuth: 'basic' })).toEqual(
      { accepted: false, status: null, reason: 'secret_missing', step: 'token' });
    expect(receiver.received.length).toBe(before);
  });
  it('a refused token request is the token step with its status', async () => {
    receiver.handle('/token', (_req, res) => json(res, 401, { error: 'invalid_client' }));
    expect(await send('/ok', { kind: 'oauth2', tokenUrl: receiver.url('/token'), clientId: 'id', scope: null, clientAuth: 'basic' }, { clientSecret: 's' })).toEqual(
      { accepted: false, status: 401, reason: 'token_status', step: 'token' });
  });
  it('an address that resolves to a private network is refused before any connection', async () => {
    const outcome = await deliverBody({
      client: createEgressClient({ ...receiver.policy(), lookup: async () => [{ address: '10.0.0.5', family: 4 }] }), tenantId: randomUUID(),
      connection: { ...connection, id: randomUUID(), versionNo: 1, secretIds: {}, digest: 'd'.repeat(64), createdBy: randomUUID(), createdAt: new Date(), baseUrl: receiver.url('') },
      secrets: {}, action: { method: 'POST', path: '/x', headers: [] }, body: '{}', deliveryId: randomUUID(),
    });
    expect(outcome).toEqual({ accepted: false, status: null, reason: 'send_private_address', step: 'data' });
  });
});
