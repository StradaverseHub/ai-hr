/**
 * Board 34beedcd — PAYROLL EXCLUSION, ADD MANY AT ONCE. The Add Employee window picks companies first, narrows by the
 * Employee Profile's own choice fields or a name / Employee ID search, ticks employees (one by one or every match, at
 * most PAYROLL_EXCLUSION_BULK_MAX), then applies ONE Effective From / To / Reason to all of them: Review checks each one
 * with today's rules, Exclude saves the ready ones together.
 *
 * ONE OWNER: core/payroll-exclusion.ts still owns the fact and its single-row Edit / Remove. This module adds the
 * set-based reads (candidates, filter choices) and the set-based Add. The rules are the single Add's, evaluated for the
 * whole selection in a fixed number of statements (docs/SCALE-AND-RELEASE-RULES.md rule 2: no per-row or per-company
 * query in a request): in the company on Effective From, no overlap with or straight run-on from another live exclusion,
 * no month left paid on both sides, and in a month the employee moved company at least one paid day this company
 * employs them.
 *
 * INLINE, NOT A BACKGROUND JOB (owner decision 2026-12-16, recorded on the PR): the plan offered a background job with
 * a progress bar for large selections. Review and Exclude are set-based and bounded at 2,000 employees, so they run in
 * the request; test/payroll-exclusion-8210-policy-timing.test.ts measures them at that size.
 *
 * WHICH COMPANY: the exclusion is recorded for the employee's own company (employment.company_id), which is how the
 * candidate list matches companies (core/org-criteria.ts). A company is offered and accepted only where this session
 * administers its payroll (app.payroll_admin_company_ids(), asked once per statement) AND holds payroll.exclusion.add.
 *
 * ALL OR NOTHING AT SAVE: Exclude re-runs the Review's checks under the same locks the single Add takes. If the set of
 * ready employees is not exactly the one the person reviewed, nothing is saved and the fresh review is returned.
 */
import { and, asc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvents } from '../db/events';
import { businessUnit, company, department, employment, jobGrade, payrollExclusion, person, position, profileOption } from '../db/schema';
import { uuidArrayParam } from '../db/sql-arrays';
import { withPayrollHistoryTenant as withTenant } from './payroll-history-lock';
import { lockAccessConfigurationTx } from './access-configuration-lock';
import { lockPayrollInputsBulkTx } from './payroll-inputs-lock';
import { companySegmentsForPeriodBulk } from './employment-company';
import { orgCriteriaConditions, type OrgCriteria } from './org-criteria';
import { visibleLabelIdsCondition } from './system-labels';
import { ORG_ASSIGNMENT_CRITERIA } from './leave-org-criteria';
import { PayrollExclusionInputError, type ClosedRunNotice } from './payroll-exclusion';
import { todayInKualaLumpur } from '../lib/hr-date';
import { foldEmployeeCode } from '../lib/employee-search';
import { organisationChoiceLabel, organisationChoiceLabels } from '../lib/organisation-choice-label';
import { cappedTotal, keysetReadLimit, keysetSlice, listCountCap, type ListTotal } from '../lib/pagination';
import { PERSONNEL_EMPLOYMENT_TYPES } from '../lib/personnel-choice-vocabulary';
import {
  dayAfterIso,
  monthBoundsOf,
  paidWindowFor,
  validateExclusionInput,
  windowOverlaps,
  type ExclusionWindow,
} from '../lib/payroll-exclusion-dates';
import {
  PAYROLL_EXCLUSION_BULK_FILTER_KEYS,
  PAYROLL_EXCLUSION_BULK_MAX,
  PAYROLL_EXCLUSION_CANDIDATE_PAGE,
  type PayrollExclusionBulkFilterKey,
  type PayrollExclusionBulkRefusalKey,
} from '../lib/payroll-exclusion-bulk';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ids = (xs: readonly unknown[] | undefined) => [...new Set((xs ?? []).filter((x): x is string => typeof x === 'string' && UUID.test(x)))];

/** The candidate filters as posted: companies, any of the profile choice fields, and a free-text search. */
export type PayrollExclusionCandidateFilter = {
  companyIds: readonly string[];
  criteria?: Partial<Record<PayrollExclusionBulkFilterKey, readonly string[]>>;
  q?: string;
};

