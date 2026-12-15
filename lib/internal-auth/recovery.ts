import {accountAvailable} from './account-state';
import {settleRecoveryExemption,consumeRecoveryExemption} from './recovery-exemption';
import { replacePassword,effectivePasswordPolicy } from './password-policy';
import { passwordRulesView, type PasswordRulesView } from '../password-policy';
import { randomUUID } from 'node:crypto';
import {emailLocale,type EmailLocale} from '../email-design/model';
import {recoveryEmailDesign} from '../email-design/delivery';
import {renderEmailDesign} from '../email-design/render';
import {accountEmailAction,recoveryEmailContent} from '../account-email-content';
import { client, withPoolWork } from '../../db/client';
import { internalConfig } from './config';
import { digest, opaque, validOpaque } from './crypto';
import { admittedAuthSql, authTransaction, readRecord, writeRecord, deleteRecord, revokeCredentialsSessions } from './store';
import { canonicalOrg, credentialByLogin, takeRate, InternalAuthError, verifyCredentialFactor, type Credential } from './service';
import { sendInternalMail, type MailTransport } from './mail';
import { AccountEmailDeliveryError } from '../account-email-model';
import { attemptAccountEmail } from '../../core/account-email';
type Recovery = { subject: string; version: string };
export type RecoveryContext = { locale?:EmailLocale;subject: string; issuer: string; tenantId: string; version: string; email: string; organization: string; username: string };
/** Public request confirmation never discloses account existence or SMTP readiness. */
export async function requestRecovery(organization: string, username: string, transport?: MailTransport,
  dispatch: (attempt: () => Promise<void>) => void | Promise<void> = attempt => attempt(), sourceBudgeted = false, language:EmailLocale='en',onDeliveryResult?:(status:'sent'|'failed'|'skipped'|'uncertain')=>void) {
  const locale=emailLocale.parse(language);
  if (!sourceBudgeted) await takeRate('recovery-global', 120, 3600_000);
  await takeRate(`recovery:${canonicalOrg(organization)}:${username.trim().toLowerCase()}`, 3, 3600_000);
  const c = await credentialByLogin(organization, username);
  if (!c || !accountAvailable(c) || !c.emailVerified){onDeliveryResult?.('skipped');return;}
  const delivery = await authTransaction(c.subject, async tx => {
    const current = await readRecord<Credential>(tx, `credential:${c.subject}`, true);
    if (!current || !accountAvailable(current) || current.version !== c.version) return null;
    const principal = await tx.unsafe('select tenant_id from app.principal_by_identity($1,$2)', [current.issuer, current.subject]);
    if (principal[0]?.tenant_id !== current.tenantId) return null;
    const rows = await tx.unsafe('select * from app.account_email_request_recovery($1)', [current.email]);
    const job = rows[0]; if (!job) return null;
    await writeRecord(tx, `recovery-mail:${job.id}`, { subject: current.subject, issuer: current.issuer, tenantId: current.tenantId,
      version: current.version,locale, email: current.email, organization: current.organization, username: current.username } satisfies RecoveryContext, current.subject);
    return { id: job.id as string, lease: job.lease_token as string };
  });
  if(!delivery)onDeliveryResult?.('skipped');
  if (delivery) await dispatch(async () => attemptAccountEmail(delivery.id, delivery.lease, {
    sendInvitation: async () => { throw new AccountEmailDeliveryError('notEligible'); },
    sendPasswordReset: (email, context) => sendInternalRecovery(email, context, transport),
    emailReadiness: (await import('../identity/account-email-readiness')).accountEmailReadiness,
  },undefined,onDeliveryResult));
}
/** Exact delivery lease + authenticated original account binding; an email address is never a lookup. */
export async function sendInternalRecovery(email: string, context?: { deliveryId: string; leaseToken: string }, transport?: MailTransport) {
  if (!context) throw new AccountEmailDeliveryError('notEligible');
  const rows = await withPoolWork('authentication', () => client.unsafe('select app.internal_auth_recovery_source($1::uuid,$2::uuid) id', [context.deliveryId, context.leaseToken]), undefined, {idempotent:true});
  const source = rows[0]?.id;
  if (!source) throw new AccountEmailDeliveryError('notEligible');
  const binding = await readRecord<RecoveryContext>(admittedAuthSql, `recovery-mail:${source}`);
  if (!binding || binding.email !== email) throw new AccountEmailDeliveryError('notEligible');
  const token = await authTransaction(binding.subject, async tx => {
    const c = await readRecord<Credential>(tx, `credential:${binding.subject}`, true);
    if (!c || !accountAvailable(c) || !c.emailVerified || c.version !== binding.version || c.issuer !== binding.issuer ||
      c.tenantId !== binding.tenantId || c.email !== binding.email) throw new AccountEmailDeliveryError('notEligible');
    const principal = await tx.unsafe('select tenant_id from app.principal_by_identity($1,$2)', [c.issuer, c.subject]);
    if (principal[0]?.tenant_id !== c.tenantId) throw new AccountEmailDeliveryError('notEligible');
    const previous = await readRecord<{ key: string }>(tx, `recovery-active:${c.subject}`);
    if (previous) await deleteRecord(tx, previous.key);
    const raw = opaque(), key = `recovery:${digest(raw)}`;
    await writeRecord(tx, key, { subject: c.subject, version: c.version } satisfies Recovery, c.subject, Date.now() + 30 * 60_000);
    await writeRecord(tx, `recovery-active:${c.subject}`, { key }, c.subject);
    return raw;
  });
  const [principal]=await withPoolWork('authentication',()=>client.unsafe('select app_user_id,tenant_id from app.principal_by_identity($1,$2)',[binding.issuer,binding.subject]),undefined,{idempotent:true});
  if(principal?.tenant_id!==binding.tenantId||!principal.app_user_id)throw new AccountEmailDeliveryError('notEligible');
  const design=await recoveryEmailDesign({tenantId:binding.tenantId,userId:principal.app_user_id},binding.locale??'en'),link=`${internalConfig().origin}/reset-password#token=${token}`;
  await sendInternalMail({to:email,...renderEmailDesign(design.document,'recovery',design.locale,{...recoveryEmailContent(link,design.locale),link,buttonLabel:accountEmailAction('recovery',design.locale)},{...design.data,expiry_minutes:'30'})},transport);
}
/** Board 9a318f96: the rules for the new password, for the reset page's checklist. A read only: the link is neither
 * consumed nor rate-charged beyond the route's source budget, and an invalid or used link learns nothing. */
