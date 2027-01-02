/**
 * 1472380d — EMPLOYEES IN MORE THAN ONE ENTITLEMENT TABLE, AND THE ONE CONFIRMED WRITE THAT SETTLES IT ("Follow This Table").
 * docs/adr/2026-12-17-entitlement-tables-own-selection.md, amended 31 December 2026: HR still decides who is in which table; the
 * decision is one write instead of an edit of the other table. Exported through packs/leave/service.
 *
 * WHO OVERLAPS is `coverageCtes` (core/entitlement-coverage.ts), the statement behind the coverage figures and the label on the
 * tables, so the panel and the label cannot disagree. The default table is a fallback and never counts (D5).
 *
 * WHAT A MOVE WRITES (D2, D3): the employee is taken out of every other table that holds them, by a row of
 * `entitlement_eligibility_exclusion` (core/entitlement-rule-people.ts) for each version of that table's selection that is in force
 * on the day or later. No selection is closed, opened or changed: a group keeps its conditions and a list its names, and nobody
 * else's table can change. The table they follow is not written at all; it holds them already.
 *
 * ON WHICH DAY. The day HR was shown: today, or the day a table still to come starts (`overlapDays`). Days before it stay as they
 * were, so a closed year keeps the table it was worked out with.
 *
 * COST. Three small reads of the configuration, then ONE statement over employees, whatever the number of tables, companies and
 * employees. The write reads the same once more for the employees it moved, and writes in sets. The list of every leave type's tables
 * has a narrower read of its own (`entitlementOverlapsToday`).
 *
 * A TABLE THAT IS BEING CREATED (core/entitlement-table-create.ts) is asked and settled with the same read, the same rule for which
 * tables an employee leaves, and the same write (`OverlapDraft`), before it exists.
 */
