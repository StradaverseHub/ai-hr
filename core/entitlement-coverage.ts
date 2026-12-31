/**
 * ef42c78b — WHO IS COVERED BY WHICH ENTITLEMENT TABLE, for one leave type on one day: the counts, one page of employees, one
 * employee. Reads only. The types are lib/entitlement-coverage.ts (safe for the browser); outside callers use
 * packs/leave/service.
 *
 * NOT A SECOND MATCHER. The answer is `buildTemplateEntitlementResolver`'s (core/entitlement-template.ts) for every employee,
 * asked as a set. Who a selection includes is `orgCriteriaPredicate`, the resolver's own predicate, with the employees it names or
 * without the ones HR took out of it (core/entitlement-rule-people.ts); which selection wins is `beatsEligibility` over the
 * resolver's own input order (created_at, id), worked out ONCE for the leave type's few rules, so SQL only takes the lowest
 * place in that order. Then the one table when the type has no rule, then the default table, then none.
 * test/entitlement-coverage-ef42c78b.test.ts holds the two against each other for every employee of the scale fixture.
 *
 * COST. Three small reads of the configuration, then ONE statement, whatever the number of rules, companies and employees.
 * Employment is read once, into `emp`, within the administrator's companies, and each employee brings their own assignments in
 * force and personal details along. `orgCriteriaPredicate` is written over the names `assignment` and `person`, so those names
 * are given to the employee's own few rows while their selections are tested: row security on the tables runs once and not once
 * for each selection, and no plan can compare every employee with everybody's assignments. One shared CTE of assignments is
 * that plan: Postgres expects one row of it, so it cost 2 seconds at 5,000 employments and twelve selections
 * (test/entitlement-coverage-scale-ef42c78b.test.ts holds the time).
 *
 * A LEAVE BENEFIT DATE STILL TO COME (7ee0135e revision 3): on a day before it the employee has the table of the Job Grade they
 * came from, or today's grade's when that grade has none, as the resolver answers. The Job Grade shown stays their own.
 */
import { asc, eq, getTableColumns, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { uuidArrayParam } from '../db/sql-arrays';
import { assignment, employment, employmentTypeEnum, entitlementEligibilityRule, leaveType, person } from '../db/schema';
import { isAdmin } from '../lib/authz-model';
import { isCalendarDate } from '../lib/calendar-date';
import { serviceYearsAt } from '../lib/completed-years';
import {
  COVERAGE_STATUSES,
  type CoverageDefaultTable,
  type CoverageReason,
  type CoverageStatus,
  type EntitlementCoverageDetail,
  type EntitlementCoverageFilter,
  type EntitlementCoveragePage,
  type EntitlementCoverageRow,
  type EntitlementCoverageSummary,
} from '../lib/entitlement-coverage';
import { todayInKualaLumpur } from '../lib/hr-date';
import {
  EmployeeSelectionError,
  IN_WORKFORCE_SCOPE,
  SELECTION_MATCH_CAP,
  SELECTION_PAGE,
  SELECTION_UUID,
  employeeSearchSql,
} from './employee-selection';
import {
  beatsEligibility,
  listEntitlementTemplatesTx,
  winReasonFor,
  type EligibilityRuleRow,
  type EntitlementTemplateRow,
} from './entitlement-template';
import { heldByRule, takenOutOf, takesOut } from './entitlement-rule-people';
import { hasAnyEligibilityRestriction, isLeaveEligible, type LeaveEligibility, type ProbationEligibility } from './leave';
import { bandFor, isWellFormedBands, type ServiceBand } from './leave-compute';
import { ORG_ASSIGNMENT_CRITERIA } from './leave-org-criteria';
import {
  ORG_DATED_ASSIGNMENT_CRITERIA,
  ORG_EMPLOYMENT_COLUMN_CRITERIA,
  ORG_PERSON_CRITERIA,
  narrowedOrgCriteriaAxes,
  orgCriteriaPredicate,
  type OrgCriteria,
} from './org-criteria';

// ── What may be asked ────────────────────────────────────────────────────────────────────────────────────────────────

const uuid = z.string().regex(SELECTION_UUID);
const uuids = z.array(uuid).max(500).optional();
const askedSchema = z.object({ leaveTypeId: uuid, asOf: z.string().refine(isCalendarDate).optional() });
const filterSchema = z.object({
  q: z.string().transform((q) => q.trim().slice(0, 100)).optional(),
  companyIds: uuids,
  gradeIds: uuids,
  employmentTypes: z.array(z.enum(employmentTypeEnum.enumValues)).max(50).optional(),
  tableLineageIds: uuids,
  statuses: z.array(z.enum(COVERAGE_STATUSES)).max(COVERAGE_STATUSES.length).optional(),
});

function checked<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new EmployeeSelectionError('invalid', 'Choose valid search criteria.');
  return result.data;
}