/** More than PAYROLL_EXCLUSION_BULK_MAX employees match or were sent: narrow the filters or split the batch. */
export class PayrollExclusionBulkTooManyError extends Error {
  constructor(public readonly count: number) {
    super(`At most ${PAYROLL_EXCLUSION_BULK_MAX} employees can be added at once (${count}).`);
    this.name = 'PayrollExclusionBulkTooManyError';
  }
}
/** Nothing selected, or nothing left ready to save. */
export class PayrollExclusionBulkEmptyError extends Error {
  constructor() {
    super('Choose at least one employee who can be excluded.');
    this.name = 'PayrollExclusionBulkEmptyError';
  }
}

// ── The companies this session may add exclusions for ─────────────────────────────────────────────────────────

/**
 * Of `scopeIds`, the companies this session administers for payroll AND holds payroll.exclusion.add for. Two reads
 * whatever the number of companies: the payroll-administration set once, then the permission resolver's set read.
 */
export async function payrollExclusionAddCompanyIdsTx(tx: Tx, ctx: SessionContext, scopeIds: readonly string[]): Promise<string[]> {
  const scope = ids(scopeIds);
  if (scope.length === 0) return [];
  const administered = Array.from(
    await tx.execute<{ id: string }>(sql`select c.id::text as id from company c
      where c.id = any(${uuidArrayParam(scope)}) and c.id = any((select app.payroll_admin_company_ids())::uuid[]) order by c.id`),
  ).map((r) => r.id);
  if (administered.length === 0) return [];
  const { resolvePayrollPermissionsTx } = await import('./payroll');
  const allowed = await resolvePayrollPermissionsTx(tx, ctx, ['payroll.exclusion.add'], administered);
  return administered.filter((id) => allowed.get(`${id}|payroll.exclusion.add`) === true);
}

// ── Candidates ────────────────────────────────────────────────────────────────────────────────────────────────

function criteriaOf(filter: PayrollExclusionCandidateFilter, companyIds: readonly string[]): OrgCriteria {
  const out: Record<string, string[]> = { companyIds: [...companyIds] };
  for (const key of PAYROLL_EXCLUSION_BULK_FILTER_KEYS) {
    const vals = [...new Set((filter.criteria?.[key] ?? []).filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= 200))];
    if (vals.length) out[key] = vals.slice(0, 500);
  }
  return out as OrgCriteria;
}

function searchCondition(q: string | undefined): SQL | undefined {
  const needle = (q ?? '').trim().slice(0, 100);
  if (!needle) return undefined;
  const folded = foldEmployeeCode(needle);
  const pattern = '%' + needle.replace(/[\\%_]/g, '\\$&') + '%';
  return sql`(${person.fullName} ilike ${pattern} or ${employment.employeeCode} ilike ${pattern}
    or (${folded} <> '' and position(${folded} in regexp_replace(lower(coalesce(${employment.employeeCode}, '')), '[[:space:]._-]', '', 'g')) > 0))`;
}

/**
 * The candidate population: employees of the allowed companies who are with the company today (core/org-criteria.ts:
 * hired by today and not gone before today, so an employee with a leaving date still ahead is found), not voided,
 * narrowed by the chosen profile fields and, when given, the search.
 */
function candidateConditions(filter: PayrollExclusionCandidateFilter, companyIds: readonly string[], today: string, withSearch: boolean): SQL {
  return and(
    ...orgCriteriaConditions({ criteria: criteriaOf(filter, companyIds), asOf: today }),
    isNull(employment.voidedAt),
    eq(employment.tenantId, sql`app.current_tenant_id()`),
    withSearch ? searchCondition(filter.q) : undefined,
  ) as SQL;
}

export type PayrollExclusionCandidateRow = {
  employmentId: string;
  employeeCode: string | null;
  name: string;
  companyId: string;
  company: string;
  department: string | null;
  position: string | null;
};
export type PayrollExclusionCandidatePage = {
  rows: PayrollExclusionCandidateRow[];
  total: ListTotal;
  hasPrev: boolean;
  hasNext: boolean;
};

/** The columns a candidate row shows: Department and Position from the assignment in force today. */
function candidateColumns(today: string) {
  return {
    employmentId: employment.id,
    employeeCode: employment.employeeCode,
    name: person.fullName,
    companyId: employment.companyId,
    company: company.legalName,
    department: sql<string | null>`(select d.name from assignment a join department d on d.id = a.department_id
      where a.employment_id = ${employment.id} and a.superseded_at is null and a.valid_from <= ${today}::date
      and (a.valid_to is null or a.valid_to > ${today}::date) order by a.valid_from desc limit 1)`,
    position: sql<{ title: string; label: string | null; description: string | null } | null>`(select json_build_object('title', pos.title, 'label', pos.label, 'description', pos.description)
      from assignment a join position pos on pos.id = a.position_id
      where a.employment_id = ${employment.id} and a.superseded_at is null and a.valid_from <= ${today}::date
      and (a.valid_to is null or a.valid_to > ${today}::date) order by a.valid_from desc limit 1)`,
  };
}
const candidateRow = (r: { position: { title: string; label: string | null; description: string | null } | null } & Omit<PayrollExclusionCandidateRow, 'position'>): PayrollExclusionCandidateRow =>
  ({ ...r, position: r.position ? organisationChoiceLabel(r.position) || null : null });

