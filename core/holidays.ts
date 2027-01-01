/**
 * Unified public-holiday resolver (ADR-0055 — org-based override over ADR-0038 2C).
 *
 * `holidayDatesFor` returns the set of holiday DATES (YYYY-MM-DD) that apply to an employment in
 * [start, end]. Resolution is single-winner replacement with this precedence:
 *
 *   business-group (company subtree) → state → national
 *
 * Concretely:
 *   1. If ANY company-scoped holiday row matches the employee's company CHAIN in that calendar year, those rows
 *      ARE the calendar (the group override wins — the literal feedback logic). The chain is the upward
 *      ancestor walk: a parent-group calendar set on a parent company cascades to its child companies /
 *      factories / business units. We use the SECURITY DEFINER helper `app.is_company_descendant(child,
 *      ancestor)` (granted to ai_hr_app in migration 0015) — true when the holiday's company is the
 *      employee's company or an ancestor of it. It must be used instead of walking `company` in app SQL,
 *      which company-context RLS could truncate, silently shortening the chain.
 *   2. Otherwise fall back to today's 2C behaviour: national ∪ effState, resolved in priority order
 *      work_state → company.default_work_state → national-only. Holiday groups expand to their member
 *      states and feed the same UNION predicate. (ADR-0086: `location.state` used to sit ABOVE work_state
 *      in that order; the work site is no longer an input — see the ADR-0086 block below.)
 *
 * Country semantics (ADR-0055, deliberate change from the old country-blind leave query): the resolver
 * filters by the employee's COMPANY country in both branches, matching the attendance engine and the
 * correct multi-country intent (a SG-company employee's leave no longer subtracts MY national holidays).
 *
 * ── ADR-0086 — the WORK SITE IS NOT AN INPUT TO THIS FUNCTION (supersedes ADR-0067 §(b) and §(c)) ──
 * ADR-0067 let a `location` be MAPPED to a named holiday_group whose `archetype` made it a CALENDAR, and
 * this resolver read the employee's OPEN assignment's location for two things: `location.state` at the
 * TOP of the Step-2 precedence, and `location.holiday_group_id` as an archetype-bearing calendar that
 * outranked the directly-assigned group. Item 0fe1ca2e retired the work-site register on the reporter's
 * say-so; ADR-0086 records the reversal and the measurement behind it (8 sites, 0 mapping a calendar,
 * 1 open assignment whose employee's `work_state` already carried the site's state, 0 holidays moved).
 *
 * So there is NO location join here any more, and none in `effectiveHolidayState` either. They were
 * removed TOGETHER, in one commit, because the second feeds the s.60D completeness guard and the two
 * must agree about which gazette a person follows; `test/holiday-calendar-resolution.test.ts` pins that
 * agreement. ADR-0120 adds dated company segments to the three current calendar inputs (company,
 * work_state, holiday_group_id); `HolidayMemoInputs` names them for both original-calendar memos.
 *
 * What ADR-0086 deliberately KEEPS: ADR-0067 §(a) `holiday_group.archetype`, and direct assignment via
 * `employment.holiday_group_id`. A custom/extended calendar is still a real thing — it is chosen on the
 * PERSON now, not through a site. Only the site door closed.
 *
 * Frozen-attendance caveat (accepted decision, NOT a silent gap): attendance day-type rows are FROZEN at
 * check-in (core/attendance.ts) and drive the 1.5x/3.0x OT class = money. Changing a calendar — or, under
 * ADR-0086, removing the site rung from the precedence at all — reclassifies only FRESH dates resolved
 * through this function; already-frozen historical rows are accepted as historical and are NOT
 * retroactively re-classified. No re-freeze job is built (out of scope). If a recompute is ever wanted,
 * that is a separate task. For ADR-0086 specifically the question was MEASURED rather than left to this
 * caveat: `holidays MOVE 0` on production, so there is no reclassification to absorb, fresh or frozen.
 */
import { and, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {holidayCalendarOnTx, holidayCalendarPeriodsByEmploymentTx, holidayCalendarWindows, type HolidayCalendarPeriod} from './holiday-calendar-read';
import {replacementHolidayMovesTx,replacementHolidayCalendarProjectionsTx,type ReplacementHolidayCalendarProjection} from './holiday-replacement-read';
import {allHolidayDates,holidayDaysFrom,type HolidayDays} from '../lib/day-type';
import type {OriginalHoliday} from '../lib/holiday-replacement';
import {companySegmentsForPeriod,companySegmentsForPeriodBulk,entitySegmentRow,tenureClampedCompanySegments,type CompanySegment} from './employment-company';
import {readOriginalCalendarFactsTx,sharedCalendarWindowInputs,stagedHomeReads,type CalendarWindowHoliday,type CalendarWindowInputs,type OriginalCalendarFacts} from './calendar-window-inputs';
// 0e276da0 — the calendar-coverage read at the foot of this file is SESSION-scoped (a screen asks it),
// unlike every resolver above, which runs inside the caller's tx. `withTenant` is the only addition.
import { withTenant, type SessionContext, type Tx } from '../db/client';
import {sharedReadWindow,sharedSnapshotValue} from '../db/shared-read';
import { todayInKualaLumpur } from '../lib/hr-date';
import { appendEvents, actorOf } from '../db/events';
import { company, employment, holiday, holidayGroup, holidayGroupHoliday } from '../db/schema';

// R18 a519a96e — group INHERITANCE: the employment's assigned group may point at a PARENT group
// (holiday_group.parent_group_id, single level). The parent is joined LIVE (strictly 1:1 — parent_group_id
// → PK) so parent edits propagate instantly with no sync. When a parent exists it supplies the gazette
// source (archetype + states); the child contributes only its own group-scoped extra days.
// ADR-0086: there were TWO such chains until 0fe1ca2e — this one and the LOCATION's mapped calendar. The
// site chain (`location_calendar` / `location_calendar_parent`) is gone with the site rung itself.
const empGroupParent = alias(holidayGroup, 'emp_group_parent');

/**
 * r328 (board 0fe1ca2e) — the READ-ONLY "what would this employment's calendar be WITHOUT the site
 * register" preview, `HolidayWhatIf`, USED TO LIVE HERE, and it is gone on purpose.
 *
 * Its own closing paragraph set the condition: "IT IS TEMPORARY. It is the preview half of removing
 * `location` from holiday resolution; when `assignment.location_id` and the `location` join leave this
 * function, this goes with them." r331 is that removal (ADR-0086), so it went. A preview of a world we
 * now live in is not a preview; leaving it would be a second, divergent copy of a precedence that no
 * longer has the rung it was blanking.
 *
 * `scripts/report-location-holiday-deltas.ts`, its only caller, was the r328 report that measured the
 * change on production before it was made (`holidays MOVE 0`, `EMPTY calendar both sides = 0`). It has
 * served its purpose and is retired with the override it drove; the figures it produced are recorded in
 * ADR-0086 §2, which is where a reader should look for what the removal cost.
 */

export type HolidayWindow = {
  employmentId: string;
  startDate: string;
  endDate: string;
};

// ── Holiday completeness guard (Phase-B #15) ────────────────────────────────────────────────────────
// EA 1955 s.60D entitles every employee to at least ELEVEN gazetted public holidays a year (5 named +
// any 6 more the employer/state gazettes). If a (state, year) the engine is about to count against has
// fewer than 11 holiday rows loaded, the working-day / rest-day arithmetic is almost certainly wrong —
// a gazetted holiday silently treated as a working day under-counts leave and over-counts payable days.
// This is an operational data-entry prerequisite, not a hard error, so the guard WARNS (domain event +
// a returned warning the screen can surface) but never blocks. The fix is for HR to load the rest of the
// state gazette via the admin Holidays screen.
export const EA_S60D_MINIMUM_HOLIDAYS = 11;

/** A holiday-completeness warning for a (country, state, year) that has fewer than the s.60D minimum of
 *  11 gazetted public holidays loaded. `state` null = the national-only set (no state resolved). */
export type HolidayCompletenessWarning = {
  country: string;
  state: string | null;
  year: number;
  loaded: number;
  required: number;
};

/**
 * Count the gazetted public holidays LOADED for a (country, state, year) — the set the working-day
 * counter would actually apply: national rows (state null) ∪ the given state's rows. A null `state`
 * counts the national-only set (an employment that resolves to no state). Company-scoped (business-group
 * override) rows are excluded — this guard is about the public gazette, not a per-company override
 * calendar. Pure read; no event.
 */
export async function loadedHolidayCount(
  tx: Tx,
  country: string,
  state: string | null,
  year: number,
): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(holiday)
    .where(
      and(
        eq(holiday.country, country),
        isNull(holiday.companyId), // public gazette only — not a company-subtree override calendar
        isNull(holiday.holidayGroupId), // …nor a group-scoped extra day (R18 a519a96e)
        sql`extract(year from ${holiday.holidayDate}) = ${year}`,
        state ? or(isNull(holiday.state), eq(holiday.state, state)) : isNull(holiday.state),
      ),
    );
  return row?.n ?? 0;
}

