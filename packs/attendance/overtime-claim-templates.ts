/**
 * Board b0cdd1da — OT Claimable Condition: the page's own service (docs/adr/2026-12-28-ot-claimable-condition.md). HR's templates,
 * their order, who matches one, and the record of what decided each request. What an employee may claim is answered by
 * ./overtime-claim.ts and nowhere else.
 *
 * WHO. A template is read by HR of at least one of its companies and changed only by HR of every company it has and gets; All
 * Companies belongs to group-wide HR. Checked here, for a plain refusal, and again by row security (migration 10780). The salary
 * range is shown only to those who may change the template.
 *
 * A SAVE ADDS A VERSION. Versions are never changed, so a request keeps the one that decided it. A save that changes nothing a
 * version holds adds none. The order, the switch and the code belong to the template and have no version.
 */
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../db/client';
import { actorOf, appendEvent } from '../../db/events';
import { overtimeClaimTemplate, overtimeClaimTemplateVersion, overtimeClaimVersionSalary } from '../../db/schema';
import { uuidArrayParam } from '../../db/sql-arrays';
import { actorDisplayNamesTx } from '../../core/actor-display-names';
import { overtimeClaimSchedulesSql } from '../../core/attendance';
import { EMPLOYMENT_STATUSES } from '../../core/employment-status';
import { withAttendanceTenant } from '../../core/module-gate';
import { CONFIRMATION_STATUSES, orgCriteriaPredicate, type OrgCriteria } from '../../core/org-criteria';
import { ORG_ASSIGNMENT_CRITERIA } from '../../core/leave-org-criteria';
import { adminCompaniesTx } from '../../core/read';
import { isAdmin, isGroupAdmin, withEffectiveGrants } from '../../lib/authz-model';
import { isCalendarDate } from '../../lib/calendar-date';
import { pgErrorDetail, pgSqlState } from '../../lib/db-error';
import { todayInKualaLumpur } from '../../lib/hr-date';
import { PERSONNEL_EMPLOYMENT_TYPES } from '../../lib/personnel-choice-vocabulary';
import {
  OVERTIME_CLAIM_ENTITLEMENTS, OVERTIME_CLAIM_FILTERS, OVERTIME_CLAIM_ID_FILTERS, overtimeClaimNeedsLegalNote,
  type OvertimeClaimCriteria, type OvertimeClaimEntitlement, type OvertimeClaimField, type OvertimeClaimFilter, type OvertimeClaimTemplateInput,
} from '../../lib/overtime-claim';
import { packFor } from '../../localization/registry';
import { SELECTION_MATCH_CAP, listToilPolicies, searchEmployeesByCriteriaTx, type SelectionSearchResult } from '../leave/service';

export type OvertimeClaimTemplateErrorCode = 'permission' | 'stale' | 'invalid' | 'codeTaken' | 'limit' | 'missing';
/** A plain refusal the page explains. `field`: the part of the form to correct. */
export class OvertimeClaimTemplateError extends Error {
  constructor(readonly code: OvertimeClaimTemplateErrorCode, readonly field?: OvertimeClaimField) {
    super(`OT Claimable Condition: ${code}${field ? ` (${field})` : ''}`);
    this.name = 'OvertimeClaimTemplateError';
  }
}
const invalid = (field: OvertimeClaimField) => new OvertimeClaimTemplateError('invalid', field);

const PAGE = 50, VALUES_MAX = 500, NAMES_SHOWN = 3;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const like = (text: string) => '%' + text.replace(/[\\%_]/g, '\\$&') + '%';

// ── Who ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

type Administrator = { ctx: SessionContext & { userId: string }; everywhere: boolean };
function administrator(session: SessionContext): Administrator {
  const ctx = withEffectiveGrants({ ...session, roles: session.roles?.slice(), grants: session.grants?.map((grant) => ({ ...grant })) });
  if (!ctx.userId || !isAdmin({ ...ctx, roles: ctx.roles ?? (ctx.grants ?? []).map((grant) => grant.role) })) throw new OvertimeClaimTemplateError('permission');
  return { ctx: { ...ctx, userId: ctx.userId }, everywhere: isGroupAdmin(ctx) };
}
type Scope = { allCompanies: boolean; companyIds: readonly string[] };
const mayChange = (who: Administrator, administered: ReadonlySet<string>, scope: Scope) =>
  who.everywhere || (!scope.allCompanies && scope.companyIds.every((id) => administered.has(id)));
/** Row security said no (42501), the 100 limit, a code in use or a version somebody else saved first; anything else is a fault. */
function explained(error: unknown): never {
  if (error instanceof OvertimeClaimTemplateError) throw error;
  const state = pgSqlState(error), { constraint } = pgErrorDetail(error);
  if (state === '42501') throw new OvertimeClaimTemplateError('permission');
  if (state === '23505' && constraint === 'overtime_claim_template_code_uq') throw new OvertimeClaimTemplateError('codeTaken', 'code');
  if (state === '23505' && constraint === 'overtime_claim_template_version_number_uq') throw new OvertimeClaimTemplateError('stale');
  if (state === '23514' && constraint === 'overtime_claim_template_active_max') throw new OvertimeClaimTemplateError('limit');
  throw error;
}

// ── What the form sent ───────────────────────────────────────────────────────────────────────────────────────────────

