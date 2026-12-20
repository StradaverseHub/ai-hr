import {observeAccountExpiry,observeStoredAccountExpiry} from './account-expiry';
import {accountAvailable,temporaryPasswordAvailable} from './account-state';
import {settleRecoveryExemption,consumeRecoveryExemption} from './recovery-exemption';
import { readRememberedMfaPolicy, rememberedFactorValid, rememberVerifiedFactor } from './remembered-mfa';
import { effectiveRememberDays } from '../remembered-mfa-policy';
import { passwordChangeRequired, replacePassword, effectivePasswordPolicy } from './password-policy';
import { passwordRulesView, type PasswordRulesView } from '../password-policy';
import {admitPasswordAttempt} from './login-lockout';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { generateSecret, verify } from 'otplib';
import { client,withPoolWork } from '../../db/client';
import { applicationDatabaseBudget } from '../../db/capacity';
import { internalConfig, internalIssuer } from './config';
import { digest, opaque, validOpaque, passwordMatches, DUMMY_PASSWORD_HASH } from './crypto';
import { authTransaction, readRecord, readRecordPair, readAuthRecord, withAuthReadConnection, writeRecord, deleteRecord, revokeCredentialsSessions, type AuthSql } from './store';
import { InternalAuthError } from './errors';
import { assertActiveCredential, type Credential } from './credential';
import { idleTimeoutMinutesFor } from '../session-policy-server';
export { InternalAuthError } from './errors';
export { assertActiveCredential } from './credential';
export type { Credential } from './credential';

type Challenge = { subject: string; version: string; phase: 'password' | 'enroll' | 'mfa'; attempts: number; native: boolean; expiresAt: number;
  secret?: string; mfaPassed?: boolean; invitation?: string; rememberDays?: number; recoveryCodes?: string[] };
/** lastActivity (web only, ADR-0171): the last reported user activity; absent on sessions created before idle sign-out. */
type Session = { subject: string; version: string; family: string; native: boolean; absoluteExpiry: number; lastActivity?: number };
type Refresh = Session & { used: boolean };
export type Organization = { code: string; tenantId: string; name: string };
/** passwordRules (board 9a318f96): on the 'password' step, the organisation's rules for the new password, for the live
 * checklist. passwordSaved: the reply that follows a saved new password, so the next screen can say so. */
export type AuthReply = { step: 'password' | 'enroll' | 'mfa'; challenge: string; secret?: string; account?: string; rememberDays?: number; passwordRules?: PasswordRulesView; passwordSaved?: boolean } |
  { step: 'complete'; access_token: string; refresh_token?: string; expires_in: number; recoveryCodes?: string[]; remembered_device_token?: string; remembered_device_expires_in?: number; passwordSaved?: boolean } |
  { step: 'activated'; organization: string; recoveryCodes?: string[] };
