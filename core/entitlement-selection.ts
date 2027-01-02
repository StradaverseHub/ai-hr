/**
 * 16282297 — ENTITLEMENT TABLES OWN THEIR SELECTION OF EMPLOYEES; OVERLAPS ARE REFUSED AT CONFIGURATION.
 *
 * Before this item, "who gets which table" was a separate list of benefit schemes under the tables: each scheme an
 * `entitlement_eligibility_rule` with filters, pointing at one table, and an employee two schemes matched received the
 * MOST SPECIFIC one, silently. The reporter asked for the opposite: each table carries its own employees (by filters,
 * or a fixed list of names), and an employee in two tables of the same leave type is shown and refused, never decided
 * quietly (docs/adr/2026-12-17-entitlement-tables-own-selection.md).
 *
 * ONE OWNER. `entitlement_eligibility_rule` stays the owner of "who is in a table": a table's selection IS its rule,
 * named after the table. `selection_mode` says how it chooses: 'criteria' (the filters, people who join later and
 * match are included) or 'named' (the employees listed for THAT rule version in `entitlement_eligibility_member`,
 * migration 10040). The resolver (core/entitlement-template.ts) reads both; nothing here is a second matcher.
 * 1472380d — both are without the employees HR took out of the table (`entitlement_eligibility_exclusion`, migration 11150), which is
 * how an employee two tables hold is settled (core/entitlement-overlap.ts). A save of a group keeps them out, whatever the new
 * group is, but for the ones HR puts back; a list of names says itself who is in.
 *
 * WHAT THIS MODULE OWNS
 *   - `saveEntitlementTableSelection`: the one write of a table's selection, versioned exactly as a rule edit is
 *     (`entitlementEditMode`), guarded by the overlap check in the same transaction; `saveEntitlementTableSelectionTx` is the same
 *     write inside a caller's, for the one Save of a leave type (45febbb2, core/leave-type-tab-save.ts);
 *   - `checkEntitlementTableOverlap`: every table's selection of a leave type, as at a date, in ONE set-based
 *     statement after one configuration read; the employees inside more than one (the default table excluded), the
 *     per-table counts and the employees in no table;
 *   - the selection panel's server-side search (keyset pages, the ticked state with the panel's pending changes applied in
 *     SQL: "Tick all matching" never sends every employee to the browser) with what a save would do, worked out by
 *     core/entitlement-selection-check.ts (4a310717), and the other tables a selection can be copied from;
 *   - the table's "View list".
 *
 * ef42c78b — the new leave type's three-step set-up (phase B) and its reads (the code check, the Review, Complete, the list
 * of employees in no table) are gone: a new leave type uses the leave type's own steps, and who is covered by which table
 * is `core/entitlement-coverage.ts`.
 *
 * COMPANY SCOPE. The panel lists, and a named selection can hold, only employees of companies the administrator may
 * view on the directory (`app.access_workforce_companies('workforce.view')`, 7210's set reader, once per statement).
 * The rule row's own write policy (0409) then requires admin rights over every company the selection names.
 */