const text = (value: unknown, max: number, field: OvertimeClaimField, required: boolean): string => {
  const out = typeof value === 'string' ? value.trim() : '';
  if (typeof value !== 'string' || out.length > max || (required && !out)) throw invalid(field);
  return out;
};
const ids = (value: unknown, field: OvertimeClaimField): string[] => {
  if (!Array.isArray(value) || value.length > VALUES_MAX || value.some((id) => typeof id !== 'string' || !UUID.test(id))) throw invalid(field);
  return [...new Set((value as string[]).map((id) => id.toLowerCase()))].sort();
};
/** Only the filters the panel offers, with values of the right kind. Anything else is refused and never dropped: a condition that
 *  went missing on the way in would match more employees than HR chose. */
function criteriaOf(raw: unknown): OvertimeClaimCriteria {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) throw invalid('filters');
  const out: OvertimeClaimCriteria = {};
  for (const [name, value] of Object.entries(raw).sort(([a], [b]) => a.localeCompare(b))) {
    const filter = OVERTIME_CLAIM_FILTERS.find((known) => known === name);
    if (!filter || !Array.isArray(value) || value.length > VALUES_MAX || value.some((v) => typeof v !== 'string' || !v.trim() || v.length > 200)) throw invalid('filters');
    const values = [...new Set(value as string[])].sort();
    const fixed: readonly string[] | null = filter === 'employmentTypes' ? PERSONNEL_EMPLOYMENT_TYPES : filter === 'employmentStatuses' ? EMPLOYMENT_STATUSES : filter === 'confirmationStatuses' ? CONFIRMATION_STATUSES : null;
    if (fixed ? values.some((v) => !fixed.includes(v)) : OVERTIME_CLAIM_ID_FILTERS.includes(filter) && values.some((v) => !UUID.test(v))) throw invalid('filters');
    if (values.length > 0) out[filter] = values;
  }
  return out;
}
/** "3500", "3,500" and "3,500.00" are one amount; empty is an open end. */
function amount(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 40) throw invalid('salary');
  const plain = value.replace(/[\s,]/g, '');
  if (!plain) return null;
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(plain)) throw invalid('salary');
  const [whole, cents = ''] = plain.split('.');
  return `${whole.replace(/^0+(?=\d)/, '')}.${cents.padEnd(2, '0')}`;
}
const cents = (value: string) => BigInt(value.replace('.', ''));
export type OvertimeClaimSalaryRange = { from: string | null; to: string | null; currency: string };
function salaryOf(input: Pick<OvertimeClaimTemplateInput, 'salaryFrom' | 'salaryTo' | 'salaryCurrency'>): OvertimeClaimSalaryRange | null {
  const from = amount(input.salaryFrom), to = amount(input.salaryTo);
  if (from === null && to === null) return null;
  if (typeof input.salaryCurrency !== 'string' || !/^[A-Z]{3}$/.test(input.salaryCurrency) || (from !== null && to !== null && cents(from) > cents(to))) throw invalid('salary');
  return { from, to, currency: input.salaryCurrency };
}
type Conditions = Scope & { companyIds: string[]; criteria: OvertimeClaimCriteria; shiftIds: string[]; scheduleGroupIds: string[]; salary: OvertimeClaimSalaryRange | null };
type Content = Conditions & { name: string; description: string | null; entitlement: OvertimeClaimEntitlement };
function conditionsOf(input: Omit<OvertimeClaimTemplateInput, 'code' | 'name' | 'description' | 'entitlement' | 'legalNoteChecked'>): Conditions {
  if (input == null || typeof input !== 'object' || typeof input.allCompanies !== 'boolean') throw invalid('companies');
  const companyIds = input.allCompanies ? [] : ids(input.companyIds, 'companies');
  if (!input.allCompanies && companyIds.length === 0) throw invalid('companies');
  return {
    allCompanies: input.allCompanies, companyIds, criteria: criteriaOf(input.criteria),
    shiftIds: ids(input.shiftIds, 'schedule'), scheduleGroupIds: ids(input.scheduleGroupIds, 'schedule'), salary: salaryOf(input),
  };
}

// ── The list ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** `hidden`: a range is set, and this reader does not administer every company of the template. */
export type OvertimeClaimSalaryView = OvertimeClaimSalaryRange | 'hidden' | null;
export type OvertimeClaimTemplateRow = {
  id: string; versionId: string; version: number; code: string; name: string; active: boolean; entitlement: OvertimeClaimEntitlement;
  /** The place among the templates this reader sees, and the ones beside it whatever the filters; null at either end. */
  place: number; aboveId: string | null; belowId: string | null;
  allCompanies: boolean; companyNames: string[]; companyCount: number;
  criteria: OvertimeClaimCriteria; shiftIds: string[]; scheduleGroupIds: string[]; salary: OvertimeClaimSalaryView;
  /** The legal note applies and nobody has ticked that it was checked. */
  legalNoteOpen: boolean; writable: boolean;
};
export type OvertimeClaimCompany = { id: string; name: string; currency: string };
/** What the ids and label values of the rows are called, by filter, plus `shiftIds` and `scheduleGroupIds`. A value that is missing
 *  is no longer on its list. */
export type OvertimeClaimLabels = Partial<Record<OvertimeClaimFilter | 'shiftIds' | 'scheduleGroupIds', { value: string; label: string }[]>>;
export type OvertimeClaimTemplateList = {
  rows: OvertimeClaimTemplateRow[]; labels: OvertimeClaimLabels; companies: { id: string; name: string }[];
  /** Ask with it for the rows after these; null on the last page. */
  next: number | null; any: boolean;
};