/** Pure threshold check: a warning when `loaded` is below the s.60D minimum, else null. Unit-testable. */
export function holidayCompletenessWarning(
  country: string,
  state: string | null,
  year: number,
  loaded: number,
): HolidayCompletenessWarning | null {
  if (loaded >= EA_S60D_MINIMUM_HOLIDAYS) return null;
  return { country, state, year, loaded, required: EA_S60D_MINIMUM_HOLIDAYS };
}

/** The same completeness answer without appending a warning event. Preview consumers must not
 * call a writing guard and roll it back merely to discover what the person should review. */
export async function readHolidayCompletenessWarnings(
  tx: Tx, country: string, state: string | null, years: readonly number[],
): Promise<HolidayCompletenessWarning[]> {
  const warnings: HolidayCompletenessWarning[] = [];
  for (const year of years) {
    const warning = holidayCompletenessWarning(country, state, year,
      await loadedHolidayCount(tx, country, state, year));
    if (warning) warnings.push(warning);
  }
  return warnings;
}

/** Distinct calendar years a [start, end] window spans (handles a window crossing a year boundary). */
export function yearsSpanned(startDate: string, endDate: string): number[] {
  const sy = Number(startDate.slice(0, 4));
  const ey = Number(endDate.slice(0, 4));
  const out: number[] = [];
  for (let y = sy; y <= ey; y++) out.push(y);
  return out;
}

/**
 * Resolve the SINGLE effective holiday-state for an employment — the same precedence the resolver uses
 * (holiday-group first state → work_state → company.default_work_state → national), collapsed to one
 * label for the completeness guard. Returns { country, state } with state null when the employment
 * resolves to national-only. A holiday group is summarised by its first state (the guard's job is to
 * flag an under-loaded gazette, not to fan out across every group member).
 *
 * ADR-0086 — THE SITE RUNG IS GONE FROM BOTH READERS, TOGETHER. Until r331 this function also joined the
 * OPEN assignment's `location` for `location.state` (the top of the precedence) and for the location's
 * mapped CALENDAR, whose archetype decided whether to suppress the warning. ADR-0067 §(b)/§(c) are
 * superseded, so neither is read here any more. This function and `holidayDatesFor` had to lose the join
 * in ONE commit — they feed different code paths (this one the s.60D guard in core/leave.ts, that one
 * attendance and the working-day leave count) and a person who follows one gazette for their days off and
 * another for the "is your gazette complete?" warning is the r209-class defect this pairing exists to
 * prevent. `test/holiday-calendar-resolution.test.ts` asserts the two AGREE, which is what makes
 * "together" enforceable rather than remembered.
 *
 * ADR-0067 §(a) SURVIVES, and so does the archetype awareness that goes with it: a Custom group assigned
 * DIRECTLY on the profile (`employment.holiday_group_id`) is hand-managed and deliberately ignores the
 * gazette in `holidayDatesFor`, so the "gazette < 11" warning would be false noise — return
 * skipCompleteness and the caller emits nothing. 'extended' is deliberately NOT suppressed: an extended
 * group still includes the gazette, so the warning stays meaningful.
 */
export async function effectiveHolidayState(
  tx: Tx,
  employmentId: string,
  companyId?: string,
  onDate = todayInKualaLumpur(),
): Promise<{ country: string; state: string | null; skipCompleteness?: boolean; states?:string[]; tickedYears?: number[] } | null> {
  const calendar=await holidayCalendarOnTx(tx,employmentId,onDate);
  const datedCompany=companyId??(await companySegmentsForPeriod(tx,employmentId,onDate,onDate))[0]?.companyId;
  const [emp] = await tx
    .select({
      country: company.country,
      ws: calendar?sql<string|null>`${calendar.workState}::text`:employment.workState,
      cds: company.defaultWorkState,
      groupStates: holidayGroup.states,
      // ADR-0067 (direct-assign): the per-employee assigned group's archetype, so the s.60D guard mirrors
      // holidayDatesFor for a custom/extended group assigned DIRECTLY on the profile.
      empGroupArchetype: holidayGroup.archetype,
      // R18 a519a96e: the assigned group's PARENT (single level). When set, the PARENT's archetype/states
      // are the gazette source — keeps this guard in agreement with holidayDatesFor's inheritance.
      empGroupParentId: holidayGroup.parentGroupId,
      empGroupParentArchetype: empGroupParent.archetype,
      empGroupParentStates: empGroupParent.states,
      // 66b9acc6 (stage 2) — the years the assigned group has SAVED (at least one ticked holiday of this country): in
      // those years holidayDatesFor gives exactly the ticks, not the gazette, so the s.60D gazette guard does not
      // apply to them (the group page warns per year instead). Same statement, one correlated read.
      tickedYears: sql<number[] | null>`(select array_agg(distinct extract(year from th.holiday_date)::int) from holiday_group_holiday tj join holiday th on th.id = tj.holiday_id where tj.holiday_group_id = ${holidayGroup.id} and th.country = ${company.country})`,
    })
    .from(employment)
    .innerJoin(company, eq(company.id, datedCompany??employment.companyId))
    .leftJoin(holidayGroup, eq(holidayGroup.id, calendar?sql`${calendar.holidayGroupId}::uuid`:employment.holidayGroupId))
    .leftJoin(empGroupParent, eq(empGroupParent.id, holidayGroup.parentGroupId))
    .where(eq(employment.id, employmentId))
    .limit(1);
  if (!emp) return null;
  // R18 a519a96e — inheritance substitution: with a parent set, the parent's archetype + states ARE the
  // gazette source for the child (the child only adds group-scoped extras, which never affect this guard).
  // Parentless groups keep their own values, so every existing path is unchanged.
  const effEmpGroupArchetype = emp.empGroupParentId ? emp.empGroupParentArchetype : emp.empGroupArchetype;
  const effEmpGroupStates = emp.empGroupParentId ? emp.empGroupParentStates : emp.groupStates;
  // ADR-0067 (direct-assign): a Custom group assigned DIRECTLY on the profile is hand-managed and ignores
  // the gazette in holidayDatesFor — so the "gazette < 11" warning would be false noise. Suppress it to
  // keep effectiveHolidayState and holidayDatesFor in agreement. Extended is deliberately NOT suppressed:
  // an extended group still includes the gazette, so the warning stays meaningful.
  // 66b9acc6 — a saved year is the group's ticks in BOTH readers; leave.ts drops these years from the gazette guard.
  const tickedYears = (emp.tickedYears ?? []).map(Number).sort((x, y) => x - y);
  const saved = tickedYears.length ? { tickedYears } : {};
  if (effEmpGroupArchetype === 'custom') return { country: emp.country, state: null, skipCompleteness: true,states:[], ...saved };
  const groupFirst = Array.isArray(effEmpGroupStates) ? (effEmpGroupStates as string[])[0] : undefined;
  const state = groupFirst ?? emp.ws ?? emp.cds ?? null;
  return { country: emp.country, state,states:Array.isArray(effEmpGroupStates)?effEmpGroupStates:state?[state]:[], ...saved };
}

type HolidayCompletenessEvent = {
  module: string;
  aggregateType: string;
  aggregateId: string;
  subjectEmploymentId?: string | null;
  context?: Record<string, unknown>;
};

/**
 * The high-value safety net (Phase-B #15 Part A). For each (state, year) the given window spans, check
 * whether the loaded gazette meets the s.60D minimum; if not, append a NON-BLOCKING warning domain event
 * and return the warning(s). Callers (leave, payroll) surface the returned warning on-screen and proceed.
 * `module` / `aggregateId` / `subjectEmploymentId` thread the event onto the originating aggregate so the
 * audit trail / substrate sees a real warning, not a silent gap.
 */
export async function warnIfHolidaysIncomplete(
  tx: Tx,
  ctx: SessionContext,
  args: HolidayCompletenessEvent & { country: string; state: string | null; years: number[] },
): Promise<HolidayCompletenessWarning[]> {
  const warnings = await readHolidayCompletenessWarnings(tx, args.country, args.state, args.years);
  await appendHolidayCompletenessWarnings(tx, ctx, args, warnings);
  return warnings;
}

