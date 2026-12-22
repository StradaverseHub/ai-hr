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

/** The employments counted on `onDate` and the group of each (see the header): shared by both reads below. */
const currentCalendar = (ctx: SessionContext, onDate: string) => sql`
      current_calendar as (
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
      )`;

export async function holidayGroupUsage(
  ctx: SessionContext,
  onDate: string = todayInKualaLumpur(),
): Promise<Map<string, HolidayGroupUsage>> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(onDate)) throw new Error('Date must be YYYY-MM-DD');
  return withTenant(ctx, async (tx) => {
    const rows = await tx.execute<{ id: string; holidays: number; employees: number }>(sql`
      with ${currentCalendar(ctx, onDate)},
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

/**
 * Board 66b9acc6, stage 2 (owner decision D1) — the years the groups have NOT set up yet, for the Holiday Groups list.
 * A Holiday Group year is set up once the group ticks something in it; until then its employees follow the group's
 * older automatic holidays (core/holidays.ts). For every year from this year on whose public holidays are loaded
 * (a public gazette row exists), the groups with no tick in it and the employees whose calendar today is one of those
 * groups (counted as holidayGroupUsage counts them). ONE statement for every group and year: no per-group loop.
 */
export type HolidayGroupYearNotSetUp = { year: number; groupIds: string[]; employees: number };

export async function holidayGroupYearsNotSetUp(
  ctx: SessionContext,
  onDate: string = todayInKualaLumpur(),
): Promise<HolidayGroupYearNotSetUp[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(onDate)) throw new Error('Date must be YYYY-MM-DD');
  return withTenant(ctx, async (tx) => {
    const rows = await tx.execute<{ year: number; group_ids: string[]; employees: number }>(sql`
      with ${currentCalendar(ctx, onDate)},
      employees as (
        select group_id, count(*)::int as n from current_calendar where group_id is not null group by group_id
      ),
      loaded as (
        select distinct extract(year from h.holiday_date)::int as year from holiday h
        where h.tenant_id = ${ctx.tenantId}::uuid and h.company_id is null and h.holiday_group_id is null
          and h.holiday_date >= date_trunc('year', ${onDate}::date)::date
      ),
      saved as (
        select distinct j.holiday_group_id as group_id, extract(year from h.holiday_date)::int as year
        from holiday_group_holiday j join holiday h on h.id = j.holiday_id
        where h.tenant_id = ${ctx.tenantId}::uuid and h.holiday_date >= date_trunc('year', ${onDate}::date)::date
      )
      select l.year, array_agg(g.id::text order by g.name) as group_ids, coalesce(sum(es.n), 0)::int as employees
      from loaded l
      join holiday_group g on g.tenant_id = ${ctx.tenantId}::uuid
      left join employees es on es.group_id = g.id
      where not exists (select 1 from saved s where s.group_id = g.id and s.year = l.year)
      group by l.year
      order by l.year`);
    return rows.map((r) => ({ year: Number(r.year), groupIds: [...r.group_ids], employees: Number(r.employees) }));
  });
}

/**
 * Board 66b9acc6, stage 2 — for the Holidays dialog's Add: per (country, year), the Holiday Groups that have set the
 * year up (tick at least one holiday of that country in it), with the states they tick and whether they tick a National
 * holiday, so the dialog can offer the new holiday to them and pre-tick it (National: every such group; a state
 * holiday: the groups already ticking that state). ONE statement over the tenant's ticks, grouped in SQL.
 */
export type HolidayGroupYearTicks = { groupId: string; name: string; country: string; year: number; states: string[]; national: boolean };

export async function holidayGroupYearTicks(ctx: SessionContext): Promise<HolidayGroupYearTicks[]> {
  return withTenant(ctx, async (tx) => {
    const rows = await tx.execute<{ group_id: string; name: string; country: string; year: number; states: string[] | null; national: boolean }>(sql`
      select g.id::text as group_id, g.name, h.country, extract(year from h.holiday_date)::int as year,
             array_agg(distinct h.state) filter (where h.state is not null) as states,
             bool_or(h.state is null and h.company_id is null and h.holiday_group_id is null) as national
      from holiday_group_holiday j
      join holiday h on h.id = j.holiday_id
      join holiday_group g on g.id = j.holiday_group_id
      where g.tenant_id = ${ctx.tenantId}::uuid
      group by g.id, g.name, h.country, extract(year from h.holiday_date)
      order by g.name, g.id`);
    return rows.map((r) => ({
      groupId: r.group_id,
      name: r.name,
      country: r.country,
      year: Number(r.year),
      states: [...(r.states ?? [])],
      national: !!r.national,
    }));
  });
}
