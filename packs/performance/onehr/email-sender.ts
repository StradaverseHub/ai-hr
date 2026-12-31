// Sends OneHR's email queue as live OneHR's `_outbox_drain` does: what is due, oldest first, one at a time, 30 a minute.
// A row is claimed with a token in its own transaction, so two runs never send the same one. The send itself happens
// outside any transaction, and a failed send is tried once more before its row is marked failed.
// The transport is passed in; nothing here knows the relay. Logs and results carry kinds and counts, never a person.
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { withPerformanceTenant } from '@/core/module-gate';
import type { SessionContext, Tx } from '@/db/client';
import { isCanonicalEmailAddress } from '@/lib/email-address';
import type { OnehrMail, OnehrMailSender } from '@/lib/onehr-mail-ipc';
import { datedEmailOf, skipReason } from './email-skip';
import { recheckBeforeSending } from './email-before-send';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { optedOutSql, stoppedBy } from './email-optout';
import { emailKindOn, emailSettings } from './email-service';
import { gradehProgressSweep } from './gradeh-progress-email';
import { gradehReminderSweep } from './gradeh-reminder-email';
import { idp27MailSweep } from './idp27-mail-service';
import { bgAdminMailSweep } from './bg-admin-progress-email';
import { latePassMailSweep } from './late-pass-reminder-email';
import { leaderProgressMailSweep } from './leader-progress-email';
import { reminderMailSweep } from './reminder-email';

/** Kinds whose daily queueing and recheck are still to be built: left in the queue and named by the run, never sent. */
export const NOT_BUILT_KINDS: readonly string[] = [];

const PER_MINUTE = 30;
const RETRY_WAIT_MS = 5_000;
/** One run sends about a minute's worth for a tenant; the timer's next run carries on. */
const PER_RUN = PER_MINUTE;

export type SenderRun = {
  /** Why nothing was queued or claimed. */
  blocked: 'no_relay' | 'no_app_url' | null;
  queued: number; sent: number; dropped: number; failed: number;
  /** Reminders that went without the department figures or the manager copy, and people whose reminder could not be written. */
  noHeadFigures: number; noCopy: number; notWritten: number;
  /** Switched-on kinds this run cannot send yet. */
  notBuilt: string[];
};
export type SenderOptions = { now?: () => Date; wait?: (ms: number) => Promise<void> };

type Claim = { id: string; token: string; mail: Omit<OnehrMail, 'messageId'> };
type Picked = { kind: 'none' } | { kind: 'dropped' } | { kind: 'failed' } | { kind: 'claimed'; claim: Claim };

// An empty list is no filter: `NOT IN ()` is not SQL.
const builtOnly = NOT_BUILT_KINDS.length
  ? sql`q.kind NOT IN (${sql.join(NOT_BUILT_KINDS.map((k) => sql`${k}`), sql`, `)})` : sql`true`;

/** The tenant's current tenant-wide super admin the run acts as (the queue is theirs alone), or null when there is none. */
export async function onehrSenderActor(context: SessionContext): Promise<string | null> {
  return withPerformanceTenant(context, async (tx) => {
    const [row] = await tx.execute<{ id: string }>(sql`SELECT u.id FROM public.app_user u
      JOIN public.role_assignment r ON r.app_user_id = u.id AND r.tenant_id = u.tenant_id
      WHERE u.tenant_id = ${context.tenantId} AND u.archived_at IS NULL AND NOT app.login_blocked(u.id)
        AND r.role::text = 'super_admin' AND r.company_id IS NULL
      ORDER BY u.id LIMIT 1`);
    return row?.id ?? null;
  });
}

