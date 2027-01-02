// One day of the email calendar: what each email would go to, as counts from the readers the sweeps use. Never a name
// here: the names of one email are email-day-list.ts.
// The super admin's alone. Writes and sends nothing.
import { z } from 'zod';
import type { SessionContext } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { bgAdminCounts } from './bg-admin-progress-email';
import { emailCalendar, type CalendarEntry } from './email-calendar';
import type { LeftOutReason } from './email-pick';
import { gradehProgressPick } from './gradeh-progress-pick';
import { gradehReminderPick } from './gradeh-reminder-email';
import { leaderCounts, lpCycles } from './leader-progress-email';
import { reminderCounts } from './reminder-pick';
import { requireYearendSuper } from './yearend-super-gate';

/** `people` = who would get it if it went now (for a day to come: with today's records). Null once it has gone. */
export type DayEmail = CalendarEntry & { people: number | null; left: number; optedOut: number; noEmail: number };

/** The moment a day is worked out at, and the day whose already queued emails count. */
export const pickMoment = (date: string, time: string, today: string, now: Date) => ({
  at: date === today ? now : new Date(`${date}T${time}:00+08:00`), had: date === today ? date : null,
});

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export async function emailDay(session: SessionContext, cycleId: string, raw: string, now = new Date()): Promise<DayEmail[]> {
  const date = day.parse(raw);
  const entries = (await emailCalendar(session, cycleId, now)).days[date] ?? [];
  return withPerformanceTenant(session, async (tx) => {
    await requireYearendSuper(tx, session.tenantId, 'the email calendar');
    const today = todayInKualaLumpur(now);
    const cycle = (await lpCycles(tx)).find((c) => c.id === cycleId);
    const out: DayEmail[] = [];
    for (const entry of entries) {
      const row: DayEmail = { ...entry, people: null, left: 0, optedOut: 0, noEmail: 0 };
      out.push(row);
      if (entry.state === 'went' || date < today || !cycle) continue;
      const { at, had } = pickMoment(date, entry.time, today, now);
      if (entry.email === 'gradeh') {
        const pick = await gradehReminderPick(tx, session.tenantId, date, at);
        const mine = pick?.cycle.id === cycleId ? pick : null;
        // A day held back still says how many it would have gone to.
        const out = (reason: LeftOutReason) => mine?.leftOut.filter((p) => p.reason === reason).length ?? 0;
        Object.assign(row, {
          people: mine?.recipients.length ?? 0, left: mine?.leftOut.length ?? 0, optedOut: out('opted_out'), noEmail: out('no_email'),
        });
      } else if (entry.email === 'gh_lp_hod' || entry.email === 'gh_lp_buceo') {
        // A skipped day still says how many it would have gone to.
        const pick = await gradehProgressPick(tx, session.tenantId, date, now);
        const mine = pick?.cycle.id === cycleId ? pick.roles[entry.email === 'gh_lp_hod' ? 'hod' : 'buceo'] : null;
        const out = (reason: LeftOutReason) => mine?.leftOut.filter((p) => p.reason === reason).length ?? 0;
        Object.assign(row, {
          people: mine?.recipients.length ?? 0, left: mine?.leftOut.length ?? 0, optedOut: out('opted_out'), noEmail: out('no_email'),
        });
      } else if (entry.email === 'reminder') {
        const c = await reminderCounts(tx, session.tenantId, cycleId, at, had);
        Object.assign(row, { people: c.people.length, left: c.left, optedOut: c.optedOut, noEmail: c.noEmail });
      } else if (entry.email === 'lp') Object.assign(row, await leaderCounts(tx, session.tenantId, cycle, at, had));
      else Object.assign(row, await bgAdminCounts(tx, session.tenantId, cycle, at, had));
    }
    return out;
  });
}