const SESSION_LIFE = 8 * 3600_000, ACCESS_LIFE = 15 * 60_000, CHALLENGE_LIFE = 10 * 60_000;
const credentialKey = (subject: string) => `credential:${subject}`;
export const loginKey = (organization: string, username: string) => `login:${digest(`${organization}\0${username}`)}`;
export const canonicalOrg = (value: string) => (value || internalConfig().organization).trim().toLowerCase();
const canonicalUsername = (value: string) => value.trim().toLowerCase();
export async function credentialByLogin(organization: string, username: string) {
  const index = await readAuthRecord<{ subject: string }>(loginKey(canonicalOrg(organization), canonicalUsername(username)));
  return index ? readAuthRecord<Credential>(credentialKey(index.subject)) : null;
}
const RATE_LOCK_RETRY_MS = [20, 40, 80, 160, 240] as const;
const RATE_LOCK_RETRY_BUDGET_MS = 750;
export async function takeRate(scope: string, limit: number, window = 15 * 60_000) {
  const now = Date.now(), start = Math.floor(now / window) * window;
  const key = `rate:${digest(`${scope}:${start}`)}`;
  const attempt = (deadline?: number, signal?: AbortSignal) => withPoolWork('authentication', () => client.begin(async tx => {
    if (deadline !== undefined && performance.now() >= deadline) return null;
    const [lock] = await tx.unsafe<{ acquired: boolean }[]>(
      "select pg_try_advisory_xact_lock(hashtextextended('internal-auth:'||$1,0)) as acquired", [key],
    );
    if (lock?.acquired === false) return null;
    if (lock?.acquired !== true) throw new InternalAuthError('unavailable');
    if (deadline !== undefined && performance.now() >= deadline) return null;
    const count = (await readRecord<{ count: number }>(tx, key, true))?.count || 0;
    if (count >= limit) return false;
    await writeRecord(tx, key, { count: count + 1 }, null, start + 2 * window);
    return true;
  }), signal);

  let result = await attempt();
  const deadline = performance.now() + RATE_LOCK_RETRY_BUDGET_MS;
  // A null miss has settled without touching the counter and returned the pool permit.
  // Once counter work starts, its result or storage error escapes without replay.
  for (const delay of RATE_LOCK_RETRY_MS) {
    if (result !== null || performance.now() + delay >= deadline) break;
    await new Promise<void>(resolve => setTimeout(resolve, delay));
    const remaining = Math.floor(deadline - performance.now());
    if (remaining <= 0) break;
    const signal = AbortSignal.timeout(remaining);
    try { result = await attempt(deadline, signal); }
    catch (error) {
      if (signal.aborted && error === signal.reason) break;
      throw error;
    }
  }
  if (result === null) throw new InternalAuthError('unavailable');
  if (!result) throw new InternalAuthError('rateLimited');
}
type AdmitAudit = () => Promise<boolean>;
async function audit(tx: AuthSql, c: Credential, event: string, refused = false, system = false, admitAudit?: AdmitAudit) {
  const rows = await tx.unsafe('select app_user_id from app.principal_by_identity($1,$2)', [c.issuer, c.subject]);
  if (!rows[0]) return true;
  if (admitAudit && !await admitAudit()) return false;
  await tx.unsafe("select app.append_auth_event($1::uuid,'app-user',$2::uuid,$3,$4,$5::uuid,NULL)",
    [c.tenantId, rows[0].app_user_id, event, system ? 'system' : refused ? 'external' : 'user', refused || system ? null : rows[0].app_user_id]);
  return true;
}
/** Board 179689a3: the first session after a first-time login temporary password. In the session's own transaction,
 * under the subject lock and after the forced change and authenticator enrolment: the person's open invitations are
 * revoked (the invitation can no longer create a second way in), the database mark clears, and the account turns Active. */