/** Every read here in one snapshot, for an HR administrator only; `emp` then keeps to the companies they may view. */
function readAsHr<T>(ctx: SessionContext, read: (tx: Tx) => Promise<T>): Promise<T> {
  if (!isAdmin(ctx)) throw new EmployeeSelectionError('out_of_scope', 'Only an HR administrator can see who an entitlement table covers.');
  return withTenant(ctx, read, { readOnlySnapshot: true });
}

// ── The leave type's configuration ───────────────────────────────────────────────────────────────────────────────────

export type CoverageConfig = {
  leaveTypeId: string;
  asOf: string;
  /** Tables with a version in force on `asOf`, in the order the table list shows them. */
  tables: Map<string, EntitlementTemplateRow>;
  /** The rules in force on those tables, the winning one first. A rule's index is its place (`ordinal`) in SQL. */
  ranked: EligibilityRuleRow[];
  /** The type's only table, when no rule in force names any table of the type. */
  soleLineageId: string | null;
  /** As stored on the leave type, in force or not. */
  defaultLineageId: string | null;
  defaultTable: CoverageDefaultTable;
  /** The leave type's own "Who is eligible", its probation rule included. */
  eligibility: LeaveEligibility | null;
};

/** What a leave type itself says, beside its tables and their selections. */
export type CoverageTypeRow = {
  eligibility: unknown;
  probation: unknown;
  defaultLineageId: string | null;
};

type RuleRow = typeof entitlementEligibilityRule.$inferSelect & { takenOut?: boolean };
/** What `eligibilityRuleOf` takes: the rule's own columns, and whether HR took anybody out of this version. */
export const eligibilityRuleColumns = { ...getTableColumns(entitlementEligibilityRule), takenOut: takesOut };
export const eligibilityRuleOf = (r: RuleRow): EligibilityRuleRow => ({
  id: r.id,
  lineageId: r.lineageId,
  name: r.name,
  templateLineageId: r.templateLineageId,
  criteria: (r.criteria ?? {}) as OrgCriteria,
  validFrom: r.validFrom,
  validTo: r.validTo,
  createdAt: r.createdAt,
  selectionMode: r.selectionMode === 'named' ? 'named' : 'criteria',
  ...(r.takenOut ? { takenOut: true } : {}),
});

/** THE ONE ORDER in which selections win: the resolver's sort over the resolver's input order (created_at, id), so a pair
 *  nothing separates keeps that order here too. Every reader of "who has which table" asks this and no other. */
export function rankSelections(rulesInInputOrder: readonly EligibilityRuleRow[]): EligibilityRuleRow[] {
  return [...rulesInInputOrder].sort((a, b) => (beatsEligibility(a, b) ? -1 : beatsEligibility(b, a) ? 1 : 0));
}

/**
 * The configuration as at one day, from rows already read: `templates` and `rules` (in input order, created_at then id) are
 * those in force on `asOf`; the rules include the ones that name a stopped table of the type.
 */
export function coverageConfigOf(
  p: { leaveTypeId: string; asOf: string },
  type: CoverageTypeRow,
  templates: readonly EntitlementTemplateRow[],
  rules: readonly EligibilityRuleRow[],
): CoverageConfig {
  const tables = new Map<string, EntitlementTemplateRow>();
  for (const t of templates) {
    const known = tables.get(t.lineageId);
    if (!known || t.validFrom > known.validFrom) tables.set(t.lineageId, t);
  }
  const base = (type.eligibility ?? null) as LeaveEligibility | null;
  const probation = (type.probation ?? null) as ProbationEligibility | null;
  return {
    ...p,
    tables,
    ranked: rankSelections(rules.filter((r) => tables.has(r.templateLineageId))),
    soleLineageId: tables.size === 1 && rules.length === 0 ? [...tables.keys()][0] : null,
    defaultLineageId: type.defaultLineageId,
    defaultTable: !type.defaultLineageId ? 'none' : tables.has(type.defaultLineageId) ? 'in_force' : 'stopped',
    eligibility: base || probation ? { ...(base ?? {}), ...(probation ? { probation } : {}) } : null,
  };
}

