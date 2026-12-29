/**
 * 86f2a191 — WHAT "WHO IT APPLIES TO" CAN BE FILLED WITH: the companies an administrator may choose, and for each of the fourteen
 * eligibility fields only the values the chosen companies use, searched on the server a page at a time. The browser never holds the
 * whole list, and a company or an employee outside the administrator's own companies is never listed.
 *
 * TWO QUESTIONS, ON PURPOSE. The lists offer what somebody who works there now, or is about to, has. `foreignLeaveWorkflowValuesTx` is
 * the check of a save (D5): a value is refused when no chosen company has it, that is when nobody of them has or had it and it is not
 * their own department, business unit or position. So a workflow for a department whose last employee has just left is still saved,
 * and one that names another company's department is not.
 *
 * Every read is one statement, whatever the number of companies, employees or values.
 */
import { sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { uuidArrayParam } from '../db/sql-arrays';
import { todayInKualaLumpur } from '../lib/hr-date';
import {
  LEAVE_WORKFLOW_COMPANY_LIMIT,
  LEAVE_WORKFLOW_FIELDS,
  LEAVE_WORKFLOW_SEARCH_MAX,
  LeaveWorkflowError,
  cleanLeaveWorkflowEligibility,
  isLeaveWorkflowId,
  leaveWorkflowGroups,
  type LeaveWorkflowEligibility,
  type LeaveWorkflowField,
  type LeaveWorkflowForeignValue,
} from '../lib/leave-workflow-order';
import { LIST_COUNT_CAP, cappedTotal, type ListTotal } from '../lib/pagination';
import { employeeSearchSql } from './employee-selection';
import { ADMINISTERED_COMPANIES } from './replacement-credit-scope';

export const LEAVE_WORKFLOW_VALUE_PAGE = 50;
export type LeaveWorkflowValue = { value: string; label: string; code: string | null };
export type LeaveWorkflowValueKey = { label: string; value: string };
export type LeaveWorkflowValuePage = { rows: LeaveWorkflowValue[]; next: LeaveWorkflowValueKey | null; total: ListTotal };
/** The companies a list is for. */
export type LeaveWorkflowCompanies = { allCompanies: boolean; companyIds: readonly string[] };

const ORG_COLUMN = {
  orgDivision: ['org_division', 'division'],
  orgBranch: ['org_branch', 'branch'],
  orgRegion: ['org_region', 'region'],
  orgLine: ['org_line', 'line'],
  orgSection: ['org_section', 'section'],
  orgTeam: ['org_team', 'team'],
  orgBase: ['org_base', 'base'],
  employmentCategory: ['employment_category', 'category'],
} as const;
type OrgField = keyof typeof ORG_COLUMN;
const isOrgField = (field: LeaveWorkflowField): field is OrgField => field in ORG_COLUMN;
const ORG_COLUMNS = sql.raw(Object.values(ORG_COLUMN).map(([column]) => `e.${column}`).join(', '));

/** The name people know a department, a position or a business unit by, as lib/organisation-choice-label.ts picks it. */
const labelOf = (fallback: string) => sql.raw(`coalesce(nullif(trim(v.label), ''), nullif(trim(v.description), ''), v.${fallback})`);
const LABELS = {
  departmentIds: { table: sql.raw('public.department'), label: labelOf('name'), code: sql.raw('v.name') },
  businessUnitIds: { table: sql.raw('public.business_unit'), label: labelOf('name'), code: sql.raw('v.code') },
  positionIds: { table: sql.raw('public.position'), label: labelOf('title'), code: sql.raw('v.title') },
  gradeIds: { table: sql.raw('public.job_grade'), label: sql.raw('v.name'), code: sql.raw('v.code') },
} as const;
type LabelField = keyof typeof LABELS;
const isLabelField = (field: LeaveWorkflowField): field is LabelField => field in LABELS;
const PLACED_COLUMN = { departmentIds: 'department_id', businessUnitIds: 'business_unit_id', positionIds: 'position_id' } as const;

function checkedCompanies(companies: LeaveWorkflowCompanies): string[] {
  const ids = [...new Set(companies.companyIds)];
  if (ids.length > LEAVE_WORKFLOW_COMPANY_LIMIT || ids.some((id) => !isLeaveWorkflowId(id))) throw new LeaveWorkflowError('companyUnknown');
  return ids;
}
/** The employees of the chosen companies, `current` only: who works there today or will. */
const peopleOf = (companies: LeaveWorkflowCompanies, current: boolean): SQL => sql`people as materialized (
  select e.id, e.person_id, e.employee_code, e.grade_id, ${ORG_COLUMNS} from public.employment e
  where e.voided_at is null ${companies.allCompanies ? sql`` : sql`and e.company_id = any(${uuidArrayParam(checkedCompanies(companies))})`}
  ${current ? sql`and e.company_id = any(${ADMINISTERED_COMPANIES}) and (e.terminated_on is null or e.terminated_on >= ${todayInKualaLumpur()}::date)` : sql``})`;
/** Their placements. The employees go in as one list, so row security is not asked about everybody else's. */
const placementsOf = (current: boolean): SQL => sql`placed as materialized (
  select a.department_id, a.business_unit_id, a.position_id, a.employment_type::text as employment_type from public.assignment a
  where a.employment_id = any(array(select people.id from people)) and a.superseded_at is null
  ${current ? sql`and (a.valid_to is null or a.valid_to >= ${todayInKualaLumpur()}::date)` : sql``})`;

function listed(field: LeaveWorkflowField): SQL {
  if (field === 'employeeIds') {
    return sql`select people.id::text as value, person.full_name as label, people.employee_code as code from people join public.person on person.id = people.person_id`;
  }
  if (field === 'employmentTypes') {
    return sql`select distinct placed.employment_type as value, placed.employment_type as label, null::text as code from placed`;
  }
  if (isOrgField(field)) {
    const [column, category] = ORG_COLUMN[field];
    const mine = sql.raw(`people.${column}`);
    return sql`select used.value, coalesce((select o.label from public.profile_option o where o.tenant_id = app.current_tenant_id()
        and o.category = ${category} and o.value = used.value order by o.is_active desc, o.id limit 1), used.value) as label, null::text as code
      from (select distinct ${mine} as value from people where nullif(trim(${mine}), '') is not null) used`;
  }
  const { table, label, code } = LABELS[field as LabelField];
  return sql`select v.id::text as value, ${label} as label, ${code} as code from ${table} v where v.archived_at is null and v.id in (
    ${field === 'gradeIds' ? sql`select people.grade_id from people` : sql`select ${sql.raw(`placed.${PLACED_COLUMN[field as keyof typeof PLACED_COLUMN]}`)} from placed`})`;
}

const contains = (search: string) => `%${search.replace(/[\\%_]/g, '\\$&')}%`;
function cleanKey(raw: unknown): LeaveWorkflowValueKey | null {
  if (raw === null || raw === undefined) return null;
  const { label, value } = raw as Partial<LeaveWorkflowValueKey>;
  if (typeof label !== 'string' || typeof value !== 'string' || label.length > 500 || value.length > 200) throw new LeaveWorkflowError('eligibilityInvalid');
  return { label, value };
}

type ValueRow = { value: string; label: string; code: string | null; seen: number };
async function readPage(ctx: SessionContext, before: SQL, from: SQL, match: SQL, after: LeaveWorkflowValueKey | null): Promise<LeaveWorkflowValuePage> {
  const rows = await withTenant(ctx, async (tx) => Array.from(await tx.execute<ValueRow>(sql`with ${before} listed as (${from}),
    matching as materialized (select listed.value, listed.label, listed.code from listed where ${match})
    select matching.value, matching.label, matching.code, (select count(*)::int from (select 1 from matching limit ${LIST_COUNT_CAP + 1}) counted) as seen
    from matching ${after ? sql`where (matching.label, matching.value) > (${after.label}::text, ${after.value}::text)` : sql``}
    order by matching.label, matching.value limit ${LEAVE_WORKFLOW_VALUE_PAGE + 1}`)), { readOnlySnapshot: true });
  const page = rows.slice(0, LEAVE_WORKFLOW_VALUE_PAGE);
  const last = page[page.length - 1];
  return {
    // The code says which one is meant, where the label alone does not carry it already.
    rows: page.map(({ value, label, code }) => ({ value, label, code: code && code !== label ? code : null })),
    next: rows.length > page.length && last ? { label: last.label, value: last.value } : null,
    total: cappedTotal(Number(rows[0]?.seen ?? 0), LIST_COUNT_CAP),
  };
}

/** One page of the values of one field that the chosen companies use. No company chosen: nothing is asked. */
export async function searchLeaveWorkflowValues(
  ctx: SessionContext,
  input: LeaveWorkflowCompanies & { field: unknown; search?: unknown; after?: unknown },
): Promise<LeaveWorkflowValuePage> {
  const field = LEAVE_WORKFLOW_FIELDS.find((known) => known === input.field);
  if (!field) throw new LeaveWorkflowError('eligibilityInvalid');
  const companies = { allCompanies: input.allCompanies === true, companyIds: Array.isArray(input.companyIds) ? input.companyIds : [] };
  if (!companies.allCompanies && companies.companyIds.length === 0) return { rows: [], next: null, total: { count: 0, capped: false } };
  const search = typeof input.search === 'string' ? input.search.trim().slice(0, LEAVE_WORKFLOW_SEARCH_MAX) : '';
  const match = field === 'employeeIds' ? employeeSearchSql(search, sql`listed.label`, sql`listed.code`)
    : search ? sql`(listed.label ilike ${contains(search)} or listed.code ilike ${contains(search)})` : sql`true`;
  return readPage(ctx, sql`${peopleOf(companies, true)}, ${placementsOf(true)},`, listed(field), match, cleanKey(input.after));
}

/** One page of the companies this administrator may choose: theirs, and not archived. */
export async function searchLeaveWorkflowCompanies(ctx: SessionContext, input: { search?: unknown; after?: unknown }): Promise<LeaveWorkflowValuePage> {
  const search = typeof input.search === 'string' ? input.search.trim().slice(0, LEAVE_WORKFLOW_SEARCH_MAX) : '';
  return readPage(ctx, sql``, sql`select c.id::text as value, c.legal_name as label, null::text as code from public.company c
    where c.archived_at is null and c.id = any(${ADMINISTERED_COMPANIES})`, search ? sql`listed.label ilike ${contains(search)}` : sql`true`, cleanKey(input.after));
}

/**
 * D5 — the chosen values that no chosen company has. Empty when all of them belong. `eligibility` is checked before
 * (cleanLeaveWorkflowEligibility), so an id is an id.
 */
export async function foreignLeaveWorkflowValuesTx(
  tx: Tx,
  p: LeaveWorkflowCompanies & { eligibility: LeaveWorkflowEligibility },
): Promise<LeaveWorkflowForeignValue[]> {
  const chosen = leaveWorkflowGroups(p.eligibility).flatMap((group, index) =>
    LEAVE_WORKFLOW_FIELDS.flatMap((field) => (group[field] ?? []).map((value): LeaveWorkflowForeignValue => ({ group: index, field, value }))));
  if (!chosen.length) return [];
  const asked = [...new Map(chosen.map(({ field, value }) => [`${field}:${value}`, { field, value }])).values()];
  const theirs = p.allCompanies ? sql`true` : sql`own.company_id = any(${uuidArrayParam(checkedCompanies(p))})`;
  const has = sql.join([
    ...Object.entries(PLACED_COLUMN).map(([field, column]) => sql`when ${sql.raw(`'${field}'`)} then exists (select 1 from placed where ${sql.raw(`placed.${column}`)} = asked.value::uuid)
      or exists (select 1 from ${LABELS[field as LabelField].table} own where own.id = asked.value::uuid and ${theirs})`),
    sql`when 'employmentTypes' then exists (select 1 from placed where placed.employment_type = asked.value)`,
    sql`when 'gradeIds' then exists (select 1 from people where people.grade_id = asked.value::uuid)`,
    sql`when 'employeeIds' then exists (select 1 from people where people.id = asked.value::uuid)`,
    ...Object.entries(ORG_COLUMN).map(([field, [column]]) => sql`when ${sql.raw(`'${field}'`)} then exists (select 1 from people where ${sql.raw(`people.${column}`)} = asked.value)`),
  ], sql` `);
  const missing = Array.from(await tx.execute<{ field: string; value: string }>(sql`with ${peopleOf(p, false)}, ${placementsOf(false)}
    select asked.field, asked.value from jsonb_to_recordset(${JSON.stringify(asked)}::jsonb) as asked(field text, value text)
    where not (case asked.field ${has} else false end)`));
  const gone = new Set(missing.map(({ field, value }) => `${field}:${value}`));
  return chosen.filter(({ field, value }) => gone.has(`${field}:${value}`));
}

/** The same question for the form, asked when HR changes the companies. */
export async function foreignLeaveWorkflowValues(ctx: SessionContext, p: LeaveWorkflowCompanies & { eligibility: unknown }): Promise<LeaveWorkflowForeignValue[]> {
  const eligibility = cleanLeaveWorkflowEligibility(p.eligibility);
  return withTenant(ctx, (tx) => foreignLeaveWorkflowValuesTx(tx, { ...p, eligibility }), { readOnlySnapshot: true });
}

/** The names behind the values a workflow holds, by `field:value`, as far as this administrator may read them. One statement. */
export async function readLeaveWorkflowValueLabelsTx(tx: Tx, eligibilities: readonly LeaveWorkflowEligibility[]): Promise<Map<string, LeaveWorkflowValue>> {
  const held = (field: LeaveWorkflowField) => [...new Set(eligibilities.flatMap((x) => leaveWorkflowGroups(x).flatMap((group) => group[field] ?? [])))];
  const parts: SQL[] = [];
  for (const field of LEAVE_WORKFLOW_FIELDS) {
    const values = held(field);
    const named = sql.raw(`'${field}'`);
    if (!values.length || field === 'employmentTypes') continue; // an employment type is worded by the screen
    if (field === 'employeeIds') {
      parts.push(sql`select ${named} as field, e.id::text as value, n.full_name as label, e.employee_code as code from public.employment e
        join public.person n on n.id = e.person_id where e.id = any(${uuidArrayParam(values)})`);
    } else if (isLabelField(field)) {
      const { table, label, code } = LABELS[field];
      parts.push(sql`select ${named} as field, v.id::text as value, ${label} as label, ${code} as code from ${table} v where v.id = any(${uuidArrayParam(values)})`);
    } else {
      parts.push(sql`select ${named} as field, o.value, max(o.label) as label, null::text as code from public.profile_option o
        where o.tenant_id = app.current_tenant_id() and o.category = ${ORG_COLUMN[field as OrgField][1]}
          and o.value in (select jsonb_array_elements_text(${JSON.stringify(values)}::jsonb)) group by o.value`);
    }
  }
  if (!parts.length) return new Map();
  const rows = await tx.execute<{ field: string; value: string; label: string; code: string | null }>(sql.join(parts, sql` union all `));
  return new Map(Array.from(rows, ({ field, value, label, code }) => [`${field}:${value}`, { value, label, code: code && code !== label ? code : null }]));
}