import { and, asc, eq, inArray, lte, sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { anyUuid, uuidArrayParam } from '../db/sql-arrays';
import { entitlementEligibilityExclusion, entitlementEligibilityMember, entitlementEligibilityRule, entitlementTemplate, leaveType } from '../db/schema';
import { isAdmin } from '../lib/authz-model';
import { isCalendarDate } from '../lib/calendar-date';
import { todayInKualaLumpur } from '../lib/hr-date';
import {
  SELECTION_ROWS_MAX,
  SELECTION_VIEWS,
  copiedTables,
  leaveTypeSelectionsTx,
  namesOutsideScope,
  newTableSetup,
  outsideCompanies,
  replacedReach,
  replacedTakingOut,
  selectedCondition,
  selectionBasis,
  selectionCheckTx,
  selectionMoment,
  selectionSetupTx,
  staysOut,
  takenElsewhereCondition,
  type EntitlementSelectionPage,
  type GroupChanges,
  type PutBack,
  type SelectionProposal,
  type SelectionSetup,
  type SelectionView,
} from './entitlement-selection-check';
import { heldByRule, keepTakenOutTx, takeOutTx, takesOut } from './entitlement-rule-people';
import { lockLeaveDependencyConfigurationWaitTx } from './leave-dependency-lock';
import { isUnrestrictedOrgCriteria, orgCriteriaPredicate, type OrgCriteria } from './org-criteria';
import { assertDaysNotFromCreditsOnlyTx } from './replacement-leave-link';
// cc6006e7: the panel's vocabulary, input checks, search and counts are shared with the replacement credit requests' "who
// may ask" (core/employee-selection.ts). This module keeps what is an entitlement table's own; its exports are unchanged.
import {
  EmployeeSelectionError as EntitlementSelectionError,
  IN_WORKFORCE_SCOPE,
  SELECTION_IDS_PER_OP_MAX,
  SELECTION_PAGE,
  SELECTION_UUID as UUID,
  activeOn,
  cleanSelectionCriteria,
  cleanSelectionCursor as cleanCursor,
  cleanSelectionFilter as cleanFilter,
  cleanSelectionOps,
  listSelectedEmployeesTx,
  type SelectionInput,
  type SelectionMode,
  type SelectionOp,
  type TableEmployee,
} from './employee-selection';

export type {
  EntitlementSelectionCheck,
  EntitlementSelectionPage,
  GroupChanges,
  PutBack,
  SelectionCheckRow,
  SelectionCheckTable,
  SelectionTableRef,
  SelectionView,
} from './entitlement-selection-check';
export {
  EmployeeSelectionError as EntitlementSelectionError,
  SELECTION_IDS_PER_OP_MAX,
  SELECTION_MATCH_CAP,
  SELECTION_OPS_MAX,
  SELECTION_PAGE,
  cleanSelectionCriteria,
  cleanSelectionOps,
  type SelectionCandidate,
  type SelectionCursor,
  type SelectionFilter,
  type SelectionInput,
  type SelectionMode,
  type SelectionOp,
  type SelectionSearchResult,
  type TableEmployee,
} from './employee-selection';

// ── Vocabulary ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** How many overlapping employees one report names; the count is always exact. */
export const OVERLAP_LIST_LIMIT = 50;

export type OverlapTable = { lineageId: string; name: string };
export type OverlapConflict = {
  employmentId: string;
  name: string;
  employeeCode: string | null;
  leaveTypeId: string;
  tables: OverlapTable[];
};

/**
 * THE REFUSAL. Thrown inside the saving transaction, so nothing of the save survives; it carries the employees and
 * the tables so the screen can name both ("Aina Rahman (CHCE0067): in Grade JG1 and Executives") and link to each
 * table's selection. Deterministic: the server decides, the client only displays it.
 */
export class OverlappingEntitlementSelectionError extends Error {
  constructor(
    readonly conflicts: OverlapConflict[],
    readonly conflictCount: number,
    /** 0daeb440 — when ONE table was being saved: every other table those employees are in. The count and the names are then of
     *  that table's employees alone. Empty when the whole leave type was checked. */
    readonly otherTables: readonly OverlapTable[] = [],
  ) {
    super(
      `${conflictCount} employee(s) would be in more than one entitlement table of this leave type: ` +
        conflicts
          .slice(0, 3)
          .map((c) => `${c.name}${c.employeeCode ? ` (${c.employeeCode})` : ''} in ${c.tables.map((t) => t.name).join(' and ')}`)
          .join('; ') +
        (conflictCount > 3 ? '; …' : '') +
        '. Change one of the selections so each employee is in one table.',
    );
    this.name = 'OverlappingEntitlementSelectionError';
  }
}

// ── The overlap check ──────────────────────────────────────────────────────────────────────────────────────────────

export type TableSelectionSummary = {
  /** The table's selection rule lineage (the first open rule when a legacy table has several). */
  ruleLineageId: string;
  mode: SelectionMode;
  criteria: OrgCriteria;
  /** Rules in force on this table. More than one is a legacy shape; the next save keeps one. */
  ruleCount: number;
};

export type TableOverlapReport = {
  asOf: string;
  /** The first `OVERLAP_LIST_LIMIT` employees inside more than one table, ordered by name. */
  conflicts: OverlapConflict[];
  /** Exact. */
  conflictCount: number;
  /** Per leave type: employees inside more than one of its tables. */
  conflictCountByType: Map<string, number>;
  /** The table lineages that hold at least one of those employees (the cards marked red). */
  conflictTables: Set<string>;
  /** Per table lineage in force on `asOf` with a selection: employees its selection holds on `asOf`. */
  membersByTable: Map<string, number>;
  /** Per leave type asked: active employees no (non-default) table's selection holds. */
  uncoveredByType: Map<string, number>;
  /**
   * a4c7243d stage 1 — the same two populations split by COMPLETED YEARS OF SERVICE on `asOf` (key: years as a string,
   * value: employees), so the cards can show how many employees fall in each tier. Counted from `employment.hired_on`
   * by the anniversary exactly as `serviceYearsAt` counts (`age()`'s year part, never rounded up), inside the SAME
   * statement as the counts above — no per-tier or per-employee query. Bucketing years into a table's tiers is the
   * caller's (`tierCountsFromYears`), because the tiers are configuration it already holds.
   */
  membersByTableYears: Map<string, Record<string, number>>;
  uncoveredYearsByType: Map<string, Record<string, number>>;
  /** Per table lineage: its selection, for the cards and the panel. */
  selectionByTable: Map<string, TableSelectionSummary>;
  /** Per table lineage with a selection in force on `asOf`: its name then. */
  tableNames: Map<string, string>;
};

/**
 * EVERY TABLE'S SELECTION OF THESE LEAVE TYPES, AS AT `asOf`, IN TWO STATEMENTS.
 *
 * 1. The configuration: every rule in force on `asOf` whose table has a version in force on `asOf`, with the table's
 *    name, its leave type and that type's default table.
 * 2. One set-based statement: a UNION ALL with one branch per rule (`orgCriteriaPredicate`, the resolver's own
 *    predicate; with the people ITS version names, without the ones HR took out of it), grouped by (employment, leave
 *    type) having more than one table. The default table is left out: it is a fallback, not a selection, and never a
 *    conflict. Counts per table and the employees in no table come from the same statement.
 *
 * ONE READ OF EMPLOYMENT, IN THE DIRECTORY SCOPE. The active employments of the companies the administrator may view on
 * the directory (`IN_WORKFORCE_SCOPE`, the panel's own scope) are read once into `emp`, and every branch, the names and
 * the "in no table" count read that. Employment's row security asks per-row authority functions of a row outside the
 * administrator's companies; the scope is an index condition, so those rows are never fetched, and the policy runs once
 * for the rows that are (the first version read employment five times and cost 2.6 s for a one-company administrator
 * on the 5,000-employment fixture, run 49985248556).
 *
 * The cost does not depend on the number of employees beyond one scan of `emp` per rule (rules are the populations HR
 * describes, tens), and nothing loops per employee.
 */
export async function checkEntitlementTableOverlapTx(
  tx: Tx,
  /** `ofTable`: only the employees this table shares with another count as conflicts (their number, names and tables). */
  p: { leaveTypeIds: readonly string[]; asOf: string; limit?: number; ofTable?: string },
): Promise<TableOverlapReport> {
  const typeIds = [...new Set(p.leaveTypeIds.filter(Boolean))];
  const report: TableOverlapReport = {
    asOf: p.asOf,
    conflicts: [],
    conflictCount: 0,
    conflictCountByType: new Map(),
    conflictTables: new Set(),
    membersByTable: new Map(),
    uncoveredByType: new Map(),
    membersByTableYears: new Map(),
    uncoveredYearsByType: new Map(),
    selectionByTable: new Map(),
    tableNames: new Map(),
  };
  if (typeIds.length === 0) return report;

  const rules = await tx
    .select({
      id: entitlementEligibilityRule.id,
      lineageId: entitlementEligibilityRule.lineageId,
      templateLineageId: entitlementEligibilityRule.templateLineageId,
      criteria: entitlementEligibilityRule.criteria,
      selectionMode: entitlementEligibilityRule.selectionMode,
      takenOut: takesOut,
      leaveTypeId: entitlementTemplate.leaveTypeId,
      tableName: entitlementTemplate.name,
      defaultLineageId: leaveType.defaultEntitlementTemplateLineageId,
    })
    .from(entitlementEligibilityRule)
    .innerJoin(
      entitlementTemplate,
      and(
        eq(entitlementTemplate.lineageId, entitlementEligibilityRule.templateLineageId),
        sql`${entitlementTemplate.validFrom} <= ${p.asOf}::date and (${entitlementTemplate.validTo} is null or ${entitlementTemplate.validTo} > ${p.asOf}::date)`,
      ),
    )
    .innerJoin(leaveType, eq(leaveType.id, entitlementTemplate.leaveTypeId))
    .where(
      and(
        inArray(entitlementTemplate.leaveTypeId, typeIds),
        sql`${entitlementEligibilityRule.validFrom} <= ${p.asOf}::date and (${entitlementEligibilityRule.validTo} is null or ${entitlementEligibilityRule.validTo} > ${p.asOf}::date)`,
      ),
    )
    .orderBy(asc(entitlementEligibilityRule.createdAt), asc(entitlementEligibilityRule.id));

  const { tableNames } = report;
  for (const r of rules) {
    tableNames.set(r.templateLineageId, r.tableName);
    const known = report.selectionByTable.get(r.templateLineageId);
    if (known) known.ruleCount += 1;
    else {
      report.selectionByTable.set(r.templateLineageId, {
        ruleLineageId: r.lineageId,
        mode: r.selectionMode === 'named' ? 'named' : 'criteria',
        criteria: (r.criteria ?? {}) as OrgCriteria,
        ruleCount: 1,
      });
    }
  }
  // The default table of a leave type is a fallback, not a selection: never a branch, never a conflict.
  const selecting = rules.filter((r) => r.templateLineageId !== r.defaultLineageId);

  const branches: SQL[] = [sql`select null::uuid as employment_id, null::uuid as lineage_id, null::uuid as leave_type_id where false`];
  for (const r of selecting) {
    const predicate = orgCriteriaPredicate({ criteria: (r.criteria ?? {}) as OrgCriteria, asOf: p.asOf });
    branches.push(
      sql`select employment.id, ${r.templateLineageId}::uuid, ${r.leaveTypeId}::uuid from emp as employment where ${predicate}${heldByRule(r, p.asOf)}`,
    );
  }
  const union = sql.join(branches, sql` union all `);
  const limit = p.limit ?? OVERLAP_LIST_LIMIT;

  const [row] = Array.from(
    await tx.execute<{
      conflict_count: number;
      by_type: Record<string, number> | null;
      conflicts: { id: string; name: string; code: string | null; lt: string; lineages: string[] }[] | null;
      tables: string[] | null;
      members: Record<string, number> | null;
      uncovered: Record<string, number> | null;
      members_years: Record<string, Record<string, number>> | null;
      uncovered_years: Record<string, Record<string, number>> | null;
    }>(sql`with emp as materialized (
        select employment.* from employment where ${IN_WORKFORCE_SCOPE} and ${activeOn(p.asOf)}),
      sel(employment_id, lineage_id, leave_type_id) as (${union}),
      multi as (
        select employment_id, leave_type_id, array_agg(distinct lineage_id::text order by lineage_id::text) as lineages
          from sel group by employment_id, leave_type_id
         having count(distinct lineage_id) > 1${p.ofTable ? sql` and bool_or(lineage_id = ${p.ofTable}::uuid)` : sql``})
      select
        (select count(*)::int from multi) as conflict_count,
        (select jsonb_object_agg(t.lt, t.n) from (select leave_type_id::text as lt, count(*)::int as n from multi group by leave_type_id) t) as by_type,
        (select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'code', x.code, 'lt', x.lt, 'lineages', x.lineages) order by x.name, x.id)
           from (select m.employment_id as id, cp.full_name as name, ce.employee_code as code, m.leave_type_id as lt, m.lineages
                   from multi m join emp ce on ce.id = m.employment_id join person cp on cp.id = ce.person_id
                  order by cp.full_name, m.employment_id limit ${limit}) x) as conflicts,
        (select array_agg(distinct l) from multi, unnest(multi.lineages) l) as tables,
        (select jsonb_object_agg(c.lineage_id, c.n) from (select lineage_id::text as lineage_id, count(distinct employment_id)::int as n from sel group by lineage_id) c) as members,
        (select jsonb_object_agg(u.lt, u.n) from (
           select lt.id::text as lt,
                  (select count(*)::int from emp as employment
                    where not exists (select 1 from sel s where s.employment_id = employment.id and s.leave_type_id = lt.id)) as n
             from unnest(${uuidArrayParam(typeIds)}) as lt(id)) u) as uncovered,
        (select jsonb_object_agg(y.lineage_id, y.by_years) from (
           select z.lineage_id, jsonb_object_agg(z.yrs, z.n) as by_years from (
             select s.lineage_id::text as lineage_id,
                    greatest(0, extract(year from age(${p.asOf}::date, e.hired_on))::int) as yrs,
                    count(distinct s.employment_id)::int as n
               from sel s join emp e on e.id = s.employment_id
              group by 1, 2) z
           group by z.lineage_id) y) as members_years,
        (select jsonb_object_agg(y.lt, y.by_years) from (
           select z.lt, jsonb_object_agg(z.yrs, z.n) as by_years from (
             select lt.id::text as lt,
                    greatest(0, extract(year from age(${p.asOf}::date, employment.hired_on))::int) as yrs,
                    count(*)::int as n
               from unnest(${uuidArrayParam(typeIds)}) as lt(id)
               join emp as employment
                 on not exists (select 1 from sel s where s.employment_id = employment.id and s.leave_type_id = lt.id)
              group by 1, 2) z
           group by z.lt) y) as uncovered_years`),
  );

  report.conflictCount = Number(row?.conflict_count ?? 0);
  for (const [lt, n] of Object.entries(row?.by_type ?? {})) report.conflictCountByType.set(lt, Number(n));
  for (const l of row?.tables ?? []) report.conflictTables.add(l);
  for (const [l, n] of Object.entries(row?.members ?? {})) report.membersByTable.set(l, Number(n));
  for (const [lt, n] of Object.entries(row?.uncovered ?? {})) report.uncoveredByType.set(lt, Number(n));
  for (const [l, byYears] of Object.entries(row?.members_years ?? {})) report.membersByTableYears.set(l, byYears ?? {});
  for (const [lt, byYears] of Object.entries(row?.uncovered_years ?? {})) report.uncoveredYearsByType.set(lt, byYears ?? {});
  report.conflicts = (row?.conflicts ?? []).map((c) => ({
    employmentId: c.id,
    name: c.name,
    employeeCode: c.code,
    leaveTypeId: c.lt,
    tables: c.lineages.map((l) => ({ lineageId: l, name: tableNames.get(l) ?? l })),
  }));
  return report;
}

/** The same report from a `SessionContext`, in one transaction. */
export function checkEntitlementTableOverlap(
  ctx: SessionContext,
  p: { leaveTypeIds: readonly string[]; asOf?: string; limit?: number },
): Promise<TableOverlapReport> {
  return withTenant(ctx, (tx) =>
    checkEntitlementTableOverlapTx(tx, { leaveTypeIds: p.leaveTypeIds, asOf: p.asOf ?? todayInKualaLumpur(), limit: p.limit }),
  );
}

/** The guard the writes share: refuse when anybody is in two tables (`templateLineageId`: in that table and another). Returns the
 *  report it read, for the figures of what would be committed. */
export async function assertNoEntitlementTableOverlapTx(
  tx: Tx,
  p: { leaveTypeId: string; asOf: string; templateLineageId?: string },
): Promise<TableOverlapReport> {
  const report = await checkEntitlementTableOverlapTx(tx, { leaveTypeIds: [p.leaveTypeId], asOf: p.asOf, ofTable: p.templateLineageId });
  if (report.conflictCount === 0) return report;
  const others = p.templateLineageId
    ? [...report.conflictTables]
        .filter((lineageId) => lineageId !== p.templateLineageId)
        .map((lineageId) => ({ lineageId, name: report.tableNames.get(lineageId) ?? '' }))
        .sort((a, b) => a.name.localeCompare(b.name))
    : [];
  throw new OverlappingEntitlementSelectionError(report.conflicts, report.conflictCount, others);
}

// ── The write ──────────────────────────────────────────────────────────────────────────────────────────────────────

const OUT_OF_SCOPE = 'This selection reaches employees in companies you do not manage, so only an administrator of those companies can save it.';

export type SavedSelection = {
  templateLineageId: string;
  ruleLineageId: string;
  leaveTypeId: string;
  mode: SelectionMode;
  /** Named employees saved (named mode), or null. */
  memberCount: number | null;
  /** 0daeb440 — the employees in the table with this save, chosen either way; null for a group on the default table, which the
   *  overlap check does not count. */
  employees: number | null;
  validFrom: string;
  editMode: 'created' | 'in-place' | 'supersede';
  /** Legacy extra rules this save stopped (a table keeps one selection). */
  retiredRules: number;
};

/**
 * SAVE ONE TABLE'S SELECTION, the one write of who is in a table (the drawer of a table sends it with the leave type's one Save).
 *
 * Versioned as every rule edit is (`entitlementEditMode`): a selection whose rule has not started yet, or started
 * today, is replaced in place (its member rows replaced with it); one that has been in force is closed today and a new
 * version starts today with its own member rows, so every closed year keeps resolving against the people it named. A
 * table with no rule gets one starting today (or on the table's first day, if that is later). The rule is named after
 * the table. A legacy table with several rules keeps this one; the others stop today (or are removed if they never
 * started), which the panel says before Save.
 *
 * WHO IS JUDGED, AND WHEN (4a310717). The employees are those of the day the save takes effect: today, or the table's first
 * day when it starts later. A group is counted on that day, as a list of names is.
 *
 * Refused, with nothing written, when: the table does not exist or is stopped; the leave type's tables or selections are no
 * longer the ones the panel was showing (`basis`); nothing is chosen (no name, a group with nobody in it, or filters that narrow
 * nothing without "All active employees"); the choice reaches employees or companies this administrator does not manage; or the
 * result puts anybody inside another table of the same leave type (`OverlappingEntitlementSelectionError`, checked in the same
 * transaction after the write).
 *
 * THE EMPLOYEES HR TOOK OUT OF THE GROUP (1472380d) stay out with every save of a group, but for the ones it puts back (`putBack`).
 * An employee put back while another table still has them is an employee in two tables, and refused as any other. 45febbb2: HR also
 * takes employees out here (`takeOut`), from the day the save takes effect: the same row Follow This Table writes, and it stays until
 * HR puts them back, whatever becomes of the employee's details or of the group.
 */
export function saveEntitlementTableSelection(ctx: SessionContext, p: SaveSelectionInput): Promise<SavedSelection> {
  return withTenant(ctx, (tx) => saveEntitlementTableSelectionTx(tx, ctx, p));
}

/** `basis`: what the figures HR saw rest on (`selectionBasis`). `putBack` and `takeOut` are read as untrusted JSON. */
export type SaveSelectionInput = { templateLineageId: string; selection: SelectionInput & { putBack?: unknown; takeOut?: unknown }; today?: string; basis?: string };

/** The same save in a caller's transaction: the same lock, the same refusals, the same event. */
export async function saveEntitlementTableSelectionTx(tx: Tx, ctx: SessionContext, p: SaveSelectionInput): Promise<SavedSelection> {
  if (!UUID.test(p.templateLineageId)) throw new EntitlementSelectionError('invalid', 'Choose a valid entitlement table.');
  const today = p.today ?? todayInKualaLumpur();
  await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);

  const setup = await selectionSetupTx(tx, ctx, { templateLineageId: p.templateLineageId, today });
  if (!setup) throw new EntitlementSelectionError('table_missing', 'That entitlement table no longer exists.');
  // b3a88b4c — nobody is put on a table of a type whose days come from Replacement Credit only.
  await assertDaysNotFromCreditsOnlyTx(tx, ctx, [setup.leaveTypeId]);
  const moment = selectionMoment(setup);
  if (!moment) throw new EntitlementSelectionError('table_stopped', 'That entitlement table is stopped, so its employees can no longer be changed.');
  // Under the configuration lock above, so nothing can change between this comparison and the write.
  if (p.basis !== undefined && p.basis !== selectionBasis(setup)) {
    throw new EntitlementSelectionError('stale', 'The entitlement tables of this leave type were changed after you opened this selection, so nothing was saved.', setup.leaveTypeName);
  }
  const { primary, extras, effective, editMode } = moment;
  const replaced = replacedReach(moment);
  if (replaced.everywhere && !setup.groupAdmin) throw new EntitlementSelectionError('out_of_scope', OUT_OF_SCOPE);

  // The new selection. Named: computed in SQL from the saved members and the panel's changes, within scope.
  let criteria: OrgCriteria;
  let memberIds: string[] | null = null;
  const { putBack, takeOut = [] }: GroupChanges = p.selection.mode === 'criteria' ? cleanGroupChanges(p.selection) : {};
  assertMayTakeOut(setup, takeOut);
  if (p.selection.mode === 'criteria') {
    criteria = cleanSelectionCriteria(p.selection.criteria);
    if (isUnrestrictedOrgCriteria(criteria) && p.selection.everyone !== true) {
      throw new EntitlementSelectionError('empty_criteria', 'Choose at least one filter, or tick "All active employees".');
    }
    if (!criteria.companyIds?.length && !setup.groupAdmin) {
      throw new EntitlementSelectionError('company_needed', 'Choose the companies this table covers. Only an administrator of the whole group can leave the company open.');
    }
    const out = staysOut(moment, { putBack, takeOut }, effective);
    const [group] = Array.from(
      await tx.execute<{ outside: boolean; anybody: boolean }>(sql`select ${outsideCompanies([...(criteria.companyIds ?? []), ...replaced.companyIds])} as outside,
        exists (select 1 from employment where ${IN_WORKFORCE_SCOPE} and ${orgCriteriaPredicate({ criteria, asOf: effective })}${out ? sql` and not ${out}` : sql``}) as anybody`),
    );
    if (group?.outside !== false) throw new EntitlementSelectionError('out_of_scope', OUT_OF_SCOPE);
    if (!group.anybody) throw new EntitlementSelectionError('no_match', 'Nobody matches this selection, so it cannot be saved.');
  } else {
    const picked = await pickedEmployeesTx(tx, setup, { ops: cleanSelectionOps(p.selection.ops, { fromTables: true }), asOf: effective });
    if (picked.length === 0) {
      throw new EntitlementSelectionError('empty_named', 'Tick at least one employee, or choose "Everyone matching these filters".');
    }
    memberIds = picked.map((r) => r.id);
    criteria = { companyIds: [...new Set(picked.map((r) => r.company_id))].sort() };
    const [companies] = Array.from(
      await tx.execute<{ outside: boolean }>(sql`select ${outsideCompanies([...criteria.companyIds!, ...replaced.companyIds])} as outside`),
    );
    if (companies?.outside !== false) throw new EntitlementSelectionError('out_of_scope', OUT_OF_SCOPE);
  }

  const values = {
    name: moment.name,
    criteria,
    selectionMode: p.selection.mode,
  } as const;
  // 1472380d — who HR took out of what this save replaces, and who of them it puts back (their ids for the audit history). A list
  // of names keeps only a leaving that is still to come: whoever is out already is in or out by the list itself.
  const takingOut = replacedTakingOut(moment);
  const named = p.selection.mode === 'named';
  const putBackIds =
    putBack === undefined || takingOut.length === 0
      ? []
      : Array.from(
          await tx.execute<{ id: string }>(sql`select distinct x.employment_id as id from entitlement_eligibility_exclusion x
            where ${anyUuid(sql`x.rule_id`, takingOut)}${putBack === 'all' ? (takeOut.length ? sql` and not (${anyUuid(sql`x.employment_id`, takeOut)})` : sql``) : sql` and ${anyUuid(sql`x.employment_id`, putBack)}`} order by 1`),
        ).map((r) => r.id);
  const keepTakenOut = (toRuleId: string, fromRuleIds: string[]) =>
    keepTakenOutTx(tx, { tenantId: ctx.tenantId, fromRuleIds, toRuleId, validFrom: effective, except: putBackIds, only: memberIds, after: named ? effective : undefined });
  let ruleId: string;
  let ruleLineageId: string;
  if (editMode === 'in-place') {
    await tx.update(entitlementEligibilityRule).set(values).where(eq(entitlementEligibilityRule.id, primary!.id));
    await tx.delete(entitlementEligibilityMember).where(eq(entitlementEligibilityMember.ruleId, primary!.id));
    if (primary!.takenOut && (named || putBackIds.length > 0)) {
      await tx
        .delete(entitlementEligibilityExclusion)
        .where(
          and(
            eq(entitlementEligibilityExclusion.ruleId, primary!.id),
            named ? lte(entitlementEligibilityExclusion.validFrom, effective) : anyUuid(entitlementEligibilityExclusion.employmentId, putBackIds),
          ),
        );
    }
    await keepTakenOut(primary!.id, takingOut.filter((id) => id !== primary!.id));
    ruleId = primary!.id;
    ruleLineageId = primary!.lineageId;
  } else if (editMode === 'supersede') {
    await tx.update(entitlementEligibilityRule).set({ validTo: effective }).where(eq(entitlementEligibilityRule.id, primary!.id));
    const [next] = await tx
      .insert(entitlementEligibilityRule)
      .values({
        tenantId: ctx.tenantId,
        lineageId: primary!.lineageId,
        templateLineageId: p.templateLineageId,
        validFrom: effective,
        validTo: null,
        ...values,
      })
      .returning({ id: entitlementEligibilityRule.id });
    ruleId = next.id;
    ruleLineageId = primary!.lineageId;
    await keepTakenOut(next.id, takingOut);
  } else {
    ruleId = await insertFirstSelectionTx(tx, ctx, { templateLineageId: p.templateLineageId, validFrom: effective, ...values });
    ruleLineageId = ruleId;
  }
  if (memberIds) await insertMembersTx(tx, ctx, ruleId, memberIds);
  const takenOutIds = await takeOutTx(tx, { tenantId: ctx.tenantId, ruleId, employmentIds: takeOut, from: effective, who: groupInScope(criteria, effective) });

  // A table keeps ONE selection. Legacy extra rules stop on the same day, or go if they never started.
  for (const extra of extras) {
    if (extra.validFrom < effective) {
      await tx.update(entitlementEligibilityRule).set({ validTo: effective }).where(eq(entitlementEligibilityRule.id, extra.id));
    } else {
      await tx.delete(entitlementEligibilityRule).where(eq(entitlementEligibilityRule.id, extra.id));
    }
  }

  // THE GUARD, after the write and inside the same transaction: the check reads exactly what would be committed.
  const { membersByTable } = await assertNoEntitlementTableOverlapTx(tx, {
    leaveTypeId: setup.leaveTypeId,
    asOf: effective,
    templateLineageId: p.templateLineageId,
  });

  await appendEvent(tx, {
    tenantId: ctx.tenantId,
    aggregateType: 'entitlement_eligibility_rule',
    aggregateId: ruleId,
    eventType: 'entitlement-eligibility.selection-saved',
    payload: {
      lineageId: ruleLineageId,
      templateLineageId: p.templateLineageId,
      mode: p.selection.mode,
      memberCount: memberIds?.length ?? null,
      validFrom: effective,
      editMode,
      retiredRuleLineageIds: extras.map((x) => x.lineageId),
      ...(putBackIds.length ? { putBackEmploymentIds: putBackIds } : {}),
      ...(takenOutIds.length ? { takenOutEmploymentIds: takenOutIds } : {}),
    },
    actor: actorOf(ctx),
  });

  return {
    templateLineageId: p.templateLineageId,
    ruleLineageId,
    leaveTypeId: setup.leaveTypeId,
    mode: p.selection.mode,
    memberCount: memberIds?.length ?? null,
    employees: memberIds?.length ?? membersByTable.get(p.templateLineageId) ?? null,
    validFrom: effective,
    editMode,
    retiredRules: extras.length,
  };
}