import { createHash } from 'node:crypto';
import { and, eq, gt, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { appendEvent, actorOf } from '../db/events';
import { uuidArrayParam } from '../db/sql-arrays';
import { entitlementEligibilityRule, entitlementTemplate, leaveType } from '../db/schema';
import { isAdmin } from '../lib/authz-model';
import {
  overlapDays,
  type EntitlementOverlapPage,
  type OverlapDay,
  type OverlapMove,
  type OverlapOverview,
  type OverlapTableView,
  type TakenOutCount,
} from '../lib/entitlement-overlap';
import { todayInKualaLumpur } from '../lib/hr-date';
import {
  EmployeeSelectionError,
  IN_WORKFORCE_SCOPE,
  SELECTION_PAGE,
  SELECTION_UUID,
  activeOn,
  cleanSelectionCursor,
  cleanSelectionFilter,
  cleanSelectionOps,
  selectionFilterCondition,
  selectionTickedCondition,
  type SelectionCursor,
  type SelectionOp,
} from './employee-selection';
import {
  coverageCtes,
  isSelecting,
  keptGradeJoin,
  overlappingTables,
  selectedByGrade,
  type CoverageConfig,
} from './entitlement-coverage';
import { heldByRule, takenOutOf, takesOut } from './entitlement-rule-people';
import {
  SELECTION_ROWS_MAX,
  companiesOutside,
  configOn,
  leaveTypeSelectionsTx,
  selectionBasis,
  type LeaveTypeSelections,
} from './entitlement-selection-check';
import { lockLeaveDependencyConfigurationWaitTx } from './leave-dependency-lock';
import {
  carriedPersonal,
  carriedPlacements,
  narrowedOrgCriteriaAxes,
  orgCriteriaPredicate,
  ownRows,
  readsPlacement,
  type OrgCriteria,
} from './org-criteria';

/**
 * A move that was refused, with nothing written.
 * `stale`: the overlap is not the one the panel showed (a table, a selection or an employee changed). `nobody`: no employee ticked
 * who is in the table to follow. `out_of_scope`, `table_emptied`: `tables` names the tables that stand in the way.
 */
export class EntitlementOverlapError extends Error {
  constructor(
    readonly code: 'stale' | 'nobody' | 'out_of_scope' | 'table_emptied',
    message: string,
    readonly tables: string[] = [],
    readonly leaveTypeName = '',
  ) {
    super(message);
    this.name = 'EntitlementOverlapError';
  }
}

function assertHrAdministrator(ctx: SessionContext): void {
  if (!isAdmin(ctx)) throw new EmployeeSelectionError('out_of_scope', 'Only an HR administrator can choose the entitlement table an employee follows.');
}

export async function leaveTypeTx(tx: Tx, ctx: SessionContext, leaveTypeId: string, today: string): Promise<LeaveTypeSelections> {
  const setup = await leaveTypeSelectionsTx(tx, ctx, { leaveType: sql`${leaveType.id} = ${leaveTypeId}::uuid`, today });
  if (!setup) throw new EmployeeSelectionError('invalid', 'Choose a valid leave type.');
  return setup;
}

const daysOf = (setup: LeaveTypeSelections): string[] =>
  overlapDays({ today: setup.today, defaultLineageId: setup.type.defaultLineageId, tables: setup.versions, selections: setup.rules });

/** The panel's ticks from untrusted JSON. Its only filter is the search, so nothing else of a filter is read. */
export const cleanTicks = (raw: unknown): SelectionOp[] =>
  cleanSelectionOps(raw).map((op) => ('filter' in op ? { ...op, filter: { search: op.filter.search, criteria: {} } } : op));

// ── What a move does to one employee ─────────────────────────────────────────────────────────────────────────────────

/**
 * The tables an employee leaves to follow `keep`, from the places of the selections that hold them (the winner first): every other
 * table, and the default one only when its own selection would still win over the table HR chose.
 */
export function tablesToLeave(config: CoverageConfig, ordinals: readonly number[], keepLineageId: string): string[] {
  const kept = ordinals.find((o) => config.ranked[o].templateLineageId === keepLineageId);
  if (kept === undefined) return [];
  return [
    ...new Set(
      ordinals
        .filter((o) => config.ranked[o].templateLineageId !== keepLineageId && (isSelecting(config, config.ranked[o]) || o < kept))
        .map((o) => config.ranked[o].templateLineageId),
    ),
  ];
}

export const tablesHolding = (config: CoverageConfig, ordinals: readonly number[]): string[] => [...new Set(ordinals.map((o) => config.ranked[o].templateLineageId))];

/** This table's selections still to end on `day`: the ones a move takes the employee out of. */
export const versionsFrom = (setup: LeaveTypeSelections, lineageId: string, day: string) =>
  setup.rules.filter((r) => r.templateLineageId === lineageId && (r.validTo === null || r.validTo > day));

// ── The one read ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Employees held by exactly the same selections. `decided`: the place of HR's decision for them, of a table being created. */
export type HeldGroup = { ordinals: number[]; n: number; decided?: number | null };

type OverlapRead = {
  held: HeldGroup[] | null;
  shared: { ordinals: number[]; n: number; moving: number }[] | null;
  matching: number | null;
  matching_selected: number | null;
  digest: string | null;
  taken_out: Record<string, number> | null;
  outside: string[] | null;
  /** Of a table being created: the employees who receive no table once it is there. */
  no_table: number | null;
  /** Of a table being created: the employees who keep an earlier Job Grade that only the new table has, by the selections of today's. */
  by_earlier_grade: HeldGroup[] | null;
  moving: { id: string; ordinals: number[]; decided?: number | null }[] | null;
  rows: { id: string; name: string; code: string | null; company: string; grade: string | null; ordinals: number[]; ticked: boolean }[];
};

/**
 * The leave type as it will be with a table that does not exist yet. Only the employees THAT table shares with another one are
 * looked at, and each of HR's decisions so far takes its employees off the list: the first one that is for them.
 */
export type OverlapDraft = { lineageId: string; settled: readonly { keepLineageId: string; ops: readonly SelectionOp[] }[] };

export type OverlapAsk = {
  keepLineageId: string | null;
  ops: readonly SelectionOp[];
  search: string;
  cursor: SelectionCursor | null;
  size: number;
  /** `figures`: the first page. `move`: the figures, and each employee to move, with no list. */
  want: 'figures' | 'rows' | 'move';
  draft?: OverlapDraft;
};

/** The places of a table's selections, as a list to compare `coverage.ordinals` with. */
export const placesOf = (config: CoverageConfig, lineageId: string): SQL =>
  sql`${`{${config.ranked.flatMap((r, ordinal) => (r.templateLineageId === lineageId ? [ordinal] : [])).join(',')}}`}::int[]`;

export async function overlapReadTx(tx: Tx, setup: LeaveTypeSelections, config: CoverageConfig, p: OverlapAsk): Promise<OverlapRead> {
  const { asOf } = config;
  const { draft } = p;
  const settled = draft?.settled ?? [];
  const searched = p.search !== '' || [...p.ops, ...settled.flatMap((s) => s.ops)].some((op) => 'filter' in op && (op.filter.search ?? '') !== '');
  const ticked = (ops: readonly SelectionOp[]) => sql`coalesce(${selectionTickedCondition(sql`false`, ops, asOf)}, false)`;
  const decided = settled.length
    ? sql`case ${sql.join(settled.map((s, i) => sql`when c.ordinals && ${placesOf(config, s.keepLineageId)} and ${ticked(s.ops)} then ${i}::int`), sql` `)} end`
    : sql`null::int`;
  /** On the list: everybody told, or of a table being created the ones no decision is for yet. */
  const open = draft ? sql`t.decided is null` : sql`true`;
  const figures = p.want !== 'rows';
  // As in `coverageCtes`: only then does it tell the kept Job Grade from today's.
  const byGrade = config.ranked.some((r) => narrowedOrgCriteriaAxes(r.criteria).includes('gradeIds'));
  // Of each table: the employees HR took out of its selections in force, and the companies of all it has from the day on.
  const takingOut = config.ranked.filter((r) => r.takenOut);
  const takenOut = [...new Set(takingOut.map((r) => r.templateLineageId))].map(
    (lineageId) => sql`${lineageId}::text, (select count(*)::int from emp as employment
          where ${takenOutOf(takingOut.filter((r) => r.templateLineageId === lineageId).map((r) => r.id), asOf)})`,
  );
  const companies = [...new Set([...config.tables.keys()].flatMap((l) => versionsFrom(setup, l, asOf)).flatMap((r) => (r.criteria.companyIds ?? []).filter(Boolean)))];
  const shown = sql`t.listed and t.in_kept and ${open}`;
  const toMove = draft ? sql`t.decided is not null` : sql`t.ticked and t.in_kept`;
  const [read] = Array.from(
    await tx.execute<OverlapRead>(sql`${coverageCtes(config, { rows: true })},
      told as materialized (select employment.id, employment.coverage_name as name, c.ordinals, own.*,
          ${p.keepLineageId === null ? sql`true` : sql`c.ordinals && ${placesOf(config, p.keepLineageId)}`} as in_kept
        from coverage c join emp as employment on employment.id = c.id
          cross join lateral (${ownRows(new Set(), { name: searched })}select
            ${ticked(p.ops)} as ticked,
            coalesce(${selectionFilterCondition({ search: p.search, criteria: {} }, asOf)}, false) as listed${draft ? sql`, ${decided} as decided` : sql``}) own
        where c.tables > 1${draft ? sql` and c.ordinals && ${placesOf(config, draft.lineageId)}` : sql``})
      select ${
        figures
          ? sql`${
              draft
                ? sql`(select jsonb_agg(jsonb_build_object('ordinals', g.ordinals, 'decided', g.decided, 'n', g.n)) from (select c.ordinals, t.decided, count(*)::int as n
                    from coverage c left join told t on t.id = c.id where c.ordinals is not null group by 1, 2) g)`
                : sql`(select jsonb_agg(jsonb_build_object('ordinals', g.ordinals, 'n', g.n)) from (select c.ordinals, count(*)::int as n from coverage c where c.ordinals is not null group by 1) g)`
            } as held,
        (select jsonb_agg(jsonb_build_object('ordinals', g.ordinals, 'n', g.n, 'moving', g.moving))
           from (select t.ordinals, count(*)::int as n, (count(*) filter (where t.ticked and t.in_kept))::int as moving from told t where ${open} group by 1) g) as shared,
        (select count(*)::int from told t where ${shown}) as matching,
        (select count(*)::int from told t where ${shown} and t.ticked) as matching_selected,
        (select md5(string_agg(t.id::text || ':' || array_to_string(t.ordinals, '.')${draft ? sql` || ':' || coalesce(t.decided::text, '')` : sql``}, ',' order by t.id)) from told t) as digest,
        ${draft ? sql`(select count(*)::int from coverage c where c.lineage_id is null)` : sql`null::int`} as no_table,
        ${
          draft && byGrade
            ? sql`(select jsonb_agg(jsonb_build_object('ordinals', g.ordinals, 'n', g.n)) from (select w.ordinals, count(*)::int as n
                    from won w join emp e on e.id = w.employment_id
                   where e.coverage_kept_grade is not null and w.kept_ordinals <@ ${placesOf(config, draft.lineageId)} and not w.ordinals <@ ${placesOf(config, draft.lineageId)} group by 1) g)`
            : sql`null::jsonb`
        } as by_earlier_grade,
        ${takenOut.length ? sql`jsonb_build_object(${sql.join(takenOut, sql`, `)})` : sql`null::jsonb`} as taken_out,
        ${companies.length ? sql`(select coalesce(jsonb_agg(o.id), '[]'::jsonb) from (${companiesOutside(companies)}) o)` : sql`null::jsonb`} as outside,`
          : sql`null::jsonb as held, null::jsonb as shared, null::int as matching, null::int as matching_selected, null::text as digest, null::int as no_table, null::jsonb as by_earlier_grade, null::jsonb as taken_out, null::jsonb as outside,`
      }
        ${p.want === 'move' ? sql`(select jsonb_agg(jsonb_build_object('id', t.id, 'ordinals', t.ordinals${draft ? sql`, 'decided', t.decided` : sql``}) order by t.id) from told t where ${toMove})` : sql`null::jsonb`} as moving,
        ${
          p.want === 'move'
            ? sql`'[]'::jsonb`
            : sql`(select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'code', e.employee_code, 'company', rc.legal_name, 'grade', rg.name,
              'ordinals', r.ordinals, 'ticked', r.ticked) order by r.name, r.id), '[]'::jsonb)
          from (select t.* from told t where ${shown} ${p.cursor ? sql`and (t.name, t.id) > (${p.cursor.name}::text, ${p.cursor.id}::uuid)` : sql``}
                 order by t.name, t.id limit ${p.size + 1}) r
            join emp e on e.id = r.id join company rc on rc.id = e.company_id left join job_grade rg on rg.id = e.grade_id)`
        } as rows`),
  );
  return read;
}

