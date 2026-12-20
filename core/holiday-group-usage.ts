/**
 * Board 2f9fa1de, stage 1 — the Holiday Group list's two counts, for every group of the tenant, in ONE statement
 * (docs/SCALE-AND-RELEASE-RULES.md rule 2: no per-group or per-row loop in a request; FUTURE-BUILD-CONTRACT
 * "Database read cost"). Measured by test/holiday-group-usage-read-budget-2f9fa1de.test.ts.
 *
 *  - holidays:  the holidays the group itself holds, counted once per holiday (a multi-state holiday is one set,
 *               holiday.holiday_set_id, migration 10230): the days ticked into it (holiday_group_holiday) and its own
 *               group-scoped extra days (holiday.holiday_group_id). The gazette a Standard or Extended group also
 *               follows is not counted here; the coverage line (core/holidays.ts holidayCalendarCoverage) speaks to it.
 *  - employees: the employments whose calendar on `onDate` (today in Kuala Lumpur, lib/hr-date) is the group, by the
 *               rule core/holiday-calendar-read.ts applies: the current, not superseded employment_holiday_calendar
 *               period that covers the date (valid_from <= date < valid_to, earliest first, as
 *               holidayCalendarPeriodsByEmploymentTx orders them) decides, counting it when its kind is 'group';
 *               an employment with no period covering the date keeps its undated legacy employment.holiday_group_id.
 *               Employments that ended before the date are not using it. Counted over the companies whose
 *               employments the reader reads as an administrator (app.employment_read_companies(), migration 7240:
 *               the company arm of the employment row rule itself, read once per statement as an InitPlan), with
 *               row security still applied on top. Narrowing first matters for cost: without it, the employment row rule ran once
 *               per employment of the whole tenant (2,977 rows for 61 visible on staging, 20 Dec 2026, about 190 ms)
 *               before discarding most of them; with it, the company index fetches only the administered companies'
 *               rows. A group-wide administrator's set is every company, so their count is unchanged; employments the reader
 *               sees only through a reporting line in another company are not counted on this administrator screen.
 *               Voided employments (ADR-0157: a reverted import or a rolled-back rehire) are skipped here as well, although
 *               the row rule already drops them: a plain IS NULL test is leakproof, so the planner applies it before the
 *               row rule and the rule runs only on live rows. Staging, 20 Dec 2026, warm: 1,000 of the administrator's
 *               company's 1,061 employments were voided, and the row rule on them was about 11 ms of 54 ms. The rest is
 *               the two per-statement access sets (employment_read_companies about 21 ms, the row rule's visible set
 *               about 19 ms), which every employment read pays and which belong to the access-primitive work.
 */
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext } from '../db/client';
import { todayInKualaLumpur } from '../lib/hr-date';

export type HolidayGroupUsage = { holidays: number; employees: number };

export async function holidayGroupUsage(
  ctx: SessionContext,
  onDate: string = todayInKualaLumpur(),
): Promise<Map<string, HolidayGroupUsage>> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(onDate)) throw new Error('Date must be YYYY-MM-DD');
  return withTenant(ctx, async (tx) => {
    const rows = await tx.execute<{ id: string; holidays: number; employees: number }>(sql`
      with current_calendar as (
        select case when c.id is null then e.holiday_group_id
                    when c.kind = 'group' then c.holiday_group_id end as group_id
        from employment e
        left join lateral (
          select c.id, c.kind, c.holiday_group_id from employment_holiday_calendar c
          where c.employment_id = e.id and c.superseded_at is null
            and c.valid_from <= ${onDate}::date and (c.valid_to is null or c.valid_to > ${onDate}::date)
          order by c.valid_from, c.id
          limit 1
        ) c on true
        where e.tenant_id = ${ctx.tenantId}::uuid
          and e.company_id = any((select app.employment_read_companies())::uuid[])
          and e.voided_at is null
          and (e.terminated_on is null or e.terminated_on >= ${onDate}::date)
      ),
      employees as (
        select group_id, count(*)::int as n from current_calendar where group_id is not null group by group_id
      ),
      held as (
        select h.holiday_group_id as group_id, coalesce(h.holiday_set_id, h.id) as holiday_key
        from holiday h
        where h.tenant_id = ${ctx.tenantId}::uuid and h.holiday_group_id is not null
        union
        select j.holiday_group_id, coalesce(h.holiday_set_id, h.id)
        from holiday_group_holiday j
        join holiday h on h.id = j.holiday_id
        where h.tenant_id = ${ctx.tenantId}::uuid
      ),
      holidays as (select group_id, count(*)::int as n from held group by group_id)
      select g.id, coalesce(hs.n, 0)::int as holidays, coalesce(es.n, 0)::int as employees
      from holiday_group g
      left join holidays hs on hs.group_id = g.id
      left join employees es on es.group_id = g.id
      where g.tenant_id = ${ctx.tenantId}::uuid`);
    return new Map(rows.map((r) => [r.id, { holidays: Number(r.holidays), employees: Number(r.employees) }] as const));
  });
}