async function completeFirstLogin(tx: AuthSql, c: Credential) {
  await tx.unsafe('select app.manual_identity_first_login_complete($1,$2)', [c.issuer, c.subject]);
  delete c.pendingActivation;
  await writeRecord(tx, credentialKey(c.subject), c, c.subject);
  await audit(tx, c, 'app-user.first-login-activated');
}
async function makeSession(tx: AuthSql, c: Credential, native: boolean, recoveryCodes?: string[]): Promise<AuthReply> {
  await assertActiveCredential(tx, c);
  if (c.pendingActivation) await completeFirstLogin(tx, c);
  const raw = opaque(), family = randomUUID(), expiry = Date.now() + SESSION_LIFE;
  const value: Session = { subject: c.subject, version: c.version, family, native, absoluteExpiry: expiry, ...(native ? {} : { lastActivity: Date.now() }) };
  await writeRecord(tx, `family:${family}`, { subject: c.subject }, c.subject, expiry);
  await writeRecord(tx, `session:${digest(raw)}`, value, c.subject, native ? Date.now() + ACCESS_LIFE : expiry);
  let refresh: string | undefined;
  if (native) {
    refresh = opaque(); await writeRecord(tx, `refresh:${digest(refresh)}`, { ...value, used: false }, c.subject, expiry);
  }
  await audit(tx, c, 'app-user.logged-in');
  return { step: 'complete', access_token: native ? `aihr_${raw}` : raw,
    ...(refresh ? { refresh_token: `aihr_refresh_${refresh}` } : {}), expires_in: native ? ACCESS_LIFE / 1000 : SESSION_LIFE / 1000,
    ...(recoveryCodes ? { recoveryCodes } : {}) };
}
async function reply(tx: AuthSql, raw: string, c: Credential, challenge: Challenge): Promise<AuthReply> {
  return { step: challenge.phase, challenge: raw, ...(challenge.phase !== 'password' && challenge.rememberDays ? { rememberDays: challenge.rememberDays } : {}), ...(challenge.phase === 'enroll' ? { secret: challenge.secret, account: `${c.organization}:${c.username}` } : {}),
    // The person is identified here (password matched, and the authenticator when one is set): their own rules only.
    ...(challenge.phase === 'password' ? { passwordRules: passwordRulesView(await effectivePasswordPolicy(tx, c.tenantId), c.username, c.email) } : {}) };
}
export async function startLogin(input: { organization: string; username: string; password: string; native: boolean; sourceBudgeted?: boolean; rememberedDevice?: string }): Promise<AuthReply> {
  const org = canonicalOrg(input.organization), username = canonicalUsername(input.username);
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(org) || !/^[a-z0-9][a-z0-9._@+-]{2,63}$/.test(username)) throw new InternalAuthError('invalidLogin');
  // Retain the legacy safety ceiling until a reviewed ingress supplies source admission.
  // The HTTP caller sets this only after its server-owned source budget succeeds.
  if (!input.sourceBudgeted) await takeRate('login-global', 120, 60_000);
  await takeRate(`login:${org}:${username}`, 10);
  const c = await credentialByLogin(org, username);
  if(c?.accountActiveUntil&&!accountAvailable(c))await authTransaction(c.subject,tx=>observeStoredAccountExpiry(tx,c.subject));
  const matched = await passwordMatches(input.password, c?.password || DUMMY_PASSWORD_HASH);
  if (c?.enabled && !matched) await authTransaction(c.subject,async tx=>{
    const current=await readRecord<Credential>(tx,credentialKey(c.subject),true);
    if(current?.enabled&&current.password===c.password)await admitPasswordAttempt(tx,current,false);
  });
  if (!c || !accountAvailable(c) || !temporaryPasswordAvailable(c) || c.temporaryPasswordUsed || !matched) {
    await withPoolWork('authentication',()=>client.unsafe("select app.append_auth_event(NULL,'internal-login',$1::uuid,'app-user.login-refused','external',NULL,$2::jsonb)",
      [randomUUID(), JSON.stringify({ loginHash: digest(`${org}\0${username}`), reason: 'invalidCredentials' })]));
    // Board 9a318f96: only the holder of the correct password learns why. An unknown username, a wrong password and a
    // malformed login stay one invalidLogin (same message, same password-hash work), so usernames cannot be probed.
    throw new InternalAuthError(!c || !matched ? 'invalidLogin' : !accountAvailable(c) ? 'accountUnavailable' : 'temporaryExpired');
  }
  const outcome = await authTransaction(c.subject, async tx => {
    const current = await readRecord<Credential>(tx, credentialKey(c.subject), true);
    if (!current || !accountAvailable(current) || !temporaryPasswordAvailable(current) || current.temporaryPasswordUsed || current.version !== c.version || current.password !== c.password) throw new InternalAuthError('invalidLogin');
    const principal = await tx.unsafe('select tenant_id from app.principal_by_identity($1,$2)', [current.issuer, current.subject]);
    if (!principal[0] || principal[0].tenant_id !== current.tenantId) throw new InternalAuthError('invalidLogin');
    if (!await admitPasswordAttempt(tx, current, true)) return null;  // locked by failed attempts: the password matched
    const requirements = (await effectivePasswordPolicy(tx, current.tenantId)).requirements;
    if (current.totpSecret && !await passwordChangeRequired(tx, current) && await rememberedFactorValid(tx, current, input.native, input.rememberedDevice)) {
      await audit(tx, current, 'app-user.mfa-remembered');
      return makeSession(tx, current, input.native);
    }
    if(current.temporaryPasswordExpiresAt!==undefined){
      current.temporaryPasswordUsed=true;
      // First sign-in with an administrator-issued temporary password: an active authenticator pause
      // (single use) skips the old factor's code. The old factor is retired here, so the challenge can
      // only continue through the forced password change and a fresh mandatory enrolment (ADR-0117).
      if(current.totpSecret&&current.mustChange){
        const exemption=await settleRecoveryExemption(tx,current);
        if(exemption){
          await consumeRecoveryExemption(tx,current,exemption,'temporary-password');
          await revokeCredentialsSessions(tx,current.subject);
        }
      }
      await writeRecord(tx,credentialKey(current.subject),current,current.subject);
    }
    const rememberDays = effectiveRememberDays((await readRememberedMfaPolicy(tx, current.tenantId)).policy);
    const raw = opaque();
    const phase = current.totpSecret ? 'mfa' : requirements?.firstResetVerification ? 'enroll' : await passwordChangeRequired(tx, current) ? 'password' : 'enroll';
    const challenge: Challenge = { subject: current.subject, version: current.version, phase, attempts: 0, native: input.native, rememberDays, expiresAt: Date.now() + CHALLENGE_LIFE,
      ...(phase === 'enroll' ? { secret: generateSecret() } : {}) };
    await writeRecord(tx, `challenge:${digest(raw)}`, challenge, c.subject, challenge.expiresAt);
    return reply(tx, raw, current, challenge);
  });
  // Board 9a318f96: the password matched, but the account is locked after failed attempts (Security Center lockout).
  if(!outcome)throw new InternalAuthError('accountUnavailable');
  return outcome;
}
const auditAdmissionMiss = Symbol('audit admission miss');
type ChallengeResult = AuthReply | { failure: true } | typeof auditAdmissionMiss;

