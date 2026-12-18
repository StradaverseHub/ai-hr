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
 *   - the table's "View list";
 *   - the leave-type code check the set-up flow's Next uses;
 *   - the set-up flow's Review (phase B): every table of the new leave type with its tiers and employee count, the
 *     employees in more than one table, the employees in no table, and whether Complete may finish.
 *
 * COMPANY SCOPE. The panel lists, and a named selection can hold, only employees of companies the administrator may
 * view on the directory (`app.access_workforce_companies('workforce.view')`, 7210's set reader, once per statement).
 * The rule row's own write policy (0409) then requires admin rights over every company the selection names.
 */
import { and, asc, desc, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { uuidArrayParam } from '../db/sql-arrays';
import { entitlementEligibilityMember, entitlementEligibilityRule, entitlementTemplate, leaveType } from '../db/schema';
import { entitlementEditMode } from '../lib/entitlement-edit-mode';
import { todayInKualaLumpur } from '../lib/hr-date';
import { lockLeaveDependencyConfigurationTx } from './leave-dependency-lock';
import type { ServiceBand } from './leave-compute';
import { orgCriteriaFromFields, orgCriteriaPredicate, type OrgCriteria } from './org-criteria';

// ── Vocabulary ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type SelectionMode = 'criteria' | 'named';

/** What the panel filters by: the criteria vocabulary itself (the same axes a criteria table stores, so "Select all
 *  filtered" and "Everyone matching these filters" can never mean two things) plus a name / employee ID search. */
export type SelectionFilter = { search?: string; criteria?: OrgCriteria };

/**
 * One pending change in the panel, applied IN ORDER over the table's saved named employees. The panel never holds the
 * selected set; it holds these, and the server turns them into SQL for the ticks, the count and the save.
 */
export type SelectionOp =
  | { kind: 'add' | 'remove'; employmentIds: string[] }
  | { kind: 'addFiltered' | 'removeFiltered'; filter: SelectionFilter }
  | { kind: 'clear' };

export type SelectionInput = { mode: 'criteria'; criteria: OrgCriteria } | { mode: 'named'; ops: SelectionOp[] };

export const SELECTION_PAGE = 50;
export const SELECTION_OPS_MAX = 40;
export const SELECTION_IDS_PER_OP_MAX = 500;
/** The panel's "N matching" stops counting here and reads "10,000+". */
export const SELECTION_MATCH_CAP = 10_000;
/** How many overlapping employees one report names; the count is always exact. */
export const OVERLAP_LIST_LIMIT = 50;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class EntitlementSelectionError extends Error {
  constructor(
    readonly code: 'invalid' | 'table_missing' | 'empty_named' | 'out_of_scope' | 'code_taken',
    message: string,
  ) {
    super(message);
    this.name = 'EntitlementSelectionError';
  }
}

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

// ── Input hygiene ──────────────────────────────────────────────────────────────────────────────────────────────────

/** A criteria object from untrusted JSON, read through the vocabulary's own reader so only known axes survive. */
export function cleanSelectionCriteria(raw: unknown): OrgCriteria {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const all = (name: string): string[] => {
    const v = o[name];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 500) : [];
  };
  const one = (name: string): string | null => {
    const v = o[name];
    return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
  };
  return orgCriteriaFromFields(all, one);
}

function cleanFilter(raw: unknown): SelectionFilter {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const search = typeof o.search === 'string' ? o.search.trim().slice(0, 100) : '';
  return { search, criteria: cleanSelectionCriteria(o.criteria) };
}

function cleanIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new EntitlementSelectionError('invalid', 'Choose valid employees.');
  if (raw.length > SELECTION_IDS_PER_OP_MAX) throw new EntitlementSelectionError('invalid', 'Too many employees in one change.');
  const ids = raw.filter((x): x is string => typeof x === 'string' && UUID.test(x));
  if (ids.length !== raw.length) throw new EntitlementSelectionError('invalid', 'Choose valid employees.');
  return [...new Set(ids)];
}