type ListRow = {
  id: string; code: string; position: number; active: boolean; all_companies: boolean; company_ids: string[]; place: number; above: string | null; below: string | null;
  version_id: string; number: number; name: string; entitlement: OvertimeClaimEntitlement; criteria: OvertimeClaimCriteria; shift_ids: string[]; schedule_group_ids: string[];
  has_salary_range: boolean; legal_note_open: boolean; min_amount: string | null; max_amount: string | null; currency: string | null; company_names: string[] | null;
};
const salaryView = (row: Pick<ListRow, 'has_salary_range' | 'min_amount' | 'max_amount' | 'currency'>): OvertimeClaimSalaryView =>
  !row.has_salary_range ? null : row.currency === null ? 'hidden' : { from: row.min_amount, to: row.max_amount, currency: row.currency };

/** One page of the ordered list: the companies, the rows and what their conditions are called; three statements. */
export function listOvertimeClaimTemplates(session: SessionContext, p: { search?: string; companyId?: string; status?: 'active' | 'inactive'; after?: number } = {}): Promise<OvertimeClaimTemplateList> {
  const who = administrator(session);
  const search = (typeof p.search === 'string' ? p.search : '').trim().slice(0, 120);
  return withAttendanceTenant(who.ctx, async (tx) => {
    const companies = await adminCompaniesTx(tx), administered = new Set(companies.map((company) => company.id));
    const company = p.companyId && administered.has(p.companyId) ? p.companyId : null;
    const conditions: SQL[] = [sql`true`];
    if (search) conditions.push(sql`(seen.code ilike ${like(search)} or v.name ilike ${like(search)})`);
    if (company) conditions.push(sql`(seen.all_companies or ${company}::uuid=any(seen.company_ids))`);
    if (p.status === 'active' || p.status === 'inactive') conditions.push(sql`seen.active=${p.status === 'active'}`);
    if (p.after !== undefined && Number.isSafeInteger(p.after)) conditions.push(sql`seen.position>${p.after}`);
    const rows = Array.from(await tx.execute<ListRow>(sql`
      with seen as (select t.id,t.code,t.position,t.active,t.current_version_id,t.all_companies,t.company_ids,
          row_number() over (order by t.position)::int as place,lag(t.id) over (order by t.position) as above,lead(t.id) over (order by t.position) as below
        from overtime_claim_template t where t.tenant_id=${who.ctx.tenantId}::uuid and t.deleted_at is null)
      select seen.id::text,seen.code,seen.position,seen.active,seen.all_companies,to_jsonb(seen.company_ids) as company_ids,seen.place,seen.above::text,seen.below::text,
        v.id::text as version_id,v.number,v.name,v.entitlement,v.criteria,to_jsonb(v.shift_ids) as shift_ids,to_jsonb(v.schedule_group_ids) as schedule_group_ids,v.has_salary_range,
        v.entitlement in ('leave','none') and v.legal_note_confirmed_at is null as legal_note_open,r.min_amount::text,r.max_amount::text,r.currency,
        (select jsonb_agg(n.legal_name order by n.legal_name) from (select c.legal_name from company c where c.id=any(seen.company_ids) order by c.legal_name limit ${NAMES_SHOWN}) n) as company_names
      from seen join overtime_claim_template_version v on v.id=seen.current_version_id
      left join overtime_claim_version_salary r on r.version_id=v.id
      where ${sql.join(conditions, sql` and `)} order by seen.position limit ${PAGE + 1}`));
    const page = rows.slice(0, PAGE);
    return {
      companies, next: rows.length > PAGE ? page[page.length - 1].position : null, any: rows.length > 0,
      labels: await labelsTx(tx, page.map((row) => ({ criteria: row.criteria, shiftIds: row.shift_ids, scheduleGroupIds: row.schedule_group_ids }))),
      rows: page.map((row) => ({
        id: row.id, versionId: row.version_id, version: row.number, code: row.code, name: row.name, active: row.active, entitlement: row.entitlement,
        place: row.place, aboveId: row.above, belowId: row.below, allCompanies: row.all_companies, companyNames: row.company_names ?? [], companyCount: row.company_ids.length,
        criteria: row.criteria, shiftIds: row.shift_ids, scheduleGroupIds: row.schedule_group_ids, salary: salaryView(row), legalNoteOpen: row.legal_note_open,
        writable: mayChange(who, administered, { allCompanies: row.all_companies, companyIds: row.company_ids }),
      })),
    };
  }, { readOnlySnapshot: true });
}

/** The names behind the conditions of one page of templates, in one statement. */
async function labelsTx(tx: Tx, conditions: readonly { criteria: OvertimeClaimCriteria; shiftIds: readonly string[]; scheduleGroupIds: readonly string[] }[]): Promise<OvertimeClaimLabels> {
  const wanted = (values: (condition: (typeof conditions)[number]) => readonly string[] | undefined) => [...new Set(conditions.flatMap((condition) => values(condition) ?? []))];
  const records: [keyof OvertimeClaimLabels, SQL][] = [
    ['departmentIds', sql`select x.id,coalesce(nullif(btrim(x.label),''),x.name) from department x`],
    ['positionIds', sql`select x.id,coalesce(nullif(btrim(x.label),''),x.title) from position x`],
    ['businessUnitIds', sql`select x.id,coalesce(nullif(btrim(x.label),''),x.name) from business_unit x`],
    ['costCenterIds', sql`select x.id,coalesce(nullif(btrim(x.label),''),x.name) from cost_center x`],
    ['gradeIds', sql`select x.id,x.name from job_grade x`],
    ['workLocationIds', sql`select x.id,x.name from location x`],
    ['shiftIds', sql`select x.id,x.name from shift x`],
    ['scheduleGroupIds', sql`select x.id,coalesce(nullif(btrim(x.label),''),x.name) from attendance_rule x`],
  ];
  const parts = records.flatMap(([key, source]) => {
    const asked = wanted((condition) => (key === 'shiftIds' ? condition.shiftIds : key === 'scheduleGroupIds' ? condition.scheduleGroupIds : condition.criteria[key]));
    return asked.length > 0 ? [sql`select ${key}::text as filter,n.id::text as value,n.label from (${source} where x.id=any(${uuidArrayParam(asked)})) n(id,label)`] : [];
  });
  const options = ORG_ASSIGNMENT_CRITERIA.flatMap(({ key, category }) => wanted((condition) => condition.criteria[key]).map((value) => ({ filter: key, category, value })));
  if (options.length > 0) parts.push(sql`select o.filter,o.value,p.label from jsonb_to_recordset(${JSON.stringify(options)}::jsonb) o(filter text,category text,value text)
    join profile_option p on p.category=o.category and p.value=o.value`);
  const out: OvertimeClaimLabels = {};
  if (parts.length === 0) return out;
  for (const row of await tx.execute<{ filter: keyof OvertimeClaimLabels; value: string; label: string }>(sql`select filter,value,label from (${sql.join(parts, sql` union all `)}) named order by filter,label,value`))
    (out[row.filter] ??= []).push({ value: row.value, label: row.label });
  return out;
}