/** `context` is a super admin's (onehrSenderActor). */
export async function runOnehrEmailSender(context: SessionContext & { userId: string }, sender: OnehrMailSender | null,
  options: SenderOptions = {}): Promise<SenderRun> {
  const now = options.now ?? (() => new Date());
  const wait = options.wait ?? ((ms: number) => new Promise<void>((done) => { setTimeout(done, ms); }));
  const { tenantId, userId } = context;
  const inTx = <T>(fn: (tx: Tx) => Promise<T>) => withPerformanceTenant(context, fn);

  const run: SenderRun = { blocked: null, queued: 0, sent: 0, dropped: 0, failed: 0, noHeadFigures: 0, noCopy: 0, notWritten: 0, notBuilt: [] };
  run.notBuilt = await inTx(async (tx) => (await emailSettings(tx, tenantId))
    .filter((s) => s.on && (NOT_BUILT_KINDS as readonly string[]).includes(s.kind)).map((s) => s.kind));
  // An email without a link to OneHR, or with nothing to carry it, waits in the queue.
  if (!sender) return { ...run, blocked: 'no_relay' };
  if (!process.env.NEXT_PUBLIC_APP_URL?.trim()) return { ...run, blocked: 'no_app_url' };

  run.queued = 0;
  // Everyone's reminder before the Grade H one: it carries the person's Grade H item, and they get one of the two a day.
  for (const sweep of [idp27MailSweep, reminderMailSweep, gradehReminderSweep, gradehProgressSweep, latePassMailSweep, leaderProgressMailSweep, bgAdminMailSweep]) {
    const swept: { queued: number; noHeadFigures?: number; noCopy?: number; notWritten?: number } = await inTx((tx) => sweep(tx, tenantId, userId, now()));
    run.queued += swept.queued;
    run.noHeadFigures += swept.noHeadFigures ?? 0;
    run.noCopy += swept.noCopy ?? 0;
    run.notWritten += swept.notWritten ?? 0;
  }
  // A run that stopped half way leaves its row claimed: it goes back in the queue after 10 minutes.
  await inTx((tx) => tx.execute(sql`UPDATE public.onehr_email_queue SET status = 'queued', claim_token = NULL, claimed_at = NULL
    WHERE tenant_id = ${tenantId} AND status = 'sending' AND claimed_at < ${now().toISOString()}::timestamptz - interval '10 minutes'`));

  let tried = 0;
  while (tried < PER_RUN) {
    const picked = await inTx((tx) => claimNext(tx, tenantId, now()));
    if (picked.kind === 'none') break;
    if (picked.kind !== 'claimed') { run[picked.kind] += 1; continue; }
    if (tried > 0) await wait(60_000 / PER_MINUTE);
    tried += 1;
    const { id, token, mail } = picked.claim;
    const why = await sendTwice(sender, { ...mail, messageId: `<onehr-${id}@${sender.host}>` }, wait);
    await inTx((tx) => tx.execute(sql`UPDATE public.onehr_email_queue
      SET status = ${why.error ? 'failed' : 'sent'}, error = ${why.error}, attempts = attempts + ${why.attempts},
        sent_at = ${why.error ? null : now().toISOString()}::timestamptz
      WHERE tenant_id = ${tenantId} AND id = ${id} AND claim_token = ${token} AND status = 'sending'`));
    run[why.error ? 'failed' : 'sent'] += 1;
  }
  return run;
}

