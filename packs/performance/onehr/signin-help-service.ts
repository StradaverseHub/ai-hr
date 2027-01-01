// The super admin's sign-in help list (OneHR's sign-in tickets). A reply is emailed only to the address on the one open
// account of that Employee ID, matched exactly, and only when it is the address that was typed.
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../../../db/client';
import { pageState, type PageQuery, type PageState } from '../../../lib/pagination';
import { onehrMailSender } from '../../../lib/onehr-mail-ipc';
import { signinHelpRef, type SigninHelpIssue } from '../../../lib/onehr-signin-help';
import { emEsc, onehrEmail, para } from './email-layout';
import { audit, isSuperSession, superWrite, type RoleResult } from './role-admin-service';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_NOTE = 1000;

export interface SigninHelpRow {
  id: string; ref: string; issue: SigninHelpIssue; name: string; employeeId: string; email: string; detail: string;
  sent: string; done: string | null; didNote: string | null; reply: string | null; emailed: boolean;
  /** The reply can be emailed: the typed address is the one on that Employee ID's open account. */
  canReply: boolean;
}

async function rows(tx: Tx, only: string | null, q: Pick<PageQuery, 'limit' | 'offset'> = { limit: 1, offset: 0 }): Promise<SigninHelpRow[]> {
  const found = [...await tx.execute<Omit<SigninHelpRow, 'ref'> & { refNo: string }>(sql`
    SELECT r.id, r.ref_no::text AS "refNo", r.issue, r.full_name AS name, r.employee_id AS "employeeId", r.email, r.detail,
      to_char(r.created_at AT TIME ZONE 'Asia/Kuala_Lumpur', 'DD Mon YYYY HH24:MI') AS sent,
      to_char(r.done_at AT TIME ZONE 'Asia/Kuala_Lumpur', 'DD Mon YYYY HH24:MI') AS done,
      r.did_note AS "didNote", r.reply, r.emailed,
      coalesce((SELECT count(DISTINCT u.id) = 1 AND lower(min(p.primary_email)) = r.email
        FROM public.employment e
        JOIN public.app_user u ON u.tenant_id = e.tenant_id AND u.person_id = e.person_id
        JOIN public.person p ON p.tenant_id = u.tenant_id AND p.id = u.person_id
        WHERE e.tenant_id = r.tenant_id AND e.employee_code = r.employee_id AND e.voided_at IS NULL
          AND app.onehr_admin_mailable(u.id)), false) AS "canReply"
    FROM public.onehr_signin_request r
    WHERE r.tenant_id = app.current_tenant_id() AND (${only}::uuid IS NULL OR r.id = ${only}::uuid)
    ORDER BY (r.done_at IS NOT NULL), r.done_at DESC, r.created_at, r.id
    LIMIT ${q.limit} OFFSET ${q.offset}`)];
  return found.map(({ refNo, ...r }) => ({ ...r, ref: signinHelpRef(refNo) }));
}

/** One page of the list with its total; open requests come first. Null: not the super admin. */
export async function listSigninHelp(session: SessionContext, q: PageQuery): Promise<{ rows: SigninHelpRow[]; state: PageState } | null> {
  if (!isSuperSession(session)) return null;
  return withTenant(session, async (tx) => {
    const [all] = [...await tx.execute<{ n: number }>(sql`
      SELECT count(*)::int AS n FROM public.onehr_signin_request WHERE tenant_id = app.current_tenant_id()`)];
    const shown = await rows(tx, null, q);
    return { rows: shown, state: pageState(q, all!.n, shown.length) };
  });
}

export async function closeSigninHelp(
  session: SessionContext & { tenantId: string }, input: { id: string; didNote: string; reply: string },
): Promise<RoleResult> {
  const reply = input.reply.replace(/\r/g, '').trim();
  const didNote = input.didNote.replace(/\r/g, '').trim();
  if (!reply) return { ok: false, message: 'Write your reply first: what you did, or what they should do next.' };
  if (reply.length > MAX_NOTE || didNote.length > MAX_NOTE) return { ok: false, message: `Keep each to ${MAX_NOTE} characters.` };
  let closed: SigninHelpRow | undefined;
  const result = await superWrite(session, async (tx) => {
    if (!UUID.test(input.id)) return { ok: false, message: 'Choose the request from the list.' };
    const row = (await rows(tx, input.id))[0];
    if (!row) return { ok: false, message: 'Choose the request from the list.' };
    const updated = await tx.execute(sql`UPDATE public.onehr_signin_request
      SET done_at = now(), done_by = app.current_user_id(), reply = ${reply}, did_note = ${didNote || null}
      WHERE tenant_id = app.current_tenant_id() AND id = ${row.id}::uuid AND done_at IS NULL RETURNING id`);
    if (![...updated].length) return { ok: false, message: `${row.ref} is already closed.` };
    await audit(tx, session, 'ticket_close', `${row.ref}: closed`);
    closed = row;
    return { ok: true, message: `${row.ref} is closed.` };
  });
  if (!result.ok || !closed) return result;
  if (!closed.canReply) {
    return { ok: true, message: `${closed.ref} is closed. No email went: the address they typed is not the one on their account.` };
  }
  const sent = await sendReply(session, closed, reply);
  return { ok: true, message: sent ? `${closed.ref} is closed. Your reply was emailed to them.`
    : `${closed.ref} is closed. No email went from this server, so answer them yourself.` };
}

async function sendReply(session: SessionContext & { tenantId: string }, row: SigninHelpRow, reply: string): Promise<boolean> {
  try {
    const sender = await onehrMailSender(session.tenantId);
    if (!sender) return false;
    const lead = `Group People has resolved your sign-in request ${row.ref}.`;
    await sender.send({
      to: row.email,
      subject: `Your AI+ OneHR sign-in request ${row.ref} is resolved`,
      text: `${lead}\n\nTheir reply: ${reply}`,
      html: onehrEmail({ heading: 'Your sign-in request is resolved',
        bodyHtml: para(emEsc(lead)) + para(`<b>Their reply:</b> ${emEsc(reply).replace(/\n/g, '<br>')}`) }),
      messageId: `<onehr-signin-help-${row.id}@${sender.host}>`,
    });
    await withTenant(session, (tx) => tx.execute(sql`UPDATE public.onehr_signin_request SET emailed = true
      WHERE tenant_id = app.current_tenant_id() AND id = ${row.id}::uuid`));
    return true;
  } catch {
    console.error('Sign-in help reply email failed.');
    return false;
  }
}