// ── One template ─────────────────────────────────────────────────────────────────────────────────────────────────────

export type OvertimeClaimTemplateDetail = Omit<OvertimeClaimTemplateRow, 'place' | 'aboveId' | 'belowId' | 'companyNames' | 'companyCount' | 'legalNoteOpen'> & {
  description: string | null; companyIds: string[]; legalNote: { by: string | null; at: string } | null;
};
export type OvertimeClaimForm = {
  /** Null for a new template. */
  template: OvertimeClaimTemplateDetail | null;
  /** The companies this administrator can choose, in use today. */
  companies: OvertimeClaimCompany[];
  /** The companies of the template that this administrator cannot choose (not theirs, or archived), by name. */
  otherCompanies: { id: string; name: string }[];
  /** Whether this administrator may choose All Companies. */
  everywhere: boolean;
  shifts: { id: string; name: string }[]; scheduleGroups: { id: string; name: string }[];
  labels: OvertimeClaimLabels;
};
/** Everything the form opens with. Null when the template does not exist or is not this administrator's to see. */
export function overtimeClaimForm(session: SessionContext, templateId: string | null): Promise<OvertimeClaimForm | null> {
  const who = administrator(session);
  return withAttendanceTenant(who.ctx, async (tx) => {
    if (templateId !== null && !UUID.test(templateId)) return null;
    const administered = new Set((await adminCompaniesTx(tx)).map((company) => company.id));
    const row = templateId === null ? null : await templateTx(tx, who.ctx, templateId);
    if (templateId !== null && !row) return null;
    const lists = Array.from(await tx.execute<{ kind: 'company' | 'shift' | 'group'; id: string; name: string; currency: string | null; open: boolean }>(sql`
      select 'company' as kind,c.id::text,c.legal_name as name,c.currency,c.archived_at is null as open from company c where c.id=any(${uuidArrayParam([...new Set([...administered, ...(row?.company_ids ?? [])])])})
      union all select 'shift',s.id::text,s.name,null,s.archived_at is null from shift s where s.archived_at is null or s.id=any(${uuidArrayParam(row?.shift_ids ?? [])})
      union all select 'group',g.id::text,coalesce(nullif(btrim(g.label),''),g.name),null,g.status='active' from attendance_rule g where g.status='active' or g.id=any(${uuidArrayParam(row?.schedule_group_ids ?? [])})
      order by 1,3,2`));
    const listed = (kind: 'shift' | 'group') => lists.filter((entry) => entry.kind === kind).map(({ id, name }) => ({ id, name }));
    const companies = lists.filter((entry) => entry.kind === 'company'), choosable = companies.filter((entry) => entry.open && administered.has(entry.id));
    const names = row?.legal_note_confirmed_by ? await actorDisplayNamesTx(tx, [row.legal_note_confirmed_by]) : null;
    return {
      companies: choosable.map(({ id, name, currency }) => ({ id, name, currency: currency ?? '' })),
      otherCompanies: row ? companies.filter((entry) => !choosable.includes(entry) && row.company_ids.includes(entry.id)).map(({ id, name }) => ({ id, name })) : [],
      everywhere: who.everywhere, shifts: listed('shift'), scheduleGroups: listed('group'),
      labels: row ? await labelsTx(tx, [{ criteria: row.criteria, shiftIds: [], scheduleGroupIds: [] }]) : {},
      template: row ? {
        id: row.id, versionId: row.version_id, version: row.number, code: row.code, name: row.name, description: row.description, active: row.active, entitlement: row.entitlement,
        allCompanies: row.all_companies, companyIds: row.company_ids, criteria: row.criteria, shiftIds: row.shift_ids, scheduleGroupIds: row.schedule_group_ids, salary: salaryView(row),
        writable: mayChange(who, administered, { allCompanies: row.all_companies, companyIds: row.company_ids }),
        legalNote: row.legal_note_confirmed_at ? { by: names?.get(row.legal_note_confirmed_by!) ?? null, at: row.legal_note_confirmed_at } : null,
      } : null,
    };
  }, { readOnlySnapshot: true });
}
type DetailRow = Omit<ListRow, 'position' | 'place' | 'above' | 'below' | 'company_names' | 'legal_note_open'> & {
  description: string | null; legal_note_confirmed_by: string | null; legal_note_confirmed_at: string | null;
};
async function templateTx(tx: Tx, ctx: SessionContext, id: string): Promise<DetailRow | null> {
  const [row] = await tx.execute<DetailRow>(sql`select t.id::text,t.code,t.active,t.all_companies,to_jsonb(t.company_ids) as company_ids,v.id::text as version_id,v.number,v.name,v.description,
      v.entitlement,v.criteria,to_jsonb(v.shift_ids) as shift_ids,to_jsonb(v.schedule_group_ids) as schedule_group_ids,v.has_salary_range,r.min_amount::text,r.max_amount::text,r.currency,
      v.legal_note_confirmed_by::text,to_char(v.legal_note_confirmed_at at time zone 'Asia/Kuala_Lumpur','YYYY-MM-DD') as legal_note_confirmed_at
    from overtime_claim_template t join overtime_claim_template_version v on v.id=t.current_version_id
    left join overtime_claim_version_salary r on r.version_id=v.id
    where t.tenant_id=${ctx.tenantId}::uuid and t.id=${id}::uuid and t.deleted_at is null`);
  return row ?? null;
}
/** The template to change: it exists, this administrator may change it, and it still says what the screen showed. */
async function changeableTx(tx: Tx, who: Administrator, p: { id: string; versionId: string }): Promise<{ row: DetailRow; administered: Set<string> }> {
  if (!UUID.test(p.id) || !UUID.test(p.versionId)) throw new OvertimeClaimTemplateError('missing');
  const administered = new Set((await adminCompaniesTx(tx)).map((company) => company.id)), row = await templateTx(tx, who.ctx, p.id);
  if (!row) throw new OvertimeClaimTemplateError('missing');
  if (!mayChange(who, administered, { allCompanies: row.all_companies, companyIds: row.company_ids })) throw new OvertimeClaimTemplateError('permission');
  if (row.version_id !== p.versionId.toLowerCase()) throw new OvertimeClaimTemplateError('stale');
  return { row, administered };
}

