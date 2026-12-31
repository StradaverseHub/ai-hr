// The email calendar on a cycle's page: the super admin's alone. Counts only, never a name. Writes and sends nothing.
import { sql } from 'drizzle-orm';
import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { DATED_EMAIL_KINDS, DATED_EMAILS, addDays, emailsOn, stillToGo, type DatedEmail } from './email-days';
import { progressSchedule } from './email-schedule';
import { emailSettings } from './email-service';
import { loadCycle } from './review-access';
import { requireYearendSuper } from './yearend-super-gate';

/** `went` = it is in the queue for that day (`n` emails). `off` = its switch is off: the days it would go. */
export type CalendarEntry = { email: DatedEmail; state: 'to_go' | 'off' | 'went'; time: string; n: number | null };
export type EmailCalendar = { today: string; from: string; to: string; days: Record<string, CalendarEntry[]> };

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
    const on = new Set((await emailSettings(tx, session.tenantId)).filter((s) => s.on).map((s) => s.kind));
    const schedule = await progressSchedule(tx, session.tenantId);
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
      else list.push({ email, state: 'went', time: r.time, n: r.n });
    }

    // Only a running cycle sends anything.
    if (['open', 'calibration'].includes(cycle.native.status)) {
      for (let day = today; day <= to; day = addDays(day, 1)) {
        for (const { email, time } of emailsOn(cycle.policy, schedule, day)) {
          if (!stillToGo(day, time, now) || days[day]?.some((x) => x.email === email)) continue;
          const state = DATED_EMAIL_KINDS[email].some((k) => on.has(k)) ? 'to_go' : 'off';
          (days[day] ??= []).push({ email, state, time, n: null });
        }
      }
    }
    for (const list of Object.values(days)) list.sort((a, b) => DATED_EMAILS.indexOf(a.email) - DATED_EMAILS.indexOf(b.email));
    return { today, from, to, days };
  });
}
