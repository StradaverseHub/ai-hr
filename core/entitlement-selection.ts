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
 *
 * WHAT THIS MODULE OWNS
 *   - `saveEntitlementTableSelection`: the one write of a table's selection, versioned exactly as a rule edit is
 *     (`entitlementEditMode`), guarded by the overlap check in the same transaction;
 *   - `checkEntitlementTableOverlap`: every table's selection of a leave type, as at a date, in ONE set-based
 *     statement after one configuration read; the employees inside more than one (the default table excluded), the
 *     per-table counts and the employees in no table;
 *   - the selection panel's server-side search (keyset pages, counts, the ticked state with the panel's pending
 *     changes applied in SQL: "Select all filtered" never sends every employee to the browser);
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
import { and, asc, desc, eq, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { uuidArrayParam } from '../db/sql-arrays';
import { entitlementEligibilityMember, entitlementEligibilityRule, entitlementTemplate, leaveType } from '../db/schema';
import { entitlementEditMode } from '../lib/entitlement-edit-mode';
import { todayInKualaLumpur } from '../lib/hr-date';
import { lockLeaveDependencyConfigurationTx } from './leave-dependency-lock';
import { orgCriteriaPredicate, type OrgCriteria } from './org-criteria';
import { assertDaysNotFromCreditsOnlyTx } from './replacement-leave-link';
// cc6006e7: the panel's vocabulary, input checks, search and counts are shared with the replacement credit requests' "who
// may ask" (core/employee-selection.ts). This module keeps what is an entitlement table's own; its exports are unchanged.
import {
  EmployeeSelectionError as EntitlementSelectionError,
  IN_WORKFORCE_SCOPE,
  SELECTION_UUID as UUID,
  activeOn,
  cleanSelectionCriteria,
  cleanSelectionCursor as cleanCursor,
  cleanSelectionFilter as cleanFilter,
  cleanSelectionOps,
  listSelectedEmployeesTx,
  searchEmployeeSelectionTx,
  selectionTickedCondition,
  type SelectionInput,
  type SelectionMode,
  type SelectionOp,
  type SelectionSearchResult,
  type TableEmployee,
} from './employee-selection';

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

// ── The table's own condition (over the UNALIASED table `employment`, as every one of the engine's is) ───────────────

/** The table's SAVED named employees: members of its open named rule version(s). */
function savedMembersCondition(templateLineageId: string): SQL {
  return sql`exists (
    select 1 from entitlement_eligibility_member sm
      join entitlement_eligibility_rule sr on sr.id = sm.rule_id
     where sr.template_lineage_id = ${templateLineageId}::uuid and sr.valid_to is null and sr.selection_mode = 'named'
       and sm.employment_id = employment.id)`;
}

/** Ticked, after the panel's pending changes: the saved members, then each op in order. Pure SQL, no id list. */
export function selectedCondition(templateLineageId: string, ops: readonly SelectionOp[], asOf: string): SQL {
  return selectionTickedCondition(savedMembersCondition(templateLineageId), ops, asOf);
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
};

/**
 * EVERY TABLE'S SELECTION OF THESE LEAVE TYPES, AS AT `asOf`, IN TWO STATEMENTS.
 *
 * 1. The configuration: every rule in force on `asOf` whose table has a version in force on `asOf`, with the table's
 *    name, its leave type and that type's default table.
 * 2. One set-based statement: a UNION ALL with one branch per rule (`orgCriteriaPredicate`, the resolver's own
 *    predicate; a named rule adds membership of ITS version), grouped by (employment, leave type) having more than one
 *    table. The default table is left out: it is a fallback, not a selection, and never a conflict. Counts per table
 *    and the employees in no table come from the same statement.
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
  p: { leaveTypeIds: readonly string[]; asOf: string; limit?: number },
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
  };
  if (typeIds.length === 0) return report;

  const rules = await tx
    .select({
      id: entitlementEligibilityRule.id,
      lineageId: entitlementEligibilityRule.lineageId,
      templateLineageId: entitlementEligibilityRule.templateLineageId,
      criteria: entitlementEligibilityRule.criteria,
      selectionMode: entitlementEligibilityRule.selectionMode,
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

  const tableNames = new Map<string, string>();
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
    const named =
      r.selectionMode === 'named'
        ? sql` and exists (select 1 from entitlement_eligibility_member bm where bm.rule_id = ${r.id}::uuid and bm.employment_id = employment.id)`
        : sql``;
    branches.push(
      sql`select employment.id, ${r.templateLineageId}::uuid, ${r.leaveTypeId}::uuid from emp as employment where ${predicate}${named}`,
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
          from sel group by employment_id, leave_type_id having count(distinct lineage_id) > 1)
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

/** The guard the writes share: refuse when the report names any conflict (optionally only those touching one table). */
export async function assertNoEntitlementTableOverlapTx(
  tx: Tx,
  p: { leaveTypeId: string; asOf: string; templateLineageId?: string },
): Promise<void> {
  const report = await checkEntitlementTableOverlapTx(tx, { leaveTypeIds: [p.leaveTypeId], asOf: p.asOf });
  if (report.conflictCount === 0) return;
  if (p.templateLineageId && !report.conflictTables.has(p.templateLineageId)) return;
  const conflicts = p.templateLineageId
    ? report.conflicts.filter((c) => c.tables.some((t) => t.lineageId === p.templateLineageId))
    : report.conflicts;
  throw new OverlappingEntitlementSelectionError(conflicts.length ? conflicts : report.conflicts, report.conflictCount);
}

// ── The write ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type SavedSelection = {
  ruleLineageId: string;
  leaveTypeId: string;
  mode: SelectionMode;
  /** Named employees saved (named mode), or null. */
  memberCount: number | null;
  validFrom: string;
  editMode: 'created' | 'in-place' | 'supersede';
  /** Legacy extra rules this save stopped (a table keeps one selection). */
  retiredRules: number;
};

