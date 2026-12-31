/**
 * The 'reminder' email: the day's sweep and the re-check before sending. Who has what waiting is the reminder
 * reader's answer at the time, so the words and counts are current and someone with nothing left gets nothing.
 * Opt-outs: no store exists yet, so none is applied.
 */
import { sql } from 'drizzle-orm';
import type { Tx } from '../../../db/client';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import messages from '../../../messages/en.json';
import { emailsOn, stillToGo } from './email-days';
import { emEsc, para, renderTemplate } from './email-layout';
import { progressSchedule } from './email-schedule';
import { catalogueEntry, emailKindOn, emailSettings, queueEmails, recheckQueued, type EmailToQueue } from './email-service';
import { assessmentReminderWaitingTx } from './reminder-service';

const KIND = 'reminder';
const COOLDOWN_MS = 20 * 3_600_000;
const LABELS = messages.workflowEmail.assessmentReminder.tasks;
const SECTIONS = ['sec_f360', 'sec_team', 'sec_own', 'sec_lead'] as const;
const sectionOf = (key: string): (typeof SECTIONS)[number] =>
  key === 'feedback' ? 'sec_f360' : key.startsWith('team_') ? 'sec_team' : key.startsWith('own_') ? 'sec_own' : 'sec_lead';

type Waiting = NonNullable<Awaited<ReturnType<typeof assessmentReminderWaitingTx>>>;
type Task = Waiting['recipients'][number]['tasks'][number];
type Name = { full_name: string; first_name: string | null; preferred_name: string | null };

const emDay = (day: string) => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  .format(new Date(`${day}T00:00:00Z`)).replace(',', '');
/** Days left counting today: 0 on the closing day or past it. */
function daysLeft(day: string, today: string): number {
  const n = Math.round((Date.parse(day) - Date.parse(today)) / 86_400_000);
  return n > 0 ? n + 1 : 0;
}
const closingDay = (t: Task) => (t.closesAt ? todayInKualaLumpur(new Date(t.closesAt)) : null);

async function render(tx: Tx, tenantId: string, userId: string, cycle: string, tasks: readonly Task[], now: Date) {
  const [person] = await tx.execute<Name>(sql`SELECT p.full_name, p.first_name, p.preferred_name
    FROM public.app_user u JOIN public.person p ON p.id = u.person_id WHERE u.tenant_id = ${tenantId} AND u.id = ${userId}`);
  if (!person) return null;
  const words = (await emailSettings(tx, tenantId)).find((s) => s.kind === KIND)?.words ?? {};
  const entry = catalogueEntry(KIND);
  const today = todayInKualaLumpur(now);
  const first = tasks.map(closingDay).filter((d): d is string => d !== null).sort()[0];
  const left = first ? daysLeft(first, today) : null;
  const n = tasks.length;
  const name = person.first_name ?? person.full_name;
  const vals = {
    display_name: person.preferred_name ?? name, first_name: name, full_name: person.full_name, count: String(n),
    things: n === 1 ? 'thing is' : 'things are', cycle, closes: first ? emDay(first) : '',
    days_left: left === null ? 'Reminder' : left > 0 ? `${left} days left` : 'Last day', tasks: n === 1 ? '1 thing' : `${n} things`,
  };
  const items = SECTIONS.map((section) => {
    const mine = tasks.filter((t) => sectionOf(t.key) === section);
    if (!mine.length) return '';
    const heading = words[section] || entry.fields.find((f) => f.key === section)?.value || '';
    return para(`<b>${emEsc(heading)}</b>`, undefined, 4) + mine.map((t) => {
      const day = closingDay(t);
      const k = day ? daysLeft(day, today) : 0;
      const when = day ? ` · ${k > 0 ? `${k} days left` : 'Last day'} · ${emDay(day)}` : '';
      return para(emEsc(`${LABELS[t.key]}${t.count > 1 ? ` (${t.count})` : ''}${when}`));
    }).join('');
  }).join('');
  const url = `${process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, '') ?? ''}/performance`;
  const mail = renderTemplate(entry, words, vals, url, items);
  return { subject: mail.subject, bodyHtml: mail.html };
}

export async function reminderMailSweep(tx: Tx, tenantId: string, actorId: string, now: Date): Promise<{ queued: number }> {
  const none = { queued: 0 };
  if (!(await emailKindOn(tx, tenantId, KIND))) return none;
  const today = todayInKualaLumpur(now);
  const schedule = await progressSchedule(tx, tenantId);
  const cycles = await tx.execute<{ id: string }>(sql`SELECT c.id FROM public.review_cycle c
    JOIN public.performance_onehr_cycle o ON o.cycle_id = c.id WHERE c.status IN ('open', 'calibration') ORDER BY c.id`);
  // Once a day, whatever became of the day's row; and never on top of one waiting or sent within the cooldown.
  const had = new Set([...await tx.execute<{ key: string }>(sql`SELECT recipient_user_id || ':' || coalesce(detail->>'cycleId', '') AS key
    FROM public.onehr_email_queue WHERE tenant_id = ${tenantId} AND kind = ${KIND} AND (detail->>'day' = ${today}
      OR status IN ('queued', 'sending') OR (status = 'sent' AND created_at > ${new Date(now.getTime() - COOLDOWN_MS).toISOString()}::timestamptz))`)]
    .map((r) => r.key));
  const out: EmailToQueue[] = [];
  for (const cycle of cycles) {
    const waiting = await assessmentReminderWaitingTx(tx, tenantId, cycle.id, now);
    if (!waiting) continue;
    const goes = emailsOn(waiting.graph.cycle.policy as Parameters<typeof emailsOn>[0], schedule, today).find((e) => e.email === 'reminder');
    if (!goes || now.getTime() < Date.parse(`${today}T${goes.time}:00+08:00`) || !stillToGo(today, goes.time, now)) continue;
    for (const r of waiting.recipients) {
      if (!r.tasks.length || had.has(`${r.userId}:${cycle.id}`)) continue;
      const mail = await render(tx, tenantId, r.userId, waiting.graph.cycle.name, r.tasks, now);
      if (mail) out.push({ userId: r.userId, kind: KIND, ...mail, detail: { cycleId: cycle.id, day: today } });
    }
  }
  if (out.length) await queueEmails(tx, tenantId, actorId, out, now);
  return { queued: out.length };
}

export async function recheckReminderMail(tx: Tx, tenantId: string, id: string, now: Date): Promise<boolean> {
  return recheckQueued(tx, tenantId, id, async (_kind, userId, detail) => {
    const { cycleId } = detail as { cycleId: string };
    const waiting = await assessmentReminderWaitingTx(tx, tenantId, cycleId, now);
    const mine = waiting?.recipients.find((r) => r.userId === userId);
    return waiting && mine?.tasks.length ? render(tx, tenantId, userId, waiting.graph.cycle.name, mine.tasks, now) : null;
  });
}