async function withChallenge(
  raw: string, native: boolean,
  operation: (tx: AuthSql, c: Credential, challenge: Challenge, key: string, admitAudit?: AdmitAudit) => Promise<ChallengeResult>,
  beforeLock?: (subject: string) => Promise<void>,
  admitReturningAudit = false,
) {
  if (!validOpaque(raw)) throw new InternalAuthError('invalidChallenge');
  const key = `challenge:${digest(raw)}`, initial = await readAuthRecord<Challenge>(key);
  if (!initial) throw new InternalAuthError('invalidChallenge');
  // MFA admission commits independently of the challenge outcome.
  if (beforeLock) await beforeLock(initial.subject);
  const attempt = (deadline?: number, signal?: AbortSignal) => authTransaction<ChallengeResult>(initial.subject, async tx => {
    if (deadline !== undefined && performance.now() >= deadline) return auditAdmissionMiss;
    const challenge = await readRecord<Challenge>(tx, key, true);
    if (!challenge) throw new InternalAuthError('invalidChallenge');
    const c = await readRecord<Credential>(tx, credentialKey(initial.subject), true);
    if (challenge.native !== native || !c || c.version !== challenge.version || challenge.attempts >= 5 || challenge.subject !== c.subject || (!accountAvailable(c) && !challenge.invitation) || !temporaryPasswordAvailable(c)) throw new InternalAuthError('invalidChallenge');
    // Only returning MFA without enrollment or remembered-device writes can
    // take the native event key here, after the existing subject and row owners.
    const admitAudit = admitReturningAudit && challenge.phase === 'mfa' && !challenge.invitation ? async () => {
      if (deadline !== undefined && performance.now() >= deadline) return false;
      const [lock] = await tx.unsafe<{ acquired: boolean }[]>(
        "select pg_try_advisory_xact_lock(hashtext('audit-chain:'||$1::uuid::text)) as acquired", [c.tenantId],
      );
      if (lock?.acquired === false) return false;
      if (lock?.acquired !== true) throw new InternalAuthError('unavailable');
      return deadline === undefined || performance.now() < deadline;
    } : undefined;
    const outcome = await operation(tx, c, challenge, key, admitAudit);
    if (outcome === auditAdmissionMiss) return outcome;
    if ('failure' in outcome) {
      if (!await audit(tx, c, 'app-user.mfa-refused', true, false, admitAudit)) return auditAdmissionMiss;
      challenge.attempts++;
      await writeRecord(tx, key, challenge, c.subject, challenge.expiresAt);
    }
    return outcome;
  }, signal);
  let result = await attempt();
  if (result === auditAdmissionMiss) {
    // A miss committed no effects and released its connection. The rate charge above
    // stays outside retry. Only the next owner may recheck and consume the challenge.
    const deadline = performance.now() + applicationDatabaseBudget(process.env).waitMs;
    for (let backoff = 25; result === auditAdmissionMiss; backoff = Math.min(400, backoff * 2)) {
      const timeLeft = deadline - performance.now();
      if (timeLeft <= 0) break;
      await delay(Math.min(timeLeft, backoff + Math.floor(Math.random() * 25)));
      const remaining = Math.floor(deadline - performance.now());
      if (remaining <= 0) break;
      const signal = AbortSignal.timeout(remaining);
      try { result = await attempt(deadline, signal); }
      catch (error) {
        if (signal.aborted && error === signal.reason) break;
        throw error;
      }
    }
  }
  if (result === auditAdmissionMiss) throw new InternalAuthError('unavailable');
  if ('failure' in result) throw new InternalAuthError('invalidCode');
  return result;
}
export async function changeInitialPassword(raw: string, password: string, native = false): Promise<AuthReply> {
  return withChallenge(raw, native, async (tx, c, ch, key) => {
    if (ch.phase !== 'password' || (c.totpSecret && !ch.mfaPassed)) throw new InternalAuthError('invalidChallenge');
    await replacePassword(tx, c, password); c.mustChange = false; delete c.temporaryPasswordExpiresAt; delete c.temporaryPasswordUsed; c.version = randomUUID();
    await revokeCredentialsSessions(tx, c.subject);
    await writeRecord(tx, credentialKey(c.subject), c, c.subject);
    await audit(tx, c, 'app-user.password-reset');
    if (c.totpSecret && ch.mfaPassed) return { ...await makeSession(tx, c, ch.native, ch.recoveryCodes), passwordSaved: true } as AuthReply;
    ch.version = c.version; ch.phase = 'enroll'; ch.secret = generateSecret();
    await writeRecord(tx, key, ch, c.subject, ch.expiresAt);
    return { ...await reply(tx, raw, c, ch), passwordSaved: true };
  });
}
async function checkFactor(c: Credential, code: string, secret = c.totpSecret, epoch?: number): Promise<{ step?: number; recovery?: number } | null> {
  if (!secret) return null;
  if (/^\d{6}$/.test(code)) {
    const match = await verify({ strategy: 'totp', secret, token: code, epochTolerance: 30, epoch });
    if (!match.valid || !('timeStep' in match) || !Number.isSafeInteger(match.timeStep)) return null;
    const step = match.timeStep;
    return step > c.lastStep ? { step } : null;
  }
  const cleaned = code.replace(/[-\s]/g, '').toUpperCase();
  if (!/^[A-F0-9]{32}$/.test(cleaned)) return null;
  const index = c.recoveryHashes.indexOf(digest(`${c.subject}:${cleaned}`));
  return index >= 0 ? { recovery: index } : null;
}
function consumeFactor(c: Credential, factor: { step?: number; recovery?: number }) {
  if (factor.step !== undefined) c.lastStep = factor.step;
  if (factor.recovery !== undefined) c.recoveryHashes.splice(factor.recovery, 1);
}
export async function verifyMfa(raw: string, code: string, native = false, rememberDevice = false): Promise<AuthReply> {
  let factorEpoch: number | undefined;
  return withChallenge(raw, native, async (tx, c, ch, key, admitAudit) => {
    if (!['enroll', 'mfa'].includes(ch.phase)) throw new InternalAuthError('invalidChallenge');
    // A retry must retain the original server-side TOTP decision time while
    // rechecking the current credential and its one-use factor state.
    if (admitAudit) factorEpoch ??= Math.floor(Date.now() / 1000);
    const factor = await checkFactor(c, code, ch.phase === 'enroll' ? ch.secret : c.totpSecret, admitAudit ? factorEpoch : undefined);
    if (!factor || (ch.phase === 'enroll' && factor.recovery !== undefined)) return { failure: true };
    // Forced password transitions write no audit event. Decide with the existing
    // policy before any effects on this returning-only path; makeSession rechecks it.
    const needsPassword = admitAudit ? await passwordChangeRequired(tx, c) : undefined;
    if (admitAudit && !needsPassword) {
      await assertActiveCredential(tx, c);
      if (!await admitAudit()) return auditAdmissionMiss;
    }
    consumeFactor(c, factor);
    let codes: string[] | undefined;
    if (ch.phase === 'enroll') {
      c.totpSecret = ch.secret!;
      codes = Array.from({ length: 8 }, () => randomBytes(16).toString('hex').toUpperCase());
      c.recoveryHashes = codes.map(value => digest(`${c.subject}:${value}`));
      codes = codes.map(value => value.match(/.{8}/g)!.join('-'));
      if (ch.invitation) {
        // Board 179689a3: a never-used first-time login of the same person is withdrawn by this invitation. Its subject
        // lock comes first, as sign-in takes it, so the two first sign-ins serialize and exactly one of them wins.
        const replaceable = await invitationReplaceableSubject(tx, ch.invitation, c.issuer);
        if (replaceable) await tx.unsafe("select pg_advisory_xact_lock(hashtextextended('internal-auth:'||$1,0))", [replaceable]);
        const usernameKey = loginKey(c.organization, c.username);
        await tx.unsafe("select pg_advisory_xact_lock(hashtextextended('internal-auth:'||$1,0))", [usernameKey]);
        const held = await readRecord<{ subject: string }>(tx, usernameKey, true);
        if (held && held.subject !== replaceable) throw new InternalAuthError('conflict');
        const accepted = await tx.unsafe('select * from app.consume_identity_invitation($1,$2,$3,$4)', [ch.invitation, c.issuer, c.subject, c.email]);
        if (!accepted[0] || accepted[0].tenant_id !== c.tenantId) throw new InternalAuthError('invalidChallenge');
        // The withdrawn login's private records (its username index included) went with it; anything still here is not ours.
        if (await readRecord(tx, usernameKey, true)) throw new InternalAuthError('conflict');
        c.enabled = true; c.emailVerified = true;
        await writeRecord(tx, usernameKey, { subject: c.subject }, c.subject);
        await audit(tx, c, 'app-user.invitation.accepted');
      }
      await audit(tx, c, 'app-user.mfa-enrolled');
    }
    await writeRecord(tx, credentialKey(c.subject), c, c.subject);
    if (needsPassword ?? await passwordChangeRequired(tx, c)) {
      ch.phase = 'password'; ch.mfaPassed = true; if(codes)ch.recoveryCodes=codes;
      await writeRecord(tx, key, ch, c.subject, ch.expiresAt);
      return reply(tx, raw, c, ch);
    }
    await deleteRecord(tx, key);
    if (ch.invitation && !ch.native) {
      // Browser activation ends at login. Do not create a session that would bypass that page.
      await assertActiveCredential(tx, c);
      return { step: 'activated', organization: c.organization, recoveryCodes: codes };
    }
    const session = await makeSession(tx, c, ch.native, codes);
    // Recovery codes and forced-password/reset flows never mint a remembered-factor proof.
    if (rememberDevice && factor.step !== undefined) {
      const remembered = await rememberVerifiedFactor(tx, c, ch.native, ch.rememberDays ?? 0);
      if (remembered.remembered_device_token) await audit(tx, c, 'app-user.mfa-device-remembered');
      return { ...session, ...remembered };
    }
    return session;
  }, subject => takeRate(`mfa:${subject}`, 15), !rememberDevice);
}
/** Web sessions also end after the organization's idle limit (ADR-0171); that check revokes and audits them. */
async function loadSession(token: string | undefined, native: boolean) {
  if (native && !token?.startsWith('aihr_')) return null;
  const raw = native ? token!.slice(5) : token;
  if (!validOpaque(raw)) return null;
  const key = `session:${digest(raw)}`;
  const facts=await withAuthReadConnection(async connection=>{
    const session=await readRecord<Session>(connection,key);
    if (!session || session.native !== native || session.absoluteExpiry <= Date.now()) return null;
    const c=await readRecordPair<Credential>(connection,credentialKey(session.subject),`family:${session.family}`,
      credential=>credential.version===session.version);
    if(!c)return null;
    const expiredAccount=Boolean(c.accountActiveUntil&&!accountAvailable(c));
    if(!expiredAccount){
      try{await assertActiveCredential(connection,c);}catch(error){if(error instanceof InternalAuthError)return null;throw error;}
    }
    return {session,c,expiredAccount};
  });
  if(!facts)return null;
  const {session,c,expiredAccount}=facts;
  // Account/idle writes keep their original independent transactions after the read lease ends.
  if(expiredAccount){await authTransaction(c.subject,tx=>observeStoredAccountExpiry(tx,c.subject));return null;}
  if (native) return { key, session, c, idleMs: null };
  const idleMs = await idleTimeoutMinutesFor(c.tenantId) * 60_000;
  if (session.lastActivity === undefined) {
    // Created before idle sign-out existed: start its idle clock now rather than ending it on deployment.
    const started = { ...session, lastActivity: Date.now() };
    await authTransaction(key, tx => writeRecord(tx, key, started, c.subject, session.absoluteExpiry));
    return { key, session: started, c, idleMs };
  }
  if (Date.now() - session.lastActivity > idleMs) {
    await authTransaction(`family:${session.family}`, async tx => {
      await deleteRecord(tx, `family:${session.family}`);
      await deleteRecord(tx, key);
      await audit(tx, c, 'app-user.session-idle-expired', false, true);
    });
    return null;
  }
  return { key, session, c, idleMs };
}
export async function readSession(token: string | undefined, native = false) {
  const loaded = await loadSession(token, native);
  if (!loaded) return null;
  const { key, session, c } = loaded;
  return { subject: c.subject, issuer: c.issuer, email: c.email, emailVerified: c.emailVerified, family: session.family,
    credential: c, sessionKey: key };
}
/** Real user activity reported by the shell. Writes at most every 30 seconds; returns the remaining idle allowance. */
export async function touchSession(token: string | undefined): Promise<{ idleTimeoutSeconds: number; remainingSeconds: number } | null> {
  const loaded = await loadSession(token, false);
  if (!loaded || loaded.idleMs === null) return null;
  const { key, session, c, idleMs } = loaded;
  let last = session.lastActivity!;
  if (Date.now() - last >= 30_000) {
    last = Date.now();
    await authTransaction(key, tx => writeRecord(tx, key, { ...session, lastActivity: last }, c.subject, session.absoluteExpiry));
  }
  const remaining = Math.min(last + idleMs, session.absoluteExpiry) - Date.now();
  return { idleTimeoutSeconds: idleMs / 1000, remainingSeconds: Math.max(0, Math.floor(remaining / 1000)) };
}
export async function rotateRefresh(token: string): Promise<AuthReply> {
  const raw = token.startsWith('aihr_refresh_') ? token.slice(13) : '';
  if (!validOpaque(raw)) throw new InternalAuthError('invalidLogin');
  const key = `refresh:${digest(raw)}`, initial = await readAuthRecord<Refresh>(key);
  if (!initial) throw new InternalAuthError('invalidLogin');
  const result = await authTransaction(initial.subject, async tx => {
    const value = await readRecord<Refresh>(tx, key, true);
    if (!value) return null;
    if (value.used) { await deleteRecord(tx, `family:${value.family}`); return null; }
    const c = await readRecord<Credential>(tx, credentialKey(value.subject), true);
    if (!c || c.version !== value.version || !value.native || value.absoluteExpiry <= Date.now() || !await readRecord(tx, `family:${value.family}`)) return null;
    if(await observeAccountExpiry(tx,c))return null;
    await assertActiveCredential(tx, c);
    await writeRecord(tx, key, { ...value, used: true }, c.subject, value.absoluteExpiry);
    const next = opaque(), access = opaque();
    await writeRecord(tx, `refresh:${digest(next)}`, { ...value, used: false }, c.subject, value.absoluteExpiry);
    await writeRecord(tx, `session:${digest(access)}`, value, c.subject, Math.min(Date.now() + ACCESS_LIFE, value.absoluteExpiry));
    return { step: 'complete' as const, access_token: `aihr_${access}`, refresh_token: `aihr_refresh_${next}`, expires_in: Math.min(ACCESS_LIFE, value.absoluteExpiry - Date.now()) / 1000 };
  });
  if (!result) throw new InternalAuthError('invalidLogin');
  return result;
}
export async function revokeSession(token: string | undefined, native = false, refresh?: string) {
  const session = await readSession(token, native);
  let family = session?.family;
  if (!family && refresh?.startsWith('aihr_refresh_') && validOpaque(refresh.slice(13))) family = (await readAuthRecord<Refresh>(`refresh:${digest(refresh.slice(13))}`))?.family;
  if (family) await authTransaction(`family:${family}`, async tx => {
    await deleteRecord(tx, `family:${family}`);
    if (session) { await deleteRecord(tx, session.sessionKey); await audit(tx, session.credential, 'app-user.logged-out'); }
  });
}
/** Called only after an operator or the audited manual-enrollment flow chooses a tenant/person. */
export async function createDisabledCredential(input: { tenantId: string; username: string; email: string; enrollmentId?: string }) {
  const organization = await readAuthRecord<Organization>(`tenant:${input.tenantId}`);
  if (!organization) throw new InternalAuthError('unavailable');
  const username = canonicalUsername(input.username), email = input.email.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._@+-]{2,63}$/.test(username) || !/^\S+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) throw new InternalAuthError('conflict');
  const key = loginKey(organization.code, username);
  return authTransaction(key, async tx => {
    const previous = await readRecord<{ subject: string }>(tx, key, true);
    if (previous) {
      const existing = await readRecord<Credential>(tx, credentialKey(previous.subject));
      if (input.enrollmentId && existing?.enrollmentId === input.enrollmentId && !existing.enabled && existing.tenantId === input.tenantId && existing.username === username && existing.email === email) return existing.subject;
      throw new InternalAuthError('conflict');
    }
    const subject = randomUUID();
    const c: Credential = { subject, tenantId: input.tenantId, issuer: internalIssuer(input.tenantId), organization: organization.code,
      username, email, emailVerified: true, enabled: false, password: null, mustChange: true, version: randomUUID(), totpSecret: null, lastStep: -1, recoveryHashes: [], ...(input.enrollmentId ? { enrollmentId: input.enrollmentId } : {}) };
    if (input.enrollmentId) await writeRecord(tx, `manual-intent:${input.enrollmentId}`, { subject }, subject);
    await writeRecord(tx, credentialKey(subject), c, subject); await writeRecord(tx, key, { subject }, subject);
    return subject;
  });
}
/** The longest first-time login temporary password an administrator may choose (7 days, board 179689a3). */
export const FIRST_LOGIN_MAX_MS = 7 * 24 * 3600_000;
/** Manual setup stages. With firstLogin, the password stage records a first-time login temporary password (board
 * 179689a3): single use, expiring, and a mandatory change at first sign-in whatever the Password Policy's first-change
 * switch says; the enabled login stays Pending Activation until its first session. Enable returns whether it is. */
