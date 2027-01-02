// Who one email of one day goes to, and who is left out with the reason, from the same picks the sweeps use.
// The super admin's alone. Names, Employee ID and unit only: no address, band, rating or score. Writes and sends nothing.
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SessionContext, Tx } from '../../../db/client';
import { withPerformanceTenant } from '../../../core/module-gate';
import { todayInKualaLumpur } from '../../../lib/hr-date';
import { uuidArrayParam } from '../../../db/sql-arrays';
import { bgAdminPick } from './bg-admin-progress-email';
import type { LeaderRole } from './email-audience';
import { emailCalendar } from './email-calendar';
import { pickMoment } from './email-day';
import { DATED_EMAILS, DATED_EMAIL_KINDS, type DatedEmail } from './email-days';
import type { EmailPick, LeftOutReason } from './email-pick';
import { gradehProgressPick } from './gradeh-progress-pick';
import { gradehReminderPick } from './gradeh-reminder-email';
import { leaderProgressPick, lpCycles, unnamedLeaders } from './leader-progress-email';
import { everyoneReminderPick } from './reminder-pick';
import { requireYearendSuper } from './yearend-super-gate';

/** What one person's email is about, where the pick says. */
export type About =
  | { tasks: number } | { step: 'kpi' | 'ack' } | { units: string[] } | { role: LeaderRole } | { group: string };
export type ListedPerson = { key: string; name: string; eid: string; unit: string };
export type DayList =
  | {
    kind: 'now'; held: EmailPick<{ userId: string }>['held']; gets: (ListedPerson & { about: About | null })[];
    left: (ListedPerson & { reason: LeftOutReason })[]; unnamed: number;
  }
  | { kind: 'sent'; rows: (ListedPerson & { status: 'sent' | 'waiting' | 'failed' })[] }
  | { kind: 'none' };

type Picked = EmailPick<{ userId: string; about: About | null }> & { unnamed?: number };

const input = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), email: z.enum(DATED_EMAILS) });

export async function emailDayList(
  session: SessionContext, cycleId: string, day: string, email: DatedEmail, now = new Date(),
): Promise<DayList> {
  const asked = input.parse({ day, email });
  // The calendar reader refuses anyone else, and so does the read below it.
  const entry = (await emailCalendar(session, cycleId, now)).days[asked.day]?.find((e) => e.email === asked.email);
  const today = todayInKualaLumpur(now);
  if (!entry || (entry.state !== 'went' && asked.day < today)) return { kind: 'none' };
  return withPerformanceTenant(session, async (tx) => {
    await requireYearendSuper(tx, session.tenantId, 'the people on an email');
    if (entry.state === 'went') return { kind: 'sent', rows: await queued(tx, session.tenantId, asked.email, asked.day, today) };
    const picked = await pickOf(tx, session.tenantId, cycleId, asked.email, asked.day, entry.time, today, now);
    if (!picked) return { kind: 'now', held: null, gets: [], left: [], unnamed: 0 };
    const who = await people(tx, session.tenantId, [...picked.recipients, ...picked.leftOut].map((p) => p.userId), today);
    return {
      kind: 'now', held: picked.held, unnamed: picked.unnamed ?? 0,
      // One person can get one email per business group, so the row's place is part of its key.
      gets: sorted(picked.recipients.map((r, i) => ({ ...who(r.userId), key: `${r.userId}.${i}`, about: r.about }))),
      left: sorted(picked.leftOut.map((p, i) => ({ ...who(p.userId), key: `${p.userId}.${i}`, reason: p.reason }))),
    };
  });
}

const sorted = <T extends ListedPerson>(rows: T[]) => rows.sort((a, b) => a.name.localeCompare(b.name) || a.eid.localeCompare(b.eid));