/**
 * One page of candidates (PAYROLL_EXCLUSION_CANDIDATE_PAGE rows, Name then id, keyset on the employment id) and a capped
 * count, for the allowed companies of `scopeIds`. Department and Position are the assignment in force today, joined for
 * the page's rows only. Returns no rows when no chosen company is allowed.
 */
export function listPayrollExclusionCandidates(
  ctx: SessionContext,
  p: PayrollExclusionCandidateFilter & { scopeIds: readonly string[]; after?: string; before?: string; today?: string },
): Promise<PayrollExclusionCandidatePage> {
  const today = p.today ?? todayInKualaLumpur();
  return withTenant(
    ctx,
    async (tx) => {
      const allowed = await payrollExclusionAddCompanyIdsTx(tx, ctx, ids(p.companyIds).filter((id) => ids(p.scopeIds).includes(id)));
      if (allowed.length === 0) return { rows: [], total: cappedTotal(0, listCountCap(25)), hasPrev: false, hasNext: false };
      const where = candidateConditions(p, allowed, today, true);
      const after = p.after && UUID.test(p.after) ? p.after : undefined;
      const before = !after && p.before && UUID.test(p.before) ? p.before : undefined;
      const anchor = (id: string) => sql`(select ap.full_name, ae.id from employment ae join person ap on ap.id = ae.person_id where ae.id = ${id}::uuid)`;
      const seek = after
        ? sql`(${person.fullName}, ${employment.id}) > ${anchor(after)}`
        : before
          ? sql`(${person.fullName}, ${employment.id}) < ${anchor(before)}`
          : sql`true`;
      const limit = keysetReadLimit({ limit: PAYROLL_EXCLUSION_CANDIDATE_PAGE });
      const fetched = await tx
        .select(candidateColumns(today))
        .from(employment)
        .innerJoin(person, eq(person.id, employment.personId))
        .innerJoin(company, eq(company.id, employment.companyId))
        .where(and(where, seek))
        .orderBy(...(before ? [sql`${person.fullName} desc`, sql`${employment.id} desc`] : [asc(person.fullName), asc(employment.id)]))
        .limit(limit);
      const page = keysetSlice(fetched, { limit: PAYROLL_EXCLUSION_CANDIDATE_PAGE, after, before, last: false }, true);
      const cap = listCountCap(25);
      const [counted] = await tx.execute<{ n: number }>(sql`select count(*)::int as n from (select 1 from ${employment}
        join ${person} on ${person.id} = ${employment.personId} where ${where} limit ${cap + 1}) bounded`);
      return {
        rows: page.rows.map(candidateRow),
        total: cappedTotal(Number(counted?.n ?? 0), cap),
        hasPrev: page.hasPrev,
        hasNext: page.hasNext,
      };
    },
    { readOnlySnapshot: true },
  );
}

/**
 * "Select all results": every match (the rows the Selected list shows), at most PAYROLL_EXCLUSION_BULK_MAX. More than
 * that is refused by name (PayrollExclusionBulkTooManyError), never clipped: a clipped "all" would leave people out.
 */
export function payrollExclusionCandidateIds(
  ctx: SessionContext,
  p: PayrollExclusionCandidateFilter & { scopeIds: readonly string[]; today?: string },
): Promise<PayrollExclusionCandidateRow[]> {
  const today = p.today ?? todayInKualaLumpur();
  return withTenant(
    ctx,
    async (tx) => {
      const allowed = await payrollExclusionAddCompanyIdsTx(tx, ctx, ids(p.companyIds).filter((id) => ids(p.scopeIds).includes(id)));
      if (allowed.length === 0) return [];
      const rows = await tx
        .select(candidateColumns(today))
        .from(employment)
        .innerJoin(person, eq(person.id, employment.personId))
        .innerJoin(company, eq(company.id, employment.companyId))
        .where(candidateConditions(p, allowed, today, true))
        .orderBy(asc(person.fullName), asc(employment.id))
        .limit(PAYROLL_EXCLUSION_BULK_MAX + 1);
      if (rows.length > PAYROLL_EXCLUSION_BULK_MAX) throw new PayrollExclusionBulkTooManyError(rows.length);
      return rows.map(candidateRow);
    },
    { readOnlySnapshot: true },
  );
}