// ── Changes ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Never the salary figures: more people read the Audit Trail than may read a range. */
const recorded = (code: string, content: Content) => ({
  code, name: content.name, entitlement: content.entitlement, companies: content.allCompanies ? 'all' : content.companyIds, filters: content.criteria,
  shiftIds: content.shiftIds, scheduleGroupIds: content.scheduleGroupIds, salaryRange: content.salary ? 'set' : 'none',
});
const event = (tx: Tx, ctx: SessionContext, id: string, name: string, payload: Record<string, unknown>) =>
  appendEvent(tx, { tenantId: ctx.tenantId, aggregateType: 'overtime-claim-template', aggregateId: id, eventType: `overtime-claim-template.${name}`, actor: actorOf(ctx), payload });
const contentOf = (row: DetailRow): Content => ({
  name: row.name, description: row.description, entitlement: row.entitlement, allCompanies: row.all_companies, companyIds: [...row.company_ids].sort(), criteria: criteriaOf(row.criteria),
  shiftIds: [...row.shift_ids].sort(), scheduleGroupIds: [...row.schedule_group_ids].sort(),
  salary: row.has_salary_range && row.currency !== null ? { from: row.min_amount, to: row.max_amount, currency: row.currency } : null,
});

/**
 * Creates a template (last in the list and switched off) or saves the next version of one. `active` switches an existing one in
 * the same save. HR's tick on the legal note is kept with the version it was given for: a changed version needs it again.
 */
