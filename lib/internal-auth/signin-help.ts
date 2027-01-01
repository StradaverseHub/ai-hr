// Stores a signed-out sign-in help request. It reads no account, sends nothing and answers the same way for any
// Employee ID; the limits are OneHR's three an hour per address and per Employee ID, plus one for the organisation.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { SigninHelpRequest } from '../onehr-signin-help';
import { internalConfig } from './config';
import { takeRate } from './service';
import { admittedAuthSql, readAuthRecord } from './store';

const HOUR = 60 * 60_000;
const FLOOR_MS = 250;
const MIN_FILL_S = 2;
const sign = (ts: string) => createHmac('sha256', internalConfig().key).update(`signin-help|${ts}`).digest('hex').slice(0, 20);

/** When the form was made, signed, so that a form sent back faster than a person types can be dropped. */
export function signinHelpStamp(now = Date.now()) {
  const ts = String(Math.floor(now / 1000));
  return `${ts}.${sign(ts)}`;
}
export function signinHelpTooFast(stamp: string, now = Date.now()) {
  const [ts = '', mac = ''] = stamp.split('.');
  const given = Buffer.from(mac), made = Buffer.from(sign(ts));
  if (!/^\d+$/.test(ts) || given.length !== made.length || !timingSafeEqual(given, made)) return false;
  return now / 1000 - Number(ts) < MIN_FILL_S;
}

export async function submitSigninHelp(organization: string, request: SigninHelpRequest, source: string | null): Promise<void> {
  const startedAt = Date.now();
  try {
    const org = await readAuthRecord<{ tenantId: string }>(`org:${organization}`);
    if (!org) return;
    const id = createHash('sha256').update(`${organization}:${request.employeeId.toLowerCase()}`).digest('hex');
    try {
      if (source) await takeRate(`signin-help:${source}`, 3, HOUR);
      await takeRate(`signin-help-id:${id}`, 3, HOUR);
      await takeRate(`signin-help-org:${org.tenantId}`, 300, HOUR);
    } catch {
      return; // over a limit: the same calm answer, without a new request
    }
    await admittedAuthSql.unsafe('select app.onehr_signin_request_add($1,$2,$3,$4,$5,$6)',
      [org.tenantId, request.issue, request.name, request.employeeId, request.email, request.detail] as never[]);
  } finally {
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, FLOOR_MS - (Date.now() - startedAt))));
  }
}