async function coverageConfigTx(tx: Tx, ctx: SessionContext, p: { leaveTypeId: string; asOf: string }): Promise<CoverageConfig> {
  const [type] = await tx
    .select({
      eligibility: leaveType.eligibility,
      probation: leaveType.probationEligibility,
      defaultLineageId: leaveType.defaultEntitlementTemplateLineageId,
    })
    .from(leaveType)
    .where(eq(leaveType.id, p.leaveTypeId))
    .limit(1);
  if (!type) throw new EmployeeSelectionError('invalid', 'Choose a valid leave type.');

  const templates = await listEntitlementTemplatesTx(tx, ctx, p);
  // Every rule in force that names a table of this type, a stopped table included: such a rule matches nobody, and it still
  // means "HR chose who gets what", so the only table left is then not given to everyone (the resolver's r193 gate).
  const inForce = (
    await tx
      .select(eligibilityRuleColumns)
      .from(entitlementEligibilityRule)
      .where(
        sql`${entitlementEligibilityRule.validFrom} <= ${p.asOf}::date
          and (${entitlementEligibilityRule.validTo} is null or ${entitlementEligibilityRule.validTo} > ${p.asOf}::date)
          and ${entitlementEligibilityRule.templateLineageId} in (select t.lineage_id from entitlement_template t where t.leave_type_id = ${p.leaveTypeId}::uuid)`,
      )
      .orderBy(asc(entitlementEligibilityRule.createdAt), asc(entitlementEligibilityRule.id))
  ).map(eligibilityRuleOf);
  return coverageConfigOf(p, type, templates, inForce);
}

/** The tables an employee is in, of the places `coverage` gave them: the default one, a fallback, is never among them. */
export const overlappingTables = (config: CoverageConfig, ordinals: readonly number[]): string[] => [
  ...new Set(ordinals.map((ordinal) => config.ranked[ordinal]).filter((rule) => isSelecting(config, rule)).map((rule) => rule.templateLineageId)),
];

/** The default table is a fallback, not a selection (core/entitlement-selection.ts): its own rule is never a conflict. */
export const isSelecting = (config: Pick<CoverageConfig, 'defaultLineageId'>, rule: EligibilityRuleRow) => rule.templateLineageId !== config.defaultLineageId;

// ── Details a selection filters by that may be missing ───────────────────────────────────────────────────────────────

/** Selection field → its column on `assignment`. */
const PLACEMENT_COLUMNS: ReadonlyMap<string, SQL> = new Map<string, SQL>([
  ['departmentIds', sql`${assignment.departmentId}`],
  ['employmentTypes', sql`${assignment.employmentType}`],
  ...ORG_DATED_ASSIGNMENT_CRITERIA.map((c): [string, SQL] => [c.key, sql`${assignment[c.column]}`]),
]);

/** A personal detail as `emp` carries it, beside the employment's own columns. */
const carriedAs = (c: (typeof ORG_PERSON_CRITERIA)[number]) => sql.identifier(`coverage_${c.key}`);

/** "This employee has no value for `field`", or null for a field nobody can be without (the company, a status worked out from
 *  dates, the hire date and what is counted from it). A placement field is missing when NO assignment in force has it, the same
 *  rows the predicate accepts a value from. */
function missingFieldSql(field: string): SQL | null {
  if (PLACEMENT_COLUMNS.has(field)) return sql`not coalesce(placed.${sql.identifier(field)}, false)`;
  for (const c of ORG_EMPLOYMENT_COLUMN_CRITERIA) if (c.key === field) return sql`${employment[c.column]} is null`;
  for (const c of ORG_ASSIGNMENT_CRITERIA) if (c.key === field) return sql`coalesce(${employment[c.key]}, '') = ''`;
  for (const c of ORG_PERSON_CRITERIA) if (c.key === field) return sql`coalesce(employment.${carriedAs(c)}, '') = ''`;
  return null;
}

// ── One employee's own rows, for predicates written over `assignment` and `person` ───────────────────────────────────────