/** Everybody a group's conditions match on a day, of the administrator's companies, over the unaliased `employment`. */
export const groupInScope = (criteria: OrgCriteria, asOf: string): SQL => sql`${IN_WORKFORCE_SCOPE} and ${orgCriteriaPredicate({ criteria, asOf })}`;

/** 45febbb2 — nobody is taken out of the default table: everybody without another table receives it, so it would change nothing. */
function assertMayTakeOut(setup: SelectionSetup, takeOut: readonly string[] | undefined): void {
  if (takeOut?.length && setup.type.defaultLineageId === setup.templateLineageId) {
    throw new EntitlementSelectionError('default_keeps_all', 'Everybody without another table receives the default table, so nobody can be taken out of it.');
  }
}

/**
 * 45febbb2 — A CHOICE OF EMPLOYEES THAT IS SAVED TOGETHER WITH ITS TABLE, judged before the first of them is written: the table's own
 * card changes what the basis is made of. Refused when the table is not one of this leave type any more, or when the leave type's tables
 * or selections are not the ones HR saw. The caller holds the configuration lock; three reads.
 */
export async function assertSelectionStillAsSeenTx(tx: Tx, ctx: SessionContext, p: { leaveTypeId: string; templateLineageId: string; basis: string; today?: string }): Promise<void> {
  if (!UUID.test(p.leaveTypeId) || !UUID.test(p.templateLineageId)) throw new EntitlementSelectionError('invalid', 'Choose a valid entitlement table.');
  const setup = await leaveTypeSelectionsTx(tx, ctx, { leaveType: sql`${leaveType.id} = ${p.leaveTypeId}::uuid`, today: p.today ?? todayInKualaLumpur() });
  if (!setup?.versions.some((v) => v.lineageId === p.templateLineageId.toLowerCase())) {
    throw new EntitlementSelectionError('table_missing', 'That entitlement table no longer exists.');
  }
  if (p.basis !== selectionBasis(setup)) {
    throw new EntitlementSelectionError('stale', 'The entitlement tables of this leave type were changed after you opened this selection, so nothing was saved.', setup.leaveTypeName);
  }
}