/** The panel's pending changes from untrusted JSON. Bounded so one request cannot build an unbounded statement. */
export function cleanSelectionOps(raw: unknown): SelectionOp[] {
  if (!Array.isArray(raw)) return [];
  if (raw.length > SELECTION_OPS_MAX) {
    throw new EntitlementSelectionError('invalid', 'Too many changes at once. Save the selection, then continue.');
  }
  return raw.map((op): SelectionOp => {
    const o = op && typeof op === 'object' ? (op as Record<string, unknown>) : {};
    switch (o.kind) {
      case 'add':
      case 'remove':
        return { kind: o.kind, employmentIds: cleanIds(o.employmentIds) };
      case 'addFiltered':
      case 'removeFiltered':
        return { kind: o.kind, filter: cleanFilter(o.filter) };
      case 'clear':
        return { kind: 'clear' };
      default:
        throw new EntitlementSelectionError('invalid', 'That change to the selection is not recognised.');
    }
  });
}

// ── SQL building blocks (every one over the UNALIASED table `employment`, as `orgCriteriaPredicate` is) ───────────────

/** The companies whose staff this session may view on the directory, once per statement (7210's set reader). */
const IN_WORKFORCE_SCOPE = sql`employment.company_id = any((select app.access_workforce_companies('workforce.view'))::uuid[])`;

/** Active on `asOf`, by the criteria resolver's own answer to an empty criteria object. */
const activeOn = (asOf: string): SQL => orgCriteriaPredicate({ criteria: {}, asOf });

function searchCondition(search: string | undefined): SQL {
  const q = (search ?? '').trim();
  if (!q) return sql`true`;
  const pattern = '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
  return sql`(employment.employee_code ilike ${pattern} or exists (
    select 1 from person sp where sp.id = employment.person_id and sp.full_name ilike ${pattern}))`;
}

function filterCondition(filter: SelectionFilter, asOf: string): SQL {
  return sql`(${orgCriteriaPredicate({ criteria: filter.criteria ?? {}, asOf })} and ${searchCondition(filter.search)})`;
}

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
  let expr: SQL = savedMembersCondition(templateLineageId);
  for (const op of ops) {
    if (op.kind === 'clear') {
      expr = sql`false`;
      continue;
    }
    const hit =
      'employmentIds' in op
        ? op.employmentIds.length
          ? sql`employment.id = any(${uuidArrayParam(op.employmentIds)})`
          : sql`false`
        : filterCondition(op.filter, asOf);
    expr = op.kind === 'add' || op.kind === 'addFiltered' ? sql`((${expr}) or ${hit})` : sql`((${expr}) and not ${hit})`;
  }
  return expr;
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

export type SelectionCursor = { name: string; id: string };
export type SelectionCandidate = {
  employmentId: string;
  name: string;
  employeeCode: string | null;
  company: string;
  selected: boolean;
};
export type SelectionSearchResult = {
  rows: SelectionCandidate[];
  more: boolean;
  /** Employees matching the panel's filters, counted up to `SELECTION_MATCH_CAP`. */
  matching: number;
  matchingCapped: boolean;
  /** Ticked after the pending changes, exact. */
  selected: number;
};