/** Whether a selection of this table, on the day or later, names a company this administrator does not manage. */
export function beyondReach(setup: LeaveTypeSelections, config: CoverageConfig, read: Pick<OverlapRead, 'outside'>): (lineageId: string) => boolean {
  const outside = new Set(read.outside ?? []);
  return (lineageId) =>
    versionsFrom(setup, lineageId, config.asOf).some((r) => {
      const companies = (r.criteria.companyIds ?? []).filter(Boolean);
      return companies.length === 0 ? !setup.groupAdmin : companies.some((id) => outside.has(id));
    });
}

/** The figures, from the read's groups: each group is the employees held by exactly the same selections. */
export function overviewOf(setup: LeaveTypeSelections, config: CoverageConfig, p: OverlapAsk, read: OverlapRead): OverlapOverview {
  const shared = read.shared ?? [];
  const holding = (lineageId: string, groups: readonly { ordinals: number[]; n: number }[]) =>
    groups.reduce((sum, g) => (tablesHolding(config, g.ordinals).includes(lineageId) ? sum + g.n : sum), 0);
  const involved = new Set(shared.flatMap((g) => overlappingTables(config, g.ordinals)));
  const nameOf = (lineageId: string) => config.tables.get(lineageId)?.name ?? '';
  const selectionOf = (lineageId: string) => config.ranked.find((r) => r.templateLineageId === lineageId)!;
  const tables = [...config.tables.values()]
    .filter((t) => involved.has(t.lineageId))
    .map((t): OverlapTableView => {
      const first = selectionOf(t.lineageId);
      return {
        lineageId: t.lineageId,
        name: t.name,
        validFrom: t.validFrom,
        mode: first.selectionMode === 'named' ? 'named' : 'criteria',
        criteria: first.criteria as Record<string, unknown>,
        takenOut: read.taken_out?.[t.lineageId] ?? 0,
        overlapping: holding(t.lineageId, shared),
        employees: holding(t.lineageId, read.held ?? []),
      };
    });
  const selected = shared.reduce((sum, g) => sum + g.moving, 0);

  let move: OverlapMove | null = null;
  if (p.keepLineageId !== null && selected > 0) {
    const leaving = new Map<string, number>();
    for (const g of shared) if (g.moving > 0) for (const l of tablesToLeave(config, g.ordinals, p.keepLineageId)) leaving.set(l, (leaving.get(l) ?? 0) + g.moving);
    const from = [...config.tables.keys()].flatMap((lineageId) => {
      const n = leaving.get(lineageId);
      if (n === undefined) return [];
      const before = holding(lineageId, read.held ?? []);
      return [{ lineageId, name: nameOf(lineageId), mode: selectionOf(lineageId).selectionMode === 'named' ? ('named' as const) : ('criteria' as const), leaving: n, before, after: before - n }];
    });
    const reachesBeyond = beyondReach(setup, config, read);
    const beyond = from.filter(({ lineageId }) => reachesBeyond(lineageId));
    // A list of names with nobody left on it is refused, as it is when HR saves one. A group may be left with nobody today.
    const emptied = from.filter((f) => f.mode === 'named' && f.after <= 0);
    const before = holding(p.keepLineageId, read.held ?? []);
    const keep = { lineageId: p.keepLineageId, name: nameOf(p.keepLineageId) };
    // Select Eligible Employees saves a table that is not to be stopped, has employees, shares none of them with another table, and
    // names no company of somebody else (core/entitlement-selection.ts): the refusals a save of the unchanged selection could meet.
    const open = (lineageId: string) => [setup.versions.filter((v) => v.lineageId === lineageId), setup.rules.filter((r) => r.templateLineageId === lineageId)].every((of) => of.some((v) => v.validTo === null));
    const stillShared = (lineageId: string) => shared.some((g) => g.n > g.moving && overlappingTables(config, g.ordinals).includes(lineageId));
    const balances = [{ ...keep, after: before }, ...from].find(({ lineageId, after }) => after > 0 && open(lineageId) && !stillShared(lineageId) && !reachesBeyond(lineageId));
    move = {
      keep,
      employees: selected,
      from,
      kept: { before, after: before },
      balancesTable: balances?.name ?? null,
      refusal: beyond.length
        ? { code: 'out_of_scope', tables: beyond.map((f) => f.name) }
        : emptied.length
          ? { code: 'table_emptied', tables: emptied.map((f) => f.name) }
          : null,
    };
  }
  return {
    basis: createHash('sha256').update(JSON.stringify([selectionBasis(setup), config.asOf, read.digest])).digest('hex').slice(0, 32),
    employees: shared.reduce((sum, g) => sum + g.n, 0),
    tables,
    matching: read.matching ?? 0,
    matchingSelected: read.matching_selected ?? 0,
    selected,
    move,
  };
}