/** The first selection of a table: the first version of its rule, whose id is the rule's lineage. */
export async function insertFirstSelectionTx(
  tx: Tx,
  ctx: SessionContext,
  values: { templateLineageId: string; name: string; criteria: OrgCriteria; selectionMode: SelectionMode; validFrom: string },
): Promise<string> {
  const [row] = await tx
    .insert(entitlementEligibilityRule)
    .values({ tenantId: ctx.tenantId, lineageId: sql`gen_random_uuid()`, validTo: null, ...values })
    .returning({ id: entitlementEligibilityRule.id });
  await tx.update(entitlementEligibilityRule).set({ lineageId: row.id }).where(eq(entitlementEligibilityRule.id, row.id));
  return row.id;
}

/** The employees one version of a selection names. */
export async function insertMembersTx(tx: Tx, ctx: SessionContext, ruleId: string, employmentIds: readonly string[]): Promise<void> {
  await tx.execute(sql`insert into entitlement_eligibility_member (tenant_id, rule_id, employment_id)
    select ${ctx.tenantId}::uuid, ${ruleId}::uuid, m.id from unnest(${uuidArrayParam(employmentIds)}) as m(id)`);
}

/** The employees a table names once these changes are made: its own, with them, on that day. Refused when the table, or one they
 *  are copied from, names an employee this administrator may not see. */