export function saveOvertimeClaimTemplate(session: SessionContext, p: {
  template: { id: string; versionId: string; active: boolean } | null; input: OvertimeClaimTemplateInput;
}): Promise<{ id: string; version: number; newVersion: boolean }> {
  const who = administrator(session), { ctx } = who, { input } = p;
  if (input == null || typeof input !== 'object') throw invalid('name');
  const code = text(input.code, 40, 'code', true);
  if (!OVERTIME_CLAIM_ENTITLEMENTS.includes(input.entitlement)) throw invalid('entitlement');
  const content: Content = {
    name: text(input.name, 120, 'name', true), description: text(input.description, 500, 'description', false) || null, entitlement: input.entitlement, ...conditionsOf(input),
  };
  const ticked = input.legalNoteChecked === true && overtimeClaimNeedsLegalNote(content.entitlement);
  return withAttendanceTenant(ctx, async (tx) => {
    const current = p.template ? await changeableTx(tx, who, p.template) : null;
    const administered = current?.administered ?? new Set((await adminCompaniesTx(tx)).map((company) => company.id));
    if (!mayChange(who, administered, content)) throw new OvertimeClaimTemplateError('permission', 'companies');
    const before = current ? contentOf(current.row) : null;
    const newVersion = !before || !isDeepStrictEqual(before, content) || (ticked && !current!.row.legal_note_confirmed_at);
    const id = current?.row.id ?? randomUUID(), number = current ? current.row.number + (newVersion ? 1 : 0) : 1;
    const versionId = newVersion ? randomUUID() : current!.row.version_id;
    if (!current) {
      await tx.insert(overtimeClaimTemplate).values({ id, tenantId: ctx.tenantId, code, currentVersionId: versionId, allCompanies: content.allCompanies, companyIds: content.companyIds, createdBy: ctx.userId, updatedBy: ctx.userId });
    }
    if (newVersion) {
      const { salary, ...rest } = content;
      await tx.insert(overtimeClaimTemplateVersion).values({
        id: versionId, tenantId: ctx.tenantId, templateId: id, number, ...rest, criteria: rest.criteria as Record<string, string[]>, hasSalaryRange: salary !== null,
        legalNoteConfirmedBy: ticked ? ctx.userId : null, legalNoteConfirmedAt: ticked ? sql`now()` : null, createdBy: ctx.userId,
      });
      if (salary) await tx.insert(overtimeClaimVersionSalary).values({ versionId, tenantId: ctx.tenantId, minAmount: salary.from, maxAmount: salary.to, currency: salary.currency });
    }
    if (current) {
      const active = p.template!.active === true;
      if (!newVersion && code === current.row.code && active === current.row.active) return { id, version: number, newVersion };
      await updateTx(tx, ctx, current.row, { code, active, currentVersionId: versionId, allCompanies: content.allCompanies, companyIds: content.companyIds });
      if (newVersion || code !== current.row.code) await event(tx, ctx, id, 'updated', {
        version: number, before: recorded(current.row.code, before!), after: recorded(code, content), salaryRangeChanged: !isDeepStrictEqual(before!.salary, content.salary), legalNoteChecked: newVersion ? ticked : !!current.row.legal_note_confirmed_at,
      });
      if (active !== current.row.active) await event(tx, ctx, id, active ? 'enabled' : 'disabled', { code, name: content.name, version: number });
    } else {
      await event(tx, ctx, id, 'created', { version: number, after: recorded(code, content), legalNoteChecked: ticked });
    }
    return { id, version: number, newVersion };
  }).catch(explained);
}
/** Changes the row the administrator looked at, or refuses: somebody saved, deleted or re-assigned it in between. */
async function updateTx(tx: Tx, ctx: SessionContext, row: Pick<DetailRow, 'id' | 'version_id'>, values: Partial<typeof overtimeClaimTemplate.$inferInsert>) {
  const changed = await tx.update(overtimeClaimTemplate).set({ ...values, updatedBy: ctx.userId, updatedAt: sql`now()` })
    .where(and(eq(overtimeClaimTemplate.id, row.id), eq(overtimeClaimTemplate.currentVersionId, row.version_id), isNull(overtimeClaimTemplate.deletedAt))).returning({ id: overtimeClaimTemplate.id });
  if (changed.length !== 1) throw new OvertimeClaimTemplateError('stale');
}
export function setOvertimeClaimTemplateActive(session: SessionContext, p: { id: string; versionId: string; active: boolean }): Promise<void> {
  const who = administrator(session);
  return withAttendanceTenant(who.ctx, async (tx) => {
    const { row } = await changeableTx(tx, who, p);
    if (row.active === p.active) return;
    await updateTx(tx, who.ctx, row, { active: p.active === true });
    await event(tx, who.ctx, row.id, p.active ? 'enabled' : 'disabled', { code: row.code, name: row.name, version: row.number });
  }).catch(explained);
}
/** Leaves the list and frees its code and its place. The template and its versions stay for the requests they decided. */
export function deleteOvertimeClaimTemplate(session: SessionContext, p: { id: string; versionId: string }): Promise<void> {
  const who = administrator(session);
  return withAttendanceTenant(who.ctx, async (tx) => {
    const { row } = await changeableTx(tx, who, p);
    await updateTx(tx, who.ctx, row, { deletedBy: who.ctx.userId, deletedAt: sql`now()` as unknown as Date });
    await event(tx, who.ctx, row.id, 'deleted', { version: row.number, before: recorded(row.code, contentOf(row)) });
  }).catch(explained);
}
/** One place up or down, past the template the administrator saw beside it. The database moves it, and refuses when the list has
 *  changed since. */
export function moveOvertimeClaimTemplate(session: SessionContext, p: { id: string; neighbourId: string; up: boolean }): Promise<void> {
  const who = administrator(session);
  if (!UUID.test(p.id) || !UUID.test(p.neighbourId)) throw new OvertimeClaimTemplateError('missing');
  return withAttendanceTenant(who.ctx, async (tx) => {
    const [moved] = await tx.execute<{ ok: boolean }>(sql`select app.overtime_claim_template_move(${p.id}::uuid,${p.neighbourId}::uuid,${p.up === true}) as ok`);
    if (!moved?.ok) throw new OvertimeClaimTemplateError('stale');
    await event(tx, who.ctx, p.id, 'moved', { direction: p.up ? 'up' : 'down', past: p.neighbourId });
  }).catch(explained);
}

// ── Who matches ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The companies a check or a search is about: all in use, for group-wide HR; else every one asked for must be this administrator's. */
async function companiesTx(tx: Tx, who: Administrator, scope: Scope): Promise<{ id: string; name: string; country: string; currency: string | null }[]> {
  if (scope.allCompanies && !who.everywhere) throw new OvertimeClaimTemplateError('permission', 'companies');
  const administered = await adminCompaniesTx(tx), asked = scope.allCompanies ? administered.map((company) => company.id) : [...scope.companyIds];
  if (!mayChange(who, new Set(administered.map((company) => company.id)), { allCompanies: false, companyIds: asked })) throw new OvertimeClaimTemplateError('permission', 'companies');
  return Array.from(await tx.execute<{ id: string; name: string; country: string; currency: string | null }>(sql`select c.id::text,c.legal_name as name,c.country,c.currency from company c
    where c.id=any(${uuidArrayParam(asked)}) and c.archived_at is null order by c.legal_name,c.id`));
}

export type OvertimeClaimCount = { count: number; capped: boolean };
export type OvertimeClaimCheck = {
  /** Employees who match today. */
  matched: OvertimeClaimCount;
  /** Of them, those whose recorded monthly wages (basic and fixed allowances) are at or below the overtime ceiling of their company. */
  mayBeProtected: OvertimeClaimCount;
  /** Employees who meet every other condition and have no salary on record: they never match a range. */
  noSalary: OvertimeClaimCount;
  /** The ceilings behind `mayBeProtected`, in the currency of the law. Recorded wages in another currency count as well: nobody can say they are above. */
  ceilings: { amount: string; currency: string }[];
  /** The companies where employees cannot ask for Replacement Credit. */
  withoutCredit: { names: string[]; count: number };
};
const capped = (value: number): OvertimeClaimCount => ({ count: Math.min(value, SELECTION_MATCH_CAP), capped: value > SELECTION_MATCH_CAP });

