// The email calendar on a cycle's page: the super admin's alone. Counts only, never a name. Writes and sends nothing.
import { sql } from 'drizzle-orm';
import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { DATED_EMAIL_KINDS, DATED_EMAILS, addDays, emailsOn, sendTimeOf, stillToGo, type DatedEmail, type ReminderTiming } from './email-days';
import { EMAIL_TIMING } from './email-rules';
import { catalogueEntry, emailSettings } from './email-service';
import { beforeSendTime, emailSkips, HELD_WITH_GRADEH } from './email-skip';
import { gradehFallbacks } from './gradeh-lead-lines';
import { gradehProgressCandidates, notedOn, readyNoted } from './gradeh-progress-people';
import { gradehReminderDays } from './gradeh-reminder-email';
import { gradehRunning, gradehWaiting } from './gradeh-reminder-people';
import { datedSchedule } from './email-timing';
import { loadCycle } from './review-access';
import { requireYearendSuper } from './yearend-super-gate';

/** `went` = it is in the queue for that day (`n` emails). `off` = its switch is off: the days it would go. `skipped` = taken
 * off that day. `open` = that day's send time is still ahead, so it can be skipped or put back. */
export type CalendarEntry = {
  email: DatedEmail; state: 'to_go' | 'off' | 'went' | 'skipped'; time: string; n: number | null; open: boolean;
  /** `held`: skipped with the Grade H reminder, so it is put back there. */
  skip?: { id: string; reason: string; held?: boolean };
};
export type EmailCalendar = { today: string; from: string; to: string; days: Record<string, CalendarEntry[]>; timing: ReminderTiming & { bgaSendTime: string };
  events: EventEmail[] };
/** An email an event sends, not a day. */
export type EventEmail = { kind: string; title: string; when: string; on: boolean };

const MONTHS_AHEAD = 12;
const monthStart = (day: string, add: number) => {
  const d = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + add);
  return d.toISOString().slice(0, 10);
};

/** Last month to a year on. `now` is for trials. */
export async function emailCalendar(session: SessionContext, cycleId: string, now = new Date()): Promise<EmailCalendar> {
  return withPerformanceTenant(session, async (tx) => {
    await requireYearendSuper(tx, session.tenantId, 'the email calendar');
    const cycle = await loadCycle(tx, cycleId);
    const today = todayInKualaLumpur(now);
    const from = monthStart(today, -1), to = addDays(monthStart(today, MONTHS_AHEAD), -1);
    const settings = await emailSettings(tx, session.tenantId);
    const on = new Set(settings.filter((s) => s.on).map((s) => s.kind));
    const schedule = await datedSchedule(tx, session.tenantId);
    const days: EmailCalendar['days'] = {};

    const kinds = DATED_EMAILS.flatMap((e) => DATED_EMAIL_KINDS[e]);
    const res: unknown = await tx.execute(sql`
      SELECT kind, to_char(created_at AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') AS day,
        to_char(min(created_at) AT TIME ZONE 'Asia/Kuala_Lumpur', 'HH24:MI') AS time, count(*)::int AS n
      FROM public.onehr_email_queue
      WHERE tenant_id = ${session.tenantId} AND status <> 'cancelled'
        AND kind IN (${sql.join(kinds.map((k) => sql`${k}`), sql`, `)})
        AND created_at >= ${`${from}T00:00:00+08:00`}::timestamptz
      GROUP BY 1, 2`);
    for (const r of res as { kind: string; day: string; time: string; n: number }[]) {
      const email = DATED_EMAILS.find((e) => DATED_EMAIL_KINDS[e].includes(r.kind))!;
      const list = (days[r.day] ??= []);
      const had = list.find((x) => x.email === email);
      if (had) had.n = (had.n ?? 0) + r.n;
      else list.push({ email, state: 'went', time: r.time, n: r.n, open: false });
    }

    // Only a running cycle sends anything.
    if (['open', 'calibration'].includes(cycle.native.status)) {
      const add = (day: string, email: DatedEmail, n: number | null) => {
        const time = sendTimeOf(schedule, email);
        if (day < today || day > to || !stillToGo(day, time, now) || days[day]?.some((x) => x.email === email)) return;
        const state = DATED_EMAIL_KINDS[email].some((k) => on.has(k)) ? 'to_go' : 'off';
        (days[day] ??= []).push({ email, state, time, n, open: beforeSendTime(day, time, now) });
      };
      const lead = await gradehFallbacks(tx, session.tenantId, cycleId);
      for (let day = today; day <= to; day = addDays(day, 1)) {
        for (const { email } of emailsOn(cycle.policy, schedule, day, lead)) add(day, email, null);
      }
      const running = await gradehRunning(tx, session.tenantId);
      if (running?.cycle.id === cycleId) {
        const waiting = await gradehWaiting(tx, session.tenantId, now);
        for (const day of gradehReminderDays(running.policy, waiting?.people ?? [], schedule.reminder.daysBefore)) add(day, 'gradeh', null);
        const found = await gradehProgressCandidates(tx, session.tenantId, now);
        const noted = await notedOn(tx, session.tenantId, today);
        const counts = new Map<string, number>();
        for (const c of found?.candidates ?? []) {
          for (const day of c.days) {
            if (day === today && readyNoted(noted, c)) continue;
            const key = `${day} gh_lp_${c.kind}`;
            counts.set(key, (counts.get(key) ?? 0) + 1);
          }
        }
        for (const [key, n] of counts) {
          const [day, email] = key.split(' ') as [string, DatedEmail];
          add(day, email, n);
        }
      }
    }
    // A skipped day is shown as skipped, past ones too. One that had already gone keeps what went.
    const skips = await emailSkips(tx, session.tenantId, from, to);
    for (const s of skips) {
      const list = (days[s.day] ??= []);
      const had = list.find((x) => x.email === s.email);
      if (had?.state === 'went') continue;
      const time = sendTimeOf(schedule, s.email);
      const entry: CalendarEntry = { email: s.email, state: 'skipped', time, n: null, open: beforeSendTime(s.day, time, now),
        skip: { id: s.id, reason: s.reason } };
      if (had) Object.assign(had, entry);
      else list.push(entry);
    }
    for (const s of skips.filter((x) => x.email === 'gradeh')) {
      for (const had of days[s.day] ?? []) {
        if (!HELD_WITH_GRADEH.includes(had.email) || had.state === 'went' || had.state === 'skipped') continue;
        Object.assign(had, { state: 'skipped', open: false, skip: { id: s.id, reason: s.reason, held: true } });
      }
    }
    for (const list of Object.values(days)) list.sort((a, b) => DATED_EMAILS.indexOf(a.email) - DATED_EMAILS.indexOf(b.email));
    const events = settings.filter((s) => !kinds.includes(s.kind))
      .map((s) => ({ kind: s.kind, title: catalogueEntry(s.kind).title, when: EMAIL_TIMING[s.kind]!.when, on: s.on }));
    return { today, from, to, days, timing: { ...schedule.reminder, bgaSendTime: schedule.bga.sendTime }, events };
  });
}
