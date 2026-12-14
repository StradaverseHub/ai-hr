import { webSessionChannel } from '@/lib/internal-auth/web-session';
import { authenticatorSetupUri } from '@/lib/authenticator-setup';
import { rotateEntraRefresh, revokeEntraSession, touchEntraSession } from '@/lib/entra/sessions';
import { EntraError } from '@/lib/entra/model';
import {getLocale} from 'next-intl/server';
import {emailLocale} from '@/lib/email-design/model';
import { after, NextRequest, NextResponse } from 'next/server';
import { toDataURL } from 'qrcode';
import { internalSelected, internalReady, internalConfig, INTERNAL_SESSION_COOKIE, INTERNAL_REMEMBERED_MFA_COOKIE } from '@/lib/internal-auth/config';
import { AuthBusyError } from '@/lib/internal-auth/crypto';
import { InternalAuthError, startLogin, changeInitialPassword, verifyMfa, rotateRefresh, revokeSession, touchSession, type AuthReply } from '@/lib/internal-auth/service';
import { requestRecovery, completeRecovery, recoveryPasswordRules } from '@/lib/internal-auth/recovery';
import { organizationKnown } from '@/lib/internal-auth/organization-check';
import { startInvitation, acceptInternalInvitation } from '@/lib/internal-auth/invitations';
import { readBoundedBody } from '@/lib/bounded-body';
import { recordWebActivity } from '@/lib/session-activity';
import { createRequestAdmission, createScopedAdmission, RequestBudgetExceeded, takeRequestBudget, trustedRequestSource } from '@/lib/request-budget';
const admit = createRequestAdmission(8);
const admitSource = createScopedAdmission(4);
// Idle-activity reports (ADR-0171) are frequent and per signed-in tab: their own admission and budget, so an
// office behind one address can never crowd sign-in out of the 60-per-minute session budget.
const admitActivity = createRequestAdmission(16);
async function reportActivity(request: NextRequest) {
  let release: (() => void) | undefined;
  try {
    release = admitActivity();
    const source = trustedRequestSource(request);
    if (source) await takeRequestBudget(['auth-source', source, 'activity'], 600, 60);
    const token = request.cookies.get(INTERNAL_SESSION_COOKIE)?.value;
    const activity = await recordWebActivity(token, {
      recorders: [touchSession, touchEntraSession],
      liveIdentity: async () => (await import('@/lib/internal-auth/web-session')).currentInternalIdentity(),
    });
    if (activity.status === 'expired') {
      const expired = NextResponse.json({ error: 'expired' }, { status: 401, headers: responseHeaders });
      expired.cookies.set(INTERNAL_SESSION_COOKIE, '', { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 0 });
      return expired;
    }
    if (activity.status === 'not-enforced') return NextResponse.json({ step: 'not-enforced' }, { headers: responseHeaders });
    const { status: _status, ...allowance } = activity;
    return NextResponse.json({ step: 'active', ...allowance, sessionChannel: webSessionChannel(token) }, { headers: responseHeaders });
  } catch (error) {
    if (error instanceof RequestBudgetExceeded) return NextResponse.json({ error: 'rateLimited' }, { status: 429,
      headers: { ...responseHeaders, 'retry-after': String(error.retryAfter) } });
    if (!(error instanceof AuthBusyError)) console.error('Idle activity report unavailable.');
    return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: responseHeaders });
  } finally { release?.(); }
}
const responseHeaders = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') throw new InternalAuthError('invalidChallenge');
  let value: unknown;
  try { value = JSON.parse(Buffer.from(await readBoundedBody(request, 8192, 10_000, request.signal)).toString('utf8')); }
  catch { throw new InternalAuthError('invalidChallenge'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new InternalAuthError('invalidChallenge');
  return value as Record<string, unknown>;
}
function checked(body: Record<string, unknown>, key: string) {
  const value = body[key];
  if (value === undefined || value === false || value === 'false') return false;
  if (value === true || value === 'true' || value === 'on') return true;
  throw new InternalAuthError('invalidChallenge');
}
function text(body: Record<string, unknown>, key: string, max = 256) {
  const value = body[key] ?? '';
  if (typeof value !== 'string' || value.length > max) throw new InternalAuthError('invalidChallenge');
  return value;
}
export async function POST(request: NextRequest, context: { params: Promise<{ operation: string }> }) {
  if (!internalSelected()) return NextResponse.json({ error: 'unavailable' }, { status: 404, headers: responseHeaders });
  if (!internalReady()) return NextResponse.json({ error: 'unavailable' }, { status: 503, headers: responseHeaders });
  const { operation } = await context.params;
  const native = request.headers.get('x-aihr-client') === 'native';
  const origin = request.headers.get('origin');
  // Browser mutations require exact Origin. Native JSON requests never read or set browser cookies.
  if ((origin && origin !== internalConfig().origin) || (!native && origin !== internalConfig().origin))
    return NextResponse.json({ error: 'forbidden' }, { status: 403, headers: responseHeaders });
  if (operation === 'activity') return native ? NextResponse.json({ error: 'unavailable' }, { status: 404, headers: responseHeaders }) : reportActivity(request);
  let result: AuthReply | { step: string };
  let release: (() => void) | undefined;
  let releaseSource: (() => void) | undefined;
  try {
    release = admit();
    const source = trustedRequestSource(request);
    if (source) releaseSource = admitSource(source);
    if (source) await takeRequestBudget(['auth-source', source, operation === 'recovery' || operation === 'invite' ? 'mail' : 'session'], operation === 'recovery' || operation === 'invite' ? 12 : 60, 60);
    const body = await readBody(request);
    // Board 9a318f96: the Organization Code step's check, and the reset page's password rules (reads only).
    if (operation === 'organization') return NextResponse.json({ known: await organizationKnown(text(body, 'organization', 64), source) }, { headers: responseHeaders });
    if (operation === 'reset-rules') return NextResponse.json({ passwordRules: await recoveryPasswordRules(text(body, 'token', 43)) }, { headers: responseHeaders });
    if (operation === 'login') result = await startLogin({ organization: text(body, 'organization', 64), username: text(body, 'username', 64), password: text(body, 'password', 128), native, sourceBudgeted:source!==null, rememberedDevice: native ? text(body, 'remembered_device', 43) : request.cookies.get(INTERNAL_REMEMBERED_MFA_COOKIE)?.value });
    else if (operation === 'password') result = await changeInitialPassword(text(body, 'challenge', 43), text(body, 'password', 128), native);
    else if (operation === 'mfa') result = await verifyMfa(text(body, 'challenge', 43), text(body, 'code', 64), native, checked(body, 'rememberDevice'));
    else if (operation === 'refresh' && native) result = await rotateEntraRefresh(text(body, 'refresh_token', 80)) || await rotateRefresh(text(body, 'refresh_token', 80));
    else if (operation === 'invite') result = await startInvitation(text(body, 'token', 43), text(body, 'username', 64), text(body, 'password', 128), native, source!==null);
    else if (operation === 'accept-invite' && !native) {
      const identity = await (await import('@/lib/internal-auth/web-session')).currentInternalIdentity();
      if (!identity?.emailVerified) throw new InternalAuthError('invalidLogin');
      const organization = await acceptInternalInvitation(text(body, 'token', 43), identity);
      result = { step: 'activated', organization };
    } else if (operation === 'recovery') {
      const startedAt = Date.now();
      // Commit the request first, then keep SMTP latency out of the public response. This schedules
      // only the new request's one attempt; held failures are never replayed by a background worker.
      await requestRecovery(text(body, 'organization', 64), text(body, 'username', 64), undefined, attempt => after(attempt), source!==null, emailLocale.parse(body.locale??await getLocale()));
      await new Promise(resolve => setTimeout(resolve, Math.max(0, 250 - (Date.now() - startedAt))));
      result = { step: 'sent' };
    } else if (operation === 'reset') {
      await completeRecovery(text(body, 'token', 43), text(body, 'password', 128), text(body, 'code', 64)); result = { step: 'resetDone' };
    } else if (operation === 'logout') {
      const bearer = /^Bearer (aihr_[A-Za-z0-9_-]{43})$/i.exec(request.headers.get('authorization') || '')?.[1];
      await revokeSession(native ? bearer : request.cookies.get(INTERNAL_SESSION_COOKIE)?.value, native, native ? text(body, 'refresh_token', 80) : undefined);
      await revokeEntraSession(native ? bearer : request.cookies.get(INTERNAL_SESSION_COOKIE)?.value, native, native ? text(body, 'refresh_token', 80) : undefined);
      result = { step: 'signedOut' };
    } else return NextResponse.json({ error: 'unavailable' }, { status: 404, headers: responseHeaders });
    const reply: Record<string, unknown> = { ...result };
    if (result.step === 'enroll' && 'secret' in result && result.secret) {
      const uri = authenticatorSetupUri(result.secret, result.account || '');
      reply.qr = await toDataURL(uri, { width: 224, margin: 2, errorCorrectionLevel: 'M' });
    }
    let rememberedToken: string | undefined, rememberedMaxAge: number | undefined;
    if (!native) {
      if (result.step === 'complete' && 'remembered_device_token' in result) {
        rememberedToken = result.remembered_device_token; rememberedMaxAge = result.remembered_device_expires_in;
      }
      delete reply.remembered_device_token; delete reply.remembered_device_expires_in;
    }
    let browserToken: string | undefined;
    if (result.step === 'complete' && 'access_token' in result && !native) {
      browserToken = result.access_token;
      delete reply.access_token; delete reply.refresh_token; delete reply.expires_in;
    }
    if (result.step === 'activated' && !native) await revokeSession(request.cookies.get(INTERNAL_SESSION_COOKIE)?.value);
    const response = NextResponse.json(reply, { headers: responseHeaders });
    if (rememberedToken && rememberedMaxAge) response.cookies.set(INTERNAL_REMEMBERED_MFA_COOKIE, rememberedToken, { httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: rememberedMaxAge });
    if (operation === 'reset' && !native) response.cookies.set(INTERNAL_REMEMBERED_MFA_COOKIE, '', { httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: 0 });
    if (browserToken) response.cookies.set(INTERNAL_SESSION_COOKIE, browserToken, { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 8 * 3600 });
    if ((operation === 'logout' || result.step === 'activated') && !native) response.cookies.set(INTERNAL_SESSION_COOKIE, '', { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 0 });
    return response;
  } catch (error) {
    if (error instanceof RequestBudgetExceeded) return NextResponse.json({ error: 'rateLimited' }, { status: 429,
      headers: { ...responseHeaders, 'retry-after': String(error.retryAfter) } });
    const raw = error instanceof EntraError ? (error.code === 'forbidden' ? 'invalidLogin' : 'unavailable') : error instanceof InternalAuthError ? error.code : error instanceof AuthBusyError ? 'unavailable' : 'unavailable';
    // Board 9a318f96: installed mobile apps show any code they do not know as "unavailable"; until the app maps the
    // new codes, native clients keep receiving the ones they already explain.
    const code = native ? (raw === 'accountUnavailable' || raw === 'temporaryExpired' ? 'invalidLogin' : raw === 'historyReused' ? 'passwordPolicy' : raw) : raw;
    if (!(error instanceof InternalAuthError) && !(error instanceof AuthBusyError)) console.error('Internal authentication operation unavailable.');
    const response = NextResponse.json({ error: code }, { status: code === 'rateLimited' ? 429 : code === 'unavailable' ? 503 : code === 'invalidLogin' || code === 'temporaryExpired' ? 401 : code === 'accountUnavailable' ? 403 : 400,
      headers: { ...responseHeaders, ...(code === 'rateLimited' ? { 'retry-after': '900' } : {}) } });
    if (operation === 'logout' && !native) response.cookies.set(INTERNAL_SESSION_COOKIE, '', { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: 0 });
    return response;
  } finally { releaseSource?.(); release?.(); }
}