/** Does any of these selection fields need the employee's assignments? */
export const readsPlacement = (fields: ReadonlySet<string>): boolean => [...PLACEMENT_COLUMNS.keys()].some((field) => fields.has(field));

/** The assignments in force at any time from `from` to `to`, carried in `emp`; the predicate asks its own day again. */
export const carriedPlacements = (from: string, to: string = from): SQL =>
  sql`array(select ea from assignment ea where ea.employment_id = employment.id and ea.superseded_at is null
        and ea.valid_from <= ${to}::date and (ea.valid_to is null or ea.valid_to >= ${from}::date)) as coverage_placements`;

/** The personal details these fields read, carried in `emp` from `person ep`. */
export const carriedPersonal = (fields: ReadonlySet<string>): SQL[] =>
  ORG_PERSON_CRITERIA.filter((c) => fields.has(c.key)).map((c) => sql`ep.${sql.identifier(person[c.column].name)} as ${carriedAs(c)}`);

/**
 * `with …` giving the names `assignment` and `person` to ONE employee's own few rows, carried in `emp as employment`: what a
 * predicate asks of them is then asked of nobody else's. `name`: `person` also has the name, for a search.
 */
export function ownRows(fields: ReadonlySet<string>, options: { name?: boolean } = {}): SQL {
  const personal = [
    ...ORG_PERSON_CRITERIA.filter((c) => fields.has(c.key)).map((c) => sql`employment.${carriedAs(c)} as ${sql.identifier(person[c.column].name)}`),
    ...(options.name ? [sql`employment.coverage_name as full_name`] : []),
  ];
  const own = [
    ...(readsPlacement(fields) ? [sql`assignment as (select * from unnest(employment.coverage_placements))`] : []),
    ...(personal.length ? [sql`person as (select employment.person_id as id, ${sql.join(personal, sql`, `)})`] : []),
  ];
  return own.length ? sql`with ${sql.join(own, sql`, `)} ` : sql``;
}

/** 7ee0135e: the Job Grade whose table an employee keeps until their leave benefit date, joined to `employment` as `kept_table`.
 *  A date that keeps no grade's table (52307561) is not joined: the employee reads as one without a date. */
export const keptGradeJoin = (asOf: string): SQL =>
  sql`left join employment_leave_benefit_date kept_table on kept_table.employment_id = employment.id and kept_table.tenant_id = employment.tenant_id
              and kept_table.ended_at is null and kept_table.grade_id = employment.grade_id and kept_table.kept_grade_id is not null
              and kept_table.benefit_on > ${asOf}::date`;

/** Selected with today's Job Grade, and selected with the kept one. A selection that names no grade is both or neither. */
export function selectedByGrade(criteria: OrgCriteria): { today: SQL; kept: SQL } {
  const gradeIdsNamed = (criteria.gradeIds ?? []).filter(Boolean);
  if (gradeIdsNamed.length === 0) return { today: sql`true`, kept: sql`true` };
  const named = uuidArrayParam(gradeIdsNamed);
  return { today: sql`coalesce(employment.grade_id = any(${named}), false)`, kept: sql`coalesce(employment.coverage_kept_grade = any(${named}), false)` };
}

// ── The one statement ────────────────────────────────────────────────────────────────────────────────────────────────

/** Which employees `emp` holds, on top of "active on the day, in a company this administrator may view", and whether rows are
 *  to be shown (then it also carries the name and what the leave type's own eligibility reads). */
type EmpScope = { rows?: boolean; filter?: EntitlementCoverageFilter; employmentId?: string; employmentIds?: readonly string[] };

/**
 * `with emp …, coverage …`: one row of `coverage` for each employee of `emp`, with the table they receive (`lineage_id`), the
 * places of every selection that includes them (`ordinals`, the winner first), the number of tables other than the default one
 * that select them, the details that are missing, whether HR took them out of a selection, and their status. The three reads below,
 * and the overlap panel (core/entitlement-overlap.ts), only choose what to take from it.
 */
