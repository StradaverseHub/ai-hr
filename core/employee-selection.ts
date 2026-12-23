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
import type { Tx } from '../db/client';
import { uuidArrayParam } from '../db/sql-arrays';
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
  | { kind: 'clear' };

export type SelectionInput = { mode: 'criteria'; criteria: OrgCriteria } | { mode: 'named'; ops: SelectionOp[] };

export const SELECTION_PAGE = 50;
export const SELECTION_OPS_MAX = 40;
export const SELECTION_IDS_PER_OP_MAX = 500;
/** The panel's "N matching" stops counting here and reads "10,000+". */
export const SELECTION_MATCH_CAP = 10_000;

export const SELECTION_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every refusal of the panel. Exported to outside callers by core/entitlement-selection.ts as
 *  `EntitlementSelectionError`, the name it had before the engine was shared. */
export class EmployeeSelectionError extends Error {
  constructor(
    readonly code: 'invalid' | 'table_missing' | 'empty_named' | 'out_of_scope' | 'code_taken' | 'stale',
    message: string,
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

/** The panel's pending changes from untrusted JSON. Bounded so one request cannot build an unbounded statement. */
export function cleanSelectionOps(raw: unknown): SelectionOp[] {
  if (!Array.isArray(raw)) return [];
  if (raw.length > SELECTION_OPS_MAX) {
    throw new EmployeeSelectionError('invalid', 'Too many changes at once. Save the selection, then continue.');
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

/** Ticked, after the panel's pending changes: the saved members, then each op in order. Pure SQL, no id list. */
export function selectionTickedCondition(saved: SQL, ops: readonly SelectionOp[], asOf: string): SQL {
  let expr: SQL = saved;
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
        : selectionFilterCondition(op.filter, asOf);
    expr = op.kind === 'add' || op.kind === 'addFiltered' ? sql`((${expr}) or ${hit})` : sql`((${expr}) and not ${hit})`;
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