/**
 * SAVE ONE TABLE'S SELECTION, the one write behind "Save Selection".
 *
 * Versioned as every rule edit is (`entitlementEditMode`): a selection whose rule has not started yet, or started
 * today, is replaced in place (its member rows replaced with it); one that has been in force is closed today and a new
 * version starts today with its own member rows, so every closed year keeps resolving against the people it named. A
 * table with no rule gets one starting today (or on the table's first day, if that is later). The rule is named after
 * the table. A legacy table with several rules keeps this one; the others stop today (or are removed if they never
 * started), which the panel says before Save.
 *
 * Refused, with nothing written, when: the table does not exist; a named selection is empty; a named table holds
 * employees outside this administrator's companies; or the result puts anybody inside another table of the same leave
 * type (`OverlappingEntitlementSelectionError`, checked in the same transaction after the write).
 */
export async function saveEntitlementTableSelection(
  ctx: SessionContext,
  p: { templateLineageId: string; selection: SelectionInput; today?: string },
): Promise<SavedSelection> {
  if (!UUID.test(p.templateLineageId)) throw new EntitlementSelectionError('invalid', 'Choose a valid entitlement table.');
  const today = p.today ?? todayInKualaLumpur();
  return withTenant(ctx, async (tx) => {
    await lockLeaveDependencyConfigurationTx(tx, ctx.tenantId);

    const versions = await tx
      .select({
        leaveTypeId: entitlementTemplate.leaveTypeId,
        name: entitlementTemplate.name,
        validFrom: entitlementTemplate.validFrom,
        validTo: entitlementTemplate.validTo,
      })
      .from(entitlementTemplate)
      .where(eq(entitlementTemplate.lineageId, p.templateLineageId))
      .orderBy(desc(entitlementTemplate.validFrom));
    if (versions.length === 0) throw new EntitlementSelectionError('table_missing', 'That entitlement table no longer exists.');
    // b3a88b4c — nobody is put on a table of a type whose days come from Replacement Credit only.
    await assertDaysNotFromCreditsOnlyTx(tx, ctx, [versions[0].leaveTypeId]);
    const current =
      versions.find((v) => v.validFrom <= today && (v.validTo == null || v.validTo > today)) ??
      versions.find((v) => v.validFrom > today) ??
      versions[0];
    const firstDay = versions[versions.length - 1].validFrom;

    const open = await tx
      .select()
      .from(entitlementEligibilityRule)
      .where(and(eq(entitlementEligibilityRule.templateLineageId, p.templateLineageId), isNull(entitlementEligibilityRule.validTo)))
      .orderBy(asc(entitlementEligibilityRule.createdAt), asc(entitlementEligibilityRule.id));
    const primary = open[0] ?? null;
    const extras = open.slice(1);

    const effective = primary
      ? primary.validFrom > today
        ? primary.validFrom
        : today
      : firstDay > today
        ? firstDay
        : today;
    const editMode: SavedSelection['editMode'] = primary
      ? entitlementEditMode({ openValidFrom: primary.validFrom, newValidFrom: effective, today }) === 'in-place'
        ? 'in-place'
        : 'supersede'
      : 'created';

    // The new selection. Named: computed in SQL from the saved members and the panel's changes, within scope.
    let criteria: OrgCriteria;
    let memberIds: string[] | null = null;
    if (p.selection.mode === 'criteria') {
      criteria = cleanSelectionCriteria(p.selection.criteria);
    } else {
      const ops = cleanSelectionOps(p.selection.ops);
      const [outside] = Array.from(
        await tx.execute<{ n: number }>(sql`select count(*)::int as n
          from entitlement_eligibility_member om join entitlement_eligibility_rule orr on orr.id = om.rule_id
         where orr.template_lineage_id = ${p.templateLineageId}::uuid and orr.valid_to is null and orr.selection_mode = 'named'
           and not exists (select 1 from employment where employment.id = om.employment_id and ${IN_WORKFORCE_SCOPE})`),
      );
      if (Number(outside?.n ?? 0) > 0) {
        throw new EntitlementSelectionError(
          'out_of_scope',
          'This table lists employees in companies you do not manage, so only an administrator of those companies can change it.',
        );
      }
      const picked = Array.from(
        await tx.execute<{ id: string; company_id: string }>(sql`select employment.id, employment.company_id from employment
          where ${IN_WORKFORCE_SCOPE} and ${activeOn(today)} and ${selectedCondition(p.templateLineageId, ops, today)}`),
      );
      if (picked.length === 0) {
        throw new EntitlementSelectionError('empty_named', 'Tick at least one employee, or choose "Everyone matching these filters".');
      }
      memberIds = picked.map((r) => r.id);
      criteria = { companyIds: [...new Set(picked.map((r) => r.company_id))].sort() };
    }

    const values = {
      name: current.name,
      criteria,
      selectionMode: p.selection.mode,
    } as const;
    let ruleId: string;
    let ruleLineageId: string;
    if (editMode === 'in-place') {
      await tx.update(entitlementEligibilityRule).set(values).where(eq(entitlementEligibilityRule.id, primary!.id));
      await tx.delete(entitlementEligibilityMember).where(eq(entitlementEligibilityMember.ruleId, primary!.id));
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
    } else {
      const [row] = await tx
        .insert(entitlementEligibilityRule)
        .values({
          tenantId: ctx.tenantId,
          lineageId: sql`gen_random_uuid()`,
          templateLineageId: p.templateLineageId,
          validFrom: effective,
          validTo: null,
          ...values,
        })
        .returning({ id: entitlementEligibilityRule.id });
      await tx.update(entitlementEligibilityRule).set({ lineageId: row.id }).where(eq(entitlementEligibilityRule.id, row.id));
      ruleId = row.id;
      ruleLineageId = row.id;
    }
    if (memberIds) {
      await tx.execute(sql`insert into entitlement_eligibility_member (tenant_id, rule_id, employment_id)
        select ${ctx.tenantId}::uuid, ${ruleId}::uuid, m.id from unnest(${uuidArrayParam(memberIds)}) as m(id)`);
    }

    // A table keeps ONE selection. Legacy extra rules stop on the same day, or go if they never started.
    for (const extra of extras) {
      if (extra.validFrom < effective) {
        await tx.update(entitlementEligibilityRule).set({ validTo: effective }).where(eq(entitlementEligibilityRule.id, extra.id));
      } else {
        await tx.delete(entitlementEligibilityRule).where(eq(entitlementEligibilityRule.id, extra.id));
      }
    }

    // THE GUARD, after the write and inside the same transaction: the check reads exactly what would be committed.
    await assertNoEntitlementTableOverlapTx(tx, {
      leaveTypeId: current.leaveTypeId,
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
      },
      actor: actorOf(ctx),
    });

    return {
      ruleLineageId,
      leaveTypeId: current.leaveTypeId,
      mode: p.selection.mode,
      memberCount: memberIds?.length ?? null,
      validFrom: effective,
      editMode,
      retiredRules: extras.length,
    };
  });
}

