// One day of the email calendar: what each email would go to, as counts from the readers the sweeps use. Never a name.
// The super admin's alone. Writes and sends nothing.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { isCanonicalEmailAddress } from '../../../lib/email-address';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { bgAdminCounts } from './bg-admin-progress-email';
import { emailCalendar, type CalendarEntry } from './email-calendar';
import { optedOutUsers, stoppedBy } from './email-optout';
import { gradehProgressPlan } from './gradeh-progress-people';
import { gradehReminderDue } from './gradeh-reminder-email';
import { leaderCounts, lpCycles } from './leader-progress-email';
import { reminderCounts } from './reminder-email';
import { requireYearendSuper } from './yearend-super-gate';

/** `people` = who would get it if it went now (for a day to come: with today's records). Null once it has gone. */
export type DayEmail = CalendarEntry & { people: number | null; optedOut: number; noEmail: number };

async function withoutEmail(tx: Tx, tenantId: string, userIds: readonly string[]): Promise<number> {
  if (!userIds.length) return 0;
  const rows = await tx.execute<{ id: string; email: string | null }>(sql`SELECT u.id, p.primary_email AS email
    FROM public.app_user u LEFT JOIN public.person p ON p.id = u.person_id AND p.tenant_id = u.tenant_id
    WHERE u.tenant_id = ${tenantId} AND u.id IN (${sql.join(userIds.map((id) => sql`${id}::uuid`), sql`, `)})`);
  return [...rows].filter((r) => !isCanonicalEmailAddress(r.email)).length;
}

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
      const row: DayEmail = { ...entry, people: null, optedOut: 0, noEmail: 0 };
      out.push(row);
      if (entry.state === 'went' || date < today || !cycle) continue;
      const at = date === today ? now : new Date(`${date}T${entry.time}:00+08:00`);
      const had = date === today ? date : null;
      if (entry.email === 'gradeh') {
        const due = await gradehReminderDue(tx, session.tenantId, date, at);
        const ids = due?.cycle.id === cycleId ? due.people.map((p) => p.userId) : [];
        const stopped = await optedOutUsers(tx, session.tenantId, stoppedBy('gradeh_reminder', 'atQueue'), at);
        const optedOut = ids.filter((id) => stopped.has(id)).length;
        Object.assign(row, { people: ids.length - optedOut, optedOut });
      } else if (entry.email === 'gh_lp_hod' || entry.email === 'gh_lp_buceo') {
        // A skipped day still says how many it would have gone to.
        const plan = await gradehProgressPlan(tx, session.tenantId, date, now);
        row.people = plan?.cycle.id === cycleId ? plan.leaders.filter((p) => `gh_lp_${p.kind}` === entry.email).length : 0;
      } else if (entry.email === 'reminder') {
        const c = await reminderCounts(tx, session.tenantId, cycleId, at, had);
        const noEmail = await withoutEmail(tx, session.tenantId, c.people);
        Object.assign(row, { people: c.people.length - noEmail, optedOut: c.optedOut, noEmail });
      } else if (entry.email === 'lp') Object.assign(row, await leaderCounts(tx, session.tenantId, cycle, at, had));
      else Object.assign(row, await bgAdminCounts(tx, session.tenantId, cycle, at, had));
    }
    return out;
  });
}