export async function pickedEmployeesTx(tx: Tx, setup: SelectionSetup, p: { ops: readonly SelectionOp[]; asOf: string }): Promise<{ id: string; company_id: string }[]> {
  const { ops, asOf } = p;
  const [names] = Array.from(
    await tx.execute<{ outside: boolean }>(sql`select ${namesOutsideScope([setup.templateLineageId, ...copiedTables(ops)])} as outside`),
  );
  if (names?.outside !== false) throw new EntitlementSelectionError('out_of_scope', OUT_OF_SCOPE);
  // "Tick all matching" passes over the employees another table has, worked out once for each employee.
  const elsewhere = ops.some((op) => op.kind === 'addFiltered') ? takenElsewhereCondition(setup, asOf) : undefined;
  return Array.from(
    await tx.execute<{ id: string; company_id: string }>(sql`with emp as materialized (
        select employment.*, ${elsewhere ?? sql`false`} as taken_elsewhere from employment where ${IN_WORKFORCE_SCOPE} and ${activeOn(asOf)})
      select employment.id, employment.company_id from emp as employment
      where ${selectedCondition(setup.templateLineageId, ops, asOf, elsewhere ? sql`employment.taken_elsewhere` : undefined)}`),
  );
}

// ── The panel's reads ──────────────────────────────────────────────────────────────────────────────────────────────