function cleanCursor(raw: unknown): SelectionCursor | null {
  if (raw == null) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.name !== 'string' || o.name.length > 500 || typeof o.id !== 'string' || !UUID.test(o.id)) {
    throw new EntitlementSelectionError('invalid', 'Choose valid search criteria.');
  }
  return { name: o.name, id: o.id };
}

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
  const selected = selectedCondition(p.templateLineageId, ops, today);
  return withTenant(ctx, async (tx) => {
    const rows = Array.from(
      await tx.execute<{ id: string; name: string; code: string | null; company: string; selected: boolean }>(sql`
        select employment.id, rp.full_name as name, employment.employee_code as code, rc.legal_name as company,
               (${selected}) as selected
          from employment join person rp on rp.id = employment.person_id join company rc on rc.id = employment.company_id
         where ${IN_WORKFORCE_SCOPE} and ${activeOn(today)} and ${filterCondition(filter, today)}
           ${after ? sql`and (rp.full_name, employment.id) > (${after.name}::text, ${after.id}::uuid)` : sql``}
         order by rp.full_name, employment.id
         limit ${SELECTION_PAGE + 1}`),
    );
    const [counts] = Array.from(
      await tx.execute<{ matching: number; selected: number }>(sql`select
        (select count(*)::int from (select 1 from employment
           where ${IN_WORKFORCE_SCOPE} and ${activeOn(today)} and ${filterCondition(filter, today)}
           limit ${SELECTION_MATCH_CAP + 1}) mc) as matching,
        (select count(*)::int from employment where ${IN_WORKFORCE_SCOPE} and ${activeOn(today)} and ${selected}) as selected`),
    );
    const matching = Number(counts?.matching ?? 0);
    return {
      rows: rows.slice(0, SELECTION_PAGE).map((r) => ({
        employmentId: r.id,
        name: r.name,
        employeeCode: r.code,
        company: r.company,
        selected: r.selected === true,
      })),
      more: rows.length > SELECTION_PAGE,
      matching: Math.min(matching, SELECTION_MATCH_CAP),
      matchingCapped: matching > SELECTION_MATCH_CAP,
      selected: Number(counts?.selected ?? 0),
    };
  });
}

export type TableEmployee = { employmentId: string; name: string; employeeCode: string | null; company: string };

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
    const rows = Array.from(
      await tx.execute<{ id: string; name: string; code: string | null; company: string }>(sql`
        select employment.id, lp.full_name as name, employment.employee_code as code, lc.legal_name as company
          from employment join person lp on lp.id = employment.person_id join company lc on lc.id = employment.company_id
         where ${IN_WORKFORCE_SCOPE} and (${anyRule})
           ${after ? sql`and (lp.full_name, employment.id) > (${after.name}::text, ${after.id}::uuid)` : sql``}
         order by lp.full_name, employment.id
         limit ${SELECTION_PAGE + 1}`),
    );
    return {
      rows: rows.slice(0, SELECTION_PAGE).map((r) => ({ employmentId: r.id, name: r.name, employeeCode: r.code, company: r.company })),
      more: rows.length > SELECTION_PAGE,
    };
  });
}

/**
 * "VIEW LIST" FOR THE EMPLOYEES IN NO TABLE of one leave type (the Review step's warning, phase B): the active
 * employees no selecting table of the type holds today, a keyset page at a time. The same population as
 * `checkEntitlementTableOverlapTx`'s `uncoveredByType`: the default table is a fallback, not a selection, so it never
 * covers anybody here, and both read the administrator's directory scope. Two statements: the type's selecting rules
 * in force, then the page.
 */
export async function listLeaveTypeUncoveredEmployees(
  ctx: SessionContext,
  p: { leaveTypeId: string; after?: unknown; today?: string },
): Promise<{ rows: TableEmployee[]; more: boolean }> {
  if (!UUID.test(p.leaveTypeId)) throw new EntitlementSelectionError('invalid', 'Choose a valid leave type.');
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
      .innerJoin(
        entitlementTemplate,
        and(
          eq(entitlementTemplate.lineageId, entitlementEligibilityRule.templateLineageId),
          sql`${entitlementTemplate.validFrom} <= ${today}::date and (${entitlementTemplate.validTo} is null or ${entitlementTemplate.validTo} > ${today}::date)`,
        ),
      )
      .innerJoin(leaveType, eq(leaveType.id, entitlementTemplate.leaveTypeId))
      .where(
        and(
          eq(entitlementTemplate.leaveTypeId, p.leaveTypeId),
          sql`${entitlementEligibilityRule.templateLineageId} is distinct from ${leaveType.defaultEntitlementTemplateLineageId}`,
          sql`${entitlementEligibilityRule.validFrom} <= ${today}::date and (${entitlementEligibilityRule.validTo} is null or ${entitlementEligibilityRule.validTo} > ${today}::date)`,
        ),
      );
    const covered = rules.length
      ? sql.join(
          rules.map((r) => {
            const predicate = orgCriteriaPredicate({ criteria: (r.criteria ?? {}) as OrgCriteria, asOf: today });
            return r.selectionMode === 'named'
              ? sql`(${predicate} and exists (select 1 from entitlement_eligibility_member um where um.rule_id = ${r.id}::uuid and um.employment_id = employment.id))`
              : sql`(${predicate})`;
          }),
          sql` or `,
        )
      : sql`false`;
    const rows = Array.from(
      await tx.execute<{ id: string; name: string; code: string | null; company: string }>(sql`
        select employment.id, up.full_name as name, employment.employee_code as code, uc.legal_name as company
          from employment join person up on up.id = employment.person_id join company uc on uc.id = employment.company_id
         where ${IN_WORKFORCE_SCOPE} and ${activeOn(today)} and not (${covered})
           ${after ? sql`and (up.full_name, employment.id) > (${after.name}::text, ${after.id}::uuid)` : sql``}
         order by up.full_name, employment.id
         limit ${SELECTION_PAGE + 1}`),
    );
    return {
      rows: rows.slice(0, SELECTION_PAGE).map((r) => ({ employmentId: r.id, name: r.name, employeeCode: r.code, company: r.company })),
      more: rows.length > SELECTION_PAGE,
    };
  });
}