/** One page of the list, from the read's rows. */
export const rowsOf = (config: CoverageConfig, read: OverlapRead, size: number): Pick<EntitlementOverlapPage, 'rows' | 'more'> => ({
  rows: read.rows.slice(0, size).map((r) => ({
    employmentId: r.id,
    name: r.name,
    employeeCode: r.code,
    jobGrade: r.grade,
    company: r.company,
    tables: overlappingTables(config, r.ordinals).map((lineageId) => ({ lineageId, name: config.tables.get(lineageId)!.name })),
    selected: r.ticked,
  })),
  more: read.rows.length > size,
});

/** How many rows a panel asks for: as many as it shows, within bounds. */
export const rowsAsked = (raw: unknown): number => (Number.isInteger(raw) ? Math.min(Math.max(raw as number, SELECTION_PAGE), SELECTION_ROWS_MAX) : SELECTION_PAGE);

// ── The reads ────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * One page of the overlap panel, and on the first page its figures: the employees in more than one table on `asOf`, by name, with
 * the tables that hold them; and what Follow This Table would do with the ones ticked. `keepLineageId`: the table HR chose; the
 * list then shows its employees only, because nobody can follow a table that does not hold them.
 */
export async function searchEntitlementOverlap(
  ctx: SessionContext,
  p: { leaveTypeId: string; asOf?: unknown; keepLineageId?: unknown; ops?: unknown; search?: unknown; after?: unknown; size?: unknown; today?: string },
): Promise<EntitlementOverlapPage> {
  assertHrAdministrator(ctx);
  const asked = cleanAsked(p);
  const cursor = cleanSelectionCursor(p.after);
  const size = rowsAsked(p.size);
  const { search = '' } = cleanSelectionFilter({ search: p.search });
  return withTenant(
    ctx,
    async (tx) => {
      const setup = await leaveTypeTx(tx, ctx, asked.leaveTypeId, asked.today);
      // A day the leave type no longer has a start on (the table was changed meanwhile) is answered as today.
      const asOf = daysOf(setup).find((day) => day === asked.asOf) ?? setup.today;
      const config = configOn(setup, asOf);
      const keepLineageId = asked.keepLineageId !== null && config.tables.has(asked.keepLineageId) ? asked.keepLineageId : null;
      const ask: OverlapAsk = { keepLineageId, ops: asked.ops, search, cursor, size, want: cursor ? 'rows' : 'figures' };
      const read = await overlapReadTx(tx, setup, config, ask);
      return {
        leaveTypeId: setup.leaveTypeId,
        leaveTypeName: setup.leaveTypeName,
        asOf,
        startsLater: asOf > setup.today,
        ...rowsOf(config, read, size),
        overview: cursor ? null : overviewOf(setup, config, ask, read),
      };
    },
    { readOnlySnapshot: true },
  );
}