/** Who is put back into the table's group, from untrusted JSON. */
export function cleanPutBack(raw: unknown): PutBack | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (raw === 'all') return 'all';
  if (!Array.isArray(raw) || raw.length > SELECTION_IDS_PER_OP_MAX || raw.some((id) => typeof id !== 'string' || !UUID.test(id))) {
    throw new EntitlementSelectionError('invalid', 'Choose valid employees to put back.');
  }
  return raw.length ? [...new Set(raw as string[])] : undefined;
}

/**
 * 45febbb2 — who is taken out of the table's group, and who comes back, from untrusted JSON. Nobody is in both lists. More than one
 * save takes is refused with its own words: for so many, HR chooses the employees by name.
 */
export function cleanGroupChanges(raw: { putBack?: unknown; takeOut?: unknown }): GroupChanges {
  const putBack = cleanPutBack(raw.putBack);
  const { takeOut } = raw;
  if (takeOut === undefined || takeOut === null) return { putBack };
  if (!Array.isArray(takeOut) || takeOut.some((id) => typeof id !== 'string' || !UUID.test(id))) {
    throw new EntitlementSelectionError('invalid', 'Choose valid employees to take out.');
  }
  const ids = [...new Set((takeOut as string[]).map((id) => id.toLowerCase()))];
  if (ids.length > SELECTION_IDS_PER_OP_MAX) {
    throw new EntitlementSelectionError('too_many_taken_out', `No more than ${SELECTION_IDS_PER_OP_MAX} employees can be taken out of a group at once. Choose the employees by name.`);
  }
  if (Array.isArray(putBack) && putBack.some((id) => ids.includes(id.toLowerCase()))) {
    throw new EntitlementSelectionError('invalid', 'An employee cannot be taken out and put back at once.');
  }
  return { putBack, ...(ids.length ? { takeOut: ids } : {}) };
}