async function pickOf(
  tx: Tx, tenantId: string, cycleId: string, email: DatedEmail, date: string, time: string, today: string, now: Date,
): Promise<Picked | null> {
  const cycle = (await lpCycles(tx)).find((c) => c.id === cycleId);
  if (!cycle) return null;
  const { at, had } = pickMoment(date, time, today, now);
  const as = <R extends { userId: string }>(pick: EmailPick<R>, about: (r: R) => About | null, unnamed = 0): Picked => ({
    held: pick.held, leftOut: pick.leftOut, unnamed,
    recipients: pick.recipients.map((r) => ({ userId: r.userId, about: about(r) })),
  });
  if (email === 'gradeh') {
    const pick = await gradehReminderPick(tx, tenantId, date, at);
    return pick?.cycle.id === cycleId ? as(pick, (r) => ({ step: r.step })) : null;
  }
  if (email === 'gh_lp_hod' || email === 'gh_lp_buceo') {
    const pick = await gradehProgressPick(tx, tenantId, date, now);
    if (pick?.cycle.id !== cycleId) return null;
    return as(pick.roles[email === 'gh_lp_hod' ? 'hod' : 'buceo'], ({ progress }) => ({
      units: progress.kind === 'hod' ? progress.units : progress.units.map((u) => u.name),
    }));
  }
  if (email === 'reminder') {
    const pick = await everyoneReminderPick(tx, tenantId, cycleId, had, at);
    return pick ? as(pick, (r) => ({ tasks: r.tasks.length })) : null;
  }
  if (email === 'lp') {
    const pick = await leaderProgressPick(tx, tenantId, cycle, had, at);
    return as(pick, (r) => ({ role: r.leader.role }), unnamedLeaders(pick));
  }
  const pick = await bgAdminPick(tx, tenantId, cycle, had, at);
  return as(pick, (r) => {
    const group = pick.companies.get(r.groupId)?.name;
    return group ? { group } : null;
  });
}

/** The rows queued that day, as the calendar counts them. Who was left out is not kept. */
async function queued(tx: Tx, tenantId: string, email: DatedEmail, day: string, today: string) {
  const rows = [...await tx.execute<{ id: string; user_id: string; status: string }>(sql`
    SELECT id, recipient_user_id AS user_id, status FROM public.onehr_email_queue
    WHERE tenant_id = ${tenantId} AND status <> 'cancelled'
      AND kind IN (${sql.join(DATED_EMAIL_KINDS[email].map((k) => sql`${k}`), sql`, `)})
      AND to_char(created_at AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') = ${day}`)];
  const who = await people(tx, tenantId, rows.map((r) => r.user_id), today);
  return sorted(rows.map((r) => ({
    ...who(r.user_id), key: r.id,
    status: r.status === 'sent' ? 'sent' as const : r.status === 'failed' ? 'failed' as const : 'waiting' as const,
  })));
}

async function people(tx: Tx, tenantId: string, userIds: readonly string[], today: string) {
  const ids = [...new Set(userIds)];
  const found = ids.length ? [...await tx.execute<{ id: string; name: string; eid: string; unit: string }>(sql`
    SELECT u.id, coalesce(p.full_name, n.full_name, '') AS name, coalesce(e.employee_code, '') AS eid,
      coalesce(a.department, c.legal_name, '') AS unit
    FROM public.app_user u
    LEFT JOIN public.person p ON p.id = u.person_id AND p.tenant_id = u.tenant_id
    LEFT JOIN app.actor_display_names(${uuidArrayParam(ids)}) n ON n.id = u.id
    LEFT JOIN LATERAL (SELECT * FROM app.onehr_employment m WHERE m.person_id = u.person_id AND m.tenant_id = u.tenant_id
      ORDER BY (m.terminated_on IS NULL) DESC, m.hired_on DESC NULLS LAST, m.id LIMIT 1) e ON true
    LEFT JOIN public.company c ON c.id = e.company_id AND c.tenant_id = u.tenant_id
    LEFT JOIN LATERAL (SELECT d.name AS department FROM app.onehr_assignment x
      LEFT JOIN public.department d ON d.id = x.department_id
      WHERE x.employment_id = e.id AND x.tenant_id = u.tenant_id AND x.superseded_at IS NULL
        AND x.valid_from <= ${today}::date AND (x.valid_to IS NULL OR x.valid_to > ${today}::date)
      ORDER BY x.valid_from DESC, x.id LIMIT 1) a ON true
    WHERE u.tenant_id = ${tenantId} AND u.id = ANY(${uuidArrayParam(ids)})`)] : [];
  const byId = new Map(found.map((f) => [f.id, f]));
  return (id: string) => {
    const f = byId.get(id);
    return { name: f?.name ?? '', eid: f?.eid ?? '', unit: f?.unit ?? '' };
  };
}