/** The employees each table shares with another one on the days still to come on which a table or a selection starts. One
 *  statement for each such day (`OVERLAP_DAYS_MAX`), none when nothing starts later. Today's are the coverage summary's. */
export async function entitlementOverlapsAhead(ctx: SessionContext, p: { leaveTypeId: string; today?: string }): Promise<OverlapDay[]> {
  assertHrAdministrator(ctx);
  const { leaveTypeId, today } = cleanAsked(p);
  return withTenant(
    ctx,
    async (tx) => {
      const setup = await leaveTypeTx(tx, ctx, leaveTypeId, today);
      const days: OverlapDay[] = [];
      for (const asOf of daysOf(setup).slice(1)) {
        const config = configOn(setup, asOf);
        const groups = Array.from(
          await tx.execute<{ ordinals: number[]; n: number }>(
            sql`${coverageCtes(config)} select c.ordinals, count(*)::int as n from coverage c where c.tables > 1 group by 1`,
          ),
        );
        const counts = new Map<string, number>();
        for (const g of groups) for (const l of overlappingTables(config, g.ordinals)) counts.set(l, (counts.get(l) ?? 0) + g.n);
        days.push({
          asOf,
          employees: groups.reduce((sum, g) => sum + g.n, 0),
          perTable: [...counts].map(([lineageId, overlapping]) => ({ lineageId, overlapping })),
        });
      }
      return days;
    },
    { readOnlySnapshot: true },
  );
}

/**
 * THE LABEL ON THE LIST OF EVERY LEAVE TYPE'S TABLES: how many employees each table shares with another one of its leave type today,
 * for the tables that share any. The answer of `coverageCtes` for each leave type (the same conditions, the people named and taken
 * out, the Job Grade kept until a Leave Benefit Date, the default table never counting), and nothing else of it.
 *
 * COST. One read of the configuration. A leave type can only overlap with two selecting tables in force, so when none has them that is
 * all. Otherwise one statement for all of them, which reads each employee once: their selections (`held`), the tables those give
 * (`tables`), and whether that is more than one (`several`); then it counts. `limit 1` keeps each of these one value per employee,
 * which the planner would otherwise work out again wherever it is used.
 */
