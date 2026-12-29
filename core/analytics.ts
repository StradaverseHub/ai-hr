/**
 * HR analytics & master-data reporting (Wave 4 / ADR-pending, consultant #3). Read-only — these
 * functions never mutate, so they append no domain events. Admin-only + company-scoped by the caller
 * (the /analytics page uses scopedAdmin()); compensation columns are additionally gated to admins
 * (Wave 1 #5 — managers must not see subordinate base pay), defensively re-checked here.
 *
 * First tranche: headcount, master-data export (±comp), new hires, terminations, turnover %.
 */
import {
  aliasedTable,
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { isAdmin } from '../lib/authz-model';
import { assertAiPresentationPrincipalTx } from './ai-principal';
import { ALL_ROW_CEILING, PAGE_SIZE_OPTIONS, pageState, type PageQuery, type PageState } from '../lib/pagination';
import { todayInKualaLumpur } from '../lib/hr-date';

// 9cbf5e0d — one Employee Status engine; the dashboard reads it instead of the legacy stored enum.
import { employmentStatusSql } from './employment-status-sql';
import {
  CARRY_FORFEIT_REASON_CAP,
  CARRY_FORFEIT_REASON_EXPIRY,
  applyLeaveTypeRules,
  // ed6f7a7b — the ENGINE's carry-enabled decision, re-exported from core/leave.ts. This report must ask
  // the same question openLeaveYear asks before it prints a carried figure.
  carryEnabled,
  earnedCycleStart,
  isEarnedMethod,
  leaveTypeRuleColumns,
  resolveCarryBreakdown,
  serviceYearsAt,
  // 6e9a126e RELEASE TWO — the entitlement TEMPLATE overlay. This report is one of the three readers that
  // must answer for a PAST date, so it composes through the same helper the engines do.
  policyForDatedReader,
} from './leave';
import { benefitDatesOf, withLeaveBenefitDate } from './leave-benefit-date-row';
import { carryPolicyForOpening } from './leave-table-carry';
import { buildTemplateEntitlementResolver } from './entitlement-template';
import {
  assignment,
  company,
  compensation,
  costCenter,
  department,
  employeeStatutoryMy,
  employment,
  leaveLedger,
  leaveType,
  person,
  position,
  reportingLine,
} from '../db/schema';

const round1 = (n: number) => Math.round(n * 10) / 10;
// Leave-day amounts elsewhere (core/leave.ts) use 2dp precision — match it here so forfeit totals never
// silently lose a hundredth vs. the ledger rows they're summed from.
const round2 = (n: number) => Math.round(n * 100) / 100;

const scopeWhere = (scopeIds: string[] | undefined) =>
  scopeIds && scopeIds.length ? inArray(employment.companyId, scopeIds) : undefined;

/** Active as of date D: hired on/before D and not yet terminated on D (terminated strictly after D). */
const activeAsOf = (d: string) =>
  and(lte(employment.hiredOn, d), or(isNull(employment.terminatedOn), gt(employment.terminatedOn, d)));

/** Current-assignment join condition (open, non-superseded). */
const currentAssignment = and(
  eq(assignment.employmentId, employment.id),
  isNull(assignment.validTo),
  isNull(assignment.supersededAt),
);

/**
 * Roster/event scoping filter (ADR-0047). Department + free-text `q`, reusing the predicate shape from
 * core/read.ts#listEmployeesPage. Never widens access — it only narrows on top of the RLS-scoped rows.
 */
export type ReportFilter = { departmentId?: string; q?: string };

/** Free-text `q` predicate over name/email (case-insensitive), mirroring listEmployeesPage. */
const qWhere = (filter: ReportFilter | undefined) => {
  const q = filter?.q?.trim();
  return q ? or(ilike(person.fullName, `%${q}%`), ilike(person.primaryEmail, `%${q}%`)) : undefined;
};

// ─────────────────── Dashboards (visual charts) — Reporting & Analytics ───────────────────
// One filter source of truth shared by the /analytics page AND the export route, so an exported
// report can never disagree with the on-screen chart for the same filter set (no screen/export drift).
// Read-only — every function below tallies; none mutates, so none appends a DomainEvent (matches the
// file header note and the substrate read-only skip rule).
//
// Scoping decision (Phase 0): the schema lacks real `nationality` / `location` / `business_unit`
// columns. We use read-only proxies — `epfCitizenship` (nationality), `employment.workState`
// (location), `costCenter` (cost-centre) — and defer the real columns to a follow-up migration slice.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: string | null | undefined): v is string => !!v && UUID_RE.test(v);

/** The unified dashboard filter set. Every field narrows on top of RLS-scoped rows (never widens).
 *  Two distinct status concepts (kept un-blurred):
 *   - `lifecycleStatus`: employment.terminatedOn lifecycle (active vs terminated) — the date-range filter.
 *   - `assignmentStatus`: the DERIVED Employee Status bucket (9cbf5e0d) — probation / active /
 *     active_serving_notice / resigned / blacklisted. The query-string name is kept so existing saved
 *     dashboard links keep working; the retired stored-enum values simply no longer match anything. */
export type AnalyticsFilters = {
  companyId?: string;
  departmentId?: string;
  costCenterId?: string;
  gender?: string;
  nationality?: string; // epfCitizenship proxy: 'citizen' | 'pr' | 'non_citizen'
  workState?: string; // location proxy
  managerEmploymentId?: string;
  lifecycleStatus?: 'active' | 'terminated';
  assignmentStatus?: string; // an EmploymentStatus bucket (see core/employment-status.ts)
  q?: string;
};

/** Shared date-range default so the page and the export route never disagree on the implicit window:
 *  from = Jan 1 of the current year, to = today, with any valid YYYY-MM-DD overriding. */
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export function analyticsDateRange(
  get: (k: string) => string | null | undefined,
  today = todayInKualaLumpur(),
): { from: string; to: string } {
  const isDate = (v: string | null | undefined): v is string => !!v && ISO_DATE_RE.test(v);
  const fromRaw = get('from');
  const toRaw = get('to');
  return {
    from: isDate(fromRaw) ? fromRaw : `${today.slice(0, 4)}-01-01`,
    to: isDate(toRaw) ? toRaw : today,
  };
}

/** Shared year-selector parse for the carry-forward report: a validated 4-digit integer year, or the
 *  current year by default. Garbage input (non-numeric, out-of-range) falls back to the default rather
 *  than ever reaching the report as a bad value (never a 500) — the page and export route call this so
 *  they can never disagree on which year is showing. */
export function parseReportYear(
  get: (k: string) => string | null | undefined,
  today = todayInKualaLumpur(),
): number {
  const currentYear = Number(today.slice(0, 4));
  const raw = get('year');
  if (raw == null || raw === '') return currentYear;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 2000 && n <= 2100 ? n : currentYear;
}

/** Parse + validate raw query params into AnalyticsFilters. Shared by page and export route so the two
 *  derive identical filters (UUIDs validated; enum-ish values length-clamped; unknowns dropped). */
export function parseAnalyticsFilters(get: (k: string) => string | null | undefined): AnalyticsFilters {
  const v = (k: string) => {
    const raw = get(k);
    return raw == null || raw === '' ? undefined : raw;
  };
  const uuid = (k: string) => (isUuid(get(k)) ? (get(k) as string) : undefined);
  const lifecycle = v('lifecycleStatus');
  return {
    companyId: uuid('companyId'),
    departmentId: uuid('departmentId'),
    costCenterId: uuid('costCenterId'),
    gender: v('gender')?.slice(0, 20),
    nationality: v('nationality')?.slice(0, 20),
    workState: v('workState')?.slice(0, 40),
    managerEmploymentId: uuid('managerEmploymentId'),
    lifecycleStatus: lifecycle === 'active' || lifecycle === 'terminated' ? lifecycle : undefined,
    assignmentStatus: v('assignmentStatus')?.slice(0, 20),
    q: v('q')?.slice(0, 100),
  };
}

/** Open, non-superseded reporting line for the manager filter (the analogue of currentAssignment).
 *  Scope decision: direct reports only, lineType='administrative' (the primary/solid line), as-of today
 *  — NOT the date-range (transitive subtree + dotted-line rollups are deferred). The open-line predicate
 *  (validTo IS NULL AND supersededAt IS NULL) is REQUIRED or it matches historical/superseded edges and
 *  returns stale/duplicated subordinates. */
const managerLineWhere = (managerEmploymentId: string): SQL =>
  inArray(
    employment.id,
    sql`(
      select ${reportingLine.subordinateEmploymentId}
      from ${reportingLine}
      where ${reportingLine.managerEmploymentId} = ${managerEmploymentId}
        and ${reportingLine.lineType} = 'administrative'
        and ${reportingLine.validTo} is null
        and ${reportingLine.supersededAt} is null
    )`,
  );

/** The shared WHERE clause for every dashboard aggregation. All employment-level + person-level +
 *  current-assignment predicates compose with AND (so each filter strictly narrows). Functions that
 *  add their own per-event temporal predicate (e.g. movementByMonth) pass `withAssignment=false` and
 *  rely on their own joins; the assignment-derived filters (department/costCentre) apply only when the
 *  caller has joined the current assignment. */
export function analyticsWhere(
  filters: AnalyticsFilters,
  scopeIds: string[] | undefined,
  opts: { asOf?: string; withAssignment?: boolean } = {},
): SQL | undefined {
  const { asOf, withAssignment = true } = opts;
  const parts: (SQL | undefined)[] = [
    scopeWhere(scopeIds),
    filters.companyId ? eq(employment.companyId, filters.companyId) : undefined,
    filters.workState ? eq(employment.workState, filters.workState) : undefined,
    filters.gender ? eq(person.gender, filters.gender) : undefined,
    filters.managerEmploymentId ? managerLineWhere(filters.managerEmploymentId) : undefined,
    qWhere({ q: filters.q }),
    // lifecycle status (employment-level). active = not terminated as of asOf; terminated = has a
    // terminatedOn <= asOf. When no asOf given, active = terminatedOn IS NULL outright.
    filters.lifecycleStatus === 'active'
      ? asOf
        ? activeAsOf(asOf)
        : isNull(employment.terminatedOn)
      : undefined,
    filters.lifecycleStatus === 'terminated'
      ? asOf
        ? lte(employment.terminatedOn, asOf)
        : sql`${employment.terminatedOn} is not null`
      : undefined,
  ];
  if (withAssignment) {
    parts.push(
      filters.departmentId ? eq(assignment.departmentId, filters.departmentId) : undefined,
      filters.costCenterId ? eq(assignment.costCenterId, filters.costCenterId) : undefined,
    );
  }
  // 9cbf5e0d — the Employee Status filter narrows on the DERIVED status (employmentStatusSql), the only
  // status there is since R81 dropped the stored column: the dashboard offers the same six buckets every screen
  // shows, and must not offer the retired On Leave / Offboarding / Terminated values. It reads `employment`
  // columns only, so unlike the department/cost-centre filters it does NOT need the assignment join.
  if (filters.assignmentStatus) {
    parts.push(sql`${employmentStatusSql(asOf ?? todayInKualaLumpur())} = ${filters.assignmentStatus}`);
  }
  return and(...parts.filter((p): p is SQL => p != null));
}

export type DimensionCount = { name: string; count: number };
export type HeadcountSummary = {
  total: number;
  byCompany: DimensionCount[];
  byDepartment: DimensionCount[];
  byPosition: DimensionCount[];
};

/** One native headcount source. Person IDs are internal only, used to establish disclosure support;
 * the ordinary headcount report still returns exactly its existing employment counts and dimensions. */
function headcountSourceRowsTx(tx:Tx,scopeIds:string[]|undefined,asOf:string){
  return tx
      .select({ personId: employment.personId, company: company.legalName, department: department.name, position: position.title })
      .from(employment)
      .innerJoin(company, eq(company.id, employment.companyId))
      .leftJoin(assignment, currentAssignment)
      .leftJoin(department, eq(department.id, assignment.departmentId))
      .leftJoin(position, eq(position.id, assignment.positionId))
      .where(and(activeAsOf(asOf), scopeWhere(scopeIds)));
}
export async function headcountSummaryTx(tx:Tx,scopeIds:string[]|undefined,opts:{asOf:string}):Promise<HeadcountSummary>{
  // Group the exact native source, including its LEFT-join multiplicity. Do not
  // join Person here: headcount's existing population does not require that join.
  const source = headcountSourceRowsTx(tx, scopeIds, opts.asOf).as('analytics_headcount');
  const companyName = sql`coalesce(${source.company}, '—')`;
  const departmentName = sql`coalesce(${source.department}, '—')`;
  const positionName = sql`coalesce(${source.position}, '—')`;
  const rows = await tx.select({
    dimension: sql<'total'|'company'|'department'|'position'>`case
      when grouping(${companyName})=0 then 'company'
      when grouping(${departmentName})=0 then 'department'
      when grouping(${positionName})=0 then 'position' else 'total' end`,
    name: sql<string|null>`case
      when grouping(${companyName})=0 then ${companyName}
      when grouping(${departmentName})=0 then ${departmentName}
      when grouping(${positionName})=0 then ${positionName} else null end`,
    count: count(),
  }).from(source).groupBy(sql`grouping sets ((), (${companyName}), (${departmentName}), (${positionName}))`);
  const dimension = (key:'company'|'department'|'position'):DimensionCount[] => rows
    .filter(row=>row.dimension===key)
    .map(row=>({name:row.name??'—',count:Number(row.count)}))
    // Old equal-count order depended on an unordered scan. Make ties stable;
    // retain the existing descending-count order and every bucket, including ''.
    .sort((a,b)=>b.count-a.count || a.name.localeCompare(b.name));
  return {total:Number(rows.find(row=>row.dimension==='total')?.count??0),
    byCompany:dimension('company'),byDepartment:dimension('department'),byPosition:dimension('position')};
}
/** Active headcount as of a date, tallied by company, department, and position. */
export function headcountSummary(ctx:SessionContext,scopeIds:string[]|undefined,opts:{asOf:string}):Promise<HeadcountSummary>{
 return withTenant(ctx,tx=>headcountSummaryTx(tx,scopeIds,opts));
}

export type WorkforceHeadcountSource=Readonly<{previousHeadcount:number;currentHeadcount:number;previousPersons:number;currentPersons:number;unionPersons:number}>;
/** Same native active-as-of rows as the dashboard, in the caller's transaction. Privacy support is
 * DISTINCT PEOPLE, not the employment/assignment row count reported as native headcount. No identifier,
 * name or dimension label is returned. The calling report owner must authorize this exact scope. */
export async function workforceHeadcountSourceTx(tx:Tx,companyIds:readonly string[],dates:Readonly<{previousAsOf:string;currentAsOf:string}>):Promise<WorkforceHeadcountSource>{
 const scope=[...companyIds],previousAsOf=dates.previousAsOf,currentAsOf=dates.currentAsOf;
 if(!scope.length||scope.some(id=>typeof id!=='string'||!UUID_RE.test(id)))throw Error('Workforce headcount scope unavailable.');
 const previous=await headcountSourceRowsTx(tx,scope,previousAsOf),current=await headcountSourceRowsTx(tx,scope,currentAsOf);
 if([...previous,...current].some(row=>typeof row.personId!=='string'||!UUID_RE.test(row.personId)))throw Error('Workforce headcount support unavailable.');
 const previousPeople=new Set(previous.map(row=>row.personId)),currentPeople=new Set(current.map(row=>row.personId));
 return Object.freeze({previousHeadcount:previous.length,currentHeadcount:current.length,previousPersons:previousPeople.size,currentPersons:currentPeople.size,
  unionPersons:new Set([...previousPeople,...currentPeople]).size});
}

export type MasterDataRow = {
  employeeCode: string | null;
  name: string;
  email: string;
  company: string;
  department: string | null;
  position: string | null;
  status: string | null;
  employmentType: string | null;
  hiredOn: string;
  terminatedOn: string | null;
  basicSalary?: string;
  monthlyAllowance?: string;
  currency?: string;
};

/** Employee master-data roster. Compensation columns are included ONLY when the caller is an admin
 *  AND asks for them (Wave 1 #5). `includeComp` for a non-admin is silently ignored.
 *  The optional `filter` (ADR-0047) narrows by department (on the CURRENT assignment) and free-text `q`.
 *  Note: a department-filtered master-data export legitimately excludes employees with no open
 *  assignment — that is intended behaviour for the roster view (see ADR-0047 §4). */
type MasterDataOptions = { includeTerminated?: boolean; filter?: ReportFilter };
/** Shared source retains every export join, including compensation multiplicity. */
function masterDataRowsTx(tx:Tx, scopeIds:string[]|undefined, opts:MasterDataOptions) {
  return tx
      .select({
        employeeCode: employment.employeeCode,
        name: person.fullName,
        email: person.primaryEmail,
        company: company.legalName,
        department: department.name,
        position: position.title,
        // R81 (9cbf5e0d): the DERIVED Employee Status, not the dropped stored column — so the Master Data
        // export's Status column reads identically to every Personnel screen instead of carrying retired
        // On Leave / Offboarding / Terminated values out of the system in a spreadsheet.
        status: employmentStatusSql(),
        employmentType: assignment.employmentType,
        hiredOn: employment.hiredOn,
        terminatedOn: employment.terminatedOn,
        basicSalary: compensation.basicSalary,
        monthlyAllowance: compensation.monthlyAllowance,
        currency: compensation.currency,
      })
      .from(employment)
      .innerJoin(person, eq(person.id, employment.personId))
      .innerJoin(company, eq(company.id, employment.companyId))
      .leftJoin(assignment, currentAssignment)
      .leftJoin(department, eq(department.id, assignment.departmentId))
      .leftJoin(position, eq(position.id, assignment.positionId))
      .leftJoin(
        compensation,
        and(
          eq(compensation.employmentId, employment.id),
          isNull(compensation.validTo),
          isNull(compensation.supersededAt),
        ),
      )
      .where(
        and(
          opts.includeTerminated ? undefined : isNull(employment.terminatedOn),
          opts.filter?.departmentId ? eq(assignment.departmentId, opts.filter.departmentId) : undefined,
          qWhere(opts.filter),
          scopeWhere(scopeIds),
        ),
      );
}

/** Exact dashboard count. No employee or compensation values leave the database. */
export function masterDataCount(ctx:SessionContext,scopeIds:string[]|undefined,opts:MasterDataOptions={}):Promise<number>{
  const scope=scopeIds?.slice(), input={...opts,filter:opts.filter?{...opts.filter}:undefined};
  return withAnalyticsPresentation(ctx,tx=>masterDataCountTx(tx,scope,input));
}

async function masterDataCountTx(tx:Tx,scope:string[]|undefined,input:MasterDataOptions):Promise<number> {
    const source=masterDataRowsTx(tx,scope,input).as('analytics_master_count');
    const [row]=await tx.select({total:count()}).from(source);
    return Number(row?.total??0);
}
export function masterDataExport(
  ctx: SessionContext,
  scopeIds: string[] | undefined,
  opts: { includeComp?: boolean; includeTerminated?: boolean; filter?: ReportFilter } = {},
): Promise<MasterDataRow[]> {
  const withComp = !!opts.includeComp && isAdmin(ctx);
  return withTenant(ctx, async (tx) => {
    const rows = await masterDataRowsTx(tx,scopeIds,opts).orderBy(person.fullName);
    return rows.map((r) => {
      const base: MasterDataRow = {
        employeeCode: r.employeeCode,
        name: r.name,
        email: r.email,
        company: r.company,
        department: r.department,
        position: r.position,
        status: r.status,
        employmentType: r.employmentType,
        hiredOn: r.hiredOn,
        terminatedOn: r.terminatedOn,
      };
      if (withComp) {
        base.basicSalary = r.basicSalary ?? undefined;
        base.monthlyAllowance = r.monthlyAllowance ?? undefined;
        base.currency = r.currency ?? undefined;
      }
      return base;
    });
  });
}

/** Snapshot ownership is local to this request; no permission state is cached. */
function withAnalyticsPresentation<T>(supplied:SessionContext,read:(tx:Tx)=>Promise<T>):Promise<T>{
  const ctx={...supplied,roles:supplied.roles?.slice(),grants:supplied.grants?.map(grant=>({...grant}))};
  return withTenant(ctx,async tx=>{
    await assertAiPresentationPrincipalTx(tx,ctx);
    return read(tx);
  },{readOnlySnapshot:true});
}

/** A selected manager filter is an employment identity, not a manager-role grant.
 * The old dropdown offered every visible employment. Preserve that membership
 * without loading its complete roster or unrelated assignment/compensation facts. */
export function analyticsManagerSelection(ctx:SessionContext,scopeIds:string[]|undefined,selectedId:string|undefined):Promise<{employmentId:string;name:string}|null>{
  if(!selectedId||!UUID_RE.test(selectedId))return Promise.resolve(null);
  const scope=scopeIds?.slice();
  return withAnalyticsPresentation(ctx,async tx=>{
    const [row]=await tx.select({employmentId:employment.id,name:person.fullName})
      .from(employment).innerJoin(person,eq(person.id,employment.personId))
      .innerJoin(company,eq(company.id,employment.companyId))
      .where(and(eq(employment.id,selectedId),scopeWhere(scope))).limit(1);
    return row??null;
  });
}

type PeriodReportInput = {from:string;to:string;filter?:ReportFilter};
export type AnalyticsReportPage<T> = {rows:T[];state:PageState};
function validatedReportPage(input:PageQuery):PageQuery {
  const page={...input};
  if (!Number.isSafeInteger(page.page)||page.page<0||!Number.isSafeInteger(page.offset)||page.offset<0||
      !(page.size==='all'||PAGE_SIZE_OPTIONS.some(size=>size===page.size))||
      page.limit!==(page.size==='all'?ALL_ROW_CEILING:page.size)||
      page.offset!==(page.size==='all'?0:page.page*page.limit))throw new Error('Invalid analytics page');
  return page;
}

export type HireRow = {
  name: string;
  company: string;
  department: string | null;
  position: string | null;
  hiredOn: string;
};

/** Assignment version effective at a given date column (ADR-0047 temporal-coherence): the version whose
 *  validity range covers the event date, non-superseded. Used so department-filtered event reports
 *  resolve the department AS OF the event, not the (possibly closed/null) current assignment.
 *  `eventDate` is an employment column (hiredOn / terminatedOn).
 *
 *  `inclusiveEnd` controls the upper bound:
 *   - new-hire (false): standard half-open [validFrom, validTo) — `validTo > eventDate`. The genesis
 *     row is open (validTo null) so it always matches; a same-day transfer (validFrom = hireDate) is
 *     not a hire-date department, so the half-open bound correctly keeps the genesis row.
 *   - termination (true): the leaver's last assignment is CLOSED exactly on the termination date
 *     (`terminateEmploymentTx` sets validTo = terminationDate). The employee was in that department
 *     through their last day, so we include `validTo = eventDate` (`validTo >= eventDate`). */
const assignmentEffectiveAt = (
  eventDate: typeof employment.hiredOn | typeof employment.terminatedOn,
  inclusiveEnd = false,
) =>
  and(
    eq(assignment.employmentId, employment.id),
    isNull(assignment.supersededAt),
    lte(assignment.validFrom, eventDate),
    or(isNull(assignment.validTo), inclusiveEnd ? gte(assignment.validTo, eventDate) : gt(assignment.validTo, eventDate)),
  );

/** Employees hired within [from, to] (inclusive) — the new-hire cohort for the period.
 *  `filter` (ADR-0047): department resolved against the assignment effective on the hire date. */
function newHiresRowsTx(tx:Tx,scopeIds:string[]|undefined,p:PeriodReportInput) {
  return tx
      .select({
        employmentId: sql<string>`${employment.id}`.as('employment_id'),
        assignmentId: sql<string|null>`${assignment.id}`.as('assignment_id'),
        name: sql<string>`${person.fullName}`.as('name'),
        company: sql<string>`${company.legalName}`.as('company'),
        department: sql<string|null>`${department.name}`.as('department'),
        position: sql<string|null>`${position.title}`.as('position'),
        hiredOn: sql<string>`${employment.hiredOn}`.mapWith(employment.hiredOn).as('hiredOn'),
      })
      .from(employment)
      .innerJoin(person, eq(person.id, employment.personId))
      .innerJoin(company, eq(company.id, employment.companyId))
      .leftJoin(assignment, assignmentEffectiveAt(employment.hiredOn))
      .leftJoin(department, eq(department.id, assignment.departmentId))
      .leftJoin(position, eq(position.id, assignment.positionId))
      .where(
        and(
          gte(employment.hiredOn, p.from),
          lte(employment.hiredOn, p.to),
          p.filter?.departmentId ? eq(assignment.departmentId, p.filter.departmentId) : undefined,
          qWhere(p.filter),
          scopeWhere(scopeIds),
        ),
      );
}

/** Complete export; the page API below never limits this source. */
export function newHires(ctx:SessionContext,scopeIds:string[]|undefined,p:PeriodReportInput):Promise<HireRow[]>{
  return withTenant(ctx,async tx=>{
    const rows=await newHiresRowsTx(tx,scopeIds,p).orderBy(desc(employment.hiredOn));
    return rows.map(({employmentId,assignmentId,...row})=>row);
  });
}

export async function newHiresPage(ctx:SessionContext,scopeIds:string[]|undefined,p:PeriodReportInput&{page:PageQuery}):Promise<AnalyticsReportPage<HireRow>>{
  const page=validatedReportPage(p.page),scope=scopeIds?.slice(),input={from:p.from,to:p.to,filter:p.filter?{...p.filter}:undefined};
  return withAnalyticsPresentation(ctx,tx=>newHiresPageTx(tx,scope,input,page));
}

async function newHiresPageTx(tx:Tx,scope:string[]|undefined,input:PeriodReportInput,page:PageQuery):Promise<AnalyticsReportPage<HireRow>> {
    const source=newHiresRowsTx(tx,scope,input).as('analytics_newHires_page');
    const rows=await tx.select({
      name:source.name,
      company:source.company,
      department:source.department,
      position:source.position,
      hiredOn:source.hiredOn,
      total:sql<number>`count(*) over()::int`,
    }).from(source).orderBy(desc(source.hiredOn),source.name,source.employmentId,source.assignmentId).limit(page.limit).offset(page.offset);
    // An empty page still reports the full population (including an out-of-range page).
    const total=rows.length?Number(rows[0].total):Number((await tx.select({total:count()}).from(source))[0]?.total??0);
    return {rows:rows.map(({total,...row})=>row),state:pageState(page,total,rows.length)};
}
export type TerminationRow = {
  name: string;
  company: string;
  department: string | null;
  terminatedOn: string | null;
  terminationType: string | null;
  terminationReason: string | null;
};

/** Employees terminated within [from, to] (inclusive) — the leaver cohort, with classification.
 *  `filter` (ADR-0047): department resolved against the assignment effective on the termination date.
 *  This matters because a terminated employee's open assignment is CLOSED (validTo set), so a current
 *  assignment join would yield a null department and silently drop every leaver from a dept filter. */
function terminationsRowsTx(tx:Tx,scopeIds:string[]|undefined,p:PeriodReportInput) {
  const datedAssignment=aliasedTable(assignment,'termination_assignment');
  // Native RLS can estimate this population as a handful of rows and then
  // materialize every assignment for every leaver (50k × 10k in the measured
  // plan). Keep the indexed employment/date correlation inside a real OFFSET 0
  // boundary. Drizzle's .offset(0) omits SQL, so use its public SQL join API.
  // No LIMIT: inclusive validTo can legitimately match both adjacent versions.
  const temporalAssignments=sql`(select ${assignment.id},${assignment.departmentId}
    from ${assignment} where ${assignmentEffectiveAt(employment.terminatedOn,true)} offset 0)
    as ${sql.identifier('termination_assignment')}`;
  return tx
      .select({
        employmentId: sql<string>`${employment.id}`.as('employment_id'),
        assignmentId: sql<string|null>`${datedAssignment.id}`.as('assignment_id'),
        name: sql<string>`${person.fullName}`.as('name'),
        company: sql<string>`${company.legalName}`.as('company'),
        department: sql<string|null>`${department.name}`.as('department'),
        terminatedOn: sql<string|null>`${employment.terminatedOn}`.mapWith(employment.terminatedOn).as('terminatedOn'),
        terminationType: sql<string|null>`${employment.terminationType}`.as('terminationType'),
        terminationReason: sql<string|null>`${employment.terminationReason}`.as('terminationReason'),
      })
      .from(employment)
      .innerJoin(person, eq(person.id, employment.personId))
      .innerJoin(company, eq(company.id, employment.companyId))
      .leftJoinLateral(temporalAssignments,sql`true`)
      .leftJoin(department, eq(department.id, datedAssignment.departmentId))
      .where(
        and(
          gte(employment.terminatedOn, p.from),
          lte(employment.terminatedOn, p.to),
          p.filter?.departmentId ? eq(datedAssignment.departmentId, p.filter.departmentId) : undefined,
          qWhere(p.filter),
          scopeWhere(scopeIds),
        ),
      );
}

/** Complete export; the page API below never limits this source. */
export function terminations(ctx:SessionContext,scopeIds:string[]|undefined,p:PeriodReportInput):Promise<TerminationRow[]>{
  return withTenant(ctx,async tx=>{
    const rows=await terminationsRowsTx(tx,scopeIds,p).orderBy(desc(employment.terminatedOn));
    return rows.map(({employmentId,assignmentId,...row})=>row);
  });
}

export async function terminationsPage(ctx:SessionContext,scopeIds:string[]|undefined,p:PeriodReportInput&{page:PageQuery}):Promise<AnalyticsReportPage<TerminationRow>>{
  const page=validatedReportPage(p.page),scope=scopeIds?.slice(),input={from:p.from,to:p.to,filter:p.filter?{...p.filter}:undefined};
  return withAnalyticsPresentation(ctx,tx=>terminationsPageTx(tx,scope,input,page));
}

async function terminationsPageTx(tx:Tx,scope:string[]|undefined,input:PeriodReportInput,page:PageQuery):Promise<AnalyticsReportPage<TerminationRow>> {
    const source=terminationsRowsTx(tx,scope,input).as('analytics_terminations_page');
    const rows=await tx.select({
      name:source.name,
      company:source.company,
      department:source.department,
      terminatedOn:source.terminatedOn,
      terminationType:source.terminationType,
      terminationReason:source.terminationReason,
      total:sql<number>`count(*) over()::int`,
    }).from(source).orderBy(desc(source.terminatedOn),source.name,source.employmentId,source.assignmentId).limit(page.limit).offset(page.offset);
    // An empty page still reports the full population (including an out-of-range page).
    const total=rows.length?Number(rows[0].total):Number((await tx.select({total:count()}).from(source))[0]?.total??0);
    return {rows:rows.map(({total,...row})=>row),state:pageState(page,total,rows.length)};
}
export type TurnoverResult = {
  leavers: number;
  headcountStart: number;
  headcountEnd: number;
  avgHeadcount: number;
  turnoverPct: number;
};

/** Turnover rate for [from, to] = leavers ÷ average headcount × 100 (standard HR KPI).
 *  Average headcount = (active at `from` + active at `to`) / 2. */
export function turnoverRate(
  ctx: SessionContext,
  scopeIds: string[] | undefined,
  p: { from: string; to: string },
): Promise<TurnoverResult> {
  return withTenant(ctx, async (tx) => {
    const headcountAt = async (d: string): Promise<number> => {
      const [r] = await tx
        .select({ c: count() })
        .from(employment)
        .where(and(activeAsOf(d), scopeWhere(scopeIds)));
      return Number(r?.c ?? 0);
    };
    const [lv] = await tx
      .select({ c: count() })
      .from(employment)
      .where(
        and(gte(employment.terminatedOn, p.from), lte(employment.terminatedOn, p.to), scopeWhere(scopeIds)),
      );
    const leavers = Number(lv?.c ?? 0);
    const headcountStart = await headcountAt(p.from);
    const headcountEnd = await headcountAt(p.to);
    const avgHeadcount = round1((headcountStart + headcountEnd) / 2);
    const turnoverPct = avgHeadcount > 0 ? round1((leavers / avgHeadcount) * 100) : 0;
    return { leavers, headcountStart, headcountEnd, avgHeadcount, turnoverPct };
  });
}

export type ChangeJobRow = {
  name: string;
  company: string;
  fromDepartment: string | null;
  toDepartment: string | null;
  fromPosition: string | null;
  toPosition: string | null;
  effectiveOn: string;
};

/**
 * Change Job Transactions (ADR-0047) — every in-period department/position move, read from the
 * bitemporal `assignment` version history. Read-only — no domain event.
 *
 * Versioning semantics:
 *  - The SUCCESSOR is an `assignment` version with `validFrom` in [from, to] and `supersededAt IS NULL`
 *    (correction tombstones excluded).
 *  - The PREDECESSOR is INNER-joined on `prior.employmentId = next.employmentId AND
 *    prior.validTo = next.validFrom AND prior.supersededAt IS NULL` — `transferEmployee` closes the
 *    prior open row (validTo = effectiveDate) and inserts the successor, so a real change always has a
 *    closed predecessor abutting the successor's validFrom.
 *  - The INNER JOIN is the "this is a job change, not a hire" guard: a hire's genesis assignment has
 *    `validFrom = hiredOn` and no predecessor row with `validTo = validFrom`, so it is dropped.
 *  - Terminations are excluded for free: `terminateEmploymentTx` closes the open row WITHOUT inserting
 *    a successor, so there is no in-window `validFrom` successor to falsely report.
 */
function changeJobTransactionsRowsTx(tx:Tx,scopeIds:string[]|undefined,p:PeriodReportInput) {
  const prior = aliasedTable(assignment, 'prior_assignment');
  const fromDept = aliasedTable(department, 'from_department');
  const fromPos = aliasedTable(position, 'from_position');
  return tx
      .select({
        employmentId: sql<string>`${employment.id}`.as('employment_id'),
        assignmentId: sql<string|null>`${assignment.id}`.as('assignment_id'),
        name: sql<string>`${person.fullName}`.as('name'),
        company: sql<string>`${company.legalName}`.as('company'),
        fromDepartment: sql<string|null>`${fromDept.name}`.as('fromDepartment'),
        toDepartment: sql<string|null>`${department.name}`.as('toDepartment'),
        fromPosition: sql<string|null>`${fromPos.title}`.as('fromPosition'),
        toPosition: sql<string|null>`${position.title}`.as('toPosition'),
        effectiveOn: sql<string>`${assignment.validFrom}`.mapWith(assignment.validFrom).as('effectiveOn'),
      })
      .from(assignment)
      .innerJoin(employment, eq(employment.id, assignment.employmentId))
      .innerJoin(person, eq(person.id, employment.personId))
      .innerJoin(company, eq(company.id, employment.companyId))
      // predecessor: closed version abutting the successor's validFrom — INNER drops genesis hires.
      .innerJoin(
        prior,
        and(
          eq(prior.employmentId, assignment.employmentId),
          eq(prior.validTo, assignment.validFrom),
          isNull(prior.supersededAt),
        ),
      )
      .leftJoin(department, eq(department.id, assignment.departmentId)) // to-department
      .leftJoin(position, eq(position.id, assignment.positionId)) // to-position
      .leftJoin(fromDept, eq(fromDept.id, prior.departmentId))
      .leftJoin(fromPos, eq(fromPos.id, prior.positionId))
      .where(
        and(
          gte(assignment.validFrom, p.from),
          lte(assignment.validFrom, p.to),
          isNull(assignment.supersededAt), // exclude correction tombstones on the successor
          // dept filter matches a move that TOUCHED the department (either side).
          p.filter?.departmentId
            ? or(eq(assignment.departmentId, p.filter.departmentId), eq(prior.departmentId, p.filter.departmentId))
            : undefined,
          qWhere(p.filter),
          scopeWhere(scopeIds),
        ),
      );
}

/** Complete export; the page API below never limits this source. */
export function changeJobTransactions(ctx:SessionContext,scopeIds:string[]|undefined,p:PeriodReportInput):Promise<ChangeJobRow[]>{
  return withTenant(ctx,async tx=>{
    const rows=await changeJobTransactionsRowsTx(tx,scopeIds,p).orderBy(desc(assignment.validFrom), person.fullName);
    return rows.map(({employmentId,assignmentId,...row})=>row);
  });
}

export async function changeJobTransactionsPage(ctx:SessionContext,scopeIds:string[]|undefined,p:PeriodReportInput&{page:PageQuery}):Promise<AnalyticsReportPage<ChangeJobRow>>{
  const page=validatedReportPage(p.page),scope=scopeIds?.slice(),input={from:p.from,to:p.to,filter:p.filter?{...p.filter}:undefined};
  return withAnalyticsPresentation(ctx,tx=>changeJobTransactionsPageTx(tx,scope,input,page));
}

type ChangeJobPageEnvelope = {total:number} & (
  | (Omit<ChangeJobRow,'effectiveOn'> & {assignmentId:string;effectiveOn:string|Date})
  | {assignmentId:null;name:null;company:null;fromDepartment:null;toDepartment:null;fromPosition:null;toPosition:null;effectiveOn:null}
);

/** The LEFT JOIN's absent assignment is transport only; never a business row.
 * Raw execute bypasses select-field decoding, so retain the column's date decoder. */
function changeJobPageRow(row:ChangeJobPageEnvelope):ChangeJobRow|null {
  if(row.assignmentId===null)return null;
  const effectiveOn=assignment.validFrom.mapFromDriverValue(row.effectiveOn);
  if(typeof effectiveOn!=='string')throw new Error('Invalid change-job effective date');
  return {name:row.name,company:row.company,fromDepartment:row.fromDepartment,toDepartment:row.toDepartment,
    fromPosition:row.fromPosition,toPosition:row.toPosition,effectiveOn};
}

async function changeJobTransactionsPageTx(tx:Tx,scope:string[]|undefined,input:PeriodReportInput,page:PageQuery):Promise<AnalyticsReportPage<ChangeJobRow>> {
    const source=changeJobTransactionsRowsTx(tx,scope,input);
    // Exactly one evaluation of the unchanged relation feeds both the exact
    // population count and the bounded page, including an empty/past-end page.
    const envelope=await tx.execute<ChangeJobPageEnvelope>(sql`
      with analytics_changeJobTransactions_page as materialized (${source.getSQL()})
      select population.total, selected.assignment_id as "assignmentId", selected.name, selected.company,
        selected."fromDepartment", selected."toDepartment", selected."fromPosition", selected."toPosition", selected."effectiveOn"
      from (select count(*)::int as total from analytics_changeJobTransactions_page) population
      left join (
        select * from analytics_changeJobTransactions_page
        order by "effectiveOn" desc, name, employment_id, assignment_id
        limit ${page.limit} offset ${page.offset}
      ) selected on true
      order by selected."effectiveOn" desc, selected.name, selected.employment_id, selected.assignment_id
    `);
    const rows=envelope.map(changeJobPageRow).filter((row):row is ChangeJobRow=>row!==null);
    return {rows,state:pageState(page,Number(envelope[0].total),rows.length)};
}
// ───────────────────────── Dimension distributions (visual charts) ─────────────────────────
// Every distribution is filter-aware and shares one native population. Count each raw value in
// PostgreSQL, then fold those counts into the existing presentation buckets in JavaScript.
//
// Bucket sentinel keys are returned as machine codes; the UI maps them to localized labels.
export const UNKNOWN_BUCKET = '__unknown__';
export const UNASSIGNED_BUCKET = '__unassigned__';

const demographicFields = [
  'gender', 'maritalStatus', 'dateOfBirth', 'workState', 'costCenterName', 'employmentStatus', 'departmentName',
] as const;
type DemographicField = (typeof demographicFields)[number];
type DemographicCountRow = Record<DemographicField, string | null> & { groupingMask: number; count: string };
const demographicTotalMask = (1 << demographicFields.length) - 1;
const demographicFieldByMask = new Map(demographicFields.map((field, index) =>
  [demographicTotalMask ^ (1 << (demographicFields.length - 1 - index)), field] as const,
));

/** The original visible employment population supplies every dimension. */
function dimensionRowsTx(tx: Tx, scopeIds: string[] | undefined, filters: AnalyticsFilters, asOf: string) {
  return tx
    .select({
      // A bytewise equality grouping retains the original distinct JS string keys.
      gender: sql<string | null>`${person.gender}::text collate "C"`.as('gender'),
      maritalStatus: sql<string | null>`${person.maritalStatus}::text collate "C"`.as('maritalStatus'),
      dateOfBirth: sql<string | null>`${person.dateOfBirth}::text collate "C"`.as('dateOfBirth'),
      workState: sql<string | null>`${employment.workState}::text collate "C"`.as('workState'),
      costCenterName: sql<string | null>`${costCenter.name}::text collate "C"`.as('costCenterName'),
      employmentStatus: sql<string>`(${employmentStatusSql(asOf)})::text collate "C"`.as('employmentStatus'),
      departmentName: sql<string | null>`${department.name}::text collate "C"`.as('departmentName'),
    })
    .from(employment)
    .innerJoin(person, eq(person.id, employment.personId))
    .leftJoin(assignment, currentAssignment)
    .leftJoin(department, eq(department.id, assignment.departmentId))
    .leftJoin(costCenter, eq(costCenter.id, assignment.costCenterId))
    .where(analyticsWhere({ ...filters, lifecycleStatus: filters.lifecycleStatus ?? 'active' }, scopeIds, { asOf }));
}

/** Bucket a date-of-birth (ISO) into an age band as of `asOf`; null DOB → UNKNOWN_BUCKET. */
function ageBand(dob: string | null, asOf: string): string {
  if (!dob) return UNKNOWN_BUCKET;
  const a = new Date(asOf);
  const b = new Date(dob);
  let age = a.getFullYear() - b.getFullYear();
  const m = a.getMonth() - b.getMonth();
  if (m < 0 || (m === 0 && a.getDate() < b.getDate())) age--;
  if (age < 25) return '<25';
  if (age < 35) return '25-34';
  if (age < 45) return '35-44';
  if (age < 55) return '45-54';
  return '55+';
}

export type Demographics = {
  total: number;
  byGender: DimensionCount[];
  byMarital: DimensionCount[];
  byAgeBand: DimensionCount[];
  byLocation: DimensionCount[];
  byCostCentre: DimensionCount[];
  byEmploymentStatus: DimensionCount[]; // the five DERIVED Employee Status buckets (9cbf5e0d)
  byDepartment: DimensionCount[];
};

const AGE_ORDER = ['<25', '25-34', '35-44', '45-54', '55+', UNKNOWN_BUCKET];

/** Workforce demographics in one query — gender / marital / age-band / location / cost-centre / 5-way
 *  assignment-status / department, all filter-aware. Person-level dimensions sum to `total` (Unknown
 *  bucket inclusive). Assignment-derived dimensions (costCentre/department/status) fold no-current-
 *  assignment rows into the Unassigned bucket so they also sum to total. */
export async function workforceDemographics(
  ctx: SessionContext,
  scopeIds: string[] | undefined,
  opts: { asOf: string; filters?: AnalyticsFilters },
): Promise<Demographics> {
  return withTenant(ctx,tx=>workforceDemographicsTx(tx,scopeIds,opts));
}
async function workforceDemographicsTx(
  tx: Tx, scopeIds: string[] | undefined, opts: { asOf: string; filters?: AnalyticsFilters },
): Promise<Demographics> {
  const population = dimensionRowsTx(tx, scopeIds, opts.filters ?? {}, opts.asOf).as('demographic_population');
  const columns = demographicFields.map(field => sql.identifier(field));
  const columnList = sql.join(columns, sql`, `);
  const groups = sql.join(columns.map(column => sql`(${column})`), sql`, `);
  // GROUPING distinguishes a real NULL bucket from an absent dimension or the total.
  const rows = await tx.execute<DemographicCountRow>(sql`
    select grouping(${columnList}) as "groupingMask", ${columnList}, count(*)::text as count
    from ${population}
    group by grouping sets ((), ${groups})
  `);

  const tallies = new Map(demographicFields.map(field => [field, new Map<string, number>()] as const));
  let total = 0;
  for (const row of rows) {
    const count = Number(row.count);
    if (row.groupingMask === demographicTotalMask) {
      total = count;
      continue;
    }
    const field = demographicFieldByMask.get(row.groupingMask);
    if (!field) throw new Error('Unexpected workforce demographic grouping');
    const value = row[field];
    const nullBucket = field === 'costCenterName' || field === 'departmentName' ? UNASSIGNED_BUCKET : UNKNOWN_BUCKET;
    // Keep the original date interpretation and fold raw DOB counts into the age bands here.
    const name = field === 'dateOfBirth' ? ageBand(value, opts.asOf) : value ?? nullBucket;
    const buckets = tallies.get(field)!;
    buckets.set(name, (buckets.get(name) ?? 0) + count);
  }
  const dimension = (field: DemographicField) =>
    [...tallies.get(field)!].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  const byAgeBand = dimension('dateOfBirth').sort((a, b) => AGE_ORDER.indexOf(a.name) - AGE_ORDER.indexOf(b.name));
  return {
    total,
    byGender: dimension('gender'),
    byMarital: dimension('maritalStatus'),
    byAgeBand,
    byLocation: dimension('workState'),
    byCostCentre: dimension('costCenterName'),
    byDepartment: dimension('departmentName'),
    byEmploymentStatus: dimension('employmentStatus'),
  };
}

/**
 * Nationality distribution (epfCitizenship proxy) — the HIGHEST-RISK dimension, with three fixes:
 *  (a) RLS scope mismatch: employee_statutory_my RLS is can_see_person (an ABAC subtree check), not the
 *      company-scope every other function uses. Under a scoped (non-admin) viewer this would silently
 *      undercount, so this dimension is ADMIN-ONLY — returns null for non-admins (the UI hides the card).
 *  (b) Per-person, not per-employment: employee_statutory_my is keyed one-row-per-person while a person
 *      can hold concurrent employments. We count DISTINCT person, not employment rows.
 *  (c) epfCitizenship defaults to 'citizen' when unset, and persons with no statutory row must not
 *      vanish: LEFT JOIN to a DISTINCT-person base and fold missing rows to UNKNOWN_BUCKET. A UI footnote
 *      flags the default-citizen caveat. Approximate proxy pending a real `nationality` column.
 */
export async function demographicsByNationality(
  ctx: SessionContext,
  scopeIds: string[] | undefined,
  opts: { asOf: string; filters?: AnalyticsFilters },
): Promise<DimensionCount[] | null> {
  if (!isAdmin(ctx)) return null; // (a) admin-only — scoped viewers get the card omitted.
  const filters = opts.filters ?? {};
  return withTenant(ctx,tx=>demographicsByNationalityTx(tx,ctx,scopeIds,opts,filters));
}

async function demographicsByNationalityTx(tx:Tx,ctx:SessionContext,scopeIds:string[]|undefined,opts:{asOf:string;filters?:AnalyticsFilters},filters:AnalyticsFilters):Promise<DimensionCount[]|null> {
  if (!isAdmin(ctx)) return null;
    // (b) Aggregate distinct people in the native enum bucket, retaining every
    // original join/filter. At most three citizenships plus missing-row Unknown
    // cross the driver; concurrent employments still count one person.
    const rows = await tx
      .select({ citizenship: employeeStatutoryMy.epfCitizenship, count: sql<string>`count(distinct ${person.id})` })
      .from(employment)
      .innerJoin(person, eq(person.id, employment.personId))
      .leftJoin(assignment, currentAssignment)
      // (c) LEFT JOIN statutory so persons with no row are kept (citizenship → null → Unknown).
      .leftJoin(employeeStatutoryMy, eq(employeeStatutoryMy.personId, person.id))
      .where(
        analyticsWhere({ ...filters, lifecycleStatus: filters.lifecycleStatus ?? 'active' }, scopeIds, { asOf: opts.asOf }),
      )
      .groupBy(employeeStatutoryMy.epfCitizenship);
    // The original DISTINCT query had no order. Preserve descending counts;
    // equal-count bucket order remains unspecified, without a new collation.
    return rows.map((r) => ({ name: r.citizenship ?? UNKNOWN_BUCKET, count: Number(r.count) }))
      .sort((a, b) => b.count - a.count);
}
// ───────────────────────────── Leave analytics ─────────────────────────────
// leave_ledger is tenant-scoped only (no companyId/department/costCenter), so EVERY leave aggregation
// JOINs leave_ledger → employment → company and applies scopeWhere explicitly. Read-only → no events.

export type LeaveUtilisationRow = { name: string; granted: number; taken: number };

/** Leave utilisation per leave type: granted = accrual + in_lieu_accrual + positive adjustments;
 *  taken = −(sum of debits). Separate columns — NOT a single signed sum (which conflates adjustments). */
export async function leaveUtilisation(
  ctx: SessionContext,
  scopeIds: string[] | undefined,
  filters: AnalyticsFilters = {},
): Promise<LeaveUtilisationRow[]> {
  return withTenant(ctx,tx=>leaveUtilisationTx(tx,scopeIds,filters));
}

/** TEMPORARY (board dea9ee30, measuring kept totals): a test may let the two reads below ask totals kept in its own database. */
const keptTotals=()=>{const shape=(globalThis as {__leaveTotals?:'a'|'b'}).__leaveTotals;return shape?sql.raw(`leave_totals_${shape}`):null;};
async function leaveUtilisationTx(tx:Tx,scopeIds:string[]|undefined,filters:AnalyticsFilters):Promise<LeaveUtilisationRow[]> {
    const kept=keptTotals();
    if(kept){
      const totals=await tx.execute<{name:string;granted:string;taken:string}>(sql`select leave_type.name,
          coalesce(sum(case when t.entry_type in ('accrual','in_lieu_accrual') then t.added+t.removed when t.entry_type='adjustment' then t.added else 0 end),0)::text as granted,
          coalesce(-sum(case when t.entry_type='debit' then t.added+t.removed else 0 end),0)::text as taken
        from ${kept} t join leave_type on leave_type.id=t.leave_type_id join employment on employment.id=t.employment_id
        where ${and(scopeWhere(scopeIds), filters.companyId ? eq(employment.companyId, filters.companyId) : undefined)??sql`true`} group by leave_type.name order by leave_type.name`);
      return totals.map((r) => ({ name: r.name, granted: Number(r.granted), taken: Number(r.taken) }));
    }
    const rows = await tx
      .select({
        name: leaveType.name,
        // granted: positive accrual-style entries + positive adjustments.
        granted: sql<string>`coalesce(sum(case
          when ${leaveLedger.entryType} in ('accrual','in_lieu_accrual') then ${leaveLedger.days}
          when ${leaveLedger.entryType} = 'adjustment' and ${leaveLedger.days} > 0 then ${leaveLedger.days}
          else 0 end), 0)`,
        // taken: the magnitude of debits (stored negative) as a positive number.
        taken: sql<string>`coalesce(-sum(case when ${leaveLedger.entryType} = 'debit' then ${leaveLedger.days} else 0 end), 0)`,
      })
      .from(leaveLedger)
      .innerJoin(leaveType, eq(leaveType.id, leaveLedger.leaveTypeId))
      .innerJoin(employment, eq(employment.id, leaveLedger.employmentId))
      .where(and(scopeWhere(scopeIds), filters.companyId ? eq(employment.companyId, filters.companyId) : undefined))
      .groupBy(leaveType.name)
      .orderBy(leaveType.name);
    return rows.map((r) => ({ name: r.name, granted: Number(r.granted), taken: Number(r.taken) }));
}
// ─────────────────── Carry-forward & forfeiture report ───────────────────
// Per (employment, ANNUAL leave type) row for the leave-year cycle STARTING in the selected year: what
// carried in, its expiry date, and what was forfeited at open (cap-excess) vs at expiry — sourced from
// the SAME shared helper the /me breakdown uses (core/leave.ts#resolveCarryBreakdown), fed by bulk
// GROUP BY aggregates (no per-employee loop; Chin Hin scale ~4.5k employments is the sizing target).
//
// forfeitedAtOpen / forfeitedAtExpiry are read ONLY from reason-tagged ledger rows (CARRY_FORFEIT_REASON_
// CAP / _EXPIRY) — never reconstructed. Reconstruction cannot reproduce a PAST forfeit (its currentBalance
// input moves after the sweep runs), and date-matching untagged rows would misclassify a manual Jan-1
// adjustment as a system forfeit. The system is undeployed, so real tenants have zero untagged forfeit
// rows at release; an untagged negative adjustment is simply not counted as a forfeit (see test (e)).
export type CarryForwardReportRow = {
  employmentId: string;
  employeeName: string;
  company: string;
  department: string | null;
  leaveYear: number;
  /** Cycle start actually used (calendar 1 Jan, or the employee's hire-month anniversary). */
  cycleStart: string;
  carried: number;
  /** null when the policy has no expiry configured, OR the cycle is anniversary-earned and therefore
   *  outside expireCarriedLeave's sweep coverage (a real engine gap — see ORDERED STEPS / OUT OF SCOPE
   *  in the approved plan). Printing a date the system never enforces would be dishonest. */
  carryForwardExpiryDate: string | null;
  forfeitedAtOpen: number;
  forfeitedAtExpiry: number;
  /** Machine reason code(s) present on this row's tagged forfeits — 'cap' (exceeded the carry-forward
   *  limit at year/cycle open) and/or 'expiry' (auto forfeit due to expiry). Empty when neither forfeit
   *  occurred. Callers localize/label these (English for export, translated for the on-screen UI). */
  reasonCodes: ('cap' | 'expiry')[];
};

/** True iff this (employment, type)'s cycle is an earned-method policy on an anniversary-leaveCycle
 *  company — accrueEarnedLeave (not openLeaveYear) owns its carry-cap, and expireCarriedLeave's Jan-1
 *  "open marker" check never finds a marker for it, so the expiry sweep never covers it (engine gap). */
/*  bc36c768 — this used to spell the pair `method === 'earned_monthly' || method === 'earned_quarterly'`
 *  by hand instead of asking `isEarnedMethod`, so the engine-gap flag silently omitted any cadence added
 *  later. 'earned_daily' would have been the first: an anniversary daily-accrual type sits in exactly the
 *  same expiry-sweep gap and the report would have said nothing about it. One definition, so a new method
 *  cannot become invisible to the report that exists to surface engine gaps. */
const isAnniversaryEarned = (leaveCycle: string | null, method: string | undefined): boolean =>
  leaveCycle === 'anniversary' && isEarnedMethod(method);

type CarryForwardInput = {year:number;filter?:ReportFilter;companyId?:string};
function carryForwardEmploymentTerms(scopeIds:string[]|undefined,p:CarryForwardInput) {
  const yearStart=`${p.year}-01-01`,yearEnd=`${p.year}-12-31`;
  return {
    scope:scopeWhere(scopeIds),
    company:p.companyId ? eq(employment.companyId,p.companyId) : undefined,
    hired:lte(employment.hiredOn,yearEnd),
    termination:or(isNull(employment.terminatedOn),gte(employment.terminatedOn,yearStart)),
  };
}

function carryForwardPopulationWhere(scopeIds:string[]|undefined,p:CarryForwardInput,selectedIds?:string[]){
  const terms=carryForwardEmploymentTerms(scopeIds,p);
  return and(
    terms.scope,
    selectedIds ? inArray(employment.id,selectedIds) : undefined,
    terms.company,
    p.filter?.departmentId ? eq(assignment.departmentId, p.filter.departmentId) : undefined,
    qWhere(p.filter),
    terms.hired,
    terms.termination,
  );
}

/** The joined population for exports, selected-row enrichment and department-filtered identities. */
const carryForwardPopulationColumns={
  employmentId: employment.id,
  name: person.fullName,
  company: company.legalName,
  department: department.name,
  hiredOn: employment.hiredOn,
  gradeId: employment.gradeId,
  companyId: employment.companyId,
  leaveCycle: company.leaveCycle,
};
function carryForwardPopulationTx(tx:Tx,scopeIds:string[]|undefined,p:CarryForwardInput){
  return tx
      .select(carryForwardPopulationColumns)
      .from(employment)
      .innerJoin(person, eq(person.id, employment.personId))
      .innerJoin(company, eq(company.id, employment.companyId))
      .leftJoin(assignment, currentAssignment)
      .leftJoin(department, eq(department.id, assignment.departmentId))
      .where(carryForwardPopulationWhere(scopeIds,p))
      .orderBy(employment.id);
}
/** The same people for the figures, each with the leave benefit date that counts (7ee0135e revision 3), in the one statement. */
function carryForwardEmployeesTx(tx:Tx,scopeIds:string[]|undefined,p:CarryForwardInput,selectedIds?:string[]){
  return tx
      .select({...carryForwardPopulationColumns,leaveBenefitDate:withLeaveBenefitDate.columns})
      .from(employment)
      .innerJoin(person, eq(person.id, employment.personId))
      .innerJoin(company, eq(company.id, employment.companyId))
      .leftJoin(assignment, currentAssignment)
      .leftJoin(department, eq(department.id, assignment.departmentId))
      .leftJoin(withLeaveBenefitDate.table, withLeaveBenefitDate.on)
      .where(carryForwardPopulationWhere(scopeIds,p,selectedIds))
      .orderBy(employment.id);
}

/** Complete historical report: page limits never apply to exports. */
export function carryForwardReport(ctx:SessionContext,scopeIds:string[]|undefined,p:CarryForwardInput):Promise<CarryForwardReportRow[]>{
  return withTenant(ctx,tx=>carryForwardRowsTx(tx,scopeIds,p));
}

/** Calculate only the requested rows, retaining the existing localeCompare order.
 * Every identity is scanned and counted; only the requested rank prefix is retained.
 * Deep pages can still retain the population. Ledger/template reads are page-only. */
export async function carryForwardReportPage(ctx:SessionContext,scopeIds:string[]|undefined,p:CarryForwardInput&{page:PageQuery}):Promise<AnalyticsReportPage<CarryForwardReportRow>>{
  const page=validatedReportPage(p.page),scope=scopeIds?.slice(),input={year:p.year,companyId:p.companyId,filter:p.filter?{...p.filter}:undefined};
  return withAnalyticsPresentation(ctx,tx=>carryForwardReportPageTx(tx,scope,input,page));
}

type CarryPageIdentity = {employmentId:string;name:string};
type RankedCarryPageIdentity = CarryPageIdentity & {sourceOrdinal:number};

/** The old stable name sort used the cursor's UUID order to break equal comparisons. */
function carryPageIdentityOrder(a:RankedCarryPageIdentity,b:RankedCarryPageIdentity):number {
  return a.name.localeCompare(b.name)||a.sourceOrdinal-b.sourceOrdinal;
}
function carryPageRetentionLimit(page:PageQuery):number {
  return page.offset>Number.MAX_SAFE_INTEGER-page.limit?Number.MAX_SAFE_INTEGER:page.offset+page.limit;
}
/** A max heap retains the earliest rank prefix without allocating the requested size. */
function retainCarryPageIdentity(heap:RankedCarryPageIdentity[],candidate:RankedCarryPageIdentity,retain:number):void {
  if(heap.length<retain){
    let index=heap.length;heap.push(candidate);
    while(index>0){
      const parent=Math.floor((index-1)/2);
      if(carryPageIdentityOrder(heap[parent],candidate)>=0)break;
      heap[index]=heap[parent];index=parent;
    }
    heap[index]=candidate;
    return;
  }
  if(carryPageIdentityOrder(candidate,heap[0])>=0)return;
  let index=0;
  for(;;){
    const left=index*2+1;if(left>=heap.length)break;
    const right=left+1,child=right<heap.length&&carryPageIdentityOrder(heap[right],heap[left])>0?right:left;
    if(carryPageIdentityOrder(heap[child],candidate)<=0)break;
    heap[index]=heap[child];index=child;
  }
  heap[index]=candidate;
}

function carryIdentityDeclaration(tx:Tx,scope:string[]|undefined,input:CarryForwardInput) {
  const alias='analytics_carry_population';
  const declare=(population:SQLWrapper,id:SQLWrapper,name:SQLWrapper)=>sql`declare analytics_carry_identities no scroll cursor for
      select ${id} as "employmentId",${name} as name from ${population}
      order by ${id}`;
  const search=input.filter?.departmentId ? undefined : qWhere(input.filter);
  if(search){
    // Keep company bindings ahead of search. A matching Person PK supplies at most one
    // non-null name marker per partition. Employment events carry NULL and sort after
    // the marker. An empty name still matches by email and is distinct from no marker.
    const terms=carryForwardEmploymentTerms(scope,input);
    const companyScope=and(terms.scope,terms.company);
    const population=sql`(
      with "analytics_carry_scoped_employment" as not materialized (
        select ${employment.id}, ${employment.personId}, ${employment.companyId}, ${employment.hiredOn}, ${employment.terminatedOn}
        from ${employment}${companyScope ? sql` where ${companyScope}` : undefined}
      )
      select employment_id, carried_name
      from (
        select employment_id, max(person_name) over (
          partition by person_id order by event_kind
          rows between unbounded preceding and current row
        ) as carried_name
        from (
          select ${person.id} as person_id, 0 as event_kind,
            null::uuid as employment_id, ${person.fullName} as person_name
          from ${person} where ${search}
          union all
          select ${employment.personId}, 1, ${employment.id}, null::text
          from "analytics_carry_scoped_employment" as ${employment}
          inner join ${company} on ${eq(company.id,employment.companyId)}
          where ${and(terms.hired,terms.termination)}
        ) as "analytics_carry_identity_events"
      ) as "analytics_carry_windowed"
      where employment_id is not null and carried_name is not null
    ) ${sql.identifier(alias)}`;
    return declare(population,sql`${sql.identifier(alias)}."employment_id"`,sql`${sql.identifier(alias)}."carried_name"`);
  }
  // assignment_no_overlap allows at most one open, non-superseded assignment per employment.
  // Department's primary key makes the second left join cardinality-preserving as well.
  const population=input.filter?.departmentId
    ? carryForwardPopulationTx(tx,scope,input).as(alias)
    : tx.select({employmentId:employment.id,name:person.fullName})
        .from(employment)
        .innerJoin(person,eq(person.id,employment.personId))
        .innerJoin(company,eq(company.id,employment.companyId))
        .where(carryForwardPopulationWhere(scope,input))
        .orderBy(employment.id).as(alias);
  return declare(population,population.employmentId,population.name);
}

async function carryForwardReportPageTx(tx:Tx,scope:string[]|undefined,input:CarryForwardInput,page:PageQuery):Promise<AnalyticsReportPage<CarryForwardReportRow>> {
    const [annual]=await tx.select({id:leaveType.id}).from(leaveType).where(eq(leaveType.code,'ANNUAL')).limit(1);
    if(!annual)return {rows:[],state:pageState(page,0,0)};
    const identities:RankedCarryPageIdentity[]=[],retain=carryPageRetentionLimit(page);
    let total=0;
    await tx.execute(carryIdentityDeclaration(tx,scope,input));
    for(;;){
      const batch=await tx.execute<CarryPageIdentity>(sql`fetch forward 4096 from analytics_carry_identities`);
      for(const identity of batch){
        if(!Number.isSafeInteger(total+1))throw new Error('Analytics population count exceeds safe integer');
        retainCarryPageIdentity(identities,{...identity,sourceOrdinal:total},retain);total++;
      }
      if(batch.length<4096)break;
    }
    await tx.execute(sql`close analytics_carry_identities`);
    // At year-end December, every valid hire month is <= the as-of month.
    // earnedCycleStart therefore starts in input.year for calendar AND anniversary
    // populations admitted above. No financial eligibility is inferred from a cap.
    identities.sort(carryPageIdentityOrder);
    const selected=identities.slice(page.offset,retain).map(row=>row.employmentId);
    const rows=selected.length?await carryForwardRowsTx(tx,scope,input,selected):[];
    return {rows,state:pageState(page,total,rows.length)};
}
async function carryForwardRowsTx(tx:Tx,scopeIds:string[]|undefined,p:CarryForwardInput,selectedIds?:string[]):Promise<CarryForwardReportRow[]>{
  if(selectedIds?.length===0)return [];
    const year = p.year;
    const yearStart = `${year}-01-01`;
    const yearEnd = `${year}-12-31`;

    const [annualType] = await tx
      // 9816a5ad step 2: the type's own carry-forward rules — the cap and expiry date this report prints
      // must be the ones openLeaveYear / expireCarriedLeave actually enforced.
      .select({ id: leaveType.id, ...leaveTypeRuleColumns })
      .from(leaveType)
      .where(eq(leaveType.code, 'ANNUAL'))
      .limit(1);
    if (!annualType) return [];
    const leaveTypeId = annualType.id;

    // Population: employments hired on/before the year-end (so a cycle could have started this year) and
    // NOT terminated before Jan 1 of the year — leavers mid-year Y still appear (their final forfeit is a
    // record). Since-archived ANNUAL types are not filtered (history, not future action).
    const emps = await carryForwardEmployeesTx(tx,scopeIds,p,selectedIds);
    if (emps.length === 0) return [];

    // Every ANNUAL policy version (dated), so we can resolve the version active at EACH employee's cycle
    // open — not just the currently-active one (past-year reports must use the historical cap/expiry).

    // Per-employee cycle start (calendar 1 Jan / anniversary hire-month), evaluated as-of the year-end so
    // a mid-year joiner in year Y still resolves to their own cycle. Only rows whose cycle START falls in
    // the SELECTED year are kept — a report for year Y is the cycle starting in Y (ORDERED STEPS #3).
    const cycleStartByEmp = new Map<string, string>();
    for (const e of emps) {
      const cs = earnedCycleStart(e.hiredOn, yearEnd, e.leaveCycle);
      if (cs.slice(0, 4) === String(year)) cycleStartByEmp.set(e.employmentId, cs);
    }
    const inScopeEmps = emps.filter((e) => cycleStartByEmp.has(e.employmentId));
    if (inScopeEmps.length === 0) return [];
    const inScopeIds = inScopeEmps.map((e) => e.employmentId);

    // Bulk GROUP BY aggregates — one round-trip each, no per-employee loop.
    const priorBalRows = await tx
      .select({
        employmentId: leaveLedger.employmentId,
        bal: sql<string>`coalesce(sum(${leaveLedger.days}), 0)`,
      })
      .from(leaveLedger)
      .where(
        and(
          inArray(leaveLedger.employmentId, inScopeIds),
          eq(leaveLedger.leaveTypeId, leaveTypeId),
          lt(leaveLedger.effectiveOn, yearStart),
        ),
      )
      .groupBy(leaveLedger.employmentId);
    const priorBalByEmp = new Map(priorBalRows.map((r) => [r.employmentId, Number(r.bal)]));

    // Reason-tagged forfeit rows whose effectiveOn falls in the selected year (catches BOTH the Jan-1
    // cap-excess forfeit and an anniversary-dated 2D-3 cap forfeit, and the year-qualified expiry date).
    const forfeitRows = await tx
      .select({
        employmentId: leaveLedger.employmentId,
        reason: leaveLedger.reason,
        days: sql<string>`sum(${leaveLedger.days})`,
      })
      .from(leaveLedger)
      .where(
        and(
          inArray(leaveLedger.employmentId, inScopeIds),
          eq(leaveLedger.leaveTypeId, leaveTypeId),
          eq(leaveLedger.entryType, 'adjustment'),
          inArray(leaveLedger.reason, [CARRY_FORFEIT_REASON_CAP, CARRY_FORFEIT_REASON_EXPIRY]),
          gte(leaveLedger.effectiveOn, yearStart),
          lte(leaveLedger.effectiveOn, yearEnd),
        ),
      )
      .groupBy(leaveLedger.employmentId, leaveLedger.reason);
    const forfeitByEmp = new Map<string, { atOpen: number; atExpiry: number }>();
    for (const r of forfeitRows) {
      const cur = forfeitByEmp.get(r.employmentId) ?? { atOpen: 0, atExpiry: 0 };
      const amt = Math.abs(Number(r.days));
      if (r.reason === CARRY_FORFEIT_REASON_CAP) cur.atOpen += amt;
      else if (r.reason === CARRY_FORFEIT_REASON_EXPIRY) cur.atExpiry += amt;
      forfeitByEmp.set(r.employmentId, cur);
    }

    // Debits inside each employee's carry window — needed by the shared helper (it derives
    // carryForwardExpiryDate + carried; the forfeit figures below come from the tagged rows above, NOT
    // from this reconstruction, per the plan's dual-path rejection).
    const debitRows = await tx
      .select({
        employmentId: leaveLedger.employmentId,
        taken: sql<string>`coalesce(-sum(${leaveLedger.days}), 0)`,
      })
      .from(leaveLedger)
      .where(
        and(
          inArray(leaveLedger.employmentId, inScopeIds),
          eq(leaveLedger.leaveTypeId, leaveTypeId),
          eq(leaveLedger.entryType, 'debit'),
          gte(leaveLedger.effectiveOn, yearStart),
          lte(leaveLedger.effectiveOn, yearEnd),
        ),
      )
      .groupBy(leaveLedger.employmentId);
    const debitByEmp = new Map(debitRows.map((r) => [r.employmentId, Number(r.taken)]));

    // 6e9a126e RELEASE TWO — THE TEMPLATE LAYER, RESOLVED AT EACH EMPLOYEE'S OWN CYCLE OPEN.
    //
    // ⚠️ THIS IS THE READER THE APPROVED PLAN SINGLES OUT AS THE ONE RELEASE THREE WOULD BREAK, and the
    // mechanism is not the entitlement days — this report never reads them. It is that
    // `applyLeaveTypeRules(null, rules)` returns NULL. Once leave_policy is gone `resolveGradePolicy`
    // resolves nothing, the leave TYPE's carry cap and expiry never reach this line, `carryMax` reads 0 and
    // a closed year prints as "everything forfeited". `templateOverPolicy` materialises the carrier from
    // the winning template band, so the type's rules still land.
    //
    // ONE RESOLVER PER DISTINCT CYCLE OPEN, not one per employee: the cycle start is the only axis the
    // resolution depends on, and a calendar-cycle tenant has exactly one. Resolving at the employee's OWN
    // cycle open (rather than 1 January) is what makes the eligibility answer for an anniversary-cycle
    // employee the department and position they held when THEIR year opened.
    //
    // ⚠️ AND THE POLICY LAYER BESIDE IT STILL FILTERS AT `yearStart`, NOT AT `cycleStart` — a pre-existing
    // inconsistency (the comment below has always said "this cycle's open (yearStart)"). It is left exactly
    // as it was: changing which policy VERSION an anniversary-cycle employee's closed year resolves would
    // move figures this release is required not to move. The two dates coincide for every calendar-cycle
    // tenant, which is the only shape configured today.
    // 7ee0135e revision 3 — and the table in force that day before a leave benefit date, read with the employees above.
    const benefitDates = benefitDatesOf(inScopeEmps);
    const templatesAtCycle = new Map<string, Awaited<ReturnType<typeof buildTemplateEntitlementResolver>>>();
    for (const cs of new Set(cycleStartByEmp.values())) {
      templatesAtCycle.set(
        cs,
        await buildTemplateEntitlementResolver(tx, {
          employmentIds: inScopeIds,
          leaveTypeIds: [leaveTypeId],
          asOf: cs,
          benefitDates,
        }),
      );
    }

    const rows: CarryForwardReportRow[] = [];
    for (const e of inScopeEmps) {
      const cycleStart = cycleStartByEmp.get(e.employmentId)!;
      // Policy version active AT this cycle's open (yearStart) — resolveGradePolicy picks the
      // most-generous match for the employee's grade among versions valid at that date, exactly as
      // expireCarriedLeave does for a past year.
      // 6e9a126e RELEASE THREE — the policy layer is gone; the winning TEMPLATE BAND is the only source.
      // `policyForDatedReader` is precisely what keeps this report honest while nothing is configured:
      // with no band it still materialises the leave TYPE's carry cap, percentage and expiry at zero days,
      // so `applyLeaveTypeRules` has a carrier to overlay. Without it this line returns null, carryMax
      // reads 0, and every CLOSED year prints as "everything forfeited" — the exact defect the approved
      // plan named as the one release three would otherwise cause.
      // a32e894e Stage 2 — the table's carry once HR confirmed the type for this cycle (the engine's switch).
      const cycleBand = templatesAtCycle
        .get(cycleStart)!
        .bandFor(e.employmentId, leaveTypeId, serviceYearsAt(e.hiredOn, cycleStart));
      const policy = carryPolicyForOpening(
        applyLeaveTypeRules(policyForDatedReader(cycleBand, annualType), annualType),
        cycleBand,
        annualType,
        cycleStart,
      );
      const carryMax = policy?.carryMax ?? 0;
      // 7cd914b1: this report is ANNUAL-scoped by design, but an ANNUAL type may now carry by percentage.
      const carryPercent = policy?.carryPercent ?? null;
      // ed6f7a7b — THE SAME GATE core/read.ts#leaveEntitlementBreakdown applies, and for the same reason:
      // `resolveCarryBreakdown` is the shared ARITHMETIC and asks no carry-enabled question, so a type set
      // to "carry forward: None" that still holds a retained maximum reported a carried figure the engine
      // forfeited in full. Zeroing the inputs also blanks the expiry column via `carryConfigured`.
      // `forfeitedAtOpen`/`forfeitedAtExpiry` below are read from reason-TAGGED ledger rows, not
      // reconstructed, so what the engine actually posted is still reported unchanged.
      const carryOn = carryEnabled(policy);
      const carryMaxIfOn = carryOn ? carryMax : 0;
      const carryPercentIfOn = carryOn ? carryPercent : null;
      const anniversaryEarned = isAnniversaryEarned(e.leaveCycle, policy?.method);
      const priorBalance = priorBalByEmp.get(e.employmentId) ?? 0;
      const debitsInWindow = debitByEmp.get(e.employmentId) ?? 0;
      const { carried, carryForwardExpiryDate } = resolveCarryBreakdown({
        cycleStart,
        carryMax: carryMaxIfOn,
        carryPercent: carryPercentIfOn,
        expiry: policy?.carryExpiry ?? null,
        priorBalanceAtCycleStart: priorBalance,
        debitsInWindow,
        // currentBalance only affects capExcess/expiryForfeit (unused here — tagged rows are the source
        // of truth for forfeits), so a placeholder is safe.
        currentBalance: 0,
        asOf: yearEnd,
      });
      const forfeit = forfeitByEmp.get(e.employmentId) ?? { atOpen: 0, atExpiry: 0 };
      const forfeitedAtExpiry = anniversaryEarned ? 0 : round2(forfeit.atExpiry);
      const reasonCodes: ('cap' | 'expiry')[] = [];
      if (forfeit.atOpen > 0) reasonCodes.push('cap');
      if (forfeitedAtExpiry > 0) reasonCodes.push('expiry');
      rows.push({
        employmentId: e.employmentId,
        employeeName: e.name,
        company: e.company,
        department: e.department,
        leaveYear: year,
        cycleStart,
        carried,
        // Anniversary-earned cycles are outside the expiry sweep's coverage (no Jan-1 open marker) —
        // print a blank expiry rather than a date the system never enforces (ACCEPTED, unenforced-expiry).
        carryForwardExpiryDate: anniversaryEarned ? null : carryForwardExpiryDate,
        forfeitedAtOpen: round2(forfeit.atOpen),
        forfeitedAtExpiry,
        reasonCodes,
      });
    }
    rows.sort((a, b) => a.employeeName.localeCompare(b.employeeName));
    return rows;
}

export type LeaveBalanceRow = { name: string; balance: number };

/** Leave balances per leave type — the SAME canonical balance logic as core/leave.ts#leaveBalance
 *  (coalesce(sum(days),0) over FULL ledger history, carry-forward + forfeit entries included), summed
 *  across the scoped employees per type. Matching the Leave page is the requirement: full-history signed
 *  sum, no year-boundary cut. */
export async function leaveBalancesSummary(
  ctx: SessionContext,
  scopeIds: string[] | undefined,
  filters: AnalyticsFilters = {},
): Promise<LeaveBalanceRow[]> {
  return withTenant(ctx,tx=>leaveBalancesSummaryTx(tx,scopeIds,filters));
}

async function leaveBalancesSummaryTx(tx:Tx,scopeIds:string[]|undefined,filters:AnalyticsFilters):Promise<LeaveBalanceRow[]> {
    const kept=keptTotals();
    if(kept){
      const totals=await tx.execute<{name:string;balance:string}>(sql`select leave_type.name, coalesce(sum(t.added+t.removed),0)::text as balance
        from ${kept} t join leave_type on leave_type.id=t.leave_type_id join employment on employment.id=t.employment_id
        where ${and(scopeWhere(scopeIds), filters.companyId ? eq(employment.companyId, filters.companyId) : undefined)??sql`true`} group by leave_type.name order by leave_type.name`);
      return totals.map((r) => ({ name: r.name, balance: Number(r.balance) }));
    }
    const rows = await tx
      .select({
        name: leaveType.name,
        // identical expression to core/leave.ts#leaveBalance (coalesce(sum(days),0)), grouped by type.
        balance: sql<string>`coalesce(sum(${leaveLedger.days}), 0)`,
      })
      .from(leaveLedger)
      .innerJoin(leaveType, eq(leaveType.id, leaveLedger.leaveTypeId))
      .innerJoin(employment, eq(employment.id, leaveLedger.employmentId))
      .where(and(scopeWhere(scopeIds), filters.companyId ? eq(employment.companyId, filters.companyId) : undefined))
      .groupBy(leaveType.name)
      .orderBy(leaveType.name);
    return rows.map((r) => ({ name: r.name, balance: Number(r.balance) }));
}
export type SickLeaveTrendRow = { month: string; days: number };
export type SickLeaveTrend = { configured: boolean; series: SickLeaveTrendRow[] };

/** There is NO sick/category column on leave_type — only a free-text tenant-configurable `code`. We
 *  default to a candidate pattern (SICK / MC / MEDICAL / HOSPITAL...) rather than hard-coding 'SICK';
 *  callers may pass an explicit code to override. If no type matches, the trend renders "not configured"
 *  (configured=false, empty series) rather than a silently-wrong line. */
const SICK_CODE_RE = /SICK|^MC$|MEDICAL|HOSPITAL/i;

export async function sickLeaveTrend(
  ctx: SessionContext,
  scopeIds: string[] | undefined,
  p: { from: string; to: string; sickCode?: string; filters?: AnalyticsFilters },
): Promise<SickLeaveTrend> {
  const filters = p.filters ?? {};
  return withTenant(ctx,tx=>sickLeaveTrendTx(tx,scopeIds,p,filters));
}

async function sickLeaveTrendTx(tx:Tx,scopeIds:string[]|undefined,p:{from:string;to:string;sickCode?:string;filters?:AnalyticsFilters},filters:AnalyticsFilters):Promise<SickLeaveTrend> {
    const types = await tx.select({ id: leaveType.id, code: leaveType.code }).from(leaveType);
    const sickIds = p.sickCode
      ? types.filter((t) => t.code === p.sickCode).map((t) => t.id)
      : types.filter((t) => SICK_CODE_RE.test(t.code)).map((t) => t.id);
    if (sickIds.length === 0) return { configured: false, series: [] };
    const rows = await tx
      .select({
        month: sql<string>`to_char(${leaveLedger.effectiveOn}, 'YYYY-MM')`,
        days: sql<string>`coalesce(-sum(case when ${leaveLedger.entryType} = 'debit' then ${leaveLedger.days} else 0 end), 0)`,
      })
      .from(leaveLedger)
      .innerJoin(employment, eq(employment.id, leaveLedger.employmentId))
      .where(
        and(
          inArray(leaveLedger.leaveTypeId, sickIds),
          gte(leaveLedger.effectiveOn, p.from),
          lte(leaveLedger.effectiveOn, p.to),
          scopeWhere(scopeIds),
          filters.companyId ? eq(employment.companyId, filters.companyId) : undefined,
        ),
      )
      .groupBy(sql`to_char(${leaveLedger.effectiveOn}, 'YYYY-MM')`)
      .orderBy(sql`to_char(${leaveLedger.effectiveOn}, 'YYYY-MM')`);
    return { configured: true, series: rows.map((r) => ({ month: r.month, days: Number(r.days) })) };
}
// ─────────────────────────── Employee-movement series ───────────────────────────
export type MovementRow = { month: string; hires: number; leavers: number; netChange: number };

/** Hires / leavers / net-change per month over [from, to] — powers the movement line/trend chart.
 *  Honours company / department / manager / etc. filters via analyticsWhere (department resolves against
 *  the CURRENT assignment — consistent with the dimension charts; event-date dept resolution is the
 *  detail-table report's job, not this aggregate trend). */
export async function movementByMonth(
  ctx: SessionContext,
  scopeIds: string[] | undefined,
  p: { from: string; to: string; filters?: AnalyticsFilters },
): Promise<MovementRow[]> {
  const filters = p.filters ?? {};
  return withTenant(ctx,tx=>movementByMonthTx(tx,scopeIds,p,filters));
}

async function movementByMonthTx(tx:Tx,scopeIds:string[]|undefined,p:{from:string;to:string;filters?:AnalyticsFilters},filters:AnalyticsFilters):Promise<MovementRow[]> {
    const baseWhere = (dateCol: typeof employment.hiredOn | typeof employment.terminatedOn) =>
      and(gte(dateCol, p.from), lte(dateCol, p.to), analyticsWhere({ ...filters, lifecycleStatus: undefined }, scopeIds, {}));
    const hireRows = await tx
      .select({ month: sql<string>`to_char(${employment.hiredOn}, 'YYYY-MM')`, c: count() })
      .from(employment)
      .innerJoin(person, eq(person.id, employment.personId))
      .leftJoin(assignment, currentAssignment)
      .where(baseWhere(employment.hiredOn))
      .groupBy(sql`to_char(${employment.hiredOn}, 'YYYY-MM')`);
    const leaveRows = await tx
      .select({ month: sql<string>`to_char(${employment.terminatedOn}, 'YYYY-MM')`, c: count() })
      .from(employment)
      .innerJoin(person, eq(person.id, employment.personId))
      .leftJoin(assignment, currentAssignment)
      .where(baseWhere(employment.terminatedOn))
      .groupBy(sql`to_char(${employment.terminatedOn}, 'YYYY-MM')`);
    const m = new Map<string, MovementRow>();
    const ensure = (month: string) => {
      let row = m.get(month);
      if (!row) {
        row = { month, hires: 0, leavers: 0, netChange: 0 };
        m.set(month, row);
      }
      return row;
    };
    for (const r of hireRows) ensure(r.month).hires = Number(r.c);
    for (const r of leaveRows) ensure(r.month).leavers = Number(r.c);
    for (const row of m.values()) row.netChange = row.hires - row.leavers;
    return [...m.values()].sort((a, b) => a.month.localeCompare(b.month));
}
/** Turnover honouring the new dashboard filters (extends the period KPI to company-filter parity).
 *  Average headcount = (active at from + active at to) / 2; turnover = leavers ÷ avg × 100. */
export function turnoverRateFiltered(
  ctx: SessionContext,
  scopeIds: string[] | undefined,
  p: { from: string; to: string; filters?: AnalyticsFilters },
): Promise<TurnoverResult> {
  const filters = p.filters ?? {};
  const companyWhere = filters.companyId ? eq(employment.companyId, filters.companyId) : undefined;
  return withTenant(ctx,tx=>turnoverRateFilteredTx(tx,scopeIds,p,companyWhere));
}

async function turnoverRateFilteredTx(tx:Tx,scopeIds:string[]|undefined,p:{from:string;to:string;filters?:AnalyticsFilters},companyWhere:SQL|undefined):Promise<TurnoverResult> {
    const headcountAt = async (d: string): Promise<number> => {
      const [r] = await tx
        .select({ c: count() })
        .from(employment)
        .where(and(activeAsOf(d), scopeWhere(scopeIds), companyWhere));
      return Number(r?.c ?? 0);
    };
    const [lv] = await tx
      .select({ c: count() })
      .from(employment)
      .where(and(gte(employment.terminatedOn, p.from), lte(employment.terminatedOn, p.to), scopeWhere(scopeIds), companyWhere));
    const leavers = Number(lv?.c ?? 0);
    const headcountStart = await headcountAt(p.from);
    const headcountEnd = await headcountAt(p.to);
    const avgHeadcount = round1((headcountStart + headcountEnd) / 2);
    const turnoverPct = avgHeadcount > 0 ? round1((leavers / avgHeadcount) * 100) : 0;
    return { leavers, headcountStart, headcountEnd, avgHeadcount, turnoverPct };
}

/** The dashboard already owns one immutable snapshot. Count its three
 * Employment-only populations in one scan, without importing the movement
 * report's Person/Assignment joins or its broader filter set. Standalone RC
 * readers above retain their original statement boundaries. */
async function dashboardTurnoverAggregateTx(tx:Tx,scopeIds:string[]|undefined,p:{from:string;to:string},companyWhere:SQL|undefined):Promise<TurnoverResult>{
 const [row]=await tx.select({
  leavers:sql<string>`count(*) filter (where ${gte(employment.terminatedOn,p.from)} and ${lte(employment.terminatedOn,p.to)})`.as('analytics_turnover_leavers'),
  headcountStart:sql<string>`count(*) filter (where ${activeAsOf(p.from)})`.as('analytics_turnover_start'),
  headcountEnd:sql<string>`count(*) filter (where ${activeAsOf(p.to)})`.as('analytics_turnover_end'),
 }).from(employment).where(and(scopeWhere(scopeIds),companyWhere));
 const leavers=Number(row?.leavers??0),headcountStart=Number(row?.headcountStart??0),headcountEnd=Number(row?.headcountEnd??0);
 const avgHeadcount = round1((headcountStart + headcountEnd) / 2);
 const turnoverPct = avgHeadcount > 0 ? round1((leavers / avgHeadcount) * 100) : 0;
 return { leavers, headcountStart, headcountEnd, avgHeadcount, turnoverPct };
}

/** Expand each joined source row into its two dated events, then aggregate
 * months natively. A hire and termination in the same month remain two events;
 * no employment/person deduplication is introduced. The derived-status filter
 * deliberately keeps its original two-query owner and separate clock reads. */
async function dashboardMovementAggregateTx(tx:Tx,scopeIds:string[]|undefined,p:{from:string;to:string;filters?:AnalyticsFilters},filters:AnalyticsFilters):Promise<MovementRow[]>{
 if(filters.assignmentStatus)return movementByMonthTx(tx,scopeIds,p,filters);
 const eventDate=sql`"analytics_movement_event"."event_date"`;
 const month=sql<string>`to_char(${eventDate}, 'YYYY-MM')`;
 const events=sql`(values ('hire'::text,${employment.hiredOn}),('leaver'::text,${employment.terminatedOn})) as "analytics_movement_event"("kind","event_date")`;
 const rows=await tx.select({month,
  hires:sql<string>`count(*) filter (where "analytics_movement_event"."kind"='hire')`.as('analytics_movement_hires'),
  leavers:sql<string>`count(*) filter (where "analytics_movement_event"."kind"='leaver')`.as('analytics_movement_leavers'),
 }).from(employment).innerJoin(person,eq(person.id,employment.personId)).leftJoin(assignment,currentAssignment)
  .innerJoinLateral(events,sql`true`)
  .where(and(gte(eventDate,p.from),lte(eventDate,p.to),analyticsWhere({...filters,lifecycleStatus:undefined},scopeIds,{})))
  .groupBy(month);
 return rows.map(row=>{const hires=Number(row.hires),leavers=Number(row.leavers);return {month:row.month,hires,leavers,netChange:hires-leavers};})
  .sort((a,b)=>a.month.localeCompare(b.month));
}

export type AnalyticsDashboardInput = {
  from:string;to:string;year:number;filters:AnalyticsFilters;
  pages:{hires:PageQuery;terms:PageQuery;changeJobs:PageQuery;carryForward:PageQuery};
};

/** One display admission and one snapshot own all dashboard reports. Canonical
 * report bodies run sequentially on this Tx; no borrowed sibling can outlive it.
 * Metadata, exports and standalone report admissions retain their existing owners. */
export async function analyticsDashboard(supplied:SessionContext,scopeIds:string[]|undefined,p:AnalyticsDashboardInput) {
  const ctx={...supplied,roles:supplied.roles?.slice(),grants:supplied.grants?.map(grant=>({...grant}))};
  const scope=scopeIds?.slice(),from=p.from,to=p.to,year=p.year,filters={...p.filters};
  const filter:ReportFilter={departmentId:filters.departmentId,q:filters.q};
  const pages={hires:validatedReportPage(p.pages.hires),terms:validatedReportPage(p.pages.terms),
    changeJobs:validatedReportPage(p.pages.changeJobs),carryForward:validatedReportPage(p.pages.carryForward)};
  return withAnalyticsPresentation(ctx,async tx=>{
    await tx.execute(sql`set local jit=off`);
    const hc=await headcountSummaryTx(tx,scope,{asOf:to});
    const hires=await newHiresPageTx(tx,scope,{from,to,filter},pages.hires);
    const terms=await terminationsPageTx(tx,scope,{from,to,filter},pages.terms);
    const turnover=await dashboardTurnoverAggregateTx(tx,scope,{from,to},filters.companyId?eq(employment.companyId,filters.companyId):undefined);
    const changeJobs=await changeJobTransactionsPageTx(tx,scope,{from,to,filter},pages.changeJobs);
    const demographics=await workforceDemographicsTx(tx,scope,{asOf:to,filters});
    const nationality=await demographicsByNationalityTx(tx,ctx,scope,{asOf:to,filters},filters);
    const leaveUtil=await leaveUtilisationTx(tx,scope,filters);
    const leaveBalances=await leaveBalancesSummaryTx(tx,scope,filters);
    const sickTrend=await sickLeaveTrendTx(tx,scope,{from,to,filters},filters);
    const movement=await dashboardMovementAggregateTx(tx,scope,{from,to,filters},filters);
    const carryForward=await carryForwardReportPageTx(tx,scope,{year,filter,companyId:filters.companyId},pages.carryForward);
    const masterCount=await masterDataCountTx(tx,scope,{filter});
    return {hc,hires,terms,turnover,changeJobs,demographics,nationality,leaveUtil,leaveBalances,sickTrend,movement,carryForward,masterCount};
  });
}