export function coverageCtes(config: CoverageConfig, scope: EmpScope = {}): SQL {
  const { asOf, ranked } = config;
  const { q, companyIds, gradeIds, employmentTypes } = scope.filter ?? {};
  const byCriteria = ranked.filter((r) => r.selectionMode !== 'named');
  const read = new Set(byCriteria.flatMap((r) => narrowedOrgCriteriaAxes(r.criteria)));
  const selectedBy = new Set(byCriteria.filter((r) => isSelecting(config, r)).flatMap((r) => narrowedOrgCriteriaAxes(r.criteria)));
  const missing = [...selectedBy].flatMap((field) => {
    const empty = missingFieldSql(field);
    return empty ? [sql`case when ${empty} then ${field}::text end`] : [];
  });
  const takingOut = ranked.flatMap((r) => (r.takenOut ? [r.id] : []));
  const placed = [...PLACEMENT_COLUMNS].filter(([field]) => selectedBy.has(field));
  const byPlacement = readsPlacement(read);
  // Only a selection by Job Grade can tell the kept grade from today's, so without one no leave benefit date is read.
  const byGrade = ranked.some((r) => narrowedOrgCriteriaAxes(r.criteria).includes('gradeIds'));
  const fallback = config.soleLineageId ?? (config.defaultTable === 'in_force' ? config.defaultLineageId : null);

  // A person is read with their employment, once, and not at all when nothing asks about them; so are the assignments in
  // force, by the window `orgCriteriaConditions` asks again.
  const carried = [
    ...(scope.rows ? [sql`ep.full_name as coverage_name`, sql`ep.marital_status as coverage_marital`] : []),
    ...ORG_PERSON_CRITERIA.filter((c) => read.has(c.key) || (scope.rows && c.key === 'genders')).map((c) => sql`ep.${sql.identifier(person[c.column].name)} as ${carriedAs(c)}`),
  ];
  const withPerson = carried.length > 0 || !!q;
  if (byPlacement) carried.push(carriedPlacements(asOf));
  if (byGrade) carried.push(sql`kept_table.kept_grade_id as coverage_kept_grade`);
  const branches = [
    sql`select null::int, null::uuid, null::boolean${byGrade ? sql`, null::boolean, null::boolean` : sql``} where false`,
    ...ranked.map((r, ordinal) => {
      const held = heldByRule(r, asOf);
      const selected = sql`${ordinal}::int, ${r.templateLineageId}::uuid, ${isSelecting(config, r)}::boolean`;
      if (!byGrade) return sql`select ${selected} where ${orgCriteriaPredicate({ criteria: r.criteria, asOf })}${held}`;
      const { today, kept } = selectedByGrade(r.criteria);
      return sql`select ${selected}, ${today}, ${kept} where (${today} or ${kept}) and ${orgCriteriaPredicate({ criteria: { ...r.criteria, gradeIds: undefined }, asOf })}${held}`;
    }),
  ];
  // One employee's selections: every place, the winning table, and how many tables other than the default one select them.
  const answer = (when: SQL, prefix: string) => sql`array_agg(h.ordinal order by h.ordinal) ${when} as ${sql.identifier(`${prefix}ordinals`)},
        (array_agg(h.lineage_id order by h.ordinal) ${when})[1] as ${sql.identifier(`${prefix}lineage_id`)}`;
  const keeps = sql`(employment.coverage_kept_grade is not null and coalesce(won.kept_lineage_id, ${fallback}::uuid) is not null)`;
  const wonFor = (column: 'ordinals' | 'lineage_id' | 'tables') =>
    byGrade ? sql`(case when ${keeps} then won.${sql.identifier(`kept_${column}`)} else won.${sql.identifier(column)} end)` : sql`won.${sql.identifier(column)}`;
  return sql`with emp as materialized (select ${sql.join([sql`employment.*`, ...carried], sql`, `)}
      from employment ${withPerson ? sql`join person ep on ep.id = employment.person_id` : sql``}
        ${byGrade ? keptGradeJoin(asOf) : sql``}
      where ${IN_WORKFORCE_SCOPE} and ${orgCriteriaPredicate({ criteria: { companyIds, gradeIds, employmentTypes }, asOf })}
        and ${employeeSearchSql(q, sql`ep.full_name`, sql`employment.employee_code`)}
        ${scope.employmentId ? sql`and employment.id = ${scope.employmentId}::uuid` : sql``}
        ${scope.employmentIds ? sql`and employment.id = any(${uuidArrayParam(scope.employmentIds)})` : sql``}),
    won as (select employment.id as employment_id, ${answer(byGrade ? sql`filter (where h.today)` : sql``, '')},
        (count(distinct h.lineage_id) filter (where h.selecting${byGrade ? sql` and h.today` : sql``}))::int as tables
        ${byGrade ? sql`, ${answer(sql`filter (where h.kept)`, 'kept_')}, (count(distinct h.lineage_id) filter (where h.selecting and h.kept))::int as kept_tables` : sql``}
      from emp as employment cross join lateral (${ownRows(read)}${sql.join(branches, sql` union all `)}) as h(ordinal, lineage_id, selecting${byGrade ? sql`, today, kept` : sql``})
      group by employment.id),
    judged as (select employment.id, greatest(0, extract(year from age(${asOf}::date, employment.hired_on))::int) as years,
        ${wonFor('ordinals')} as ordinals, coalesce(${wonFor('lineage_id')}, ${fallback}::uuid) as lineage_id, coalesce(${wonFor('tables')}, 0) as tables,
        ${missing.length ? sql`array_remove(array[${sql.join(missing, sql`, `)}], null)` : sql`'{}'::text[]`} as missing,
        ${takingOut.length ? takenOutOf(takingOut, asOf) : sql`false`} as taken_out
      from emp as employment left join won on won.employment_id = employment.id
        ${placed.length
          ? sql`cross join lateral (select ${sql.join(placed.map(([field, column]) => sql`bool_or(${column} is not null) as ${sql.identifier(field)}`), sql`, `)}
              from unnest(employment.coverage_placements) as assignment) as placed`
          : sql``}),
    coverage as (select j.*, case
        when j.lineage_id is null then 'uncovered'
        when j.tables > 1 or (j.lineage_id = ${config.defaultLineageId}::uuid and cardinality(j.missing) > 0) then 'review'
        else 'covered' end as status
      from judged j)`;
}