export async function appendHolidayCompletenessWarnings(
  tx: Tx,
  ctx: SessionContext,
  args: HolidayCompletenessEvent,
  warnings: readonly HolidayCompletenessWarning[],
): Promise<void> {
  // Keep one audit event per warning, with one insert for the ordered batch.
  await appendEvents(tx, warnings.map(warning => ({
      tenantId: ctx.tenantId,
      aggregateType: args.aggregateType,
      aggregateId: args.aggregateId,
      eventType: 'holiday.completeness.warned',
      actor: actorOf(ctx),
      subjectEmploymentId: args.subjectEmploymentId ?? null,
      payload: {
        module: args.module,
        country: warning.country,
        state: warning.state,
        year: warning.year,
        loaded: warning.loaded,
        required: warning.required,
        ...(args.context ?? {}),
      },
  })));
}

/** The set of holiday dates in [startDate, endDate] for an employment, resolved business-group → state →
 *  national. Returns a Set<string> of YYYY-MM-DD dates (both callers ask only "is this date a holiday?").
 *
 *  DETERMINING INPUTS, MIRRORED IN TWO MEMO KEYS. Original calendars read current company/work-state/
 *  holiday-group inputs plus canonical dated company segments (ADR-0120). Two memos key on
 *  precisely those — `holidayDatesByEmployment` below and `holidayKeyOf` in core/absence-days.ts — and
 *  share only the original calendar between employments. Replacement dates are overlaid per employee.
 *  Reading a new original-calendar input here without
 *  adding it to BOTH keys silently gives one employee another's calendar.
 *
 *  ADR-0086: there were FOUR until r331. The fourth was the OPEN assignment's `location_id` — plus how
 *  many open assignments there were, because the join took one via `.limit(1)`, which is why both memos
 *  carried an "ambiguous open assignment, resolve alone" escape hatch. Nothing here joins `assignment`
 *  any more, so a second open assignment cannot change anybody's calendar and both escape hatches went
 *  with it. */
const ORIGINAL_HOLIDAY_COLUMNS={id:holiday.id,date:holiday.holidayDate,name:holiday.name,holidayType:holiday.holidayType,tentative:holiday.tentative,active:holiday.active};
function uniqueOriginalHolidays(rows:OriginalHoliday[]):OriginalHoliday[]{return [...new Map(rows.map(row=>[row.id,row])).values()].sort((a,b)=>a.date.localeCompare(b.date)||a.id.localeCompare(b.id));}
/** Stable annual winner, preserving the canonical company > assigned/state/national precedence.
 *
 * Every holiday row belongs to the one (company segment, calendar period, year) chunk its own date falls in, and each
 * chunk filters its rows by date, so a date's answer never depends on the window around it. Inside a shared read
 * snapshot whose request declared a wider window for this employment (db/shared-read.ts), the window is resolved once
 * and each caller receives its own slice; if that wider read fails, this window is read alone exactly as before. */
export async function originalHolidayCalendarFor(tx:Tx,p:HolidayWindow,pre?:CalendarWindowInputs|null):Promise<OriginalHoliday[]>{
 // Rows already read for this transaction, employment and a window around this one (core/calendar-window-inputs.ts):
 // the same resolution below runs on them, every statement answered by its own predicate.
 if(pre?.answers(tx,p.employmentId,p.startDate,p.endDate))return originalHolidayCalendarForWindow(p,preloadedOriginalCalendarReads(pre));
 const wide=sharedReadWindow(tx,p.employmentId,p.startDate,p.endDate);
 if(wide){
  if(!stagedHomeReads()){
   const inputs=await sharedCalendarWindowInputs(tx,p.employmentId,wide).catch(()=>null);
   if(inputs?.answers(tx,p.employmentId,p.startDate,p.endDate))return originalHolidayCalendarForWindow(p,preloadedOriginalCalendarReads(inputs));
  }
  const all=await sharedSnapshotValue(tx,'originalHolidayCalendar|'+p.employmentId+'|'+wide.from+'|'+wide.to,
   ()=>originalHolidayCalendarForWindow({employmentId:p.employmentId,startDate:wide.from,endDate:wide.to},liveOriginalCalendarReads(tx))).catch(()=>null);
  if(all)return structuredClone(all.filter(row=>row.date>=p.startDate&&row.date<=p.endDate));
 }
 return originalHolidayCalendarForWindow(p,liveOriginalCalendarReads(tx));
}
async function originalHolidayCalendarForWindow(p:HolidayWindow,reads:OriginalCalendarReads,mode:GroupYearMode='current'):Promise<OriginalHoliday[]>{
 const result:OriginalHoliday[]=[];
 const segments=await reads.segments(p);
 const periods=await reads.periods(p);
 for(const segment of segments)for(const window of holidayCalendarWindows(segment.from,segment.to,periods))for(const year of yearsSpanned(window.from,window.to)){
  const startDate=window.from>`${year}-01-01`?window.from:`${year}-01-01`;
  const endDate=window.to<`${year}-12-31`?window.to:`${year}-12-31`;
  result.push(...(await originalCalendarForYear(reads,{...p,startDate,endDate},segment.companyId,window.calendar,mode)).map(h=>({...h,companyId:segment.companyId})));
 }
 return uniqueOriginalHolidays(result);
}
/** 274894d1 — the original calendars of many employments over one window, each exactly as `originalHolidayCalendarFor` answers it, worked out
 *  from one statement for all of them and once per distinct set of determining inputs (`holidayMemoKey`): those of one calendar share the list. */
export async function originalHolidayCalendarsTx(tx:Tx,p:{employmentIds:readonly string[];startDate:string;endDate:string}):Promise<Map<string,OriginalHoliday[]>>{
 const ids=[...new Set(p.employmentIds)],facts=await readOriginalCalendarFactsTx(tx,ids,p.startDate,p.endDate),out=new Map<string,OriginalHoliday[]>();
 const memo=new Map<string,OriginalHoliday[]>();
 for(const employmentId of ids){
  const window={employmentId,startDate:p.startDate,endDate:p.endDate},own=facts.get(employmentId);
  if(!own){out.set(employmentId,await originalHolidayCalendarFor(tx,window));continue;}
  if(!own.employment){out.set(employmentId,[]);continue;}
  const reads=preloadedOriginalCalendarReads(own),{companyId,workState,holidayGroupId}=own.employment;
  // A period that began before the window, or ends after it, is the same calendar inside it.
  const calendarPeriods=(await reads.periods(window)).map(period=>({...period,validFrom:period.validFrom<p.startDate?p.startDate:period.validFrom,validTo:period.validTo&&period.validTo>p.endDate?null:period.validTo}));
  const key=holidayMemoKey({companyId,workState,holidayGroupId,companySegments:await reads.segments(window),calendarPeriods});
  let rows=memo.get(key);if(!rows){rows=await originalHolidayCalendarForWindow(window,reads);memo.set(key,rows);}
  out.set(employmentId,rows);
 }
 return out;
}
export async function originalHolidayDatesFor(tx:Tx,p:HolidayWindow,pre?:CalendarWindowInputs|null){return new Set((await originalHolidayCalendarFor(tx,p,pre)).map(h=>h.date));}
/** Effective holiday set: original calendar plus this employee's retained replacement projection. For what is never leave and never an
 *  absence. What the date COUNTS as (and pays) is decided by lib/day-type.ts over `holidayDaysFor`. */
export async function holidayDatesFor(tx:Tx,p:HolidayWindow,pre?:CalendarWindowInputs|null):Promise<Set<string>>{
 return allHolidayDates(await holidayDaysFor(tx,p,pre));
}
/** 274894d1 — the same two owners, kept apart: the public holidays of the calendar, the date each one was moved to, and the dates that
 *  replace one. What `decideDay` (lib/day-type.ts) needs of the calendar, in the statements `holidayDatesFor` sends. */
export async function holidayDaysFor(tx:Tx,p:HolidayWindow,pre?:CalendarWindowInputs|null):Promise<HolidayDays>{
 const originals=await originalHolidayCalendarFor(tx,p,pre);
 return holidayDaysFrom(originals,await replacementHolidayMovesTx(tx,{employmentIds:[p.employmentId],startDate:p.startDate,endDate:p.endDate},pre),p);
}