export async function entitlementOverlapsToday(ctx: SessionContext, p: { today?: string } = {}): Promise<ReadonlyMap<string, number>> {
  assertHrAdministrator(ctx);
  const today = p.today ?? todayInKualaLumpur();
  return withTenant(
    ctx,
    async (tx) => {
      const rules = await tx
        .select({
          id: entitlementEligibilityRule.id,
          lineageId: entitlementEligibilityRule.templateLineageId,
          criteria: entitlementEligibilityRule.criteria,
          selectionMode: entitlementEligibilityRule.selectionMode,
          takenOut: takesOut,
          leaveTypeId: entitlementTemplate.leaveTypeId,
          defaultLineageId: leaveType.defaultEntitlementTemplateLineageId,
          defaultInForce: sql<boolean>`exists (select 1 from entitlement_template dt where dt.leave_type_id = leave_type.id
            and dt.lineage_id = leave_type.default_entitlement_template_lineage_id and dt.valid_from <= ${today}::date and (dt.valid_to is null or dt.valid_to > ${today}::date))`,
        })
        .from(entitlementEligibilityRule)
        .innerJoin(
          entitlementTemplate,
          and(eq(entitlementTemplate.lineageId, entitlementEligibilityRule.templateLineageId), lte(entitlementTemplate.validFrom, today), or(isNull(entitlementTemplate.validTo), gt(entitlementTemplate.validTo, today))),
        )
        .innerJoin(leaveType, and(eq(leaveType.id, entitlementTemplate.leaveTypeId), isNull(leaveType.archivedAt)))
        .where(and(lte(entitlementEligibilityRule.validFrom, today), or(isNull(entitlementEligibilityRule.validTo), gt(entitlementEligibilityRule.validTo, today))));

      const byType = new Map<string, typeof rules>();
      for (const r of rules) byType.set(r.leaveTypeId, [...(byType.get(r.leaveTypeId) ?? []), r]);
      const one = (values: string, i: number) => sql.raw(`${values}[${i + 1}]`);
      const anyOf = (conditions: SQL[]) => (conditions.length ? sql`(${sql.join(conditions, sql` or `)})` : sql`false`);
      const held: SQL[] = [];
      const lineages: string[] = [];
      const inTable: SQL[] = [];
      const several: SQL[] = [];
      const counts: SQL[] = [];
      const fields = new Set<string>();
      for (const ofType of byType.values()) {
        const [{ defaultLineageId, defaultInForce }] = ofType;
        const tables = [...new Set(ofType.map((r) => r.lineageId))].filter((lineageId) => lineageId !== defaultLineageId);
        if (tables.length < 2) continue;
        // Only a selection by Job Grade can tell the kept grade from today's (core/entitlement-coverage.ts); the default table's own
        // selection matters only to that.
        const byGrade = ofType.some((r) => narrowedOrgCriteriaAxes((r.criteria ?? {}) as OrgCriteria).includes('gradeIds'));
        const read = ofType
          .filter((r) => byGrade || r.lineageId !== defaultLineageId)
          .map((r) => {
            const criteria = (r.criteria ?? {}) as OrgCriteria;
            for (const field of narrowedOrgCriteriaAxes(criteria)) fields.add(field);
            const { today: now, kept } = selectedByGrade(criteria);
            const people = sql`${orgCriteriaPredicate({ criteria: { ...criteria, gradeIds: undefined }, asOf: today })}${heldByRule(r, today)}`;
            held.push(byGrade ? sql`coalesce((${now} or ${kept}) and ${people}, false)` : sql`coalesce(${people}, false)`);
            const holds = one('h.held', held.length - 1);
            return { lineageId: r.lineageId, now: sql`(${holds} and ${now})`, kept: sql`(${holds} and ${kept})`, holds };
          });
        // The resolver's last step: the kept grade's tables when they give one, the default table included, and otherwise today's.
        const keeps = sql`(employment.coverage_kept_grade is not null and (${defaultInForce === true}::boolean or ${anyOf(read.map((r) => r.kept))}))`;
        const from = inTable.length;
        for (const lineageId of tables) {
          const own = read.filter((r) => r.lineageId === lineageId);
          inTable.push(byGrade ? sql`(case when ${keeps} then ${anyOf(own.map((r) => r.kept))} else ${anyOf(own.map((r) => r.now))} end)` : anyOf(own.map((r) => r.holds)));
          counts.push(sql`(count(*) filter (where ${one('i.tables', inTable.length - 1)} and ${one('m.several', several.length)}))::int`);
          lineages.push(lineageId);
        }
        several.push(sql`${sql.join(tables.map((_, i) => sql`${one('i.tables', from + i)}::int`), sql` + `)} > 1`);
      }
      if (lineages.length === 0) return new Map();

      const list = (values: SQL[]) => sql`array[${sql.join(values, sql`, `)}]`;
      const byAnyGrade = fields.has('gradeIds');
      const personal = carriedPersonal(fields);
      const [row] = Array.from(
        await tx.execute<{ shared: number[] }>(sql`with emp as (select ${sql.join(
          [sql`employment.*`, ...personal, ...(readsPlacement(fields) ? [carriedPlacements(today)] : []), ...(byAnyGrade ? [sql`kept_table.kept_grade_id as coverage_kept_grade`] : [])],
          sql`, `,
        )}
            from employment ${personal.length ? sql`join person ep on ep.id = employment.person_id` : sql``} ${byAnyGrade ? keptGradeJoin(today) : sql``}
           where ${IN_WORKFORCE_SCOPE} and ${activeOn(today)})
          select ${list(counts)} as shared
            from emp as employment
              cross join lateral (${ownRows(fields)}select ${list(held)} as held limit 1) h
              cross join lateral (select ${list(inTable)} as tables limit 1) i
              cross join lateral (select ${list(several)} as several limit 1) m`),
      );
      return new Map(lineages.flatMap((lineageId, i) => (row.shared[i] > 0 ? [[lineageId, row.shared[i]] as const] : [])));
    },
    { readOnlySnapshot: true },
  );
}