// ── The set-up flow's code check (phase B wires it to Next) ───────────────────────────────────────────────────────

/**
 * Is this leave-type code already used? The SAME rule as the unique index `leave_type_tenant_country_code_uq`
 * (tenant, country, lower(code)) where not archived, asked first so Next can say WHICH type has it instead of failing
 * on the insert. The index stays the authority; this only makes the message friendly.
 */
export async function findLeaveTypeWithCode(
  ctx: SessionContext,
  p: { code: string; country?: string; excludeLeaveTypeId?: string },
): Promise<{ id: string; code: string; name: string } | null> {
  const code = (p.code ?? '').trim();
  if (!code) return null;
  if (p.excludeLeaveTypeId && !UUID.test(p.excludeLeaveTypeId)) {
    throw new EntitlementSelectionError('invalid', 'Choose a valid leave type.');
  }
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({ id: leaveType.id, code: leaveType.code, name: leaveType.name })
      .from(leaveType)
      .where(
        and(
          eq(leaveType.country, p.country ?? 'MY'),
          sql`lower(${leaveType.code}) = lower(${code})`,
          isNull(leaveType.archivedAt),
          p.excludeLeaveTypeId ? ne(leaveType.id, p.excludeLeaveTypeId) : undefined,
        ),
      )
      .limit(1);
    return row ?? null;
  });
}

// ── The new-type set-up's Review (phase B) ────────────────────────────────────────────────────────────────────────

/** Why one table holds Complete back. A table without a name cannot be saved today (the name CHECK); it is still
 *  named here so the rule the reporter approved is stated in one place. */
export type SetupTableProblem = 'no_name' | 'tier_without_days' | 'no_employees';

export type SetupReviewTable = {
  lineageId: string;
  name: string;
  serviceBands: ServiceBand[];
  validFrom: string;
  /** False for a table whose first version starts later: it is listed, and checked from that day. */
  inForce: boolean;
  /** "Use for anyone not in another table". */
  isDefault: boolean;
  /** Employees its selection holds today; for the default table, the employees in no other table. */
  employees: number;
  mode: SelectionMode | null;
  /** The saved selection's criteria, so the panel opens on them; null when the table has none. */
  criteria: Record<string, unknown> | null;
  /** Rules in force on the table (more than one is a legacy shape the next save collapses). */
  ruleCount: number;
  inConflict: boolean;
  problems: SetupTableProblem[];
};

export type LeaveTypeSetupReview = {
  leaveType: { id: string; name: string; code: string };
  asOf: string;
  tables: SetupReviewTable[];
  conflicts: OverlapConflict[];
  conflictCount: number;
  /** Active employees in no table (the default table, if any, takes them). A warning; it never blocks Complete. */
  uncovered: number;
  /** Complete finishes only when this is true: no table problem and nobody in two tables. */
  ready: boolean;
};