/** 66b9acc6 (stage 2) — the switch rehearsal (core/holiday-group-year-rehearsal.ts). Both sides run the ONE resolution
 *  code path above, on live reads, never a copy of it:
 *   · automaticHolidayCalendarFor — the calendar as it is before the switch (every year on the pre-Stage-2 path);
 *   · overlaidHolidayCalendarFor — the calendar after it, with `overlay` (the ticks migration 10320 would insert, per
 *     group) added to what the tick reads return, exactly as the inserted rows would be.
 *  Read-only: nothing is written. Not for screens or requests (it skips the shared-window caches on purpose). */
export type HolidayTickOverlayRow = OriginalHoliday & { country: string; scoped: boolean };
export function automaticHolidayCalendarFor(tx: Tx, p: HolidayWindow): Promise<OriginalHoliday[]> {
  return originalHolidayCalendarForWindow(p, liveOriginalCalendarReads(tx), 'automatic');
}
export function overlaidHolidayCalendarFor(
  tx: Tx,
  p: HolidayWindow,
  overlay: ReadonlyMap<string, readonly HolidayTickOverlayRow[]>,
): Promise<OriginalHoliday[]> {
  const live = liveOriginalCalendarReads(tx);
  const added = (groupIds: string[], from: string, to: string, country: string, scopedOnly: boolean): OriginalHoliday[] =>
    groupIds.flatMap((g) =>
      (overlay.get(g) ?? [])
        .filter((h) => h.date >= from && h.date <= to && h.country === country && (!scopedOnly || h.scoped))
        .map((h) => ({ id: h.id, date: h.date, name: h.name, holidayType: h.holidayType, tentative: h.tentative, active: h.active })),
    );
  return originalHolidayCalendarForWindow(p, {
    ...live,
    ticked: async (ids, from, to, country) => [...(await live.ticked(ids, from, to, country)), ...added(ids, from, to, country, false)],
    tickedScoped: async (ids, from, to, country) => [...(await live.tickedScoped(ids, from, to, country)), ...added(ids, from, to, country, true)],
  }, 'current');
}

export type HolidayCalendarProvenance={
 originals:Pick<OriginalHoliday,'id'|'companyId'|'date'|'holidayType'>[];
 replacements:ReplacementHolidayCalendarProjection[];
};
/** Evidence for consumers that must distinguish an original holiday from its retained replacement.
 * Reuse both canonical owners under the caller's transaction/RLS; do not infer designation from
 * a generic holiday money label or allocate a new replacement during a read. */
export async function holidayCalendarProvenanceFor(tx:Tx,p:HolidayWindow):Promise<HolidayCalendarProvenance>{
 const [originals,replacements]=await Promise.all([
  originalHolidayCalendarFor(tx,p),
  replacementHolidayCalendarProjectionsTx(tx,{employmentIds:[p.employmentId],startDate:p.startDate,endDate:p.endDate}),
 ]);
 return {originals:originals.map(({id,companyId,date,holidayType})=>({id,companyId,date,holidayType})),replacements};
}

/** One chunk's calendar inputs: the employment with its segment's company, its dated (or legacy) calendar selection,
 *  the assigned group and that group's parent. */
type CalendarYearRow = {
  companyId: string; country: string; ws: string | null; cds: string | null; groupStates: unknown;
  empGroupArchetype: (typeof holidayGroup.$inferSelect)['archetype'] | null; empHolidayGroupId: string | null;
  empGroupParentId: string | null; empGroupParentArchetype: (typeof holidayGroup.$inferSelect)['archetype'] | null; empGroupParentStates: unknown;
};
/**
 * Every statement the original-calendar resolution sends, by what it asks. `liveOriginalCalendarReads` sends them
 * exactly as they always were; `preloadedOriginalCalendarReads` answers each one from rows one statement read for a
 * window around the request (core/calendar-window-inputs.ts), filtering them by that statement's own predicate. The
 * resolution itself (segments, calendar windows, years, precedence, inheritance, the five holiday sources and their
 * de-duplication) is the one code path below either way. Holiday statements carry no ORDER BY and every result is
 * de-duplicated by id and sorted by (date, id) before it leaves, so neither side's row order reaches a caller.
 */
type OriginalCalendarReads = {
  segments(p: HolidayWindow): Promise<CompanySegment[]>;
  periods(p: HolidayWindow): Promise<HolidayCalendarPeriod[]>;
  yearRow(employmentId: string, companyId: string, calendar: HolidayCalendarPeriod | null): Promise<CalendarYearRow | undefined>;
  /** `holiday` rows in [start, end] of `country` scoped to one of the groups (holiday.holiday_group_id). */
  groupScoped(startDate: string, endDate: string, country: string, chainIds: string[]): Promise<OriginalHoliday[]>;
  /** `holiday_group_holiday ⋈ holiday` rows ticked into one of the groups, in [start, end] of `country`. */
  ticked(chainIds: string[], startDate: string, endDate: string, country: string): Promise<OriginalHoliday[]>;
  /** 66b9acc6 (stage 2) — the same, limited to ticked rows that are themselves company- or Holiday-Group-scoped (not
   *  the public gazette). Read only for a saved year under a company-wide calendar. */
  tickedScoped(groupIds: string[], startDate: string, endDate: string, country: string): Promise<OriginalHoliday[]>;
  /** Company-scoped rows in [from, to] of `country` whose company is `companyId` or one of its ancestors. */
  companyScoped(from: string, to: string, country: string, companyId: string): Promise<OriginalHoliday[]>;
  /** The public gazette in [start, end] of `country`: national rows, plus `states`' rows when any are given. */
  gazette(startDate: string, endDate: string, country: string, states: string[]): Promise<OriginalHoliday[]>;
};
function liveOriginalCalendarReads(tx: Tx): OriginalCalendarReads {
  return {
    segments: (p) => companySegmentsForPeriod(tx, p.employmentId, p.startDate, p.endDate),
    periods: async (p) => (await holidayCalendarPeriodsByEmploymentTx(tx, [p.employmentId], p.startDate, p.endDate)).get(p.employmentId) ?? [],
    yearRow: async (employmentId, companyId, calendar) => (await tx
    .select({
      companyId: company.id,
      country: company.country,
      ws: calendar?sql<string|null>`${calendar.workState}::text`:employment.workState,
      cds: company.defaultWorkState,
      groupStates: holidayGroup.states,
      // ADR-0067 (direct-assign): the per-employee assigned group's archetype. When a custom/extended group
      // is assigned DIRECTLY on the profile (employment.holidayGroupId) rather than via a location mapping,
      // this lets the resolver honour the hand-picked / extended semantic instead of degrading to a plain
      // state UNION. Reuses the existing holidayGroup join at line 250 — one extra 1:1 column, .limit(1)-safe.
      empGroupArchetype: holidayGroup.archetype,
      empHolidayGroupId: calendar?sql<string|null>`${calendar.holidayGroupId}::uuid`:employment.holidayGroupId,
      // R18 a519a96e: the assigned group's PARENT (single level, strictly 1:1 self-join). When set, the
      // parent supplies the gazette source (archetype + states); the child adds only group-scoped extras.
      empGroupParentId: holidayGroup.parentGroupId,
      empGroupParentArchetype: empGroupParent.archetype,
      empGroupParentStates: empGroupParent.states,
    })
    .from(employment)
    .innerJoin(company, eq(company.id, companyId))
    .leftJoin(holidayGroup, eq(holidayGroup.id, calendar?sql`${calendar.holidayGroupId}::uuid`:employment.holidayGroupId))
    .leftJoin(empGroupParent, eq(empGroupParent.id, holidayGroup.parentGroupId))
    .where(eq(employment.id, employmentId))
    .limit(1))[0],
    groupScoped: async (startDate, endDate, country, chainIds) => tx
          .select(ORIGINAL_HOLIDAY_COLUMNS)
          .from(holiday)
          .where(
            and(
              gte(holiday.holidayDate, startDate),
              lte(holiday.holidayDate, endDate),
              eq(holiday.country, country),
              inArray(holiday.holidayGroupId, chainIds),
            ),
          ),
    ticked: async (chainIds, startDate, endDate, country) => tx
          .select(ORIGINAL_HOLIDAY_COLUMNS)
          .from(holidayGroupHoliday)
          .innerJoin(holiday, eq(holiday.id, holidayGroupHoliday.holidayId))
          .where(
            and(
              inArray(holidayGroupHoliday.holidayGroupId, chainIds),
              gte(holiday.holidayDate, startDate),
              lte(holiday.holidayDate, endDate),
              eq(holiday.country, country),
            ),
          ),
    tickedScoped: async (groupIds, startDate, endDate, country) => tx
          .select(ORIGINAL_HOLIDAY_COLUMNS)
          .from(holidayGroupHoliday)
          .innerJoin(holiday, eq(holiday.id, holidayGroupHoliday.holidayId))
          .where(
            and(
              inArray(holidayGroupHoliday.holidayGroupId, groupIds),
              gte(holiday.holidayDate, startDate),
              lte(holiday.holidayDate, endDate),
              eq(holiday.country, country),
              or(isNotNull(holiday.companyId), isNotNull(holiday.holidayGroupId)),
            ),
          ),
    companyScoped: async (from, to, country, companyId) => tx
      .select(ORIGINAL_HOLIDAY_COLUMNS)
      .from(holiday)
      .where(
        and(
          gte(holiday.holidayDate, from),
          lte(holiday.holidayDate, to),
          eq(holiday.country, country),
          sql`${holiday.companyId} IS NOT NULL`,
          sql`app.is_company_descendant(${companyId}, ${holiday.companyId})`,
        ),
      ),
    gazette: async (startDate, endDate, country, states) => tx
      .select(ORIGINAL_HOLIDAY_COLUMNS)
      .from(holiday)
      .where(
        and(
          gte(holiday.holidayDate, startDate),
          lte(holiday.holidayDate, endDate),
          eq(holiday.country, country),
          isNull(holiday.companyId),
          isNull(holiday.holidayGroupId), // group-scoped extras never leak into the gazette path (chain-gated)
          states.length ? or(isNull(holiday.state), inArray(holiday.state, states)) : isNull(holiday.state),
        ),
      ),
  };
}
/** The same statements answered from one window's rows. Each method is its live statement's predicate over the rows
 *  that statement reads: `yearRow` is the employment ⋈ company (inner) ⋈ group ⋈ parent (left) row, and each holiday
 *  method filters the window's holiday rows (every row of its calendar years in its companies' countries) by its own
 *  WHERE, the company-subtree test being the owner's definer helper evaluated in that statement. Fresh rows each call. */