/**
 * Of the selected ids, those the companies and filters still match (the search is ignored: it is a way of finding
 * people, not a rule about them). Drives the "No longer matches the filters" marker. One read.
 */
export function payrollExclusionCandidatesMatching(
  ctx: SessionContext,
  p: PayrollExclusionCandidateFilter & { scopeIds: readonly string[]; employmentIds: readonly string[]; today?: string },
): Promise<string[]> {
  const today = p.today ?? todayInKualaLumpur();
  const wanted = ids(p.employmentIds);
  if (wanted.length > PAYROLL_EXCLUSION_BULK_MAX) return Promise.reject(new PayrollExclusionBulkTooManyError(wanted.length));
  if (wanted.length === 0) return Promise.resolve([]);
  return withTenant(
    ctx,
    async (tx) => {
      const allowed = await payrollExclusionAddCompanyIdsTx(tx, ctx, ids(p.companyIds).filter((id) => ids(p.scopeIds).includes(id)));
      if (allowed.length === 0) return [];
      const rows = await tx
        .select({ id: employment.id })
        .from(employment)
        .where(and(candidateConditions(p, allowed, today, false), sql`${employment.id} = any(${uuidArrayParam(wanted)})`));
      return rows.map((r) => r.id).sort();
    },
    { readOnlySnapshot: true },
  );
}

// ── Filter choices ────────────────────────────────────────────────────────────────────────────────────────────

export type PayrollExclusionFilterOption = { value: string; label: string };
export type PayrollExclusionFilterOptions = Record<PayrollExclusionBulkFilterKey, PayrollExclusionFilterOption[]>;

const PROFILE_OPTION_FILTERS: readonly { key: PayrollExclusionBulkFilterKey; category: string }[] = [
  ...ORG_ASSIGNMENT_CRITERIA.map((c) => ({ key: c.key as PayrollExclusionBulkFilterKey, category: c.category })),
  { key: 'nationalities', category: 'nationality' },
];

/**
 * The choices each filter offers for the chosen (allowed) companies: the Employee Profile's own lists, each limited to
 * choices that apply to at least one of those companies (a company-limited label or option to its companies; a group
 * one to all). Active / unarchived only. Employment Type is the profile's fixed list (value only; the screen names it).
 * Five reads whatever the number of companies.
 */
