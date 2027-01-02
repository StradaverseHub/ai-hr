/**
 * "SELECT ELIGIBLE EMPLOYEES": THE ONE ENGINE BEHIND THE PANEL, whatever the selection belongs to.
 *
 * 16282297 built it inside core/entitlement-selection.ts for entitlement tables. cc6006e7 needs the same question for a
 * company's replacement credit requests ("who may ask"), so the parts that say nothing about entitlement tables moved
 * here, unchanged: the vocabulary, the input checks, the search's SQL, one page of the panel and its counts.
 *
 * THE OWNER ADAPTER. An owner (an entitlement table, a replacement credit policy) keeps what is its own: where the saved
 * choice is stored, who may change it, and what a save does. It hands this module two conditions over the UNALIASED table
 * `employment`:
 *   - `population`: who the panel may list at all (the administrator's directory scope; for a policy, also its company);
 *   - `saved`: who is ticked before any pending change (the saved named employees).
 *
 * NEVER EVERY EMPLOYEE IN THE BROWSER. The panel sends its filters, its search and a list of pending CHANGES
 * (`SelectionOp`). The ticks, the counts and the members to save come from SQL built here; nothing loops per employee.
 *
 * Inside the leave pack's drift boundary (test/leave-pack-drift.test.ts, both lists). Outside callers use the owners.
 */
import { sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { uuidArrayParam } from '../db/sql-arrays';
import { parsePastedEmploymentIds, pastedReferenceKeys, resolveEmploymentSelection } from '../lib/employment-selection';
import { todayInKualaLumpur } from '../lib/hr-date';
import { LIST_COUNT_CAP, cappedTotal, type ListTotal } from '../lib/pagination';
import { SELECTION_IDS_PER_OP_MAX } from '../lib/selection-ops';
import { employeeSearchSql, foldedCode } from './employee-search-sql';
import { employmentStatusSql } from './employment-status-sql';
import { orgCriteriaFromFields, orgCriteriaPredicate, type OrgCriteria } from './org-criteria';

// ── Vocabulary ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type SelectionMode = 'criteria' | 'named';

/** What the panel filters by: the criteria vocabulary itself (the same axes a criteria selection stores, so "Select all
 *  filtered" and "Everyone matching these filters" can never mean two things) plus a name / employee ID search. */
export type SelectionFilter = { search?: string; criteria?: OrgCriteria };

/**
 * One pending change in the panel, applied IN ORDER over the saved named employees. The panel never holds the
 * selected set; it holds these, and the server turns them into SQL for the ticks, the count and the save.
 */
export type SelectionOp =
  | { kind: 'add' | 'remove'; employmentIds: string[] }
  | { kind: 'addFiltered' | 'removeFiltered'; filter: SelectionFilter }
  /** 4a310717: the employees another entitlement table names. Only an owner that asks for it (`cleanSelectionOps`) reads it. */
  | { kind: 'addFromTable'; templateLineageId: string }
  /** 45febbb2: without the employees HR took out of this entitlement table's group, but for `except`. For an owner that has such a thing. */
  | { kind: 'removeTakenOut'; except: string[] }
  | { kind: 'clear' };

/** `everyone` (4a310717): filters that narrow nothing are a choice only when somebody ticked "All active employees". */
export type SelectionInput = { mode: 'criteria'; criteria: OrgCriteria; everyone?: boolean } | { mode: 'named'; ops: SelectionOp[] };

export { SELECTION_IDS_PER_OP_MAX };
export const SELECTION_PAGE = 50;
export const SELECTION_OPS_MAX = 40;
/** The panel's "N matching" stops counting here and reads "10,000+". */
export const SELECTION_MATCH_CAP = 10_000;

export const SELECTION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every refusal of the panel. Exported to outside callers by core/entitlement-selection.ts as
 *  `EntitlementSelectionError`, the name it had before the engine was shared. */
export class EmployeeSelectionError extends Error {
  constructor(
    readonly code:
      | 'invalid'
      | 'table_missing'
      | 'empty_named'
      | 'out_of_scope'
      | 'code_taken'
      | 'stale'
      // 4a310717 — an entitlement table's selection: nothing narrowed and "All active employees" not ticked, a group with
      // nobody in it, a table no longer in force, no company chosen by an administrator of some companies, too many changes.
      | 'empty_criteria'
      | 'no_match'
      | 'table_stopped'
      | 'company_needed'
      | 'too_many_changes'
      // 45febbb2: more employees taken out of a group than one save takes, or somebody taken out of the default table, which
      // everybody without another table receives.
      | 'too_many_taken_out'
      | 'default_keeps_all',
    message: string,
    /** 0daeb440 — `stale`: the leave type whose tables were changed, for the screen to name. */
    readonly leaveTypeName?: string,
  ) {
    super(message);
    this.name = 'EntitlementSelectionError';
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

export function cleanSelectionFilter(raw: unknown): SelectionFilter {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const search = typeof o.search === 'string' ? o.search.trim().slice(0, 100) : '';
  return { search, criteria: cleanSelectionCriteria(o.criteria) };
}

function cleanIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new EmployeeSelectionError('invalid', 'Choose valid employees.');
  if (raw.length > SELECTION_IDS_PER_OP_MAX) throw new EmployeeSelectionError('invalid', 'Too many employees in one change.');
  const ids = raw.filter((x): x is string => typeof x === 'string' && SELECTION_UUID.test(x));
  if (ids.length !== raw.length) throw new EmployeeSelectionError('invalid', 'Choose valid employees.');
  return [...new Set(ids)];
}

/** The panel's pending changes from untrusted JSON. Bounded so one request cannot build an unbounded statement. `fromTables`:
 *  this owner also takes the employees another entitlement table names. */
export function cleanSelectionOps(raw: unknown, options: { fromTables?: boolean } = {}): SelectionOp[] {
  if (!Array.isArray(raw)) return [];
  if (raw.length > SELECTION_OPS_MAX) {
    throw new EmployeeSelectionError('too_many_changes', 'Too many changes at once. Save the selection, then continue.');
  }
  return raw.map((op): SelectionOp => {
    const o = op && typeof op === 'object' ? (op as Record<string, unknown>) : {};
    switch (o.kind) {
      case 'add':
      case 'remove':
        return { kind: o.kind, employmentIds: cleanIds(o.employmentIds) };
      case 'addFiltered':
      case 'removeFiltered':
        return { kind: o.kind, filter: cleanSelectionFilter(o.filter) };
      case 'clear':
        return { kind: 'clear' };
      case 'addFromTable':
        if (options.fromTables && typeof o.templateLineageId === 'string' && SELECTION_UUID.test(o.templateLineageId)) {
          return { kind: 'addFromTable', templateLineageId: o.templateLineageId.toLowerCase() };
        }
        throw new EmployeeSelectionError('invalid', 'That change to the selection is not recognised.');
      case 'removeTakenOut':
        if (options.fromTables) return { kind: 'removeTakenOut', except: cleanIds(o.except) };
        throw new EmployeeSelectionError('invalid', 'That change to the selection is not recognised.');
      default:
        throw new EmployeeSelectionError('invalid', 'That change to the selection is not recognised.');
    }
  });
}

// ── SQL building blocks (every one over the UNALIASED table `employment`, as `orgCriteriaPredicate` is) ───────────────

/** The companies whose staff this session may view on the directory, once per statement (7210's set reader). */
export const IN_WORKFORCE_SCOPE = sql`employment.company_id = any((select app.access_workforce_companies('workforce.view'))::uuid[])`;

/** Active on `asOf`, by the criteria resolver's own answer to an empty criteria object. */
export const activeOn = (asOf: string): SQL => orgCriteriaPredicate({ criteria: {}, asOf });

function searchCondition(search: string | undefined): SQL {
  const q = (search ?? '').trim();
  if (!q) return sql`true`;
  const pattern = '%' + q.replace(/[\\%_]/g, '\\$&') + '%';
  return sql`(employment.employee_code ilike ${pattern} or exists (
    select 1 from person sp where sp.id = employment.person_id and sp.full_name ilike ${pattern}))`;
}

export function selectionFilterCondition(filter: SelectionFilter, asOf: string): SQL {
  return sql`(${orgCriteriaPredicate({ criteria: filter.criteria ?? {}, asOf })} and ${searchCondition(filter.search)})`;
}

/**
 * Ticked, after the panel's pending changes: the saved members, then each op in order. Pure SQL, no id list.
 *
 * `takenElsewhere` (4a310717): employees "tick all matching" passes over, because another entitlement table has them. Only that
 * op does: an employee ticked one by one, or saved earlier, stays ticked and is reported as being in two tables. `membersOf`:
 * who another table names, for `addFromTable`. `takenOut` (45febbb2): who HR took out of the group, for `removeTakenOut`.
 */
export function selectionTickedCondition(
  saved: SQL,
  ops: readonly SelectionOp[],
  asOf: string,
  options: { takenElsewhere?: SQL; membersOf?: (templateLineageId: string) => SQL; takenOut?: SQL } = {},
): SQL {
  let expr: SQL = saved;
  for (const op of ops) {
    if (op.kind === 'clear') {
      expr = sql`false`;
      continue;
    }
    if (op.kind === 'addFromTable') {
      if (options.membersOf) expr = sql`((${expr}) or ${options.membersOf(op.templateLineageId)})`;
      continue;
    }
    if (op.kind === 'removeTakenOut') {
      const back = op.except.length ? sql`employment.id = any(${uuidArrayParam(op.except)})` : sql`false`;
      if (options.takenOut) expr = sql`((${expr}) and (${back} or not ${options.takenOut}))`;
      continue;
    }
    const hit =
      'employmentIds' in op
        ? op.employmentIds.length
          ? sql`employment.id = any(${uuidArrayParam(op.employmentIds)})`
          : sql`false`
        : selectionFilterCondition(op.filter, asOf);
    if (op.kind === 'addFiltered' && options.takenElsewhere) expr = sql`((${expr}) or (${hit} and not ${options.takenElsewhere}))`;
    else expr = op.kind === 'add' || op.kind === 'addFiltered' ? sql`((${expr}) or ${hit})` : sql`((${expr}) and not ${hit})`;
  }
  return expr;
}

// ── The panel's reads ──────────────────────────────────────────────────────────────────────────────────────────────

export type SelectionCursor = { name: string; id: string };
export type SelectionCandidate = {
  employmentId: string;
  name: string;
  employeeCode: string | null;
  company: string;
  selected: boolean;
  /** cc6006e7: read only for an owner whose panel shows them (`withOrganisation`). Null when the employee has none. */
  department?: string | null;
  jobGrade?: string | null;
  employmentType?: string | null;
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

export function cleanSelectionCursor(raw: unknown): SelectionCursor | null {
  if (raw == null) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.name !== 'string' || o.name.length > 500 || typeof o.id !== 'string' || !SELECTION_UUID.test(o.id)) {
    throw new EmployeeSelectionError('invalid', 'Choose valid search criteria.');
  }
  return { name: o.name, id: o.id };
}

/** Department, job grade and employment type of one page's employees: the assignment in force on `asOf` that started last,
 *  the same tie-break core/replacement-eligibility.ts uses. Joined to at most one page of rows, never to the population. */
function withOrganisationColumns(page: SQL, asOf: string): SQL {
  return sql`select pg.*, og.name as job_grade, oa.employment_type, od.name as department
    from (${page}) pg
    join employment oe on oe.id = pg.id
    left join job_grade og on og.id = oe.grade_id
    left join lateral (select a.department_id, a.employment_type from assignment a
      where a.employment_id = pg.id and a.superseded_at is null and a.valid_from <= ${asOf}::date
        and (a.valid_to is null or a.valid_to >= ${asOf}::date)
      order by a.valid_from desc limit 1) oa on true
    left join department od on od.id = oa.department_id
    order by pg.name, pg.id`;
}

type PageRow = {
  id: string;
  name: string;
  code: string | null;
  company: string;
  selected: boolean;
  department?: string | null;
  job_grade?: string | null;
  employment_type?: string | null;
};

const organisationOf = (r: PageRow) => ({
  department: r.department ?? null,
  jobGrade: r.job_grade ?? null,
  employmentType: r.employment_type ?? null,
});

/**
 * ONE PAGE OF THE SELECTION PANEL: the employees of `population`, active on `asOf`, matching the panel's filters, each
 * with its tick (the saved members with the pending changes applied, in SQL), plus the matching and ticked counts. Two
 * statements whatever the tenant's size: the page (keyset on name, id) and the two counts.
 */
export async function searchEmployeeSelectionTx(
  tx: Tx,
  p: {
    population: SQL;
    saved: SQL;
    filter: SelectionFilter;
    ops: readonly SelectionOp[];
    after: SelectionCursor | null;
    asOf: string;
    withOrganisation?: boolean;
  },
): Promise<SelectionSearchResult> {
  const { population, filter, after, asOf } = p;
  const selected = selectionTickedCondition(p.saved, p.ops, asOf);
  const page = sql`
        select employment.id, rp.full_name as name, employment.employee_code as code, rc.legal_name as company,
               (${selected}) as selected
          from employment join person rp on rp.id = employment.person_id join company rc on rc.id = employment.company_id
         where ${population} and ${activeOn(asOf)} and ${selectionFilterCondition(filter, asOf)}
           ${after ? sql`and (rp.full_name, employment.id) > (${after.name}::text, ${after.id}::uuid)` : sql``}
         order by rp.full_name, employment.id
         limit ${SELECTION_PAGE + 1}`;
  const rows = Array.from(await tx.execute<PageRow>(p.withOrganisation ? withOrganisationColumns(page, asOf) : page));
  const [counts] = Array.from(
    await tx.execute<{ matching: number; selected: number }>(sql`select
        (select count(*)::int from (select 1 from employment
           where ${population} and ${activeOn(asOf)} and ${selectionFilterCondition(filter, asOf)}
           limit ${SELECTION_MATCH_CAP + 1}) mc) as matching,
        (select count(*)::int from employment where ${population} and ${activeOn(asOf)} and ${selected}) as selected`),
  );
  const matching = Number(counts?.matching ?? 0);
  return {
    rows: rows.slice(0, SELECTION_PAGE).map((r) => ({
      employmentId: r.id,
      name: r.name,
      employeeCode: r.code,
      company: r.company,
      selected: r.selected === true,
      ...(p.withOrganisation ? organisationOf(r) : {}),
    })),
    more: rows.length > SELECTION_PAGE,
    matching: Math.min(matching, SELECTION_MATCH_CAP),
    matchingCapped: matching > SELECTION_MATCH_CAP,
    selected: Number(counts?.selected ?? 0),
  };
}

/**
 * b0cdd1da — the panel for an owner that keeps the filters themselves and no named employees: everyone the filters match is ticked,
 * whatever the search shows. The people come from the companies given, inside the administrator's directory scope.
 */
export function searchEmployeesByCriteriaTx(
  tx: Tx,
  p: { companyIds: readonly string[]; criteria: OrgCriteria; search?: unknown; after?: unknown; asOf: string },
): Promise<SelectionSearchResult> {
  const { search } = cleanSelectionFilter({ search: p.search });
  return searchEmployeeSelectionTx(tx, {
    population: sql`(employment.company_id = any(${uuidArrayParam(p.companyIds)}) and ${IN_WORKFORCE_SCOPE})`,
    saved: sql`false`,
    filter: { search, criteria: p.criteria },
    ops: [{ kind: 'addFiltered', filter: { criteria: p.criteria } }],
    after: cleanSelectionCursor(p.after),
    asOf: p.asOf,
    withOrganisation: true,
  });
}

export type TableEmployee = {
  employmentId: string;
  name: string;
  employeeCode: string | null;
  company: string;
  department?: string | null;
  jobGrade?: string | null;
  employmentType?: string | null;
};

/** "VIEW LIST": one keyset page of the employees `condition` holds (it says who and when; nothing is added here). */
export async function listSelectedEmployeesTx(
  tx: Tx,
  p: { condition: SQL; after: SelectionCursor | null; asOf?: string; withOrganisation?: boolean },
): Promise<{ rows: TableEmployee[]; more: boolean }> {
  const { after } = p;
  const page = sql`
        select employment.id, lp.full_name as name, employment.employee_code as code, lc.legal_name as company
          from employment join person lp on lp.id = employment.person_id join company lc on lc.id = employment.company_id
         where ${p.condition}
           ${after ? sql`and (lp.full_name, employment.id) > (${after.name}::text, ${after.id}::uuid)` : sql``}
         order by lp.full_name, employment.id
         limit ${SELECTION_PAGE + 1}`;
  const organisation = p.withOrganisation === true && p.asOf !== undefined;
  const rows = Array.from(await tx.execute<PageRow>(organisation ? withOrganisationColumns(page, p.asOf!) : page));
  return {
    rows: rows.slice(0, SELECTION_PAGE).map((r) => ({
      employmentId: r.id,
      name: r.name,
      employeeCode: r.code,
      company: r.company,
      ...(organisation ? organisationOf(r) : {}),
    })),
    more: rows.length > SELECTION_PAGE,
  };
}

// ── Picking employees one by one (864b2f2d Leave Adjustments, ae9af453 Generate Entitlement) ─────────────────────────

/** Rows of one page of the picker. */
export const EMPLOYEE_PICK_PAGE = 20;
/** "Select all matching" takes at most this many at once; the button is offered only when the search finds no more. */
export const EMPLOYEE_PICK_ALL_MAX = 1000;
/** References one pasted block may hold. */
export const EMPLOYEE_PICK_PASTE_MAX = 5000;

/** `position` is the employee's position today. */
export type EmployeePick = { id: string; name: string; employeeCode: string | null; position: string | null;
  /** Whether they have left; only where the screen asked (an approver or CC person who has left stops or misses requests). */
  left?: boolean };
/** `next` asks for the page after this one; null on the last. */
export type EmployeePickPage = { rows: EmployeePick[]; next: SelectionCursor | null; total: ListTotal };
export type PastedEmployees = {
  /** What the pasted block adds to the selection, exactly as the save will read it (an unrecognised reference included). */
  ids: string[];
  unmatched: string[];
  /** The employees it names. */
  employees: EmployeePick[];
};

// The search rule itself stands in a file of its own (board 1d8bcf8e), for the readers outside Leave.
export { employeeSearchSql, foldedCode };

/**
 * THE EMPLOYMENTS THIS SESSION MAY READ, worked out once for a statement: `from ${READABLE_EMPLOYMENTS} join employment on
 * employment.id = readable.id`. It is what row security lets a signed-in person read anyway (employment_rls: a company they
 * administer, or a relationship), so it changes no answer. What it saves is the price of everybody else: the policy asks two
 * authority questions about every employee it then hides, so an HR administrator of one company waited 2 seconds a statement
 * in a group of 5,000 (test/employee-pick-read-budget-864b2f2d.test.ts).
 */
export const READABLE_EMPLOYMENTS = sql`(select re.id from employment re
    where re.company_id = any((select app.employment_read_companies())::uuid[])
  union select unnest(app.access_visible_employment_ids())) readable`;

type PickRow = { id: string; name: string; code: string | null; title: string | null; gone?: boolean };
const pickOf = (r: PickRow): EmployeePick => ({ id: r.id, name: r.name, employeeCode: r.code, position: r.title, ...(r.gone === undefined ? {} : { left: r.gone }) });

/**
 * WHO CAN BE PICKED: the population core/read.ts `listEmployeePickOptions` resolves a save against. Row security decides
 * which employments this administrator sees; an archived company's are left out; nobody is left out for having resigned,
 * because who qualifies is the save's to judge, on its own date.
 */
const PICK_FROM = sql`from ${READABLE_EMPLOYMENTS} join employment on employment.id = readable.id join person pp on pp.id = employment.person_id
  join company pc on pc.id = employment.company_id and pc.archived_at is null`;

/** The position in force today, for one page of rows, never for the population; with `left`, also whether each has left, as
 *  every status badge says it. */
const withPosition = (page: SQL, left = false) => sql`select pg.id, pg.name, pg.code, ps.title${left ? sql`, (select ${employmentStatusSql()} in ('resigned', 'blacklisted')
    from employment where employment.id = pg.id) as gone` : sql``} from (${page}) pg
  left join lateral (select coalesce(nullif(trim(po.label), ''), nullif(trim(po.description), ''), po.title) as title
    from assignment a join position po on po.id = a.position_id
    where a.employment_id = pg.id and a.superseded_at is null and a.valid_from <= ${todayInKualaLumpur()}::date
      and (a.valid_to is null or a.valid_to >= ${todayInKualaLumpur()}::date)
    order by a.valid_from desc limit 1) ps on true
  order by pg.name, pg.id`;

/** One page of the employees an administrator can pick, by name, with how many match (counted to 1,000). `all` returns
 *  every match up to `EMPLOYEE_PICK_ALL_MAX` for "Select all matching"; `left` also says who has left. */
export async function searchEmployeePicks(
  ctx: SessionContext,
  input: { search?: unknown; after?: unknown; all?: unknown; left?: unknown },
): Promise<EmployeePickPage> {
  const search = typeof input?.search === 'string' ? input.search.trim().slice(0, 100) : '';
  const after = cleanSelectionCursor(input?.after);
  const size = input?.all === true ? EMPLOYEE_PICK_ALL_MAX : EMPLOYEE_PICK_PAGE;
  const matching = employeeSearchSql(search, sql`pp.full_name`, sql`employment.employee_code`);
  return withTenant(
    ctx,
    async (tx) => {
      const rows = Array.from(
        await tx.execute<PickRow>(
          withPosition(sql`select employment.id, pp.full_name as name, employment.employee_code as code ${PICK_FROM}
            where ${matching} ${after ? sql`and (pp.full_name, employment.id) > (${after.name}::text, ${after.id}::uuid)` : sql``}
            order by pp.full_name, employment.id limit ${size + 1}`, input?.left === true),
        ),
      );
      const [count] = Array.from(
        await tx.execute<{ seen: number }>(
          sql`select count(*)::int as seen from (select 1 ${PICK_FROM} where ${matching} limit ${LIST_COUNT_CAP + 1}) mc`,
        ),
      );
      const page = rows.slice(0, size);
      const last = page[page.length - 1];
      return {
        rows: page.map(pickOf),
        next: rows.length > size && last ? { name: last.name, id: last.id } : null,
        total: cappedTotal(Number(count?.seen ?? 0), LIST_COUNT_CAP),
      };
    },
    { readOnlySnapshot: true },
  );
}

/**
 * THE EMPLOYEES A SCREEN HAS CHOSEN ALREADY, by id: the names behind a saved approver or CC person, whoever of them has left.
 * The same company access as the search; an id this administrator may not read has no row. It asks nothing for no ids.
 */
export async function readEmployeePicks(ctx: SessionContext, ids: readonly string[]): Promise<EmployeePick[]> {
  const wanted = [...new Set(ids)].filter((id) => SELECTION_UUID.test(id));
  if (!wanted.length) return [];
  return withTenant(ctx, (tx) => readEmployeePicksTx(tx, wanted), { readOnlySnapshot: true });
}
/** The same inside a transaction the caller holds. `ids` are ids, or a query that returns them. */
export async function readEmployeePicksTx(tx: Tx, ids: readonly string[] | SQL): Promise<EmployeePick[]> {
  return Array.from(
    await tx.execute<PickRow>(
      withPosition(sql`select employment.id, pp.full_name as name, employment.employee_code as code
        from employment join person pp on pp.id = employment.person_id join company pc on pc.id = employment.company_id and pc.archived_at is null
        where employment.id ${Array.isArray(ids) ? sql`= any(${uuidArrayParam([...ids])})` : sql`in (${ids as SQL})`}`, true),
    ),
  ).map(pickOf);
}

/**
 * WHO A PASTED LIST NAMES. The rule is lib/employment-selection.ts, the one the save runs; this reads only the
 * employments that answer to something in the block, in one statement, instead of every employee.
 */
export async function resolvePastedEmployees(ctx: SessionContext, pasted: unknown): Promise<PastedEmployees> {
  const raw = typeof pasted === 'string' ? pasted : '';
  const references = parsePastedEmploymentIds(raw).length;
  if (!references) return { ids: [], unmatched: [], employees: [] };
  if (references > EMPLOYEE_PICK_PASTE_MAX) throw new EmployeeSelectionError('invalid', `Paste at most ${EMPLOYEE_PICK_PASTE_MAX} Employee IDs at a time.`);
  const keys = pastedReferenceKeys(raw);
  // `in (select …)` is one hashed lookup for each employment, however long the block is.
  const oneOf = (values: string[]) => sql`in (select jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;
  const known = await withTenant(
    ctx,
    async (tx) =>
      Array.from(
        await tx.execute<PickRow>(
          withPosition(sql`select employment.id, pp.full_name as name, employment.employee_code as code ${PICK_FROM}
            where employment.id = any(${uuidArrayParam(keys.ids)})
              or lower(btrim(employment.employee_code)) ${oneOf(keys.codes)}
              or ${foldedCode(sql`employment.employee_code`)} ${oneOf(keys.folded)}`),
        ),
      ).map(pickOf),
    { readOnlySnapshot: true },
  );
  const { ids, unmatched } = resolveEmploymentSelection([], raw, known);
  const chosen = new Set(ids);
  return { ids, unmatched, employees: known.filter((e) => chosen.has(e.id)) };
}