function preloadedOriginalCalendarReads(w: OriginalCalendarFacts): OriginalCalendarReads {
  const original = (h: CalendarWindowHoliday): OriginalHoliday =>
    ({ id: h.id, date: h.holidayDate, name: h.name, holidayType: h.holidayType, tentative: h.tentative, active: h.active });
  const within = (h: CalendarWindowHoliday, from: string, to: string, country: string) => h.holidayDate >= from && h.holidayDate <= to && h.country === country;
  return {
    // companySegmentsForPeriod: the employment's current company (none visible: no segment), its entity rows overlapping
    // the request (entityRowsFor's predicate) and its tenure, merged by the bulk resolver's own pure half.
    segments: async (p) => {
      const e = w.employment;
      if (!e) return [];
      const rows = w.entity.filter((r) => r.validFrom <= p.endDate && (r.validTo === null || r.validTo > p.startDate)).map(entitySegmentRow);
      return tenureClampedCompanySegments(rows, e.companyId, { hiredOn: e.hiredOn, terminatedOn: e.terminatedOn }, p.startDate, p.endDate);
    },
    // holidayCalendarPeriodsByEmploymentTx: its predicate over its own ordered rows.
    periods: async (p) => w.periods.filter((c) => c.validFrom <= p.endDate && (c.validTo === null || c.validTo > p.startDate)).map((c) => ({ ...c })),
    yearRow: async (_employmentId, companyId, calendar) => {
      const e = w.employment, co = w.companies.get(companyId);
      if (!e || !co) return undefined;
      const groupId = calendar ? calendar.holidayGroupId : e.holidayGroupId;
      const group = groupId ? w.groups.get(groupId) : undefined;
      const parent = group?.parentGroupId ? w.groups.get(group.parentGroupId) : undefined;
      return { companyId: co.id, country: co.country, ws: calendar ? calendar.workState : e.workState, cds: co.defaultWorkState,
        groupStates: group ? structuredClone(group.states) : null, empGroupArchetype: group ? group.archetype : null, empHolidayGroupId: groupId,
        empGroupParentId: group ? group.parentGroupId : null, empGroupParentArchetype: parent ? parent.archetype : null,
        empGroupParentStates: parent ? structuredClone(parent.states) : null };
    },
    groupScoped: async (startDate, endDate, country, chainIds) => w.holidays
      .filter((h) => within(h, startDate, endDate, country) && h.holidayGroupId !== null && chainIds.includes(h.holidayGroupId)).map(original),
    // One row per (tick, holiday) pair, as the inner join returns them.
    ticked: async (chainIds, startDate, endDate, country) => {
      const byId = new Map(w.holidays.map((h) => [h.id, h]));
      return w.ticks.filter((t) => chainIds.includes(t.holidayGroupId)).flatMap((t) => {
        const h = byId.get(t.holidayId);
        return h && within(h, startDate, endDate, country) ? [original(h)] : [];
      });
    },
    tickedScoped: async (groupIds, startDate, endDate, country) => {
      const byId = new Map(w.holidays.map((h) => [h.id, h]));
      return w.ticks.filter((t) => groupIds.includes(t.holidayGroupId)).flatMap((t) => {
        const h = byId.get(t.holidayId);
        return h && within(h, startDate, endDate, country) && (h.companyId !== null || h.holidayGroupId !== null) ? [original(h)] : [];
      });
    },
    companyScoped: async (from, to, country, companyId) => w.holidays
      .filter((h) => within(h, from, to, country) && h.companyId !== null && h.descendantOf.includes(companyId)).map(original),
    gazette: async (startDate, endDate, country, states) => w.holidays
      .filter((h) => within(h, startDate, endDate, country) && h.companyId === null && h.holidayGroupId === null
        && (states.length ? h.state === null || states.includes(h.state) : h.state === null)).map(original),
  };
}

/** 66b9acc6 (stage 2) — 'current' is the resolver every reader uses. 'automatic' is the pre-Stage-2 resolution (a
 *  group's stored states / Kind / Parent Group, ticks only ADDED), kept for the switch rehearsal's "today" side
 *  (core/holiday-group-year-rehearsal.ts) and identical to the path an unsaved year still takes. */
export type GroupYearMode = 'current' | 'automatic';