export function payrollExclusionFilterOptions(
  ctx: SessionContext,
  p: { companyIds: readonly string[]; scopeIds: readonly string[] },
): Promise<PayrollExclusionFilterOptions> {
  const empty = Object.fromEntries(PAYROLL_EXCLUSION_BULK_FILTER_KEYS.map((k) => [k, [] as PayrollExclusionFilterOption[]])) as PayrollExclusionFilterOptions;
  return withTenant(
    ctx,
    async (tx) => {
      const allowed = await payrollExclusionAddCompanyIdsTx(tx, ctx, ids(p.companyIds).filter((id) => ids(p.scopeIds).includes(id)));
      if (allowed.length === 0) return empty;
      const named = <T extends { id: string }>(rows: T[], label: (r: T) => string) =>
        organisationChoiceLabels(rows.map((r) => ({ ...r, label: label(r) }))).map((r) => ({ value: r.id, label: r.displayLabel }));
      const departments = await tx.select({ id: department.id, name: department.name, label: department.label, description: department.description })
        .from(department).where(and(isNull(department.archivedAt), visibleLabelIdsCondition(department, 'department', allowed)));
      const positions = await tx.select({ id: position.id, title: position.title, label: position.label, description: position.description })
        .from(position).where(and(isNull(position.archivedAt), visibleLabelIdsCondition(position, 'position', allowed)));
      const units = await tx.select({ id: businessUnit.id, code: businessUnit.code, name: businessUnit.name, label: businessUnit.label, description: businessUnit.description })
        .from(businessUnit).where(and(isNull(businessUnit.archivedAt), visibleLabelIdsCondition(businessUnit, 'business_unit', allowed)));
      const grades = await tx.select({ id: jobGrade.id, code: jobGrade.code, name: jobGrade.name })
        .from(jobGrade)
        .where(and(isNull(jobGrade.archivedAt), sql`(${jobGrade.scopeCompanyIds} is null or ${jobGrade.scopeCompanyIds} && ${uuidArrayParam(allowed)})`));
      const options = await tx.select({ category: profileOption.category, value: profileOption.value, label: profileOption.label, sortOrder: profileOption.sortOrder })
        .from(profileOption)
        .where(and(
          eq(profileOption.isActive, true),
          sql`${profileOption.category} = any(${`{${PROFILE_OPTION_FILTERS.map((f) => f.category).join(',')}}`}::text[])`,
          sql`(${profileOption.scopeCompanyIds} is null or ${profileOption.scopeCompanyIds} && ${uuidArrayParam(allowed)})`,
        ))
        .orderBy(profileOption.category, profileOption.sortOrder, profileOption.value);
      const byLabel = (a: PayrollExclusionFilterOption, b: PayrollExclusionFilterOption) => a.label.localeCompare(b.label);
      const out = { ...empty };
      // Department keeps the profile's own wording: its name, else its label (core/org department display).
      out.departmentIds = named(departments, (r) => r.label?.trim() || r.name).sort(byLabel);
      out.positionIds = named(positions, (r) => organisationChoiceLabel(r)).sort(byLabel);
      out.businessUnitIds = named(units, (r) => r.label?.trim() || r.name).sort(byLabel);
      out.gradeIds = named(grades, (r) => r.name?.trim() || r.code).sort(byLabel);
      out.employmentTypes = PERSONNEL_EMPLOYMENT_TYPES.map((v) => ({ value: v, label: v }));
      for (const f of PROFILE_OPTION_FILTERS) {
        const rows = options.filter((o) => o.category === f.category);
        // Values are unique per category (db/schema.ts profile_option): dedupe a value offered by two scopes.
        const seen = new Set<string>();
        out[f.key] = organisationChoiceLabels(rows.filter((o) => (seen.has(o.value) ? false : (seen.add(o.value), true))))
          .map((o) => ({ value: o.value, label: o.displayLabel }));
      }
      return out;
    },
    { readOnlySnapshot: true },
  );
}

// ── Review and Exclude ────────────────────────────────────────────────────────────────────────────────────────

export type PayrollExclusionBulkRefusal = {
  employmentId: string;
  employeeCode: string | null;
  name: string;
  key: PayrollExclusionBulkRefusalKey;
  args: { from?: string; to?: string | null; period?: string };
};
export type PayrollExclusionBulkReview = {
  /** Ready to exclude, sorted by id: Exclude saves exactly these or nothing. */
  readyIds: string[];
  refused: PayrollExclusionBulkRefusal[];
  /** How many READY employees have something that normally runs through payroll and would wait. */
  warnings: { loan: number; claim: number; cp38: number; zakat: number; fixedItem: number };
};
export type PayrollExclusionBulkInput = {
  employmentIds: readonly string[];
  from: string;
  to?: string | null;
  reason: string;
  scopeIds: readonly string[];
};

type Subject = { id: string; companyId: string; code: string | null; name: string; inCompany: boolean };

/**
 * The Review, for any number of employees in a fixed number of statements. `lock` (Exclude) takes the employees' live
 * exclusions FOR UPDATE, as the single Add's shape check does.
 */
