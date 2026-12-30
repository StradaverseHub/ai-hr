// An admin account's notification emails (OneHR `admin_notify`, `_admin_notify_addresses`): off until an address is added,
// five at most, set by the super admin alone. Nothing is sent from here.
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../../../db/client';
import { audit, isSuperSession, superWrite, type RoleResult } from './role-admin-service';

export const NOTIFY_MAX = 5;
const ADDRESS = /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PICK = 'Choose the admin from the list.';
const ONE_ADDRESS = 'Give one email address.';

export interface NotifyAccount { userId: string; name: string; code: string; emails: string[]; stamp: string }

/** Every account that can take addresses (role holders and super admins), or the one asked for. */
async function accounts(tx: Tx, only: string | null): Promise<NotifyAccount[]> {
  const rows = [...await tx.execute<{ userId: string; name: string; code: string; emails: string[] }>(sql`
    SELECT u.id AS "userId", p.full_name AS name,
      coalesce((SELECT min(e.employee_code) FROM public.employment e WHERE e.tenant_id = u.tenant_id
        AND e.person_id = u.person_id AND e.voided_at IS NULL), '') AS code,
      coalesce((SELECT jsonb_agg(n.email ORDER BY n.added_at, n.email) FROM public.onehr_admin_notify_email n
        WHERE n.tenant_id = u.tenant_id AND n.app_user_id = u.id), '[]'::jsonb) AS emails
    FROM public.app_user u JOIN public.person p ON p.tenant_id = u.tenant_id AND p.id = u.person_id
    WHERE u.tenant_id = app.current_tenant_id() AND app.onehr_admin_mailable(u.id)
      AND (${only}::uuid IS NULL OR u.id = ${only}::uuid)
      AND (EXISTS (SELECT 1 FROM public.onehr_admin_role_holder h WHERE h.tenant_id = u.tenant_id AND h.app_user_id = u.id)
        OR EXISTS (SELECT 1 FROM public.role_assignment r WHERE r.tenant_id = u.tenant_id AND r.app_user_id = u.id
          AND r.role::text = 'super_admin' AND r.company_id IS NULL))
    ORDER BY lower(p.full_name), u.id`)];
  return rows.map((r) => ({ ...r, stamp: [...r.emails].sort().join(',') }));
}

/** Null: not the super admin. */
export async function listNotifyAccounts(session: SessionContext): Promise<NotifyAccount[] | null> {
  if (!isSuperSession(session)) return null;
  return withTenant(session, (tx) => accounts(tx, null));
}

type Input = { userId: string; email: string; stamp: string };

async function change(
  session: SessionContext, input: Input, fn: (tx: Tx, account: NotifyAccount, email: string) => Promise<RoleResult>,
): Promise<RoleResult> {
  return superWrite(session, async (tx) => {
    if (!UUID.test(input.userId)) return { ok: false, message: PICK };
    const account = (await accounts(tx, input.userId))[0];
    if (!account) return { ok: false, message: PICK };
    if (account.stamp !== input.stamp) {
      return { ok: false, message: `Someone changed ${account.name}'s notification emails after you opened the page, so nothing was saved.` };
    }
    return fn(tx, account, input.email.trim().toLowerCase());
  });
}

export async function addNotifyEmail(session: SessionContext, input: Input): Promise<RoleResult> {
  return change(session, input, async (tx, account, email) => {
    if (email.length > 200 || !ADDRESS.test(email)) return { ok: false, message: ONE_ADDRESS };
    if (account.emails.includes(email)) return { ok: false, message: `${email} is on the list already.` };
    if (account.emails.length >= NOTIFY_MAX) {
      return { ok: false, message: `An account takes up to ${NOTIFY_MAX} notification emails.` };
    }
    await tx.execute(sql`INSERT INTO public.onehr_admin_notify_email (tenant_id, app_user_id, email, added_by)
      VALUES (app.current_tenant_id(), ${account.userId}::uuid, ${email}, app.current_user_id())`);
    await audit(tx, session, 'admin_notify', `notification email added for ${account.name}: ${email}`);
    return { ok: true, message: `${email} will get ${account.name}'s pending tasks.` };
  });
}

export async function removeNotifyEmail(session: SessionContext, input: Input): Promise<RoleResult> {
  return change(session, input, async (tx, account, email) => {
    if (!account.emails.includes(email)) return { ok: false, message: ONE_ADDRESS };
    await tx.execute(sql`DELETE FROM public.onehr_admin_notify_email
      WHERE tenant_id = app.current_tenant_id() AND app_user_id = ${account.userId}::uuid AND email = ${email}`);
    await audit(tx, session, 'admin_notify', `notification email removed for ${account.name}: ${email}`);
    return { ok: true, message: `${email} won't get pending tasks any more.` };
  });
}