/** How many employees HR took out of each selection still to end, from which day on: "except 5 employees" on the table lists. Active
 *  employees of the companies this administrator may view. One statement; the caller asks only when a selection has any. */
export async function takenOutOfSelections(ctx: SessionContext, p: { today?: string } = {}): Promise<TakenOutCount[]> {
  assertHrAdministrator(ctx);
  const today = p.today ?? todayInKualaLumpur();
  return withTenant(ctx, async (tx) =>
    Array.from(
      await tx.execute<{ rule_id: string; starts: string; n: number }>(sql`select x.rule_id, greatest(x.valid_from, r.valid_from, ${today}::date)::text as starts, count(*)::int as n
        from entitlement_eligibility_exclusion x
          join entitlement_eligibility_rule r on r.id = x.rule_id
          join employment on employment.id = x.employment_id
       where (r.valid_to is null or r.valid_to > ${today}::date) and ${IN_WORKFORCE_SCOPE} and ${activeOn(today)}
       group by 1, 2 order by 1, 2`),
    ).map((r) => ({ ruleId: r.rule_id, from: r.starts, employees: r.n })),
  );
}

export function cleanAsked(p: { leaveTypeId: unknown; asOf?: unknown; keepLineageId?: unknown; ops?: unknown; today?: string }) {
  if (typeof p.leaveTypeId !== 'string' || !SELECTION_UUID.test(p.leaveTypeId)) throw new EmployeeSelectionError('invalid', 'Choose a valid leave type.');
  const keep = p.keepLineageId ?? null;
  if (keep !== null && (typeof keep !== 'string' || !SELECTION_UUID.test(keep))) throw new EmployeeSelectionError('invalid', 'Choose a valid entitlement table.');
  return {
    leaveTypeId: p.leaveTypeId.toLowerCase(),
    asOf: typeof p.asOf === 'string' ? p.asOf : null,
    keepLineageId: keep === null ? null : (keep as string).toLowerCase(),
    ops: cleanTicks(p.ops),
    today: p.today ?? todayInKualaLumpur(),
  };
}

// ── The write ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What a move did. `from`: the tables the employees were taken out of. */
export type ResolvedOverlap = Pick<OverlapMove, 'keep' | 'employees' | 'balancesTable'> & { leaveTypeId: string; assignments: number; from: string[]; validFrom: string };

/**
 * FOLLOW THIS TABLE. The ticked employees stay in the table HR chose and leave every other table that holds them. All of it, or
 * nothing: refused when the overlap is not the one the panel showed (`basis`), when nobody ticked is in the table to follow, when a
 * table they leave names a company this administrator does not manage, or when a list of names would be left with nobody.
 *
 * The leave dependency configuration is locked before anything is read, waiting its turn as every save of a table does (0daeb440), so
 * of two administrators who move the same employees at once the second is told that the overlap changed.
 */
export async function resolveEntitlementOverlap(
  ctx: SessionContext,
  p: { leaveTypeId: string; asOf: string; keepLineageId: string; ops: unknown; basis: string; today?: string },
): Promise<ResolvedOverlap> {
  assertHrAdministrator(ctx);
  const asked = cleanAsked(p);
  const { keepLineageId } = asked;
  if (keepLineageId === null) throw new EmployeeSelectionError('invalid', 'Choose the entitlement table to follow.');
  return withTenant(ctx, async (tx) => {
    await lockLeaveDependencyConfigurationWaitTx(tx, ctx.tenantId);
    const setup = await leaveTypeTx(tx, ctx, asked.leaveTypeId, asked.today);
    const stale = () => new EntitlementOverlapError('stale', 'The entitlement tables or their employees changed after you opened this list, so nothing was saved.', [], setup.leaveTypeName);
    const day = daysOf(setup).find((d) => d === asked.asOf);
    if (day === undefined) throw stale();
    const config = configOn(setup, day);
    if (!config.tables.has(keepLineageId)) throw stale();
    const ask: OverlapAsk = { keepLineageId, ops: asked.ops, search: '', cursor: null, size: 0, want: 'move' };
    const read = await overlapReadTx(tx, setup, config, ask);
    const overview = overviewOf(setup, config, ask, read);
    // Under the configuration lock above, so no table can change between this comparison and the write.
    if (overview.basis !== p.basis) throw stale();
    const { move } = overview;
    if (!move) throw new EntitlementOverlapError('nobody', 'Tick at least one employee who is in the table to follow.');
    if (move.refusal) {
      throw new EntitlementOverlapError(
        move.refusal.code,
        move.refusal.code === 'out_of_scope'
          ? `Only an administrator of every company in ${move.refusal.tables.join(', ')} can take employees out of it.`
          : `${move.refusal.tables.join(', ')} would be left with no employees.`,
        move.refusal.tables,
      );
    }

    if (!(await followTablesTx(tx, ctx, { setup, from: day, moves: [{ keepLineageId, leaving: leavingBy(config, read.moving ?? [], keepLineageId) }] }))) throw stale();

    return {
      leaveTypeId: setup.leaveTypeId,
      keep: move.keep,
      employees: move.employees,
      assignments: move.from.reduce((sum, f) => sum + f.leaving, 0),
      from: move.from.map((f) => f.name),
      balancesTable: move.balancesTable,
      validFrom: day,
    };
  });
}