async function classifyTx(tx: Tx, ctx: SessionContext, p: { employmentIds: string[]; allowed: readonly string[]; window: ExclusionWindow; lock: boolean }): Promise<PayrollExclusionBulkReview & { subjects: Map<string, Subject> }> {
  const w = p.window;
  // 1. The subjects: their own company, name, and whether they are with it (hired, not gone, not voided) on From.
  const rows = await tx
    .select({
      id: employment.id,
      companyId: employment.companyId,
      code: employment.employeeCode,
      name: person.fullName,
      inCompany: sql<boolean>`(${employment.hiredOn} <= ${w.from}::date and (${employment.terminatedOn} is null or ${employment.terminatedOn} >= ${w.from}::date)
        and ${employment.voidedAt} is null)`,
    })
    .from(employment)
    .innerJoin(person, eq(person.id, employment.personId))
    .where(sql`${employment.id} = any(${uuidArrayParam(p.employmentIds)})`);
  const subjects = new Map<string, Subject>(rows.map((r) => [r.id, { ...r, inCompany: r.inCompany === true }]));
  const refused: PayrollExclusionBulkRefusal[] = [];
  const refuse = (s: Subject, key: PayrollExclusionBulkRefusalKey, args: PayrollExclusionBulkRefusal['args'] = {}) =>
    refused.push({ employmentId: s.id, employeeCode: s.code, name: s.name, key, args });
  const live: Subject[] = [];
  for (const id of p.employmentIds) {
    const s = subjects.get(id);
    // Not readable (row security) or not in an allowed company: the same answer, so nothing about it leaks.
    if (!s || !p.allowed.includes(s.companyId)) {
      refused.push({ employmentId: id, employeeCode: s?.code ?? null, name: s?.name ?? '', key: 'outOfScope', args: {} });
      continue;
    }
    if (!s.inCompany) refuse(s, 'notInCompany', { from: w.from });
    else live.push(s);
  }
  // 2. Their other live exclusions in their own company: overlap, straight run-on, and the months the window starts and
  //    ends in left paid on both sides.
  const others = live.length
    ? await tx.execute<{ employmentId: string; from: string; to: string | null }>(sql`
        select x.employment_id::text as "employmentId", x.effective_from::text as "from", x.effective_to::text as "to"
        from payroll_exclusion x join employment e on e.id = x.employment_id
        where x.employment_id = any(${uuidArrayParam(live.map((s) => s.id))}) and x.company_id = e.company_id and x.removed_at is null
        order by x.employment_id, x.effective_from ${p.lock ? sql`for update of x` : sql``}`)
    : [];
  const othersBy = new Map<string, ExclusionWindow[]>();
  for (const o of Array.from(others)) othersBy.set(o.employmentId, [...(othersBy.get(o.employmentId) ?? []), { from: o.from, to: o.to }]);
  const months = [...new Set([w.from.slice(0, 7), ...(w.to ? [w.to.slice(0, 7)] : [])])].sort();
  const shaped: Subject[] = [];
  const partialById = new Map<string, Map<string, { from: string; to: string }>>();
  for (const s of live) {
    const mine = othersBy.get(s.id) ?? [];
    const overlap = mine.find((o) => windowOverlaps(o, w.from, w.to ?? '9999-12-31'));
    if (overlap) { refuse(s, 'overlap', { from: overlap.from, to: overlap.to }); continue; }
    const adjacent = mine.find((o) => (o.to !== null && dayAfterIso(o.to) === w.from) || (w.to !== null && dayAfterIso(w.to) === o.from));
    if (adjacent) { refuse(s, 'adjacent', { from: adjacent.from, to: adjacent.to }); continue; }
    let split: string | null = null;
    const partial = new Map<string, { from: string; to: string }>();
    for (const month of months) {
      const { start, end } = monthBoundsOf(month);
      const paid = paidWindowFor(start, end, [...mine, w]);
      if (paid.kind === 'split') { split = month; break; }
      if (paid.kind === 'window') partial.set(month, { from: paid.from, to: paid.to });
    }
    if (split) { refuse(s, 'splitMonth', { period: split }); continue; }
    if (partial.size) partialById.set(s.id, partial);
    shaped.push(s);
  }
  // 3. A month the employee moved company in: the days left paid must include one this company employs them. One
  //    company-history read for every partial-month employee (companySegmentsForPeriodBulk).
  const ready: Subject[] = [];
  if (partialById.size) {
    const first = monthBoundsOf(months[0]).start, last = monthBoundsOf(months[months.length - 1]).end;
    const partialIds = [...partialById.keys()];
    const segs = await companySegmentsForPeriodBulk(tx, partialIds, first, last, new Map(partialIds.map((id) => [id, subjects.get(id)!.companyId])));
    for (const s of shaped) {
      const partial = partialById.get(s.id);
      let noPaid: string | null = null;
      for (const [month, paid] of partial ?? []) {
        const { start, end } = monthBoundsOf(month);
        const inMonth = (segs.get(s.id) ?? []).filter((g) => g.from <= end && g.to >= start);
        if (inMonth.length <= 1 && (inMonth.length === 0 || inMonth[0].companyId === s.companyId)) continue;
        const own = inMonth.filter((g) => g.companyId === s.companyId).map((g) => ({ from: g.from < start ? start : g.from, to: g.to > end ? end : g.to }));
        if (own.length > 0 && !own.some((g) => g.from <= paid.to && g.to >= paid.from)) { noPaid = month; break; }
      }
      if (noPaid) refuse(s, 'noPaidDays', { period: noPaid });
      else ready.push(s);
    }
  } else ready.push(...shaped);
  // 4. The heads-up, as counts over the ready employees (booleans per person, never an amount).
  let warnings = { loan: 0, claim: 0, cp38: 0, zakat: 0, fixedItem: 0 };
  if (ready.length) {
    const [row] = await tx.execute<typeof warnings>(sql`
      select
        count(*) filter (where exists(select 1 from employee_loan l where l.employment_id = e.id and l.status = 'active'))::int as loan,
        count(*) filter (where exists(select 1 from claim_request q where q.employment_id = e.id and q.status = 'approved' and q.paid_at is null))::int as claim,
        count(*) filter (where exists(select 1 from employee_cp38 r where r.employment_id = e.id and r.superseded_at is null
          and (r.valid_to is null or r.valid_to > ${w.from}::date)))::int as cp38,
        count(*) filter (where exists(select 1 from employee_statutory_my z where z.person_id = e.person_id and z.zakat_active))::int as zakat,
        count(*) filter (where exists(select 1 from employment_pay_component f where f.employment_id = e.id and f.superseded_at is null
          and (f.valid_to is null or f.valid_to > ${w.from}::date)))::int as "fixedItem"
      from employment e where e.id = any(${uuidArrayParam(ready.map((s) => s.id))})`);
    warnings = {
      loan: Number(row?.loan ?? 0), claim: Number(row?.claim ?? 0), cp38: Number(row?.cp38 ?? 0),
      zakat: Number(row?.zakat ?? 0), fixedItem: Number(row?.fixedItem ?? 0),
    };
  }
  refused.sort((a, b) => a.name.localeCompare(b.name) || a.employmentId.localeCompare(b.employmentId));
  return { readyIds: ready.map((s) => s.id).sort(), refused, warnings, subjects };
}