/**
 * "Check matches": how many employees the conditions on the form match today, saved or not, and how many of them the overtime law may
 * protect. One statement counts them whatever the number of employees; the wages stay in the database, which answers yes or no. The
 * protection is worked out as D3 does it. This page cannot see who does work that is protected at any wage.
 */
export async function checkOvertimeClaimMatches(session: SessionContext, input: Omit<OvertimeClaimTemplateInput, 'code' | 'name' | 'description' | 'entitlement' | 'legalNoteChecked'>): Promise<OvertimeClaimCheck> {
  const who = administrator(session), wanted = conditionsOf(input), today = todayInKualaLumpur();
  const found = await withAttendanceTenant(who.ctx, async (tx) => {
    const companies = await companiesTx(tx, who, wanted);
    const ceilingOf = new Map<string, string | null>();
    for (const country of new Set(companies.map((company) => company.country))) {
      const ceiling = (await packFor(country)?.payroll.loadRuleset(tx, { asOf: today }))?.ot?.wageCeiling;
      ceilingOf.set(country, typeof ceiling === 'number' && Number.isFinite(ceiling) ? ceiling.toFixed(2) : null);
    }
    const day = wanted.shiftIds.length > 0 || wanted.scheduleGroupIds.length > 0 ? await overtimeClaimSchedulesSql(tx, today) : null;
    const { salary } = wanted, companyIds = uuidArrayParam(companies.map((company) => company.id));
    const ceilings = '{' + companies.map((company) => ceilingOf.get(company.country) ?? 'null').join(',') + '}';
    const [row] = await tx.execute<{ matched: number; protected: number; no_salary: number }>(sql`
      with wages as materialized (select w.employee,w.recorded,w.in_range,w.may_be_protected
          from app.overtime_claim_check_wages(${companyIds},${ceilings}::numeric[],${salary?.from ?? null}::numeric,${salary?.to ?? null}::numeric,${salary?.currency ?? null}::text,${today}::date) w),
        met as (select coalesce(w.recorded,false) as recorded,${salary ? sql`coalesce(w.in_range,false)` : sql`true`} as matched,coalesce(w.may_be_protected,false) as may_be_protected
          from employment left join wages w on w.employee=employment.id ${day ? day.join : sql``}
          where employment.company_id=any(${companyIds}) and ${orgCriteriaPredicate({ criteria: wanted.criteria as OrgCriteria, asOf: today, endedOnDateExcluded: true })}
            ${wanted.shiftIds.length > 0 ? sql`and ${day!.shiftId}=any(${uuidArrayParam(wanted.shiftIds)})` : sql``}
            ${wanted.scheduleGroupIds.length > 0 ? sql`and ${day!.scheduleGroupId}=any(${uuidArrayParam(wanted.scheduleGroupIds)})` : sql``})
      select count(*) filter (where matched)::int as matched,count(*) filter (where matched and may_be_protected)::int as protected,count(*) filter (where not recorded)::int as no_salary from met`);
    const shown = companies.flatMap((company) => { const amount = ceilingOf.get(company.country); return amount ? [{ amount, currency: packFor(company.country)!.payroll.overtimeCeilingCurrency }] : []; });
    return { companies, row, ceilings: [...new Map(shown.map((ceiling) => [`${ceiling.currency} ${ceiling.amount}`, ceiling] as const)).values()] };
  }, { readOnlySnapshot: true }).catch(explained);
  const policies = new Map((await listToilPolicies(who.ctx, found.companies.map((company) => company.id))).map((policy) => [policy.companyId, policy]));
  const without = found.companies.filter((company) => { const policy = policies.get(company.id); return !policy?.enabled || !policy.employeeRequestEnabled; });
  return {
    matched: capped(found.row?.matched ?? 0), mayBeProtected: capped(found.row?.protected ?? 0), noSalary: capped(found.row?.no_salary ?? 0), ceilings: found.ceilings,
    withoutCredit: { names: without.slice(0, NAMES_SHOWN).map((company) => company.name), count: without.length },
  };
}

/** One page of the Select Eligible Employees panel (core/employee-selection.ts) for a template: the filters are the selection. */
export function searchOvertimeClaimEmployees(session: SessionContext, p: { allCompanies: boolean; companyIds: string[]; filter: { search?: unknown; criteria?: unknown }; after?: unknown }): Promise<SelectionSearchResult> {
  const who = administrator(session), criteria = criteriaOf(p.filter?.criteria ?? {}) as OrgCriteria;
  const scope: Scope = { allCompanies: p.allCompanies === true, companyIds: p.allCompanies === true ? [] : ids(p.companyIds, 'companies') };
  return withAttendanceTenant(who.ctx, async (tx) => {
    const companies = await companiesTx(tx, who, scope);
    return searchEmployeesByCriteriaTx(tx, { companyIds: companies.map((company) => company.id), criteria, search: p.filter?.search, after: p.after, asOf: todayInKualaLumpur() });
  }, { readOnlySnapshot: true }).catch(explained);
}

// ── The record ───────────────────────────────────────────────────────────────────────────────────────────────────────