/** The sentence behind the status `coverage` gave, first match first. */
function reasonOf(status: CoverageStatus, tables: number, missing: string[], takenOut: boolean): CoverageReason | null {
  if (status === 'covered') return null;
  if (status === 'review') return tables > 1 ? { kind: 'several_tables', tables } : { kind: 'default_with_missing_details', fields: missing };
  if (takenOut) return { kind: 'taken_out' };
  return missing.length ? { kind: 'missing_details', fields: missing } : { kind: 'no_matching_criteria' };
}

/** The table's service range for these years, by the engine's own reader. */
const bandOf = (table: EntitlementTemplateRow, years: number): ServiceBand | null => bandFor({ serviceBands: table.serviceBands }, years);

// ── The counts ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** The three counts, and the employees of each table by service range. One statement after the configuration. */
export async function entitlementCoverageSummary(
  ctx: SessionContext,
  p: { leaveTypeId: string; asOf?: string },
): Promise<EntitlementCoverageSummary> {
  const asked = checked(askedSchema, { leaveTypeId: p?.leaveTypeId, asOf: p?.asOf });
  const asOf = asked.asOf ?? todayInKualaLumpur();
  return readAsHr(ctx, async (tx) => {
    const config = await coverageConfigTx(tx, ctx, { leaveTypeId: asked.leaveTypeId, asOf });
    // The employees in several tables are grouped by which ones, so the same rows say how many each table shares with another.
    const groups = await tx.execute<{ status: CoverageStatus; lineage_id: string | null; years: number; shared: number[] | null; n: number }>(
      sql`${coverageCtes(config)} select c.status, c.lineage_id, c.years, case when c.tables > 1 then c.ordinals end as shared, count(*)::int as n from coverage c group by 1, 2, 3, 4`,
    );
    const counts: Record<CoverageStatus, number> = { covered: 0, uncovered: 0, review: 0 };
    let severalTables = 0;
    const perTable = new Map<string, EntitlementCoverageSummary['perTable'][number] & { ranges: ServiceBand[] }>();
    for (const [lineageId, t] of config.tables) {
      // Ranges the engine cannot read give nobody days, so the table shows none (`bandFor`'s own rule).
      const ranges = isWellFormedBands(t.serviceBands) ? t.serviceBands : [];
      perTable.set(lineageId, { lineageId, employees: 0, overlapping: 0, ranges, bands: ranges.map((b) => ({ fromYears: b.fromYears, employees: 0 })) });
    }
    for (const g of groups) {
      counts[g.status] += g.n;
      if (g.shared) {
        severalTables += g.n;
        for (const lineageId of overlappingTables(config, g.shared)) perTable.get(lineageId)!.overlapping += g.n;
      }
      const table = g.lineage_id ? perTable.get(g.lineage_id) : undefined;
      if (!table) continue;
      table.employees += g.n;
      const band = bandOf(config.tables.get(table.lineageId)!, g.years);
      if (band) table.bands[table.ranges.indexOf(band)].employees += g.n;
    }
    return {
      leaveTypeId: config.leaveTypeId,
      asOf,
      ...counts,
      severalTables,
      tables: config.tables.size,
      defaultTable: config.defaultTable,
      defaultTableLineageId: config.defaultLineageId,
      hasOwnEligibility: hasAnyEligibilityRestriction(config.eligibility),
      perTable: [...perTable.values()].map(({ lineageId, employees, overlapping, bands }) => ({ lineageId, employees, overlapping, bands })),
    };
  });
}