/** The choice in the panel, from untrusted JSON. */
export function cleanSelectionProposal(raw: unknown): SelectionProposal {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  if (o.mode === 'named') return { mode: 'named', ops: cleanSelectionOps(o.ops, { fromTables: true }) };
  if (o.mode === 'criteria') return { mode: 'criteria', criteria: cleanSelectionCriteria(o.criteria), everyone: o.everyone === true, ...cleanGroupChanges(o) };
  throw new EntitlementSelectionError('invalid', 'Choose a group of employees, or employees by name.');
}

/** The panel's reads name employees, so the service asks for an HR administrator itself, as the coverage reads do. */
function assertHrAdministrator(ctx: SessionContext): void {
  if (!isAdmin(ctx)) throw new EntitlementSelectionError('out_of_scope', 'Only an HR administrator can choose the employees of an entitlement table.');
}

/**
 * ONE PAGE OF THE SELECTION PANEL, and on the first page what saving the choice would do (4a310717): the employees in the
 * administrator's companies on the day the save would take effect, narrowed by the panel's filters and search and by the figure
 * HR selected, each with their tick, their table today and their table after. `selection` is the choice as it stands in the
 * panel, sent with every request and stored nowhere. `size`: as many rows as the panel shows already, within bounds. Four statements whatever the tenant's size, one of them over employees.
 *
 * `newTable` instead of a table (1472380d): the same panel for a table that is being created, on the day it will start. An employee
 * another table has is then no reason to refuse; HR chooses the table they follow before it is created.
 *
 * `figuresOnly` (45febbb2): what saving the choice would do and nobody's name, for the drawer while HR has not asked for the preview.
 */
export async function searchEntitlementSelection(
  ctx: SessionContext,
  p: { templateLineageId?: string; newTable?: { leaveTypeId: string; name: string; validFrom: string }; selection: unknown; filter?: unknown; view?: unknown; after?: unknown; size?: unknown; figuresOnly?: unknown; today?: string },
): Promise<EntitlementSelectionPage> {
  assertHrAdministrator(ctx);
  const { newTable, templateLineageId = '' } = p;
  if (newTable) assertNewTable(newTable);
  else if (!UUID.test(templateLineageId)) throw new EntitlementSelectionError('invalid', 'Choose a valid entitlement table.');
  const proposal = cleanSelectionProposal(p.selection);
  const filter = cleanFilter(p.filter);
  const after = cleanCursor(p.after);
  const view = SELECTION_VIEWS.includes(p.view as SelectionView) ? (p.view as SelectionView) : 'matching';
  const size = Number.isInteger(p.size) ? Math.min(Math.max(p.size as number, SELECTION_PAGE), SELECTION_ROWS_MAX) : SELECTION_PAGE;
  const today = p.today ?? todayInKualaLumpur();
  return withTenant(
    ctx,
    async (tx) => {
      const type = newTable && (await leaveTypeSelectionsTx(tx, ctx, { leaveType: sql`${leaveType.id} = ${newTable.leaveTypeId}::uuid`, today }));
      const setup = newTable ? type && newTableSetup(type, newTable) : await selectionSetupTx(tx, ctx, { templateLineageId, today });
      if (!setup) throw new EntitlementSelectionError('table_missing', 'That entitlement table no longer exists.');
      const moment = selectionMoment(setup);
      if (!moment) throw new EntitlementSelectionError('table_stopped', 'That entitlement table is stopped, so its employees can no longer be changed.');
      if (proposal.mode === 'criteria') assertMayTakeOut(setup, proposal.takeOut);
      const { page, outside } = await selectionCheckTx(tx, setup, moment, { proposal, filter, view, after, size, figuresOnly: p.figuresOnly === true });
      if (outside) throw new EntitlementSelectionError('out_of_scope', OUT_OF_SCOPE);
      return page;
    },
    { readOnlySnapshot: true },
  );
}

