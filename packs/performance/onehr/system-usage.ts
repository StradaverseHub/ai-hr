import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../../../db/client';
import { REMARK_MIN_COLLEAGUES } from './access-rules';

/** A breakdown row about fewer people than this shows no counts: it could point at one of them. */
export const USAGE_MIN_PEOPLE = REMARK_MIN_COLLEAGUES;

export type UsageDay = { day: string; people: number | null; logins: number | null };
export type SystemUsage = {
  people: number; activeEver: number; active7: number; active30: number;
  loginsToday: number | null; feedbackSubmitted: number; days: UsageDay[];
};

/** Who has signed in, as counts only, for the super administrator; null for anyone else. Days are Malaysian and are read
 *  from the stored sign-in events of people with an employment whose login still works. */
export function systemUsage(ctx: SessionContext): Promise<SystemUsage | null> {
  return withTenant(ctx, async (tx) => {
    const [allowed] = await tx.execute<{ ok: boolean }>(sql`select coalesce(app.onehr_super_panel_all(), false) as ok`);
    if (!allowed?.ok) return null;
    const people = sql`select u.id from app_user u
      where u.tenant_id = app.current_tenant_id() and u.archived_at is null and not app.login_blocked(u.id)
        and exists (select 1 from employment e where e.tenant_id = u.tenant_id and e.person_id = u.person_id)`;
    const logins = sql`select d.actor_id as user_id, d.occurred_at as at,
        (d.occurred_at at time zone 'Asia/Kuala_Lumpur')::date as day,
        (now() at time zone 'Asia/Kuala_Lumpur')::date as today
      from domain_event d
      where d.tenant_id = app.current_tenant_id() and d.aggregate_type = 'app-user' and d.event_type = 'app-user.logged-in'
        and d.actor_id in (${people})`;
    const [totals] = await tx.execute<{ people: number; ever: number; week: number; month: number; todayPeople: number; todayLogins: number; feedback: number }>(sql`
      with l as (${logins})
      select (select count(*) from (${people}) p)::int as people,
        count(distinct user_id)::int as ever,
        (count(distinct user_id) filter (where at >= now() - interval '7 days'))::int as week,
        (count(distinct user_id) filter (where at >= now() - interval '30 days'))::int as month,
        (count(distinct user_id) filter (where day = today))::int as "todayPeople",
        (count(*) filter (where day = today))::int as "todayLogins",
        (select count(*) from performance_onehr_panel s
          where s.tenant_id = app.current_tenant_id() and s.submitted_at is not null and s.archived_at is null)::int as feedback
      from l`);
    const rows = await tx.execute<{ day: string; people: number; logins: number }>(sql`
      with l as (${logins})
      select day::text as day, count(distinct user_id)::int as people, count(*)::int as logins
      from l where day > today - 14 group by l.day order by l.day desc`);
    const small = (n: number) => n > 0 && n < USAGE_MIN_PEOPLE;
    return {
      people: totals!.people, activeEver: totals!.ever, active7: totals!.week, active30: totals!.month,
      loginsToday: small(totals!.todayPeople) ? null : totals!.todayLogins,
      feedbackSubmitted: totals!.feedback,
      days: Array.from(rows, (r) => small(r.people) ? { day: r.day, people: null, logins: null } : r),
    };
  });
}