// ── The rows ─────────────────────────────────────────────────────────────────────────────────────────────────────────

type CoverageRowRead = {
  id: string;
  code: string | null;
  name: string;
  company: string | null;
  grade: string | null;
  employment_type: string | null;
  hired_on: string;
  lineage_id: string | null;
  ordinals: number[] | null;
  tables: number;
  missing: string[];
  taken_out: boolean;
  status: CoverageStatus;
  /** What the leave type's own "Who is eligible" reads. Never leaves this module. */
  own: Omit<NonNullable<Parameters<typeof isLeaveEligible>[1]>, 'hiredOn'>;
};

/** The columns of a row, for the employees `shown` (a CTE with `coverage`'s columns) names: at most one page of them. */
const rowsJson = (asOf: string) => sql`(select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'code', e.employee_code, 'name', e.coverage_name, 'company', rc.legal_name, 'grade', rg.name,
      'employment_type', ra.employment_type, 'hired_on', e.hired_on, 'lineage_id', r.lineage_id, 'ordinals', r.ordinals,
      'tables', r.tables, 'missing', r.missing, 'taken_out', r.taken_out, 'status', r.status,
      'own', jsonb_build_object('gender', e.coverage_genders, 'marital', e.coverage_marital, 'confirmationDate', e.confirmation_date,
        'finalConfirmationDate', e.final_confirmation_date, 'orgDivision', e.org_division, 'orgBranch', e.org_branch,
        'orgRegion', e.org_region, 'orgLine', e.org_line, 'orgSection', e.org_section, 'orgTeam', e.org_team,
        'orgBase', e.org_base, 'employmentCategory', e.employment_category)) order by e.coverage_name, r.id), '[]'::jsonb)
    from shown r join emp e on e.id = r.id
      left join company rc on rc.id = e.company_id left join job_grade rg on rg.id = e.grade_id
      left join lateral (select a.employment_type from public.assignment a
        where a.employment_id = r.id and a.superseded_at is null and a.valid_from <= ${asOf}::date
          and (a.valid_to is null or a.valid_to >= ${asOf}::date)
        order by a.valid_from desc limit 1) ra on true)`;

function toRow(config: CoverageConfig, r: CoverageRowRead): EntitlementCoverageRow {
  const table = r.lineage_id ? config.tables.get(r.lineage_id)! : null;
  const years = serviceYearsAt(r.hired_on, config.asOf);
  return {
    employmentId: r.id,
    employeeCode: r.code,
    employeeName: r.name,
    companyName: r.company ?? '',
    gradeName: r.grade,
    employmentType: r.employment_type,
    table: table ? { lineageId: table.lineageId, name: table.name } : null,
    years,
    entitledDays: table ? (bandOf(table, years)?.days ?? null) : null,
    status: r.status,
    reason: reasonOf(r.status, r.tables, r.missing, r.taken_out),
    eligibleForLeaveType: isLeaveEligible(config.eligibility, { ...r.own, hiredOn: r.hired_on }, config.asOf),
  };
}

/**
 * One page of the employees matching the filter, by name, with how many match (counted to 10,000). One statement after the
 * configuration: the filters on the employee narrow `emp` before any rule is asked; table and status are only known after.
 *
 * `cursor` is the last employee shown, never a name, because it travels in the address (lib/pagination.ts). A cursor that is
 * not an employee of this administrator's companies opens the first page and says nothing about them.
 */