/** A leave type and a real day: what the reads for a table that is being created rest on, from untrusted input. */
export function assertNewTable(p: { leaveTypeId: unknown; validFrom: unknown }): void {
  if (typeof p.leaveTypeId !== 'string' || !UUID.test(p.leaveTypeId)) throw new EntitlementSelectionError('invalid', 'Choose a valid leave type.');
  if (typeof p.validFrom !== 'string' || !isCalendarDate(p.validFrom)) throw new EntitlementSelectionError('invalid', 'Choose the day the table starts.');
}

/** A table whose selection the panel can copy. Named employees are counted, never listed: `addFromTable` reads them in SQL. */
export type SelectionSource = {
  lineageId: string;
  name: string;
  leaveType: string;
  /** The table that is already open in the panel belongs to this leave type too. */
  sameLeaveType: boolean;
  mode: SelectionMode;
  criteria: OrgCriteria | null;
  /** Named employees within the administrator's companies; null for a group. */
  employees: number | null;
  /** It names an employee the administrator may not see, so it cannot be copied. */
  outsideScope: boolean;
  /** 1472380d — a group HR took employees out of. They were taken out of that table only, so that is not copied. */
  takesOut: boolean;
};
const SOURCE_LIMIT = 500;

/**
 * "COPY FROM ANOTHER TABLE" (4a310717): the running tables of every leave type in use that have a selection, but this one, by
 * leave type and table name. One statement. Of an older table with several selections the first counts, as in its own panel. Copying changes the panel only; the save judges what was copied like any choice.
 */
export async function listEntitlementSelectionSources(ctx: SessionContext, p: { templateLineageId: string; leaveTypeId?: string; today?: string }): Promise<SelectionSource[]> {
  assertHrAdministrator(ctx);
  if (!UUID.test(p.templateLineageId) || (p.leaveTypeId !== undefined && !UUID.test(p.leaveTypeId))) throw new EntitlementSelectionError('invalid', 'Choose a valid entitlement table.');
  return withTenant(
    ctx,
    async (tx) => {
      const rows = Array.from(
        await tx.execute<{ lineage_id: string; name: string; leave_type: string; same_type: boolean; mode: string; criteria: OrgCriteria; members: number; outside: boolean; takes_out: boolean }>(sql`
          select t.lineage_id, t.name, lt.name as leave_type,
              t.leave_type_id = ${p.leaveTypeId ? sql`${p.leaveTypeId}::uuid` : sql`(select o.leave_type_id from entitlement_template o where o.lineage_id = ${p.templateLineageId}::uuid limit 1)`} as same_type,
              r.selection_mode as mode, r.criteria, coalesce(held.members, 0) as members, coalesce(held.outside, false) as outside,
              r.selection_mode <> 'named' and exists (select 1 from entitlement_eligibility_exclusion x where x.rule_id = r.id) as takes_out
            from entitlement_template t
            join leave_type lt on lt.id = t.leave_type_id and lt.archived_at is null
            cross join lateral (select first.* from entitlement_eligibility_rule first
              where first.template_lineage_id = t.lineage_id and first.valid_to is null order by first.created_at, first.id limit 1) r
            left join lateral (select count(employment.id)::int as members, bool_or(employment.id is null) as outside
              from entitlement_eligibility_member m
              join entitlement_eligibility_rule mr on mr.id = m.rule_id and mr.template_lineage_id = t.lineage_id and mr.valid_to is null and mr.selection_mode = 'named'
                and not exists (select 1 from entitlement_eligibility_exclusion mx
                  where mx.rule_id = m.rule_id and mx.employment_id = m.employment_id and mx.valid_from <= ${p.today ?? todayInKualaLumpur()}::date)
              left join employment on employment.id = m.employment_id and ${IN_WORKFORCE_SCOPE}) held on r.selection_mode = 'named'
           where t.valid_to is null and t.lineage_id <> ${p.templateLineageId}::uuid
           order by lt.name, t.name, t.lineage_id
           limit ${SOURCE_LIMIT}`),
      );
      return rows.map((r) => ({
        lineageId: r.lineage_id,
        name: r.name,
        leaveType: r.leave_type,
        sameLeaveType: r.same_type === true,
        mode: r.mode === 'named' ? 'named' : 'criteria',
        criteria: r.mode === 'named' ? null : cleanSelectionCriteria(r.criteria),
        employees: r.mode === 'named' ? Number(r.members) : null,
        outsideScope: r.outside === true,
        takesOut: r.takes_out === true,
      }));
    },
    { readOnlySnapshot: true },
  );
}

/**
 * "VIEW LIST": the employees a table's selection holds today, a keyset page at a time. Two statements: the table's
 * rules in force, then the page (one branch per rule, the resolver's predicate, with the people that rule names or without the
 * ones HR took out of it), within
 * the administrator's directory scope like the panel (`IN_WORKFORCE_SCOPE`).
 */
export async function listEntitlementTableEmployees(
  ctx: SessionContext,
  p: { templateLineageId: string; after?: unknown; today?: string },
): Promise<{ rows: TableEmployee[]; more: boolean }> {
  if (!UUID.test(p.templateLineageId)) throw new EntitlementSelectionError('invalid', 'Choose a valid entitlement table.');
  const after = cleanCursor(p.after);
  const today = p.today ?? todayInKualaLumpur();
  return withTenant(ctx, async (tx) => {
    const rules = await tx
      .select({
        id: entitlementEligibilityRule.id,
        criteria: entitlementEligibilityRule.criteria,
        selectionMode: entitlementEligibilityRule.selectionMode,
        takenOut: takesOut,
      })
      .from(entitlementEligibilityRule)
      .where(
        and(
          eq(entitlementEligibilityRule.templateLineageId, p.templateLineageId),
          sql`${entitlementEligibilityRule.validFrom} <= ${today}::date and (${entitlementEligibilityRule.validTo} is null or ${entitlementEligibilityRule.validTo} > ${today}::date)`,
        ),
      );
    if (rules.length === 0) return { rows: [], more: false };
    const anyRule = sql.join(
      rules.map((r) => sql`(${orgCriteriaPredicate({ criteria: (r.criteria ?? {}) as OrgCriteria, asOf: today })}${heldByRule(r, today)})`),
      sql` or `,
    );
    return listSelectedEmployeesTx(tx, { condition: sql`${IN_WORKFORCE_SCOPE} and (${anyRule})`, after });
  });
}