export async function updateDisabledCredential(subject: string, operation: 'password' | 'enable' | 'cancel', password?: string, firstLogin?: { expiresAt: number }) {
  if (firstLogin && (operation !== 'password' || !Number.isSafeInteger(firstLogin.expiresAt) || firstLogin.expiresAt <= Date.now() ||
    firstLogin.expiresAt > Date.now() + FIRST_LOGIN_MAX_MS + 60_000)) throw new InternalAuthError('conflict');
  return authTransaction(subject, async tx => {
    const key = credentialKey(subject), c = await readRecord<Credential>(tx, key, true);
    if (!c) { if (operation === 'cancel') return false; throw new InternalAuthError('conflict'); }
    if (operation === 'enable' && c.enabled) return Boolean(c.pendingActivation);
    if (c.enabled) throw new InternalAuthError('conflict');
    if (operation === 'password') {
      await replacePassword(tx, c, password || ''); c.version = randomUUID();
      if (firstLogin) { c.pendingActivation = true; c.temporaryPasswordExpiresAt = firstLogin.expiresAt; c.temporaryPasswordUsed = false; }
      else { delete c.pendingActivation; delete c.temporaryPasswordExpiresAt; delete c.temporaryPasswordUsed; }
    } else if (operation === 'enable') {
      const p = await tx.unsafe('select tenant_id from app.principal_by_identity($1,$2)', [c.issuer, c.subject]);
      if (!c.password || !p[0] || p[0].tenant_id !== c.tenantId || !c.mustChange) throw new InternalAuthError('conflict');
      c.mustChange=c.pendingActivation?true:(await effectivePasswordPolicy(tx,c.tenantId)).requirements?.forceFirstChange??true;
      c.enabled = true;
    } else {
      await deleteRecord(tx, loginKey(c.organization, c.username)); await deleteRecord(tx, key); return false;
    }
    await writeRecord(tx, key, c, c.subject);
    return Boolean(c.pendingActivation);
  });
}
/** Board 179689a3: the subject of the person's never-used first-time login that this invitation would withdraw. */
export async function invitationReplaceableSubject(tx: AuthSql, token: string, issuer: string): Promise<string | null> {
  const [row] = await tx.unsafe('select app.identity_invitation_replaceable_subject($1,$2) as subject', [token, issuer]);
  return typeof row?.subject === 'string' ? row.subject : null;
}

/** Consumes the verified factor on the locked credential; callers persist it in the same transaction. */
export async function verifyCredentialFactor(c: Credential, code: string) {
 const factor = await checkFactor(c, code); if (!factor) return false; consumeFactor(c, factor); return true;
}