export type OvertimeClaimApplicationKind = 'overtime' | 'replacement';
export type OvertimeClaimApplicationRow = {
  /** The request, or for Replacement Credit one worked date of it. */
  id: string; workedDate: string; submittedAt: string; status: string; employee: string; employeeCode: string | null; company: string;
  /** Null: filed before this check, or by a version of the system without it. */
  decision: {
    entitlement: OvertimeClaimEntitlement; result: 'allowed' | 'pay_kept'; matched: boolean;
    /** Null when no template matched, or when it belongs to companies this reader does not manage. */
    template: { code: string; name: string; version: number } | null; shift: string | null; scheduleGroup: string | null;
  } | null;
};
export type OvertimeClaimApplicationPage = { rows: OvertimeClaimApplicationRow[]; next: { date: string; id: string } | null };

/** Overtime requests or Replacement Credit requests of `from` and later, newest worked date first, with what decided each. One statement;
 *  the employees come from the companies asked for that this administrator manages. The page is cut first and its rows
 *  and their decisions are read after: the row rules of an overtime request cost too much to ask for every request of the period. */
export function listOvertimeClaimApplications(session: SessionContext, p: {
  kind: OvertimeClaimApplicationKind; companyIds: readonly string[]; from: string; to?: string | null; search?: string; after?: { date: string; id: string } | null;
}): Promise<OvertimeClaimApplicationPage> {
  const who = administrator(session), search = (typeof p.search === 'string' ? p.search : '').trim().slice(0, 100);
  if (!isCalendarDate(p.from) || (p.to && !isCalendarDate(p.to)) || (p.after && (!isCalendarDate(p.after.date) || !UUID.test(p.after.id)))) throw new RangeError('Choose valid dates.');
  return withAttendanceTenant(who.ctx, async (tx) => {
    const administered = await adminCompaniesTx(tx), asked = administered.filter((company) => p.companyIds.includes(company.id)).map((company) => company.id);
    if (asked.length === 0) return { rows: [], next: null };
    const overtime = p.kind !== 'replacement', after = p.after ?? null;
    const shown = overtime
      ? sql`keys as materialized (select k.request from app.overtime_claim_application_keys(array(select people.id from people),${p.from}::date,${p.to || null}::date,
            ${after?.date ?? null}::date,${after?.id ?? null}::uuid,${PAGE + 1}) k),
        page as materialized (select q.id,null::uuid as request_id,q.attendance_date as on_date,q.created_at,q.status::text as status,people.full_name,people.employee_code,people.legal_name
          from keys join attendance_correction q on q.id=keys.request join people on people.id=q.employment_id)`
      : sql`page as materialized (select q.id,q.request_id,q.worked_date as on_date,rr.created_at,rr.status::text as status,people.full_name,people.employee_code,people.legal_name
          from people join replacement_leave_request_date q on q.subject_employment_id=people.id join replacement_leave_request rr on rr.id=q.request_id
          where q.worked_date>=${p.from}::date ${p.to ? sql`and q.worked_date<=${p.to}::date` : sql``} ${after ? sql`and (q.worked_date,q.id)<(${after.date}::date,${after.id}::uuid)` : sql``}
          order by q.worked_date desc,q.id desc limit ${PAGE + 1})`;
    const rows = Array.from(await tx.execute<{
      id: string; worked_date: string; submitted_at: string; status: string; employee: string; code: string | null; company: string; decided: boolean; entitlement: OvertimeClaimEntitlement;
      result: 'allowed' | 'pay_kept'; version_id: string | null; template_code: string | null; template_name: string | null; number: number | null; shift: string | null; schedule_group: string | null; found: number;
    }>(sql`
      with people as materialized (select e.id,e.employee_code,p.full_name,c.legal_name from employment e join person p on p.id=e.person_id join company c on c.id=e.company_id
          where e.company_id=any(${uuidArrayParam(asked)}) ${search ? sql`and (p.full_name ilike ${like(search)} or e.employee_code ilike ${like(search)})` : sql``}),
        ${shown}
      select page.id::text,page.on_date::text as worked_date,to_char(page.created_at at time zone 'Asia/Kuala_Lumpur','YYYY-MM-DD') as submitted_at,page.status,page.full_name as employee,page.employee_code as code,
        page.legal_name as company,d.id is not null as decided,d.entitlement,d.result,d.version_id::text,t.code as template_code,v.name as template_name,v.number,
        s.name as shift,coalesce(nullif(btrim(g.label),''),g.name) as schedule_group,
        (select count(*)::int from ${overtime ? sql`keys` : sql`page`}) as found
      from page left join overtime_claim_decision d on ${overtime ? sql`d.attendance_correction_id=page.id` : sql`d.replacement_request_id=page.request_id and d.worked_date=page.on_date`}
        left join overtime_claim_template_version v on v.id=d.version_id left join overtime_claim_template t on t.id=v.template_id
        left join shift s on s.id=d.shift_id left join attendance_rule g on g.id=d.schedule_group_id
      order by page.on_date desc,page.id desc`));
    const page = rows.slice(0, PAGE), last = page[page.length - 1];
    return {
      next: last && last.found > PAGE ? { date: last.worked_date, id: last.id } : null,
      rows: page.map((row) => ({
        id: row.id, workedDate: row.worked_date, submittedAt: row.submitted_at, status: row.status, employee: row.employee, employeeCode: row.code, company: row.company,
        decision: row.decided ? {
          entitlement: row.entitlement, result: row.result, matched: row.version_id !== null, shift: row.shift, scheduleGroup: row.schedule_group,
          template: row.template_code !== null && row.template_name !== null ? { code: row.template_code, name: row.template_name, version: row.number! } : null,
        } : null,
      })),
    };
  }, { readOnlySnapshot: true });
}