async function originalCalendarForYear(
  reads: OriginalCalendarReads,
  { employmentId, startDate, endDate }: HolidayWindow,
  companyId: string,
  calendar: HolidayCalendarPeriod | null = null,
  mode: GroupYearMode = 'current',
): Promise<OriginalHoliday[]> {
  const row = await reads.yearRow(employmentId, companyId, calendar);
  if (!row) return [];
  const emp = row;

  // ── 66b9acc6 (stage 2; ADR-0067/0086 addendum, owner decisions D1–D3 of 21 Dec 2026) — A SAVED YEAR IS ITS TICKS ──
  // A Holiday Group is a custom calendar chosen year by year. A year in which the group itself (NOT its parent: D2, a
  // linked group's parent holidays were copied in as its own ticks by migration 10320) has at least one ticked holiday
  // of the employee's country is a SAVED year: the calendar is exactly the ticked holidays plus the group's own extra
  // days. A company-wide calendar (Step 1 below) still takes priority, as before: under it the group adds its own extra
  // days and its ticks — for a group of stored Kind Standard/Extended only the ticks that are themselves company- or
  // group-scoped (the gazette written in by 10320 is the calendar the company one replaces). A year with NO tick (D1, rule 9) falls through to the pre-Stage-2 path
  // below, unchanged: the group's stored Member States / Kind / Parent Group (a new group stores none, so National
  // only). That read of the group's whole year doubles as the own-tick read the fall-through needs, so an unsaved year
  // costs the statements it always did.
  const year = startDate.slice(0, 4);
  const ownYearTicks: OriginalHoliday[] =
    mode === 'current' && emp.empHolidayGroupId
      ? await reads.ticked([emp.empHolidayGroupId], `${year}-01-01`, `${year}-12-31`, emp.country)
      : [];
  if (ownYearTicks.length > 0) {
    const ownId = emp.empHolidayGroupId!;
    const ownTicks = ownYearTicks.filter((h) => h.date >= startDate && h.date <= endDate);
    const ownExtras = await reads.groupScoped(startDate, endDate, emp.country, [ownId]);
    const overrideRows = await reads.companyScoped(`${year}-01-01`, `${year}-12-31`, emp.country, emp.companyId);
    if (overrideRows.length > 0) {
      // Under a company-wide calendar the old rule added the chain's extra days and ticks. Migration 10320 wrote a
      // Standard/Extended group's gazette in as ticks too, and those must not reach through a company calendar, so for
      // such a group only the ticks that are themselves company- or group-scoped count. A group whose stored Kind is
      // Custom (its parent's when linked) never had gazette written in: all its ticks count, exactly as before.
      const storedKind = emp.empGroupParentId ? emp.empGroupParentArchetype : emp.empGroupArchetype;
      const reaching =
        storedKind === 'custom' ? ownTicks : await reads.tickedScoped([ownId], startDate, endDate, emp.country);
      return uniqueOriginalHolidays([...overrideRows.filter((h) => h.date >= startDate && h.date <= endDate), ...ownExtras, ...reaching]);
    }
    return uniqueOriginalHolidays([...ownTicks, ...ownExtras]);
  }

  // ── R18 a519a96e — group INHERITANCE + group-scoped "additional days" ─────────────────────────────
  // Effective substitution: when the directly-assigned group has a PARENT, the parent's archetype +
  // states[] become the gazette source. Parentless groups keep their own values, so every predicate below
  // is byte-identical to before for existing data (all parents NULL). ADR-0086: there used to be a SECOND
  // chain here — the location's mapped calendar, which outranked this one — and it is gone with the site
  // rung; a calendar is chosen on the PERSON now.
  const effEmpGroupArchetype = emp.empGroupParentId ? emp.empGroupParentArchetype : emp.empGroupArchetype;
  const effEmpGroupStates = emp.empGroupParentId ? emp.empGroupParentStates : emp.groupStates;
  // The active calendar CHAIN (group + its parent) contributes group-scoped extra rows. Extras are
  // ADDITIVE to every resolution path below — never replacement — so a "Company Family Day" stacks on top
  // of whatever calendar the employee resolves to, and a parent's extra day reaches every child group
  // instantly (resolve-at-read; nothing is copied).
  const chainIds: string[] = emp.empHolidayGroupId
    ? [emp.empHolidayGroupId, ...(emp.empGroupParentId ? [emp.empGroupParentId] : [])]
    : [];
  const chainExtras: OriginalHoliday[] = chainIds.length
    ? await reads.groupScoped(startDate, endDate, emp.country, chainIds)
    : [];

  // ── 66b8f5a8 — explicitly TICKED holidays (holiday_group_holiday junction) ─────────────────────────
  // The reporter's tick-list model, delivered as a UNION (NOT a replacement — a replacement would drop MY
  // state auto-resolution + parent-to-child auto-sync). HR ticks holidays from the centralized master list
  // into a group; here we pull the dates ticked into the active calendar CHAIN (group + its parent) and
  // ADD them to whatever the state/archetype/inheritance resolution below produces. Unlike chainExtras
  // (group-SCOPED "additional day" rows keyed on holiday.holiday_group_id), these reference ANY master
  // holiday (national/state/company/other-group rows) — so a group can pick up, e.g., another state's
  // holiday without owning it. Additive to every return path (empty chain ⇒ no-op, byte-identical).
  // 66b9acc6 — in 'current' mode this is an UNSAVED year, so the group's own ticks in it are none (read above); only
  // a parent's ticks can remain. 'automatic' mode reads the whole chain exactly as before Stage 2.
  const chainTicked: OriginalHoliday[] = !chainIds.length
    ? []
    : mode === 'current'
      ? emp.empGroupParentId
        ? await reads.ticked([emp.empGroupParentId], startDate, endDate, emp.country)
        : []
      : await reads.ticked(chainIds, startDate, endDate, emp.country);
  // Fold the ticked dates into chainExtras so EVERY resolution branch below (which already spreads
  // ...chainExtras into its result Set) unions them without further edits.
  chainExtras.push(...chainTicked);

  // ADR-0086: the ADR-0067 archetype pre-check for the LOCATION's mapped calendar used to sit here,
  // ABOVE the Step-1 business-group override, so a site calendar outranked a company-subtree override.
  // The site rung is retired; the equivalent branch for a group assigned DIRECTLY on the profile still
  // exists below, deliberately BELOW Step 1 (see its own note on placement).

  // Step 1 — business-group override: any company-scoped row in the year matching the company chain
  // (upward ancestor walk via the SECURITY DEFINER helper). If present, it is the WHOLE calendar.
  const groupRows = await reads.companyScoped(startDate.slice(0,4)+'-01-01', startDate.slice(0,4)+'-12-31', emp.country, emp.companyId);
  // R18 a519a96e: the chain's group-scoped extras stack on top of the override (additive, never replaced).
  if (groupRows.length > 0) return uniqueOriginalHolidays([...groupRows.filter(h=>h.date>=startDate&&h.date<=endDate), ...chainExtras]);

  // ── ADR-0067 (direct-assign) — per-employee-group archetype branch, for a custom/extended group assigned
  // DIRECTLY on the profile (employment.holidayGroupId). ADR-0086: this is now the ONLY archetype branch —
  // its twin for a location's mapped calendar, which outranked it, is retired with the site rung, so a
  // named calendar reaches a person one way instead of two. Placement is unchanged and still deliberate:
  // AFTER the Step-1 business-group company override early-return (a company-subtree override still wins)
  // and BEFORE the Step-2 state fallback. It fires ONLY when the Step-1 override produced nothing
  // (groupRows was empty), the employee has a directly-assigned group (empHolidayGroupId set), and that
  // group's archetype is 'custom' or 'extended'. A 'standard' (or unset) group falls through to Step 2
  // BYTE-IDENTICALLY, preserving the regression guarantee for every existing state-based / default employee.
  if (emp.empHolidayGroupId && (effEmpGroupArchetype === 'custom' || effEmpGroupArchetype === 'extended')) {
    // The company-scoped ad-hoc rows for this employee's company chain in the window (same query as Step-1).
    const adHocRows = await reads.companyScoped(startDate, endDate, emp.country, emp.companyId);
    if (effEmpGroupArchetype === 'custom') {
      // CUSTOM = exactly the hand-picked list: ONLY the company-scoped ad-hoc rows (∪ the chain's
      // group-scoped extras), no gazette. A national date the custom group omits is therefore a normal
      // working day for that staff member — the reporter's "pick which holidays" model, verbatim.
      return uniqueOriginalHolidays([...adHocRows, ...chainExtras]);
    }
    // EXTENDED = official gazette ∪ company ad-hoc. The gazette half is keyed on the ASSIGNED group's
    // states[] (national ∪ group.states; the PARENT's when the group inherits), mirroring the
    // location-calendar extended path above.
    const groupStates: string[] = Array.isArray(effEmpGroupStates) ? (effEmpGroupStates as string[]) : [];
    const gazetteRows = await reads.gazette(startDate, endDate, emp.country, groupStates);
    return uniqueOriginalHolidays([...adHocRows, ...gazetteRows, ...chainExtras]);
  }

  // Step 2 — 2C fallback: national ∪ effState, resolved group → work_state → company default → national.
  // R18 a519a96e: a group that INHERITS contributes its PARENT's states[] (the effective values above).
  // ADR-0086: `location.state` used to sit ABOVE the group here, and a mapped STANDARD calendar's states[]
  // above that again. Both rungs are retired; `employment.work_state` is the employee-level answer now,
  // which is the one that was already in force for every employee on production (ADR-0086 §2).
  const states: string[] = effEmpGroupStates
    ? (effEmpGroupStates as string[])
    : emp.ws
      ? [emp.ws]
      : emp.cds
        ? [emp.cds]
        : [];
  const baseRows = await reads.gazette(startDate, endDate, emp.country, states);
  // The chain's group-scoped extras stack on the gazette result (empty chain → no-op, byte-identical).
  return uniqueOriginalHolidays([...baseRows, ...chainExtras]);
}

/**
 * Original calendars for many employees use the same canonical resolver. Memo inputs include the
 * current calendar selection and dated company segments, including tenure clipping. Replacements are
 * overlaid separately per employee after memoization, so employee-specific dates never leak through a
 * shared company calendar. Work sites remain outside resolution (ADR-0086); dated company history is a
 * separate input (ADR-0120). Group/state history is not fabricated where no dated owner exists.
 */
export type HolidayMemoInputs = {
  companyId: string;
  workState: string | null;
  holidayGroupId: string | null;
  companySegments?: readonly CompanySegment[];
  calendarPeriods?: readonly HolidayCalendarPeriod[];
};

