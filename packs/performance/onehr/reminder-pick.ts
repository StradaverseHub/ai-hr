/**
 * Who gets Everyone's reminder and who is left out, each with one reason: the one pick, for the sweep, the calendar's count,
 * the day and the re-check. Who has what waiting is the reminder reader's answer; a Grade H leader with nothing else counts.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { isCanonicalEmailAddress } from '../../../lib/email-address';
import { emailsOn, type GradehFallbacks } from './email-days';
import { optedOutUsers, stoppedBy } from './email-optout';
import type { EmailPick, LeftOut, LeftOutReason } from './email-pick';
import { emailKindOn } from './email-service';
import { skipReason } from './email-skip';
import { datedSchedule } from './email-timing';
import { gradehFallbacks, gradehLeadLines } from './gradeh-lead-lines';
import { remindedAlready } from './reminder-email';
import { assessmentReminderIdleTx, assessmentReminderWaitingTx } from './reminder-service';
import { requireYearendSuper } from './yearend-super-gate';

const KIND = 'reminder';
type Waiting = NonNullable<Awaited<ReturnType<typeof assessmentReminderWaitingTx>>>;
export type ReminderTask = Waiting['recipients'][number]['tasks'][number];
export type ReminderRecipient = { userId: string; tasks: readonly ReminderTask[] };
export type EveryoneReminderPick = EmailPick<ReminderRecipient> & {
  cycle: Waiting['graph']['cycle']; lead: Awaited<ReturnType<typeof gradehLeadLines>>['lines'];
};

/** The time it goes on `day`; undefined on a day it does not. */
export const reminderTime = (policy: unknown, schedule: Awaited<ReturnType<typeof datedSchedule>>, day: string, lead: GradehFallbacks | null) =>
  emailsOn(policy as Parameters<typeof emailsOn>[0], schedule, day, lead).find((e) => e.email === KIND)?.time;

/** Every employment the reader answered for, as an array literal. */
function seenIds({ reviews, panels }: Waiting['graph']): string {
  const ids = [...reviews.flatMap((r) => [r.employmentId, r.reviewerEmploymentId, ...r.moderatorIds]), ...panels.map((p) => p.employmentId)];
  return `{${[...new Set(ids.filter(Boolean))].join(',')}}`;
}

async function withoutEmail(tx: Tx, tenantId: string, userIds: readonly string[]): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  const rows = await tx.execute<{ id: string; email: string | null }>(sql`SELECT u.id, p.primary_email AS email
    FROM public.app_user u LEFT JOIN public.person p ON p.id = u.person_id AND p.tenant_id = u.tenant_id
    WHERE u.tenant_id = ${tenantId} AND u.id IN (${sql.join(userIds.map((id) => sql`${id}::uuid`), sql`, `)})`);
  return new Set([...rows].filter((r) => !isCanonicalEmailAddress(r.email)).map((r) => r.id));
}

/**
 * Null when the cycle is not running; the tenant-wide super admin's alone. On a day the cycle sends none, both lists are
 * empty. `day` is null for a day still to come (`now` is then that day): nothing has gone for it yet. With `queuedFor`, the
 * question is whether a queued email still has its reason: that person only, and nothing about the day.
 */
export async function everyoneReminderPick(tx: Tx, tenantId: string, cycleId: string, day: string | null, now: Date,
  queuedFor?: string): Promise<EveryoneReminderPick | null> {
  await requireYearendSuper(tx, tenantId, 'who an email goes to');
  const waiting = await assessmentReminderWaitingTx(tx, tenantId, cycleId, now);
  if (!waiting) return null;
  const { cycle } = waiting.graph;
  const today = day ?? todayInKualaLumpur(now);
  if (!queuedFor && !reminderTime(cycle.policy, await datedSchedule(tx, tenantId), today, await gradehFallbacks(tx, tenantId, cycleId))) {
    return { cycle, recipients: [], held: null, leftOut: [], lead: new Map() };
  }
  const { lines: lead, roleOff } = await gradehLeadLines(tx, tenantId, cycleId, now, queuedFor);
  const due = new Map<string, readonly ReminderTask[]>(waiting.recipients.filter((r) => r.tasks.length).map((r) => [r.userId, r.tasks]));
  for (const userId of lead.keys()) if (!due.has(userId)) due.set(userId, []);

  // Accounts the reader passes over, and administrators: whatever is waiting for them, they get none.
  const passed = new Map([...await tx.execute<{ user_id: string; reason: LeftOutReason }>(sql`SELECT user_id, reason
    FROM app.onehr_reminder_left_out_super(${cycleId}::uuid, ${seenIds(waiting.graph)}::uuid[]) ORDER BY user_id`)].map((r) => [r.user_id, r.reason]));
  const idle = await assessmentReminderIdleTx(tx, tenantId, waiting, now);
  const had = day && !queuedFor ? await remindedAlready(tx, tenantId, day, now) : new Map<string, string>();
  const stopped = queuedFor ? new Set<string>() : await optedOutUsers(tx, tenantId, stoppedBy(KIND, 'atQueue'), now);
  const unreachable = await withoutEmail(tx, tenantId, queuedFor ? [queuedFor] : [...due.keys()]);

  const why = (userId: string): LeftOutReason | null => {
    const out = passed.get(userId);
    if (out) return out;
    if (!due.has(userId)) return roleOff.has(userId) ? 'role_off' : idle.get(userId) ?? 'nothing_to_do';
    const sent = had.get(`${userId}:${cycleId}`);
    if (sent) return sent === KIND ? 'already_sent' : 'other_email_today';
    return stopped.has(userId) ? 'opted_out' : unreachable.has(userId) ? 'no_email' : null;
  };
  const recipients: ReminderRecipient[] = [];
  const leftOut: LeftOut[] = [];
  for (const userId of new Set([...due.keys(), ...idle.keys(), ...passed.keys(), ...roleOff])) {
    if (queuedFor && userId !== queuedFor) continue;
    const reason = why(userId);
    if (reason) leftOut.push({ userId, reason });
    else recipients.push({ userId, tasks: due.get(userId)! });
  }
  const held = queuedFor ? null : !(await emailKindOn(tx, tenantId, KIND)) ? 'email_off' : await skipReason(tx, tenantId, KIND, today) ? 'day_skipped' : null;
  return { cycle, recipients, held, leftOut, lead };
}

/** The pick, counted: `people` would get it. A day held back still says how many it would have gone to. */
export async function reminderCounts(tx: Tx, tenantId: string, cycleId: string, at: Date, day: string | null) {
  const pick = await everyoneReminderPick(tx, tenantId, cycleId, day, at);
  const out = (reason: LeftOutReason) => pick?.leftOut.filter((p) => p.reason === reason).length ?? 0;
  return { people: pick?.recipients.map((r) => r.userId) ?? [], optedOut: out('opted_out'), noEmail: out('no_email'), left: pick?.leftOut.length ?? 0 };
}