export async function entitlementCoveragePage(
  ctx: SessionContext,
  p: { leaveTypeId: string; asOf?: string; filter: EntitlementCoverageFilter; cursor?: string | null },
): Promise<EntitlementCoveragePage> {
  const asked = checked(askedSchema, { leaveTypeId: p?.leaveTypeId, asOf: p?.asOf });
  const filter = checked(filterSchema, p?.filter ?? {});
  const after = typeof p?.cursor === 'string' && SELECTION_UUID.test(p.cursor) ? p.cursor : null;
  const asOf = asked.asOf ?? todayInKualaLumpur();
  return readAsHr(ctx, async (tx) => {
    const config = await coverageConfigTx(tx, ctx, { leaveTypeId: asked.leaveTypeId, asOf });
    const [read] = Array.from(
      await tx.execute<{ total: number; rows: CoverageRowRead[] }>(sql`${coverageCtes(config, { rows: true, filter })},
        matching as materialized (select c.*, e.coverage_name from coverage c join emp e on e.id = c.id
          where ${filter.statuses?.length ? sql`c.status in (${sql.join(filter.statuses.map((s) => sql`${s}`), sql`, `)})` : sql`true`}
            and ${filter.tableLineageIds?.length ? sql`c.lineage_id = any(${uuidArrayParam(filter.tableLineageIds)})` : sql`true`}),
        anchor as materialized (select ap.full_name as name, employment.id from employment join public.person ap on ap.id = employment.person_id
          where employment.id = ${after}::uuid and ${IN_WORKFORCE_SCOPE}),
        shown as materialized (select m.* from matching m
          where not exists (select 1 from anchor) or (m.coverage_name, m.id) > (select anchor.name, anchor.id from anchor)
          order by m.coverage_name, m.id limit ${SELECTION_PAGE + 1})
        select (select count(*)::int from (select 1 from matching limit ${SELECTION_MATCH_CAP + 1}) counted) as total, ${rowsJson(asOf)} as rows`),
    );
    const rows = read.rows.slice(0, SELECTION_PAGE);
    return {
      rows: rows.map((r) => toRow(config, r)),
      total: Math.min(read.total, SELECTION_MATCH_CAP),
      totalIsCapped: read.total > SELECTION_MATCH_CAP,
      nextCursor: read.rows.length > SELECTION_PAGE ? rows[rows.length - 1].id : null,
    };
  });
}

// ── One employee ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** One employee, why they have their table and every selection that includes them. Null when this administrator may not see
 *  them or they are not employed on the day, the same answer either way. */
export async function entitlementCoverageDetail(
  ctx: SessionContext,
  p: { leaveTypeId: string; employmentId: string; asOf?: string },
): Promise<EntitlementCoverageDetail | null> {
  const asked = checked(askedSchema.extend({ employmentId: uuid }), { leaveTypeId: p?.leaveTypeId, asOf: p?.asOf, employmentId: p?.employmentId });
  const asOf = asked.asOf ?? todayInKualaLumpur();
  return readAsHr(ctx, async (tx) => {
    const config = await coverageConfigTx(tx, ctx, { leaveTypeId: asked.leaveTypeId, asOf });
    const [read] = Array.from(
      await tx.execute<{ rows: CoverageRowRead[] }>(sql`${coverageCtes(config, { rows: true, employmentId: asked.employmentId })},
        shown as materialized (select c.* from coverage c) select ${rowsJson(asOf)} as rows`),
    );
    const found = read.rows[0];
    if (!found) return null;
    const row = toRow(config, found);
    const matched = (found.ordinals ?? []).map((ordinal) => config.ranked[ordinal]);
    const band = found.lineage_id ? bandOf(config.tables.get(found.lineage_id)!, row.years) : null;
    return {
      ...row,
      hiredOn: found.hired_on,
      band: band ? { fromYears: band.fromYears, toYears: band.toYears ?? null } : null,
      via: matched.length ? 'rule' : !row.table ? null : config.soleLineageId ? 'sole' : 'default',
      winReason: matched.length ? winReasonFor(matched[0], matched[1]) : null,
      matches: matched.map((r) => ({
        ruleId: r.id,
        lineageId: r.templateLineageId,
        tableName: config.tables.get(r.templateLineageId)!.name,
        named: r.selectionMode === 'named',
        criteria: r.criteria as Record<string, unknown>,
      })),
      defaultTable: config.defaultTable,
    };
  });
}
