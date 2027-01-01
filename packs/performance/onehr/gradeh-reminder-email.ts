/**
 * The 'gradeh_reminder' email: a Grade H staff member's own reminder, with a link and nothing about their result. The
 * day's sweep and the re-check before sending. It goes on the day the part opens and on the saved numbers of days before
 * it ends for that person, at Everyone's reminder's time. Someone reminded that day by either email gets no other: their
 * Grade H item is inside Everyone's reminder. Opt-outs are applied by the queue.
 */
import type { Tx } from '../../../db/client';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { addDays, stillToGo } from './email-days';
import { emEsc, para, renderTemplate, tplFill } from './email-layout';
import { skipReason } from './email-skip';
import { reminderTiming } from './email-timing';
import { catalogueEntry, emailKindOn, emailSettings, queueEmails, recheckQueued, type EmailToQueue } from './email-service';
import { gradehWaiting, type GradehMine } from './gradeh-reminder-people';
import type { Policy } from './model';
import { remindedAlready } from './reminder-email';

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

/** Who it goes to on `today` as things stand at `now`: the one pick, for the sweep and the calendar's count. One reminded
 * that day by either email is not in it. Opt-outs are the queue's. Null when Grade H is not running. */
export async function gradehReminderDue(tx: Tx, tenantId: string, today: string, now: Date) {
  const waiting = await gradehWaiting(tx, tenantId, now);
  if (!waiting) return null;
  const { daysBefore } = await reminderTiming(tx, tenantId);
  const had = await remindedAlready(tx, tenantId, today, now);
  return { cycle: waiting.cycle, people: waiting.people.filter((p) => !had.has(`${p.userId}:${waiting.cycle.id}`) && dueOn(p, today, daysBefore)) };
}

export async function gradehReminderSweep(tx: Tx, tenantId: string, actorId: string, now: Date): Promise<{ queued: number }> {
  if (!(await emailKindOn(tx, tenantId, KIND))) return { queued: 0 };
  const today = todayInKualaLumpur(now);
  const { sendTime } = await reminderTiming(tx, tenantId);
  if (now.getTime() < Date.parse(`${today}T${sendTime}:00+08:00`) || !stillToGo(today, sendTime, now)) return { queued: 0 };
  if (await skipReason(tx, tenantId, 'gradeh', today)) return { queued: 0 };
  const due = await gradehReminderDue(tx, tenantId, today, now);
  if (!due) return { queued: 0 };
  const { cycle, people } = due;
  const out: EmailToQueue[] = [];
  for (const p of people) {
    out.push({ userId: p.userId, kind: KIND, ...await render(tx, tenantId, cycle.name, p), detail: { cycleId: cycle.id, day: today } });
  }
  return { queued: out.length ? (await queueEmails(tx, tenantId, actorId, out, now)).queued : 0 };
}

export async function recheckGradehReminder(tx: Tx, tenantId: string, id: string, now: Date): Promise<boolean> {
  return recheckQueued(tx, tenantId, id, async (_kind, userId, detail) => {
    const waiting = await gradehWaiting(tx, tenantId, now, userId);
    const mine = waiting?.people[0];
    return waiting && mine && waiting.cycle.id === (detail as { cycleId: string }).cycleId ? render(tx, tenantId, waiting.cycle.name, mine) : null;
  });
}