export async function recoveryPasswordRules(raw: string): Promise<PasswordRulesView> {
  if (!validOpaque(raw)) throw new InternalAuthError('invalidChallenge');
  const value = await readRecord<Recovery>(admittedAuthSql, `recovery:${digest(raw)}`);
  const c = value ? await readRecord<Credential>(admittedAuthSql, `credential:${value.subject}`) : null;
  if (!value || !c || !accountAvailable(c) || c.version !== value.version) throw new InternalAuthError('invalidChallenge');
  return passwordRulesView(await effectivePasswordPolicy(admittedAuthSql, c.tenantId), c.username, c.email);
}
export async function completeRecovery(raw: string, password: string, code: string) {
  if (!validOpaque(raw)) throw new InternalAuthError('invalidChallenge');
  const key = `recovery:${digest(raw)}`, initial = await readRecord<Recovery>(admittedAuthSql, key);
  if (!initial) throw new InternalAuthError('invalidChallenge');
  await takeRate(`recovery-complete:${initial.subject}`, 10);
  const result = await authTransaction(initial.subject, async tx => {
    const value = await readRecord<Recovery>(tx, key, true), c = await readRecord<Credential>(tx, `credential:${initial.subject}`, true);
    if (!value || !c || !accountAvailable(c) || c.version !== value.version) throw new InternalAuthError('invalidChallenge');
    const principal = await tx.unsafe('select tenant_id from app.principal_by_identity($1,$2)', [c.issuer, c.subject]);
    if (principal[0]?.tenant_id !== c.tenantId) throw new InternalAuthError('invalidChallenge');
    const requireVerification=(await effectivePasswordPolicy(tx,c.tenantId)).requirements?.firstResetVerification;
    // An ended pause is settled (deleted and audited as expired) and never admits the reset.
    const exemption=await settleRecoveryExemption(tx,c);
    if (!exemption && (requireVerification&&!c.totpSecret || c.totpSecret && !await verifyCredentialFactor(c, code))) return false;
    await replacePassword(tx, c, password); c.version = randomUUID(); c.mustChange = false; delete c.temporaryPasswordExpiresAt; delete c.temporaryPasswordUsed;
    // A verified, one-use administrator pause retires the lost factor only after the replacement
    // password passes policy. Next sign-in must enrol a fresh authenticator.
    if(exemption) await consumeRecoveryExemption(tx,c,exemption,'password-reset');
    await revokeCredentialsSessions(tx, c.subject);
    await writeRecord(tx, `credential:${c.subject}`, c, c.subject);
    await deleteRecord(tx, key);
    const p = await tx.unsafe('select app_user_id from app.principal_by_identity($1,$2)', [c.issuer, c.subject]);
    if (p[0]) await tx.unsafe("select app.append_auth_event($1::uuid,'app-user',$2::uuid,'app-user.password-reset','user',$2::uuid,NULL)", [c.tenantId, p[0].app_user_id]);
    return true;
  });
  if (!result) throw new InternalAuthError('invalidCode');
}