/**
 * THE memo key for a resolved holiday calendar — ONE function, deliberately, because there are TWO memos.
 *
 * `holidayDatesByEmployment` below and `holidayKeyOf` in core/absence-days.ts both hand every employment
 * sharing these inputs the answer of ONE resolver call. Until 0fe1ca2e they expressed that key TWICE,
 * in two files, by hand: a JSON tuple here and a pipe-joined string there. Two copies of a key are two
 * things to edit when a determining input changes, and the failure mode is silent and severe — the memo
 * and the resolver disagree, and one employee is handed another's public holidays, which reaches the
 * frozen attendance day-type (OT class = money) and the working-day leave count. r209 spent two rounds
 * undoing that class of defect. One function means an input cannot leave one key and stay in the other.
 *
 * JSON, not a joined string: null and '' stay distinct, and no value can forge a separator. (The
 * pipe-joined copy this replaces could not distinguish a work_state of '' from none — unreachable today
 * because the setters trim to null, and exactly the kind of "unreachable today" that a refactor reaches.)
 *
 * NOT A CACHE, and it must never become one: it is keyed per CALL, inside one transaction and one window.
 * The window is not part of the key because both callers memoize within a single window.
 */
export function holidayMemoKey(i: HolidayMemoInputs): string {
  const inputs:unknown[]=[i.companyId,i.workState,i.holidayGroupId];
  if(i.companySegments)inputs.push(i.companySegments.map(segment=>[segment.companyId,segment.from,segment.to]));
  if(i.calendarPeriods)inputs.push(i.calendarPeriods.map(p=>[p.validFrom,p.validTo,p.kind,p.workState,p.holidayGroupId]));
  return JSON.stringify(inputs);
}

export async function holidayCalendarFactsByEmployment(
  tx: Tx,
  { employmentIds, startDate, endDate }: { employmentIds: readonly string[]; startDate: string; endDate: string },
): Promise<{ holidays: Map<string, Set<string>>; replacements: Map<string, Set<string>>; days: Map<string, HolidayDays> }> {
  const ids = [...new Set(employmentIds)];
  const originals = new Map<string, OriginalHoliday[]>();
  if (ids.length === 0) return { holidays: new Map(), replacements: new Map(), days: new Map() };

  const emps = await tx
    .select({
      employmentId: employment.id,
      companyId: employment.companyId,
      workState: employment.workState,
      holidayGroupId: employment.holidayGroupId,
    })
    .from(employment)
    .where(inArray(employment.id, ids));

  const segments=await companySegmentsForPeriodBulk(tx,emps.map(e=>e.employmentId),startDate,endDate,new Map(emps.map(e=>[e.employmentId,e.companyId])));
  const calendars=await holidayCalendarPeriodsByEmploymentTx(tx,emps.map(e=>e.employmentId),startDate,endDate);
  const empById = new Map(emps.map((e) => [e.employmentId, e]));

  const memo = new Map<string, OriginalHoliday[]>();
  for (const id of ids) {
    const e = empById.get(id);
    if (!e) {
      originals.set(id, []);
      continue;
    }
    const one = { employmentId: id, startDate, endDate };
    const key = holidayMemoKey({
      companyId: e.companyId,
      workState: e.workState,
      holidayGroupId: e.holidayGroupId,
      companySegments:segments.get(id)??[],
      calendarPeriods:calendars.get(id)??[],
    });
    let rows = memo.get(key);
    if (!rows) {
      rows = await originalHolidayCalendarFor(tx, one);
      memo.set(key, rows);
    }
    originals.set(id, rows);
  }
  const moves = new Map<string, ReplacementHolidayCalendarProjection[]>();
  for (const row of await replacementHolidayMovesTx(tx,{employmentIds:ids,startDate,endDate})) moves.set(row.employmentId, [...(moves.get(row.employmentId) ?? []), row]);
  // The calendar is shared by everybody who follows it; the replacement dates are one employee's own.
  const days = new Map(ids.map((id) => [id, holidayDaysFrom(originals.get(id) ?? [], moves.get(id) ?? [], { startDate, endDate })]));
  return {
    days,
    holidays: new Map([...days].map(([id, own]) => [id, new Set(own.originals)])),
    replacements: new Map([...days].filter(([, own]) => own.replacementFor.size > 0).map(([id, own]) => [id, new Set(own.replacementFor.keys())])),
  };
}

/** Existing consumers need the union; display consumers can retain the two proven calendar facts. */
export async function holidayDatesByEmployment(tx: Tx, p: { employmentIds: readonly string[]; startDate: string; endDate: string }): Promise<Map<string, Set<string>>> {
  const facts = await holidayCalendarFactsByEmployment(tx, p);
  return new Map([...facts.holidays].map(([id, dates]) => [id, new Set([...dates, ...(facts.replacements.get(id) ?? [])])]));
}

/**
 * Recruitment slice 17 — a COMPANY's public holidays, for counts that are not about one employment (how long an application has
 * waited in a stage, in working days). The same precedence as `originalCalendarForYear` for a person of the company who has no
 * work state and no holiday group of their own:
 *   Step 1 — any company-scoped row of the company's chain (app.is_company_descendant, as above) in a calendar YEAR makes those
 *            rows that year's whole calendar;
 *   Step 2 — otherwise the gazette of the company's country: national rows, plus the company's default work state's rows when it
 *            has one (company.default_work_state), never a company- or group-scoped row.
 * No filter on active, tentative or type (the resolver reads none). No replacement days (those are per employee). ONE statement
 * for every company and year asked, under the caller's own row security (the holiday table is tenant-readable): callers ask once
 * per request, never per company. Companies without any resolved day are absent from the map ("no calendar configured").
 */
export async function companyHolidayDatesByCompany(tx: Tx, p: { companyIds: readonly string[]; startDate: string; endDate: string }): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  const ids = [...new Set(p.companyIds)];
  if (!ids.length || p.endDate < p.startDate) return out;
  const yearFrom = `${p.startDate.slice(0, 4)}-01-01`, yearTo = `${p.endDate.slice(0, 4)}-12-31`;
  const rows = await tx.execute<{ company_id: string; d: string }>(sql`
    with co as (
      select c.id, c.tenant_id, c.country, c.default_work_state::text as ws from company c where c.id = any(${`{${ids.join(',')}}`}::uuid[])
    ), override as (
      select co.id as company_id, h.holiday_date as d from co join holiday h on h.tenant_id = co.tenant_id and h.country = co.country and h.company_id is not null
        and app.is_company_descendant(co.id, h.company_id)
      where h.holiday_date between ${yearFrom}::date and ${yearTo}::date
    ), override_years as (
      select distinct company_id, extract(year from d)::int as y from override
    )
    select company_id, to_char(d, 'YYYY-MM-DD') as d from override where d between ${p.startDate}::date and ${p.endDate}::date
    union
    select co.id, to_char(h.holiday_date, 'YYYY-MM-DD') from co join holiday h on h.tenant_id = co.tenant_id and h.country = co.country
      and h.company_id is null and h.holiday_group_id is null and (h.state is null or (co.ws is not null and h.state::text = co.ws))
    where h.holiday_date between ${p.startDate}::date and ${p.endDate}::date
      and not exists (select 1 from override_years o where o.company_id = co.id and o.y = extract(year from h.holiday_date)::int)`);
  for (const r of rows) {
    const set = out.get(r.company_id) ?? new Set<string>();
    set.add(r.d);
    out.set(r.company_id, set);
  }
  return out;
}

// ──────────────────────────────────────────────────────────────────────────────────────────────────
// 0e276da0 (r269) — CALENDAR COVERAGE: what a named holiday calendar would cost the staff of a
// location attached to it. A PURE, PRESENTATIONAL READ. Nothing above this line changes.
//
// WHY IT EXISTS. §ADR-0067 above: a location mapped to a calendar whose effective archetype is
// 'custom' resolves to ONLY that calendar's own days and NO gazette — "a national date the custom
// calendar omits is a normal working day for that location's staff", which reaches money through the
// frozen attendance day-type (OT class) and the working-day leave count. Nothing warned, because
// effectiveHolidayState deliberately returns skipCompleteness for 'custom' (the s.60D guard would
// otherwise cry wolf over every hand-managed calendar). THAT SKIP IS RIGHT AND STAYS. This read is a
// SEPARATE question asked on a screen, never by the resolver: not "does the gazette have 11 days" but
// "which gazetted days does THIS calendar leave out". It emits no event, writes nothing, and blocks
// nothing — a calendar that deliberately holds fewer days is a real thing.
//
// DELIBERATE PREDICATE CHOICE: the gazette set below uses the SAME predicate as holidayDatesFor's
// gazette branch (company_id IS NULL ∧ holiday_group_id IS NULL ∧ country ∧ state ∈ {null} ∪ states[]),
// with NO filter on `active`, `tentative` or `holiday_type`. The resolver does not read those columns,
// so filtering here would let the screen say a day is covered that the engine will treat as a working
// day. Resolver-consistency is the standard: a day this read calls "left out" IS a working day for
// that location's staff.
//
// WHAT IT CANNOT SEE, said plainly rather than papered over: 'custom' also resolves COMPANY-scoped
// ad-hoc rows (app.is_company_descendant against the EMPLOYEE's company). Those are a property of the
// employee's company chain, not of the calendar, so a calendar this read calls empty may still yield
// days to staff of a company that owns ad-hoc rows. The warning is therefore a WARNING and says so.

