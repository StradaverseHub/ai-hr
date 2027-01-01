/**
 * The 'gradeh_reminder' email: a Grade H staff member's own reminder, with a link and nothing about their result. The
 * day's sweep and the re-check before sending. It goes on the day the part opens and on the saved numbers of days before
 * it ends for that person, at Everyone's reminder's time. Someone reminded that day by either email gets no other: their
 * Grade H item is inside Everyone's reminder. Who gets it, and why not, is `gradehReminderPick`'s answer.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { addDays, stillToGo } from './email-days';
import { emEsc, para, renderTemplate, tplFill } from './email-layout';
import { optedOutUsers, stoppedBy } from './email-optout';
import { outcome, type EmailPick, type LeftOut } from './email-pick';
import { skipReason } from './email-skip';
import { reminderTiming } from './email-timing';
import { catalogueEntry, emailKindOn, emailSettings, queueEmails, recheckQueued, type EmailToQueue } from './email-service';
import { gradehWaiting, type GradehMine } from './gradeh-reminder-people';
import type { Policy } from './model';
import { remindedAlready } from './reminder-email';
import { requireYearendSuper } from './yearend-super-gate';

export const GRADEH_REMINDER_KIND = 'gradeh_reminder';
const KIND = GRADEH_REMINDER_KIND;
/** The page a Grade H staff member does all of this on. */
export const GRADEH_STAFF_PATH = '/me/performance';

/** English only for someone whose Grade H language is English; else Bahasa Malaysia, as live OneHR does. */
const isMalay = (language: string | null) => language !== 'en';
const dateIn = (malay: boolean, at: Date, time: boolean) => new Intl.DateTimeFormat(malay ? 'ms-MY' : 'en-GB', {
  day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kuala_Lumpur',
  ...(time ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const : {}),
}).format(at);

async function render(tx: Tx, tenantId: string, cycle: string, p: GradehMine) {
  const saved = (await emailSettings(tx, tenantId)).find((s) => s.kind === KIND)?.words ?? {};
  const entry = catalogueEntry(KIND);
  const malay = isMalay(p.language);
  // The words for this step and language, under their plain names: the layout knows only those.
  const plain = entry.fields.filter(([key]) => !/_(ack|bm)$/.test(key));
  const tail = malay ? '_bm' : '';
  const words = Object.fromEntries(plain.map(([key]) =>
    [key, saved[`${key}${p.step === 'ack' && `${key}_ack` in entry.defaults ? '_ack' : ''}${tail}`] ?? '']));
  const name = p.firstName ?? p.fullName;
  const vals = {
    display_name: p.preferredName ?? name, first_name: name, full_name: p.fullName, cycle,
    closes: dateIn(malay, p.closesAt, false), closes_at: dateIn(malay, p.closesAt, true), deemed_at: p.deemedAt ? dateIn(malay, p.deemedAt, true) : '',
  };
  const note = p.step === 'ack' && p.deemedAt
    ? tplFill(saved[`deemed_ack${tail}`] ?? '', vals) : '';
  const box = note ? para(emEsc(note).replace(/\n/g, '<br>'),
    'padding:10px 14px;border:1px solid #f0d49b;border-left:4px solid #d99a2b;border-radius:8px;font:14px/1.5 Arial,sans-serif;color:#7a4b00', 14) : '';
  const url = `${process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '') ?? ''}${GRADEH_STAFF_PATH}`;
  const mail = renderTemplate({ ...entry, fields: plain }, words, vals, url, box);
  return { subject: mail.subject, bodyHtml: mail.html };
}

/** The part opens that day, or ends for them in one of the saved numbers of days. */
const dueOn = (p: GradehMine, day: string, daysBefore: readonly number[]) =>
  (p.opensAt !== null && todayInKualaLumpur(new Date(p.opensAt)) === day)
  || daysBefore.some((n) => addDays(day, n) === todayInKualaLumpur(p.closesAt));

/** The days, from `today` to `to`, it goes on: the part's own opening and closing days, and those of the people waiting now
 * (someone whose appraisal counts as acknowledged by itself ends sooner than the part). */
export function gradehReminderDays(policy: Policy, people: readonly GradehMine[], daysBefore: readonly number[]): Set<string> {
  const parts = (['gradeh_kpi', 'gradeh_ack'] as const).map((cell) => policy.windows[cell]);
  const ends: { opensAt?: string | null; closesAt?: string | Date | null }[] = [...parts.map((w) => w ?? {}), ...people];
  return new Set(ends.flatMap(({ opensAt, closesAt }) => {
    if (!closesAt) return [];
    const close = todayInKualaLumpur(new Date(closesAt));
    return [...opensAt ? [todayInKualaLumpur(new Date(opensAt))] : [], ...daysBefore.map((n) => addDays(close, -n))];
  }));
}