/** The oldest due row, worked out again and claimed. Rows another run holds are passed over. */
async function claimNext(tx: Tx, tenantId: string, now: Date): Promise<Picked> {
  const at = now.toISOString();
  const [due] = await tx.execute<{ id: string; kind: string }>(sql`SELECT q.id, q.kind FROM public.onehr_email_queue q
    WHERE q.tenant_id = ${tenantId} AND q.status = 'queued' AND ${builtOnly}
      AND (q.send_after IS NULL OR q.send_after <= ${at}::timestamptz)
    ORDER BY q.created_at, q.send_after NULLS FIRST, q.id LIMIT 1 FOR UPDATE SKIP LOCKED`);
  if (!due) return { kind: 'none' };

  const end = async (status: 'cancelled' | 'failed', why: string): Promise<Picked> => {
    await tx.execute(sql`UPDATE public.onehr_email_queue SET status = ${status}, error = ${why}
      WHERE tenant_id = ${tenantId} AND id = ${due.id}`);
    return { kind: status === 'failed' ? 'failed' : 'dropped' };
  };
  // A dated email skipped for today is dropped, whenever it was queued.
  const dated = datedEmailOf(due.kind);
  const skipped = dated && await skipReason(tx, tenantId, dated, todayInKualaLumpur(now));
  if (skipped) return end('cancelled', `Skipped today: ${skipped.replace(/\.+$/, '')}.`);
  // An opt-out made since it was queued drops it. Unlike the check below this one holds the email back when it cannot be
  // read, as live OneHR does.
  const stops = stoppedBy(due.kind, 'atSend');
  if (stops.length) {
    let out: boolean;
    try {
      out = await tx.transaction(async (inner) => (await inner.execute<{ out: boolean }>(sql`
        SELECT ${optedOutSql(sql`u.person_id`, stops, todayInKualaLumpur(now))} AS out
        FROM public.onehr_email_queue q JOIN public.app_user u ON u.id = q.recipient_user_id AND u.tenant_id = q.tenant_id
        WHERE q.tenant_id = ${tenantId} AND q.id = ${due.id}`))[0]?.out === true);
    } catch {
      return end('cancelled', 'the opt-out could not be read');
    }
    if (out) return end('cancelled', 'opted out of this email');
  }
  let goes: boolean;
  try {
    goes = await tx.transaction((inner) => recheckBeforeSending(inner as Tx, tenantId, due.id, now));
  } catch {
    // The check never holds an email back: it goes as it was queued, unless its kind is off.
    if (!(await emailKindOn(tx, tenantId, due.kind))) return end('cancelled', 'switched off before it was due');
    goes = true;
  }
  if (!goes) return { kind: 'dropped' };

  const [row] = await tx.execute<{ subject: string; html: string; to: string | null; cc: string | null }>(sql`
    SELECT q.subject, q.body_html AS html, coalesce(q.to_address, p.primary_email) AS "to", cp.primary_email AS cc
    FROM public.onehr_email_queue q
    LEFT JOIN public.app_user u ON u.id = q.recipient_user_id AND u.tenant_id = q.tenant_id
    LEFT JOIN public.person p ON p.id = u.person_id AND p.tenant_id = q.tenant_id
    LEFT JOIN public.app_user cu ON cu.id = q.cc_user_id AND cu.tenant_id = q.tenant_id
    LEFT JOIN public.person cp ON cp.id = cu.person_id AND cp.tenant_id = q.tenant_id
      -- A manager who has the reminder stopped is copied on nobody's.
      AND NOT ${optedOutSql(sql`cu.person_id`, ['reminder'], todayInKualaLumpur(now))}
    WHERE q.tenant_id = ${tenantId} AND q.id = ${due.id}`);
  const to = row?.to?.trim(), cc = row?.cc?.trim();
  // An email whose words are written only by its recheck has none to fall back on.
  if (!row?.subject || !row.html) return end('failed', 'its words could not be worked out');
  if (!isCanonicalEmailAddress(to)) return end('failed', 'no usable email address');

  const token = randomUUID();
  await tx.execute(sql`UPDATE public.onehr_email_queue SET status = 'sending', claim_token = ${token}, claimed_at = ${at}::timestamptz
    WHERE tenant_id = ${tenantId} AND id = ${due.id}`);
  return { kind: 'claimed', claim: { id: due.id, token, mail: {
    to, subject: row.subject, html: row.html, text: emailText(row.html),
    ...(isCanonicalEmailAddress(cc) && cc.toLowerCase() !== to.toLowerCase() ? { cc } : {}),
  } } };
}

/** Once, and once more a moment later. The reason kept is a code, never the relay's own words. */
async function sendTwice(sender: OnehrMailSender, mail: OnehrMail, wait: (ms: number) => Promise<void>) {
  try {
    await sender.send(mail);
    return { attempts: 1, error: null };
  } catch {
    await wait(RETRY_WAIT_MS);
  }
  try {
    await sender.send(mail);
    return { attempts: 2, error: null };
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    return { attempts: 2, error: `not sent${typeof code === 'string' && /^[\w-]{1,40}$/.test(code) ? `: ${code}` : ''}` };
  }
}

const ENTITIES: Record<string, string> = { nbsp: ' ', lt: '<', gt: '>', quot: '"', middot: '·', mdash: '\u2014', ndash: '\u2013', amp: '&' };

/** The plain-text part the relay asks for: the email's own words, each link's address after its label. */
export function emailText(html: string): string {
  return html.replace(/<(head|style|title)\b[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<a\b[^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/\s+/g, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|table|li|h[1-6])>/gi, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&(?:#(\d{1,6})|([a-z]+));/gi, (all, code: string | undefined, name: string | undefined) =>
      code ? String.fromCodePoint(Number(code)) : ENTITIES[name!.toLowerCase()] ?? all)
    .split('\n').map((line) => line.replace(/[^\S\n]+/g, ' ').trim()).filter(Boolean).join('\n');
}
