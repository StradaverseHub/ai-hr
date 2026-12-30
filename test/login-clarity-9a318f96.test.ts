/** Board 9a318f96 — clearer sign-in refusals without revealing which usernames exist, the password rules the sign-in
 * page shows, and the Organization Code check. Real database and private auth store, fictional accounts. It proves:
 *  - an unknown username and a wrong password give the identical code (and message) with comparable work;
 *  - accountUnavailable (suspended, expired, locked) and temporaryExpired appear ONLY after the correct password;
 *  - the 'password' step carries the organisation's rules (legacy or saved), and the next reply says it was saved;
 *  - a reset link's rules are read without consuming the link, and an invalid link learns nothing;
 *  - the Organization Code check answers known/unknown only, at a fixed minimum time, under its own limits. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { client } from '../db/client';
import { bootstrapInternalOwner } from '../lib/internal-auth/bootstrap';
import { writeRecord } from '../lib/internal-auth/store';
import { changeInitialPassword, credentialByLogin, startLogin, type AuthReply } from '../lib/internal-auth/service';
import { completeRecovery, recoveryPasswordRules, requestRecovery } from '../lib/internal-auth/recovery';
import { organizationKnown, ORGANIZATION_CHECK_FLOOR_MS } from '../lib/internal-auth/organization-check';
import { savePasswordPolicy } from '../core/password-policy';
import { DEFAULT_PASSWORD_POLICY, NEW_PASSWORD_REQUIREMENTS, passwordRulesView } from '../lib/password-policy';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let base: Base;
const temp = 'Temporary private passphrase 722!';
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb(); base = await seedBase();
  vi.stubEnv('AUTH_PROVIDER', 'internal'); vi.stubEnv('AUTH_PUBLIC_ORIGIN', 'https://hr.test'); vi.stubEnv('AUTH_SESSION_KEY', '9'.repeat(64));
  vi.stubEnv('AUTH_DEFAULT_ORGANIZATION', 'alpha');
  await bootstrapInternalOwner(owner.client, { appUserId: base.adminUserId, organization: 'alpha', username: 'owner', email: 'owner@example.test', password: temp, installationOperator: true });
});
afterEach(() => { vi.unstubAllEnvs(); }); afterAll(closeAll);
const group = () => ({ ...adminCtx(base), grants: [{ role: 'hr_admin', companyId: null }] });
const login = (password: string, username = 'owner') => startLogin({ organization: 'alpha', username, password, native: false });
const code = (promise: Promise<unknown>) => promise.then(() => 'ok', (error: { code?: string }) => error.code ?? 'thrown');
async function edit(change: Record<string, unknown>) {
  const c = (await credentialByLogin('alpha', 'owner'))!;
  await writeRecord(client, `credential:${c.subject}`, { ...c, ...change }, c.subject);
}
const challenge = (value: AuthReply) => { if (!('challenge' in value)) throw new Error('Expected a challenge'); return value.challenge; };

describe('sign-in refusals (board 9a318f96)', () => {
  it('gives an unknown username and a wrong password the same code with comparable work', async () => {
    const timed = async (username: string) => { const started = performance.now(); const result = await code(login('Wrong private passphrase 999!', username)); return { result, ms: performance.now() - started }; };
    const unknown = [], wrong = [];
    for (let i = 0; i < 3; i++) { unknown.push(await timed(`missing-${i}`)); wrong.push(await timed('owner')); }
    expect(new Set([...unknown, ...wrong].map(r => r.result))).toEqual(new Set(['invalidLogin']));
    // Both paths do the full password-hash work; the fastest of each stays within a small factor of the other.
    const fastest = (rows: { ms: number }[]) => Math.min(...rows.map(r => r.ms));
    expect(fastest(unknown) / fastest(wrong)).toBeGreaterThan(1 / 3);
    expect(fastest(unknown) / fastest(wrong)).toBeLessThan(3);
    // A malformed login is the same refusal too.
    expect(await code(startLogin({ organization: 'Alpha!', username: 'x', password: temp, native: false }))).toBe('invalidLogin');
  });

  it('says a suspended or expired account is unavailable only to the holder of the correct password', async () => {
    await edit({ suspended: true });
    expect(await code(login('Wrong private passphrase 999!'))).toBe('invalidLogin');
    expect(await code(login(temp))).toBe('accountUnavailable');
    await edit({ suspended: false, accountActiveUntil: '2000-01-01' });
    expect(await code(login('Wrong private passphrase 999!'))).toBe('invalidLogin');
    expect(await code(login(temp))).toBe('accountUnavailable');
  });

  it('says a locked account is unavailable only after the correct password; wrong guesses stay generic', async () => {
    await savePasswordPolicy(group(), { enabled: false, interval: 90, unit: 'days', requirements: { ...NEW_PASSWORD_REQUIREMENTS, lockoutEnabled: true, failedAttempts: 2 } }, 0);
    for (let i = 0; i < 3; i++) expect(await code(login('Wrong private passphrase 999!'))).toBe('invalidLogin');
    expect(await code(login(temp))).toBe('accountUnavailable');
  });

  it('says an expired or used first-time password has expired only after that password matched', async () => {
    await edit({ temporaryPasswordExpiresAt: Date.now() - 1000 });
    expect(await code(login('Wrong private passphrase 999!'))).toBe('invalidLogin');
    expect(await code(login(temp))).toBe('temporaryExpired');
    await edit({ temporaryPasswordExpiresAt: Date.now() + 3600_000, temporaryPasswordUsed: true });
    expect(await code(login(temp))).toBe('temporaryExpired');
  });
});

describe('password rules on the sign-in page (board 9a318f96)', () => {
  it('sends the legacy rules on the password step, then the saved ones, and says the new password was saved', async () => {
    const first = await login(temp);
    expect(first).toMatchObject({ step: 'password', passwordRules: passwordRulesView(DEFAULT_PASSWORD_POLICY, 'owner', 'owner@example.test') });
    expect(first).toMatchObject({ passwordRules: { requirements: { minLength: 14 }, history: 'all', expiry: null } });
    const saved = { enabled: true, interval: 60, unit: 'days' as const, requirements: { ...NEW_PASSWORD_REQUIREMENTS, minLength: 12, uppercase: true, numbers: true, historyEnabled: true, historyCount: 4 } };
    await savePasswordPolicy(group(), saved, 0);
    const second = await login(temp);
    expect(second).toMatchObject({ step: 'password', passwordRules: { requirements: saved.requirements, history: 4, expiry: { interval: 60, unit: 'days' }, username: 'owner', email: 'owner@example.test' } });
    const next = await changeInitialPassword(challenge(second), 'Bright River 4242!');
    expect(next).toMatchObject({ step: 'enroll', passwordSaved: true });
    expect(next).not.toHaveProperty('passwordRules');
  });

  it('reads a reset link\'s rules without consuming it; an invalid or used link learns nothing', async () => {
    // Recovery mail goes only to a verified address; the bootstrap owner never finished first sign-in here.
    await edit({ emailVerified: true });
    await writeRecord(client, 'email-state', { active: { config: { host: 'smtp.invalid' } }, revision: 'test', drafts: {} }, null);
    let text = ''; await requestRecovery('alpha', 'owner', async (_relay, mail) => { text = mail.text; });
    const token = text.match(/#token=([A-Za-z0-9_-]{43})/)![1];
    for (let i = 0; i < 2; i++) expect(await recoveryPasswordRules(token)).toEqual(passwordRulesView(DEFAULT_PASSWORD_POLICY, 'owner', 'owner@example.test'));
    expect(await code(recoveryPasswordRules('z'.repeat(43)))).toBe('invalidChallenge');
    expect(await code(recoveryPasswordRules('not a token'))).toBe('invalidChallenge');
    await completeRecovery(token, 'A brand new recovery phrase 771!', '');
    expect(await code(recoveryPasswordRules(token))).toBe('invalidChallenge');
  });
});

describe('Organization Code check (board 9a318f96)', () => {
  it('answers known or unknown only, never faster than its floor', async () => {
    for (const [value, known] of [['alpha', true], [' ALPHA ', true], ['missing-org', false], ['//other.test', false], ['', false]] as const) {
      const started = performance.now();
      expect(await organizationKnown(value, null), value).toBe(known);
      expect(performance.now() - started).toBeGreaterThanOrEqual(ORGANIZATION_CHECK_FLOOR_MS - 5);
    }
  });
  it('has its own per-source limit, separate from sign-in', async () => {
    const limits = { global: 600, perSource: 2 };
    // takeRate counts in quarter-hours of the clock; three checks across the turn of one are two counts, and none is refused.
    const quarter = 15 * 60_000, left = quarter - (Date.now() % quarter);
    if (left < 10_000) await new Promise((resolve) => setTimeout(resolve, left + 50));
    expect(await organizationKnown('alpha', 'fictional-source-a', limits)).toBe(true);
    expect(await organizationKnown('missing-org', 'fictional-source-a', limits)).toBe(false);
    expect(await code(organizationKnown('alpha', 'fictional-source-a', limits))).toBe('rateLimited');
    expect(await organizationKnown('alpha', 'fictional-source-b', limits)).toBe(true);
    // Sign-in itself is unaffected by the check's limit.
    expect(await login(temp)).toMatchObject({ step: 'password' });
  }, 60_000);
});