/** What the set-up's Basic Leave Info step shows and every step's header names: the first tab's own columns. */
export type LeaveTypeSetupBasics = {
  id: string;
  code: string;
  country: string;
  name: string;
  role: string | null;
  description: string | null;
  paid: boolean;
  icon: string | null;
  color: string | null;
  yearCycleOverride: string | null;
  eventDaysPerEvent: string | null;
  eventMaxEvents: number | null;
  eventMaxTotalDays: string | null;
  employeeCanApply: boolean;
  sendToPayroll: boolean;
  /** "Use for anyone not in another table" (`leave_type.default_entitlement_template_lineage_id`). */
  defaultTableLineageId: string | null;
  archived: boolean;
};

/** One leave type's set-up basics, one statement; null when it is not this tenant's. */
export async function getLeaveTypeSetupBasics(ctx: SessionContext, p: { leaveTypeId: string }): Promise<LeaveTypeSetupBasics | null> {
  if (!UUID.test(p.leaveTypeId)) return null;
  return withTenant(ctx, async (tx) => {
    const [row] = await tx
      .select({
        id: leaveType.id,
        code: leaveType.code,
        country: leaveType.country,
        name: leaveType.name,
        role: leaveType.role,
        description: leaveType.description,
        paid: leaveType.paid,
        icon: leaveType.icon,
        color: leaveType.color,
        yearCycleOverride: leaveType.yearCycleOverride,
        eventDaysPerEvent: leaveType.eventDaysPerEvent,
        eventMaxEvents: leaveType.eventMaxEvents,
        eventMaxTotalDays: leaveType.eventMaxTotalDays,
        employeeCanApply: leaveType.employeeCanApply,
        sendToPayroll: leaveType.sendToPayroll,
        defaultTableLineageId: leaveType.defaultEntitlementTemplateLineageId,
        archivedAt: leaveType.archivedAt,
      })
      .from(leaveType)
      .where(eq(leaveType.id, p.leaveTypeId))
      .limit(1);
    if (!row) return null;
    const { archivedAt, ...rest } = row;
    // `employee_can_apply` null is the never-chosen state, which the first tab shows ticked (`!== false`).
    return { ...rest, role: rest.role ?? null, employeeCanApply: rest.employeeCanApply !== false, archived: archivedAt != null };
  });
}

/** A table's own problems, from what the Review already holds. Pure. */
export function setupTableProblems(t: {
  name: string;
  serviceBands: readonly Partial<ServiceBand>[] | null | undefined;
  isDefault: boolean;
  inForce: boolean;
  employees: number;
}): SetupTableProblem[] {
  const problems: SetupTableProblem[] = [];
  if (!t.name.trim()) problems.push('no_name');
  const bands = t.serviceBands ?? [];
  if (bands.length === 0 || bands.some((b) => b.days == null || !Number.isFinite(Number(b.days)))) problems.push('tier_without_days');
  if (t.inForce && !t.isDefault && t.employees === 0) problems.push('no_employees');
  return problems;
}

/**
 * THE REVIEW STEP, READ ONCE: the leave type, its open tables (one row per lineage, the version in force today or the
 * first one to come), and the overlap report of `checkEntitlementTableOverlapTx` for this leave type only. Three
 * statements, whatever the number of employees. Null when the leave type is not this tenant's.
 */