/** Why each person on the cycle's Grade H list who is not in the database's own answer is not in it. */
async function notListed(tx: Tx, tenantId: string, cycleId: string, listed: ReadonlySet<string>, now: Date): Promise<LeftOut[]> {
  const today = todayInKualaLumpur(now);
  const rows = await tx.execute<{ user_id: string; gone: boolean; blocked: boolean; admin: boolean; released: boolean }>(sql`
    SELECT u.id AS user_id,
      coalesce(e.terminated_on <= ${today}::date OR LEAST(e.resignation_date, e.last_working_date) < ${today}::date, false) AS gone,
      u.archived_at IS NOT NULL OR app.login_blocked(u.id) AS blocked,
      EXISTS (SELECT 1 FROM public.role_assignment a WHERE a.tenant_id = p.tenant_id AND a.app_user_id = u.id
          AND a.role::text IN ('super_admin', 'hr_admin', 'bg_admin', 'bu_admin'))
        OR EXISTS (SELECT 1 FROM public.onehr_admin_role_holder w JOIN public.onehr_admin_role ar ON ar.tenant_id = w.tenant_id
          AND ar.id = w.role_id AND ar.retired_at IS NULL WHERE w.tenant_id = p.tenant_id AND w.app_user_id = u.id) AS admin,
      r.lm_submitted_at IS NULL AND r.staff_submitted_at IS NULL AND p.route = 'A'
        AND app.onehr_gradeh_released_super(p.cycle_id, p.employment_id) AS released
    FROM public.onehr_gradeh_person p
    JOIN public.employment e ON e.tenant_id = p.tenant_id AND e.id = p.employment_id AND e.voided_at IS NULL
    JOIN public.person n ON n.tenant_id = e.tenant_id AND n.id = e.person_id AND n.voided_at IS NULL
    JOIN public.app_user u ON u.tenant_id = n.tenant_id AND u.person_id = n.id
    LEFT JOIN public.onehr_gradeh_record r ON r.tenant_id = p.tenant_id AND r.cycle_id = p.cycle_id AND r.employment_id = p.employment_id
    WHERE p.tenant_id = ${tenantId} AND p.cycle_id = ${cycleId}::uuid ORDER BY u.id`);
  return [...rows].filter((r) => !listed.has(r.user_id)).map((r): LeftOut => ({
    userId: r.user_id,
    reason: r.gone ? 'left' : r.blocked ? 'sign_in_blocked' : r.admin ? 'admin_account' : r.released ? 'results_released' : 'nothing_to_do',
  }));
}

export type GradehReminderPick = EmailPick<GradehMine> & { cycle: { id: string; name: string } };

/**
 * The one pick, for the sweep, the calendar's count, the day and the re-check. Null when Grade H is not running; the
 * tenant-wide super admin's alone. Someone whose own day `today` is not appears in neither list. With `queuedFor`, the
 * question is whether a queued email still has its reason: that person only, and nothing about the day.
 */
export async function gradehReminderPick(tx: Tx, tenantId: string, today: string, now: Date, queuedFor?: string): Promise<GradehReminderPick | null> {
  const waiting = await gradehWaiting(tx, tenantId, now, queuedFor);
  if (!waiting) return null;
  await requireYearendSuper(tx, tenantId, 'who an email goes to');
  const { cycle } = waiting;
  const listed = new Set([...waiting.people, ...waiting.noEmail, ...waiting.leftOut].map((p) => p.userId));
  const leftOut = [...waiting.leftOut, ...(await notListed(tx, tenantId, cycle.id, listed, now)).filter((p) => !queuedFor || p.userId === queuedFor)];
  const unreachable = new Set(waiting.noEmail.map((p) => p.userId));
  if (queuedFor) return { cycle, recipients: waiting.people, held: null, leftOut: [...leftOut, ...[...unreachable].map((userId): LeftOut => ({ userId, reason: 'no_email' }))] };
  const { daysBefore } = await reminderTiming(tx, tenantId);
  const had = await remindedAlready(tx, tenantId, today, now);
  const stopped = await optedOutUsers(tx, tenantId, stoppedBy(KIND, 'atQueue'), now);
  const recipients: GradehMine[] = [];
  for (const p of [...waiting.people, ...waiting.noEmail]) {
    if (!dueOn(p, today, daysBefore)) continue;
    const sent = had.get(`${p.userId}:${cycle.id}`);
    if (sent) leftOut.push({ userId: p.userId, reason: sent === KIND ? 'already_sent' : 'other_email_today' });
    else if (stopped.has(p.userId)) leftOut.push({ userId: p.userId, reason: 'opted_out' });
    else if (unreachable.has(p.userId)) leftOut.push({ userId: p.userId, reason: 'no_email' });
    else recipients.push(p);
  }
  const held = !(await emailKindOn(tx, tenantId, KIND)) ? 'email_off' : await skipReason(tx, tenantId, 'gradeh', today) ? 'day_skipped' : null;
  return { cycle, recipients, held, leftOut };
}

export async function gradehReminderSweep(tx: Tx, tenantId: string, actorId: string, now: Date): Promise<{ queued: number }> {
  if (!(await emailKindOn(tx, tenantId, KIND))) return { queued: 0 };
  const today = todayInKualaLumpur(now);
  const { sendTime } = await reminderTiming(tx, tenantId);
  if (now.getTime() < Date.parse(`${today}T${sendTime}:00+08:00`) || !stillToGo(today, sendTime, now)) return { queued: 0 };
  const pick = await gradehReminderPick(tx, tenantId, today, now);
  if (!pick) return { queued: 0 };
  const { cycle } = pick;
  const out: EmailToQueue[] = [];
  for (const p of outcome(pick).to) {
    out.push({ userId: p.userId, kind: KIND, ...await render(tx, tenantId, cycle.name, p), detail: { cycleId: cycle.id, day: today } });
  }
  return { queued: out.length ? (await queueEmails(tx, tenantId, actorId, out, now)).queued : 0 };
}

export async function recheckGradehReminder(tx: Tx, tenantId: string, id: string, now: Date): Promise<boolean> {
  return recheckQueued(tx, tenantId, id, async (_kind, userId, detail) => {
    const pick = await gradehReminderPick(tx, tenantId, todayInKualaLumpur(now), now, userId);
    const mine = pick?.recipients[0];
    return pick && mine && pick.cycle.id === (detail as { cycleId: string }).cycleId ? render(tx, tenantId, pick.cycle.name, mine) : null;
  });
}
