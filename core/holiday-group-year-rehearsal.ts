/**
 * Board 66b9acc6, stage 2 — the READ-ONLY switch rehearsal (plan step 6, owner decision D1–D3 of 21 Dec 2026).
 *
 * Question: if migration 10320 wrote every group's current calendar in as ticks, and the resolver then read a ticked
 * year as exactly its ticks, would ANY employee's holidays change in ANY loaded year? The switch goes ahead only on zero.
 *
 * How, without writing anything:
 *  1. The rows 10320 would insert are read with the migration's own SELECT (core/holiday-group-year-ticks.ts), set-based,
 *     one statement for the tenant, and kept per group as an overlay.
 *  2. For every employment of the tenant, over every year that holds any holiday row of the tenant, the calendar is
 *     resolved twice by the ONE resolver in core/holidays.ts: as it is today (automaticHolidayCalendarFor: every year on
 *     the pre-Stage-2 path) and as it would be after the switch (overlaidHolidayCalendarFor: the new resolver, whose tick
 *     reads also return the overlay rows, exactly as the inserted rows would). Employments that share every calendar
 *     input (holidayMemoKey: company segments, calendar periods, work state, group) are resolved once.
 *  3. The two holiday-row sets are compared per employment and year. Counts only: no names, no ids, no dates.
 *
 * This is an operator script's engine (scripts/rehearse-holiday-group-year-ticks.ts), never a request path: it loops over
 * employments on purpose, inside one REPEATABLE READ / READ ONLY transaction per tenant, and writes nothing.
 * It must run BEFORE migration 10320 (afterwards today's side already contains the inserted ticks).
 */
import { and, isNull, sql } from 'drizzle-orm';
import type { Tx } from '../db/client';
import { employment } from '../db/schema';
import { companySegmentsForPeriodBulk } from './employment-company';
import { holidayCalendarPeriodsByEmploymentTx } from './holiday-calendar-read';
import { HOLIDAY_GROUP_YEAR_TICKS_SELECT } from './holiday-group-year-ticks';
import {
  automaticHolidayCalendarFor,
  holidayMemoKey,
  overlaidHolidayCalendarFor,
  type HolidayTickOverlayRow,
} from './holidays';

export type HolidayGroupYearRehearsal = {
  /** Years holding any holiday row of the tenant: the compared range. */
  loadedYears: number[];
  groups: { total: number; standard: number; extended: number; custom: number; withParent: number; withStates: number };
  /** Rows 10320 would insert (ticks the groups do not hold yet), and the (group, country, year) it would mark saved. */
  ticksToInsert: number;
  groupYearsToSave: number;
  employments: number;
  employmentsWithGroup: number;
  employmentYearsCompared: number;
  employmentYearsDiffering: number;
  holidaysMissingAfter: number;
  holidaysExtraAfter: number;
  /** Differing employment-years by the kind of the employment's current group ('none' = no group today). */
  differingByKind: Record<string, number>;
};

const BATCH = 500;