export async function reviewLeaveTypeSetupTx(
  tx: Tx,
  p: { leaveTypeId: string; asOf: string },
): Promise<LeaveTypeSetupReview | null> {
  if (!UUID.test(p.leaveTypeId)) return null;
  const [type] = await tx
    .select({
      id: leaveType.id,
      name: leaveType.name,
      code: leaveType.code,
      defaultLineageId: leaveType.defaultEntitlementTemplateLineageId,
    })
    .from(leaveType)
    .where(eq(leaveType.id, p.leaveTypeId))
    .limit(1);
  if (!type) return null;
  const versions = await tx
    .select({
      lineageId: entitlementTemplate.lineageId,
      name: entitlementTemplate.name,
      serviceBands: entitlementTemplate.serviceBands,
      validFrom: entitlementTemplate.validFrom,
    })
    .from(entitlementTemplate)
    .where(
      and(
        eq(entitlementTemplate.leaveTypeId, p.leaveTypeId),
        sql`(${entitlementTemplate.validTo} is null or ${entitlementTemplate.validTo} > ${p.asOf}::date)`,
      ),
    )
    .orderBy(asc(entitlementTemplate.validFrom), asc(entitlementTemplate.id));
  // One row per lineage: the version in force on `asOf`, else the earliest one still to come.
  const byLineage = new Map<string, (typeof versions)[number]>();
  for (const v of versions) {
    const known = byLineage.get(v.lineageId);
    if (!known || (v.validFrom <= p.asOf && v.validFrom >= known.validFrom)) byLineage.set(v.lineageId, v);
  }
  const report = await checkEntitlementTableOverlapTx(tx, { leaveTypeIds: [p.leaveTypeId], asOf: p.asOf });
  const uncovered = report.uncoveredByType.get(p.leaveTypeId) ?? 0;
  const tables = [...byLineage.values()]
    .map((v): SetupReviewTable => {
      const inForce = v.validFrom <= p.asOf;
      const isDefault = v.lineageId === type.defaultLineageId;
      const employees = !inForce ? 0 : isDefault ? uncovered : (report.membersByTable.get(v.lineageId) ?? 0);
      const serviceBands = (v.serviceBands ?? []) as ServiceBand[];
      return {
        lineageId: v.lineageId,
        name: v.name,
        serviceBands,
        validFrom: v.validFrom,
        inForce,
        isDefault,
        employees,
        mode: report.selectionByTable.get(v.lineageId)?.mode ?? null,
        criteria: (report.selectionByTable.get(v.lineageId)?.criteria as Record<string, unknown> | undefined) ?? null,
        ruleCount: report.selectionByTable.get(v.lineageId)?.ruleCount ?? 0,
        inConflict: report.conflictTables.has(v.lineageId),
        problems: setupTableProblems({ name: v.name, serviceBands, isDefault, inForce, employees }),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.lineageId.localeCompare(b.lineageId));
  return {
    leaveType: { id: type.id, name: type.name, code: type.code },
    asOf: p.asOf,
    tables,
    conflicts: report.conflicts,
    conflictCount: report.conflictCount,
    uncovered,
    ready: report.conflictCount === 0 && tables.every((t) => t.problems.length === 0),
  };
}

/** The Review from a `SessionContext`, in one read-only transaction. */
export function reviewLeaveTypeSetup(
  ctx: SessionContext,
  p: { leaveTypeId: string; asOf?: string },
): Promise<LeaveTypeSetupReview | null> {
  return withTenant(ctx, (tx) => reviewLeaveTypeSetupTx(tx, { leaveTypeId: p.leaveTypeId, asOf: p.asOf ?? todayInKualaLumpur() }));
}

/** Complete, refused: the Review is not ready. Carries the Review so the screen can say which table and why. */
export class LeaveTypeSetupIncompleteError extends Error {
  constructor(readonly review: LeaveTypeSetupReview) {
    const held = review.tables.filter((t) => t.problems.length > 0).map((t) => `${t.name || '(no name)'}: ${t.problems.join(', ')}`);
    super(`The set-up of ${review.leaveType.name} cannot be completed yet: ${held.join('; ')}.`);
    this.name = 'LeaveTypeSetupIncompleteError';
  }
}

/**
 * COMPLETE, DECIDED ON THE SERVER. The leave type and its tables are already saved by the steps before; Complete
 * writes nothing. It re-reads the Review and refuses — `OverlappingEntitlementSelectionError` when anybody is in two
 * tables, `LeaveTypeSetupIncompleteError` for a table problem — so a post that skips the greyed-out button finishes
 * nothing. Returns the Review it accepted.
 */
export async function completeLeaveTypeSetup(
  ctx: SessionContext,
  p: { leaveTypeId: string; asOf?: string },
): Promise<LeaveTypeSetupReview> {
  const review = await reviewLeaveTypeSetup(ctx, p);
  if (!review) throw new EntitlementSelectionError('invalid', 'Choose a valid leave type.');
  if (review.conflictCount > 0) throw new OverlappingEntitlementSelectionError(review.conflicts, review.conflictCount);
  if (!review.ready) throw new LeaveTypeSetupIncompleteError(review);
  return review;
}