/** Employees who follow one table from now on, and the tables each of them leaves for it. */
export type TableMove = { keepLineageId: string; leaving: ReadonlyMap<string, readonly string[]> };

/** Table → the employees who leave it to follow `keepLineageId`. */
export function leavingBy(config: CoverageConfig, moving: readonly { id: string; ordinals: number[] }[], keepLineageId: string): Map<string, string[]> {
  const leaving = new Map<string, string[]>();
  for (const { id, ordinals } of moving) {
    for (const lineageId of tablesToLeave(config, ordinals, keepLineageId)) {
      const known = leaving.get(lineageId);
      if (known) known.push(id);
      else leaving.set(lineageId, [id]);
    }
  }
  return leaving;
}

/**
 * Take employees out of tables of one leave type, from a day on: a row for every version of the table's selections still to end
 * then. The caller holds the configuration lock and has judged the administrator's companies. One event for each table left, with
 * who was taken out of it and which table they follow. False, for the caller to undo it all: one of them would not be in the table
 * chosen for them, not receive it, or still be in another.
 */
export async function followTablesTx(tx: Tx, ctx: SessionContext, p: { setup: LeaveTypeSelections; from: string; moves: readonly TableMove[] }): Promise<boolean> {
  const { setup, from } = p;
  const out = p.moves.flatMap(({ keepLineageId, leaving }) =>
    [...leaving].map(([lineageId, employmentIds]) => ({ keepLineageId, lineageId, employmentIds, rules: versionsFrom(setup, lineageId, from) })),
  );
  const pairs = out.flatMap(({ employmentIds, rules }) => rules.flatMap((r) => employmentIds.map((id) => ({ rule: r.id, employment: id }))));
  if (pairs.length === 0) return true;
  const written = [...new Set(pairs.map((x) => x.rule))];
  const taken: SQL = sql`unnest(${uuidArrayParam(pairs.map((x) => x.rule))}, ${uuidArrayParam(pairs.map((x) => x.employment))}) as m(rule_id, employment_id)`;
  // An employee who was to leave on a later day leaves on this one. A row is never changed, so the later one goes first.
  await tx.execute(sql`delete from entitlement_eligibility_exclusion x using ${taken}
    where x.rule_id = m.rule_id and x.employment_id = m.employment_id and x.valid_from > ${from}::date`);
  await tx.execute(sql`insert into entitlement_eligibility_exclusion (tenant_id, rule_id, employment_id, valid_from)
    select ${ctx.tenantId}::uuid, m.rule_id, m.employment_id, greatest(r.valid_from, ${from}::date)
      from ${taken} join entitlement_eligibility_rule r on r.id = m.rule_id
    on conflict (rule_id, employment_id) do nothing`);
  // The selection itself is written with it, unchanged: its own policy (0409) then asks whether every company it names is this
  // administrator's, and a reader that compares row versions (core/leave-stage.ts) sees that who it holds has changed.
  await tx.execute(sql`update entitlement_eligibility_rule set valid_to = valid_to where id = any(${uuidArrayParam(written)})`);

  // THE GUARD, after the write and inside the same transaction: each of them is in the chosen table, receives it, and is in no other.
  const moved = [...new Map(out.flatMap(({ keepLineageId, employmentIds }) => employmentIds.map((id) => [id, keepLineageId] as const)))];
  const after = configOn(setup, from, setup.rules.map((r) => (written.includes(r.id) ? { ...r, takenOut: true } : r)));
  const [left] = Array.from(
    await tx.execute<{ n: number }>(sql`${coverageCtes(after, { employmentIds: moved.map(([id]) => id) })}
      select count(*)::int as n from unnest(${uuidArrayParam(moved.map(([id]) => id))}, ${uuidArrayParam(moved.map(([, keep]) => keep))}) m(id, keep)
        left join coverage c on c.id = m.id
       where c.tables is distinct from 1 or c.lineage_id is distinct from m.keep`),
  );
  if (left?.n !== 0) return false;

  for (const { keepLineageId, lineageId, employmentIds, rules } of out) {
    await appendEvent(tx, {
      tenantId: ctx.tenantId,
      aggregateType: 'entitlement_eligibility_rule',
      aggregateId: rules[0].id,
      eventType: 'entitlement-eligibility.employees-moved',
      payload: {
        leaveTypeId: setup.leaveTypeId,
        fromTemplateLineageId: lineageId,
        toTemplateLineageId: keepLineageId,
        employmentIds,
        validFrom: from,
        ruleIds: rules.map((r) => r.id),
      },
      actor: actorOf(ctx),
    });
  }
  return true;
}