function validatedBulk(p: PayrollExclusionBulkInput): { window: ExclusionWindow; reason: string; employmentIds: string[] } {
  const v = validateExclusionInput({ from: p.from, to: p.to ?? null, reason: p.reason });
  if (!v.ok) throw new PayrollExclusionInputError(v.problem);
  const employmentIds = ids(p.employmentIds);
  if (employmentIds.length === 0) throw new PayrollExclusionBulkEmptyError();
  if (employmentIds.length > PAYROLL_EXCLUSION_BULK_MAX) throw new PayrollExclusionBulkTooManyError(employmentIds.length);
  return { window: { from: v.from, to: v.to }, reason: v.reason, employmentIds };
}

/** Review: who is ready, who cannot be excluded and why, and the heads-up counts. Nothing is written. */
export function reviewPayrollExclusionBulk(ctx: SessionContext, p: PayrollExclusionBulkInput): Promise<PayrollExclusionBulkReview> {
  const v = validatedBulk(p);
  return withTenant(
    ctx,
    async (tx) => {
      const allowed = await payrollExclusionAddCompanyIdsTx(tx, ctx, p.scopeIds);
      const { subjects: _subjects, ...review } = await classifyTx(tx, ctx, { employmentIds: v.employmentIds, allowed, window: v.window, lock: false });
      return review;
    },
    { readOnlySnapshot: true },
  );
}

export type PayrollExclusionBulkResult =
  | { ok: true; created: number; closedRuns: ClosedRunNotice[]; closedRunCount: number }
  | { ok: false; changed: PayrollExclusionBulkReview };

/**
 * Exclude: in one transaction, under the Access lock and the employees' companies' payroll inputs keys (the single
 * Add's lock order), re-run the Review. If the ready set is not exactly `readyIds`, nothing is written and the fresh
 * review is returned. Otherwise every ready employee gets the same window and reason in one insert, one event each (one
 * statement), and the processed runs of their companies that paid them for a month the window touches become
 * Reprocess Required in one set-based mark; closed runs are only named (at most 60 listed, counted in full).
 */