// ── The panel's reads ──────────────────────────────────────────────────────────────────────────────────────────────

/**
 * ONE PAGE OF THE SELECTION PANEL: employees in the administrator's companies, active today, matching the panel's
 * filters, each with its tick (the saved members with the pending changes applied, in SQL), plus the matching and
 * ticked counts. Two statements whatever the tenant's size: the page (keyset on name, id) and the two counts.
 */
export async function searchEntitlementSelection(
  ctx: SessionContext,
  p: { templateLineageId: string; filter?: unknown; ops?: unknown; after?: unknown; today?: string },
): Promise<SelectionSearchResult> {
  if (!UUID.test(p.templateLineageId)) throw new EntitlementSelectionError('invalid', 'Choose a valid entitlement table.');
  const filter = cleanFilter(p.filter);
  const ops = cleanSelectionOps(p.ops);
  const after = cleanCursor(p.after);
  const today = p.today ?? todayInKualaLumpur();
  return withTenant(ctx, (tx) =>
    searchEmployeeSelectionTx(tx, {
      population: IN_WORKFORCE_SCOPE,
      saved: savedMembersCondition(p.templateLineageId),
      filter,
      ops,
      after,
      asOf: today,
    }),
  );
}

/**
 * "VIEW LIST": the employees a table's selection holds today, a keyset page at a time. Two statements: the table's
 * rules in force, then the page (one branch per rule, the resolver's predicate; a named rule its own members), within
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
      rules.map((r) => {
        const predicate = orgCriteriaPredicate({ criteria: (r.criteria ?? {}) as OrgCriteria, asOf: today });
        return r.selectionMode === 'named'
          ? sql`(${predicate} and exists (select 1 from entitlement_eligibility_member lm where lm.rule_id = ${r.id}::uuid and lm.employment_id = employment.id))`
          : sql`(${predicate})`;
      }),
      sql` or `,
    );
    return listSelectedEmployeesTx(tx, { condition: sql`${IN_WORKFORCE_SCOPE} and (${anyRule})`, after });
  });
}