/** One gazetted DATE a calendar does not supply. `name` joins the names the gazette gives that date. */
export type HolidayCalendarGap = { date: string; name: string };

/** What a named calendar covers in one year, and what it leaves out. */
export type HolidayCalendarCoverage = {
  groupId: string;
  name: string;
  /** The EFFECTIVE archetype — the PARENT's when the group inherits (R18 a519a96e), exactly as the
   *  resolver substitutes it. A child of a custom parent stands alone even if its own row says otherwise. */
  archetype: string;
  /** true ⇔ effective archetype 'custom': this calendar's staff get these days and NO gazette. */
  standalone: boolean;
  /** The gazette country, or null when the tenant does not resolve to exactly one (see below). */
  country: string | null;
  year: number;
  /** The EFFECTIVE states[] (the parent's when the group inherits). */
  states: string[];
  /** DISTINCT dates the calendar itself supplies in `year` — days off, not junction rows. Two gazette
   *  rows on one date (Federal Territory Day is three rows) are ONE day off and count once. */
  held: number;
  /** DISTINCT gazetted dates that apply to this calendar in `year` (national ∪ states[]). */
  gazette: number;
  /** The gazetted dates `held` does not cover, earliest first. Empty when `country` is null. */
  missing: HolidayCalendarGap[];
};

/** How a calendar reads on screen. PURE. Only a stand-alone (custom) calendar can be at risk: a
 *  standard/extended calendar still gets the gazette, so it can never strip a day. */
export function holidayCalendarRisk(c: HolidayCalendarCoverage): 'empty' | 'incomplete' | null {
  if (!c.standalone) return null;
  if (c.held === 0) return 'empty';
  return c.missing.length > 0 ? 'incomplete' : null;
}

/**
 * PURE diff: the gazetted DATES `held` does not cover, named and ordered. Multiple gazette rows on one
 * date (the same holiday gazetted in several states) collapse to one gap whose name lists each distinct
 * name once, so the reader sees one lost day rather than three.
 */
export function missingGazettedDates(
  held: Iterable<string>,
  gazette: { holidayDate: string; name: string }[],
): HolidayCalendarGap[] {
  const have = new Set(held);
  const byDate = new Map<string, string[]>();
  for (const g of gazette) {
    if (have.has(g.holidayDate)) continue;
    const names = byDate.get(g.holidayDate);
    if (names) {
      if (!names.includes(g.name)) names.push(g.name);
    } else byDate.set(g.holidayDate, [g.name]);
  }
  return [...byDate.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([date, names]) => ({ date, name: names.join(' / ') }));
}

/**
 * Coverage for EVERY named calendar in the tenant, for one year (default: the current year in the
 * tenant's timezone — §8 "no hardcoded future dates"). One read, one shape, used by both screens.
 *
 * COUNTRY. The gazette is country-keyed; a holiday_group is not. We take the tenant's distinct company
 * countries: exactly one ⇒ that is the gazette. Zero or several ⇒ `country` stays null and `missing`
 * stays EMPTY rather than diffing against a union of two countries' gazettes and naming days that were
 * never owed. The empty-calendar warning still stands in that case — it needs no gazette to be true.
 *
 * Read-only: no event, no write.
 */
export function holidayCalendarCoverage(
  ctx: SessionContext,
  opts: { year?: number } = {},
): Promise<HolidayCalendarCoverage[]> {
  const year = opts.year ?? Number(todayInKualaLumpur().slice(0, 4));
  return withTenant(ctx, async (tx) => {
    const coverageParent = alias(holidayGroup, 'coverage_parent');
    const groups = await tx
      .select({
        id: holidayGroup.id,
        name: holidayGroup.name,
        archetype: holidayGroup.archetype,
        states: holidayGroup.states,
        parentId: holidayGroup.parentGroupId,
        parentArchetype: coverageParent.archetype,
        parentStates: coverageParent.states,
      })
      .from(holidayGroup)
      .leftJoin(coverageParent, eq(coverageParent.id, holidayGroup.parentGroupId))
      .orderBy(holidayGroup.name);
    if (groups.length === 0) return [];

    const countryRows = await tx.selectDistinct({ country: company.country }).from(company);
    const countries = countryRows.map((r) => r.country).filter((c): c is string => !!c);
    const country = countries.length === 1 ? countries[0] : null;
    const inYear = sql`extract(year from ${holiday.holidayDate}) = ${year}`;

    // The gazette that could apply to any calendar this year — national ∪ every state. Filtered per
    // calendar below by its effective states[]. Same predicate as holidayDatesFor's gazette branch.
    const gazetteRows = country
      ? await tx
          .select({ holidayDate: holiday.holidayDate, name: holiday.name, state: holiday.state })
          .from(holiday)
          .where(and(eq(holiday.country, country), isNull(holiday.companyId), isNull(holiday.holidayGroupId), inYear))
      : [];

    // What each calendar itself supplies: the days TICKED into it (holiday_group_holiday, 66b8f5a8) and
    // the group-SCOPED extra days it owns (holiday.holiday_group_id, R18 a519a96e) — the two additive
    // sources holidayDatesFor folds into chainExtras. Read for every group at once, then attributed to
    // the CHAIN (group ∪ its parent) below, exactly as the resolver builds chainIds.
    const countryFilter = country ? eq(holiday.country, country) : undefined;
    const tickedRows = await tx
      .select({ gid: holidayGroupHoliday.holidayGroupId, d: holiday.holidayDate })
      .from(holidayGroupHoliday)
      .innerJoin(holiday, eq(holiday.id, holidayGroupHoliday.holidayId))
      .where(and(inYear, countryFilter));
    const extraRows = await tx
      .select({ gid: holiday.holidayGroupId, d: holiday.holidayDate })
      .from(holiday)
      .where(and(isNotNull(holiday.holidayGroupId), inYear, countryFilter));

    const datesByGroup = new Map<string, Set<string>>();
    const addDate = (gid: string | null, d: string) => {
      if (!gid) return;
      const set = datesByGroup.get(gid);
      if (set) set.add(d);
      else datesByGroup.set(gid, new Set([d]));
    };
    for (const r of tickedRows) addDate(r.gid, r.d);
    for (const r of extraRows) addDate(r.gid, r.d);
    // 66b9acc6 (stage 2) — a group with its own ticks in the year has SAVED it: its staff get exactly those ticks plus
    // its own extra days (holidayDatesFor), so for that year it stands alone like a Custom calendar, parent or not.
    // Judged against the gazette its stored states describe (what the group used to follow).
    const savedGroups = new Set(tickedRows.map((r) => r.gid));

    return groups.map((g) => {
      // R18 a519a96e substitution, mirroring the resolver: with a parent set, the PARENT's archetype and
      // states[] are the gazette source; the child only adds its own days.
      const archetype = (g.parentId ? g.parentArchetype : g.archetype) ?? 'standard';
      const rawStates = g.parentId ? g.parentStates : g.states;
      const states = Array.isArray(rawStates) ? (rawStates as string[]) : [];
      const chainIds = [g.id, ...(g.parentId ? [g.parentId] : [])];
      const saved = savedGroups.has(g.id);
      const held = new Set<string>();
      for (const gid of saved ? [g.id] : chainIds) for (const d of datesByGroup.get(gid) ?? []) held.add(d);
      const applicable = gazetteRows.filter((r) => r.state === null || states.includes(r.state));
      return {
        groupId: g.id,
        name: g.name,
        archetype,
        standalone: saved || archetype === 'custom',
        country,
        year,
        states,
        held: held.size,
        gazette: new Set(applicable.map((r) => r.holidayDate)).size,
        missing: missingGazettedDates(held, applicable),
      };
    });
  });
}