export function confirmPayrollExclusionBulk(ctx: SessionContext, p: PayrollExclusionBulkInput & { readyIds: readonly string[] }): Promise<PayrollExclusionBulkResult> {
  const v = validatedBulk(p);
  const expected = ids(p.readyIds).sort();
  if (expected.length === 0) return Promise.reject(new PayrollExclusionBulkEmptyError());
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationTx(tx, ctx.tenantId);
    const allowed = await payrollExclusionAddCompanyIdsTx(tx, ctx, p.scopeIds);
    await lockPayrollInputsBulkTx(tx, { employmentIds: v.employmentIds });
    const { subjects, ...review } = await classifyTx(tx, ctx, { employmentIds: v.employmentIds, allowed, window: v.window, lock: true });
    if (review.readyIds.length !== expected.length || review.readyIds.some((id, i) => id !== expected[i])) return { ok: false, changed: review };
    const userId = ctx.userId && UUID.test(ctx.userId) ? ctx.userId : null;
    const ready = review.readyIds.map((id) => subjects.get(id)!);
    let created: { id: string; employmentId: string; companyId: string }[];
    try {
      created = await tx
        .insert(payrollExclusion)
        .values(ready.map((s) => ({
          tenantId: ctx.tenantId, companyId: s.companyId, employmentId: s.id, effectiveFrom: v.window.from, effectiveTo: v.window.to,
          reason: v.reason, createdBy: userId, updatedBy: userId,
        })))
        .returning({ id: payrollExclusion.id, employmentId: payrollExclusion.employmentId, companyId: payrollExclusion.companyId });
    } catch (e) {
      // The gist rule (a live overlap committed by someone else after our read): the review is stale.
      const code = (x: unknown) => (x && typeof x === 'object' ? (x as { code?: unknown }).code : undefined);
      if (code(e) === '23P01' || code((e as { cause?: unknown })?.cause) === '23P01') {
        throw new PayrollExclusionBulkChangedSaveError();
      }
      throw e;
    }
    await appendEvents(tx, created.map((row) => ({
      tenantId: ctx.tenantId, aggregateType: 'payroll-exclusion', aggregateId: row.id, eventType: 'payroll-exclusion.created',
      actor: actorOf(ctx), subjectEmploymentId: row.employmentId,
      payload: { companyId: row.companyId, employmentId: row.employmentId, effectiveFrom: v.window.from, effectiveTo: v.window.to, reason: v.reason, bulk: true },
    })));
    const { closedRuns, closedRunCount } = await markAndNoticeBulkTx(tx, ctx, { employmentIds: review.readyIds, window: v.window });
    return { ok: true, created: created.length, closedRuns, closedRunCount };
  });
}

/** A concurrent save made the reviewed set stale after it was read: Review again. */
export class PayrollExclusionBulkChangedSaveError extends Error {
  constructor() {
    super('Someone changed these employees’ exclusions while you were reviewing. Review again.');
    this.name = 'PayrollExclusionBulkChangedSaveError';
  }
}

/**
 * The set-based twin of core/payroll-exclusion.ts markAndNoticeTx for one window over many employees: one read of the
 * processed runs of each employee's own company that paid them in the months the window touches, one set-based mark,
 * and one read of the closed runs (listed up to 60, counted in full).
 */
async function markAndNoticeBulkTx(tx: Tx, ctx: SessionContext, p: { employmentIds: readonly string[]; window: ExclusionWindow }): Promise<{ closedRuns: ClosedRunNotice[]; closedRunCount: number }> {
  const fromMonth = p.window.from.slice(0, 7);
  const toMonth = p.window.to ? sql`and b.pay_period <= ${p.window.to.slice(0, 7)}` : sql``;
  const employees = uuidArrayParam([...p.employmentIds]);
  const { markBatchesNeedRecalcTx } = await import('./payroll');
  const runs = await tx.execute<{ id: string; employmentIds: string[] }>(sql`
    select b.id, array_agg(distinct ps.employment_id::text order by ps.employment_id::text) as "employmentIds"
    from payroll_batch b
    join payslip ps on ps.batch_id = b.id
    join employment e on e.id = ps.employment_id and e.company_id = b.company_id
    where b.tenant_id = ${ctx.tenantId}::uuid and b.status in ('processed', 'processing')
      and b.pay_period >= ${fromMonth} ${toMonth} and ps.employment_id = any(${employees})
    group by b.id order by b.id`);
  await markBatchesNeedRecalcTx(tx, ctx, Array.from(runs).map((r) => ({
    batchId: r.id, employmentIds: Array.isArray(r.employmentIds) ? r.employmentIds : [], category: 'payroll_exclusion' as const,
  })));
  const closed = Array.from(
    await tx.execute<ClosedRunNotice & { total: number }>(sql`
      select b.id as "batchId", b.pay_period as "payPeriod", b.run_type::text as "runType", count(*) over ()::int as total
      from payroll_batch b
      where b.tenant_id = ${ctx.tenantId}::uuid and b.status = 'closed' and b.pay_period >= ${fromMonth} ${toMonth}
        and exists (select 1 from payslip ps join employment e on e.id = ps.employment_id and e.company_id = b.company_id
          where ps.batch_id = b.id and ps.employment_id = any(${employees}))
      order by b.pay_period, b.run_seq, b.id limit 60`),
  );
  return { closedRuns: closed.map(({ total: _total, ...r }) => r), closedRunCount: Number(closed[0]?.total ?? 0) };
}