export async function rehearseHolidayGroupYearTicksTx(tx: Tx, tenantId: string): Promise<HolidayGroupYearRehearsal> {
  const years = (
    await tx.execute<{ y: number }>(sql`
      select distinct extract(year from holiday_date)::int as y from holiday
      where tenant_id = ${tenantId}::uuid order by 1`)
  ).map((r) => Number(r.y));

  const groupRows = await tx.execute<{ id: string; archetype: string; parent: string | null; states: unknown; parent_archetype: string | null; parent_states: unknown }>(sql`
    select g.id::text as id, g.archetype::text as archetype, g.parent_group_id::text as parent, g.states,
           p.archetype::text as parent_archetype, p.states as parent_states
    from holiday_group g left join holiday_group p on p.id = g.parent_group_id
    where g.tenant_id = ${tenantId}::uuid`);
  const kindOf = new Map<string, string>();
  const groups = { total: 0, standard: 0, extended: 0, custom: 0, withParent: 0, withStates: 0 };
  for (const g of groupRows) {
    const archetype = (g.parent ? g.parent_archetype : g.archetype) ?? 'standard';
    const states = g.parent ? g.parent_states : g.states;
    const hasStates = Array.isArray(states) && states.length > 0;
    groups.total++;
    if (archetype === 'extended') groups.extended++;
    else if (archetype === 'custom') groups.custom++;
    else groups.standard++;
    if (g.parent) groups.withParent++;
    if (hasStates) groups.withStates++;
    kindOf.set(g.id, `${archetype}${g.parent ? '+parent' : ''}${hasStates ? '+states' : ''}`);
  }

  // The overlay: 10320's rows for this tenant, with the holiday fields the resolver returns.
  const overlayRows = await tx.execute<{
    group_id: string; id: string; date: string; name: string; holiday_type: string; tentative: boolean; active: boolean;
    country: string; scoped: boolean; already: boolean;
  }>(sql`
    with t as (${sql.raw(HOLIDAY_GROUP_YEAR_TICKS_SELECT)})
    select t.holiday_group_id::text as group_id, h.id::text as id, to_char(h.holiday_date, 'YYYY-MM-DD') as date, h.name,
           h.holiday_type::text as holiday_type, h.tentative, h.active, h.country,
           (h.company_id is not null or h.holiday_group_id is not null) as scoped,
           exists (select 1 from holiday_group_holiday j where j.holiday_group_id = t.holiday_group_id and j.holiday_id = t.holiday_id) as already
    from t join holiday h on h.id = t.holiday_id
    where t.tenant_id = ${tenantId}::uuid`);
  const overlay = new Map<string, HolidayTickOverlayRow[]>();
  const savedGroupYears = new Set<string>();
  let ticksToInsert = 0;
  for (const r of overlayRows) {
    if (!r.already) ticksToInsert++;
    savedGroupYears.add(`${r.group_id}|${r.country}|${r.date.slice(0, 4)}`);
    const list = overlay.get(r.group_id) ?? [];
    list.push({ id: r.id, date: r.date, name: r.name, holidayType: r.holiday_type, tentative: r.tentative, active: r.active, country: r.country, scoped: r.scoped });
    overlay.set(r.group_id, list);
  }

  const report: HolidayGroupYearRehearsal = {
    loadedYears: years,
    groups,
    ticksToInsert,
    groupYearsToSave: savedGroupYears.size,
    employments: 0,
    employmentsWithGroup: 0,
    employmentYearsCompared: 0,
    employmentYearsDiffering: 0,
    holidaysMissingAfter: 0,
    holidaysExtraAfter: 0,
    differingByKind: {},
  };
  if (!years.length) return report;
  const startDate = `${years[0]}-01-01`;
  const endDate = `${years[years.length - 1]}-12-31`;

  const emps = await tx
    .select({ id: employment.id, companyId: employment.companyId, workState: employment.workState, holidayGroupId: employment.holidayGroupId })
    .from(employment)
    .where(and(sql`${employment.tenantId} = ${tenantId}::uuid`, isNull(employment.voidedAt)))
    .orderBy(employment.id);
  report.employments = emps.length;
  const memo = new Map<string, { perYear: Map<string, { missing: number; extra: number }> }>();

  for (let i = 0; i < emps.length; i += BATCH) {
    const batch = emps.slice(i, i + BATCH);
    const ids = batch.map((e) => e.id);
    const segments = await companySegmentsForPeriodBulk(tx, ids, startDate, endDate, new Map(batch.map((e) => [e.id, e.companyId])));
    const periods = await holidayCalendarPeriodsByEmploymentTx(tx, ids, startDate, endDate);
    for (const e of batch) {
      const empPeriods = periods.get(e.id) ?? [];
      // The group named today (undated choice), else the latest dated period that names one.
      const groupNow = e.holidayGroupId ?? [...empPeriods].reverse().find((p) => p.holidayGroupId)?.holidayGroupId ?? null;
      if (groupNow) report.employmentsWithGroup++;
      const key = holidayMemoKey({
        companyId: e.companyId,
        workState: e.workState,
        holidayGroupId: e.holidayGroupId,
        companySegments: segments.get(e.id) ?? [],
        calendarPeriods: empPeriods,
      });
      let result = memo.get(key);
      if (!result) {
        const window = { employmentId: e.id, startDate, endDate };
        const before = await automaticHolidayCalendarFor(tx, window);
        const after = await overlaidHolidayCalendarFor(tx, window, overlay);
        const perYear = new Map<string, { missing: number; extra: number }>();
        for (const y of years) perYear.set(String(y), { missing: 0, extra: 0 });
        const afterIds = new Set(after.map((h) => h.id));
        const beforeIds = new Set(before.map((h) => h.id));
        const at = (date: string) => {
          const y = date.slice(0, 4);
          const entry = perYear.get(y) ?? { missing: 0, extra: 0 };
          perYear.set(y, entry);
          return entry;
        };
        for (const h of before) if (!afterIds.has(h.id)) at(h.date).missing++;
        for (const h of after) if (!beforeIds.has(h.id)) at(h.date).extra++;
        result = { perYear };
        memo.set(key, result);
      }
      for (const { missing, extra } of result.perYear.values()) {
        report.employmentYearsCompared++;
        if (missing || extra) {
          report.employmentYearsDiffering++;
          report.holidaysMissingAfter += missing;
          report.holidaysExtraAfter += extra;
          const kind = groupNow ? (kindOf.get(groupNow) ?? 'unknown') : 'none';
          report.differingByKind[kind] = (report.differingByKind[kind] ?? 0) + 1;
        }
      }
    }
  }
  return report;
}

/** The report as plain lines (counts only). */
export function formatHolidayGroupYearRehearsal(tenantId: string, r: HolidayGroupYearRehearsal): string[] {
  const lines = [
    `tenant ${tenantId}`,
    `  loaded years: ${r.loadedYears.join(', ') || 'none'}`,
    `  holiday groups: ${r.groups.total} (standard ${r.groups.standard}, extended ${r.groups.extended}, custom ${r.groups.custom}; with a parent ${r.groups.withParent}; with Member States ${r.groups.withStates})`,
    `  10320 would insert ${r.ticksToInsert} ticks and save ${r.groupYearsToSave} group-country-years`,
    `  employments ${r.employments} (with a holiday group ${r.employmentsWithGroup}); employment-years compared ${r.employmentYearsCompared}`,
    `  employment-years differing ${r.employmentYearsDiffering} (holidays missing after ${r.holidaysMissingAfter}, extra after ${r.holidaysExtraAfter})`,
  ];
  for (const [kind, n] of Object.entries(r.differingByKind).sort()) lines.push(`    differing, current group ${kind}: ${n}`);
  lines.push(`  RESULT: ${r.employmentYearsDiffering === 0 ? 'ZERO DIFFERENCE' : 'DIFFERENCES FOUND — do not switch'}`);
  return lines;
}
