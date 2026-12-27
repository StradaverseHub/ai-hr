/**
 * Board aa66fa72 (6e7d2d2f before it) — Payroll > Settings > Transaction Submission Settings. The ONE owner of every write to
 * the access tables (migrations 10180, 10480 and 10690): named configurations and, per company, who is notified.
 *
 * WHAT A CONFIGURATION GIVES. Its Master Employees may key its Pay Items for the employees of its companies who match its
 * eligibility fields, until its cut-off day, while it is active. One list of people and one list of companies: every Master
 * Employee has every company of it, stored as one grant row per person and company, which the row rules read. Two
 * configurations never add up: a submission belongs to one (core/payroll-txn-submission.ts). Being employed by a company, or
 * named in an earlier configuration as a Master Person (10480, watch only, ended with 10690), gives nothing.
 *
 * WHO IS ELIGIBLE is answered by one database rule, app.payroll_txn_criteria_employments, the twin of orgCriteriaPredicate
 * (core/org-criteria.ts): here in the administrator's own session for the counts and the preview, and inside
 * app.payroll_txn_config_employees for a Master Employee. An empty field is no limit.
 *
 * WHO MAY CHANGE ONE. A payroll administrator of EVERY company in it. An administrator of only some sees it read-only with a
 * count for the others. Row security (10480) refuses the same if a check here is ever bypassed. A screen opened before
 * someone else saved is refused by the configuration's version.
 *
 * READS are bounded and set-based. EVENTS carry ids, codes and counts only.
 */
import { randomUUID } from 'node:crypto';
import { sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { businessUnit, costCenter, department, employmentTypeEnum, position } from '../db/schema';
import { pgSqlState } from '../lib/db-error';
import { AFTER_CUTOFF, isoInstant, type AfterCutoff, type PayItemEntry } from '../lib/payroll-txn-submission-model';
import { EMPLOYMENT_STATUSES } from './employment-status';
import { ORG_ASSIGNMENT_CRITERIA } from './leave-org-criteria';
import {
  CONFIRMATION_STATUSES, ORG_CRITERIA_DATE_FIELDS, ORG_CRITERIA_FIELDS, ORG_CRITERIA_NUMBER_FIELDS, ORG_DATED_ASSIGNMENT_CRITERIA, ORG_EMPLOYMENT_COLUMN_CRITERIA,
  ORG_PERSON_CRITERIA, type OrgCriteria,
} from './org-criteria';
import type { OrgCriteriaCatalogues } from './org-criteria-form';
import type { PayRule } from './pay-rule';
import { SubmissionError, payItemEntry, type OfferedPayItem } from './payroll-txn-submission';
import { visibleLabelIdsCondition } from './system-labels';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const userOf = (s: SessionContext): string => {
  if (!s.userId) throw new SubmissionError('forbidden');
  return s.userId;
};
const uuidArray = (ids: readonly string[]) => sql`${`{${ids.filter(isId).join(',')}}`}::uuid[]`;
const adminCompanies = sql`(select app.payroll_admin_company_ids())::uuid[]`;
const unique = (values: readonly unknown[]): string[] => [...new Set(values.filter(isId).map((v) => v.toLowerCase()))];

export const CONFIG_NAME_MAX = 120;
export const CONFIG_DESCRIPTION_MAX = 500;
export const CONFIG_LIST_LIMIT = 500;
export const CONFIG_MAX_EMPLOYEES = 500;
export const CONFIG_MAX_PAY_ITEMS = 200;
/** Master Employees times companies: the rows one save may write. */
export const CONFIG_MAX_ACCESS = 20_000;
/** Values one eligibility field may hold, and the characters of one. */
export const CRITERIA_MAX_VALUES = 500;
const CRITERIA_VALUE_MAX = 200;
/** Names shown for one configuration in the list; the rest are counted. */
export const CONFIG_LIST_NAMES = 5;
/** Employees shown by "See the list"; the count always covers all of them. */
export const ELIGIBLE_LIST_LIMIT = 50;

// ── Employee eligibility ────────────────────────────────────────────────────────────────────────────────────────────
/** What a configuration can be limited by: every field of the shared employee filters except the company (its own list) and
 *  gender, race, religion and nationality (plan aa66fa72, D6). Exactly the fields the database rule reads (10690). */
const PERSON_FIELDS: readonly string[] = ORG_PERSON_CRITERIA.map((c) => c.key);
export const ELIGIBILITY_LIST_FIELDS: readonly string[] = ORG_CRITERIA_FIELDS.filter((f) => f !== 'companyIds' && !PERSON_FIELDS.includes(f));
export const ELIGIBILITY_FIELDS: readonly string[] = [...ELIGIBILITY_LIST_FIELDS, ...ORG_CRITERIA_DATE_FIELDS, ...ORG_CRITERIA_NUMBER_FIELDS];
const ID_FIELDS: readonly string[] = ['departmentIds', ...ORG_DATED_ASSIGNMENT_CRITERIA.map((c) => c.key), ...ORG_EMPLOYMENT_COLUMN_CRITERIA.map((c) => c.key)];
const VALUE_LISTS: Readonly<Record<string, readonly string[]>> = { employmentTypes: employmentTypeEnum.enumValues, employmentStatuses: EMPLOYMENT_STATUSES, confirmationStatuses: CONFIRMATION_STATUSES };
const realDay = (v: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;

/** The posted eligibility fields as they are stored: only known fields, each value of the right kind, an emptied field left
 *  out. Anything else is refused, never dropped: a limit that was dropped would let more employees in. */
export function eligibilityCriteria(raw: unknown): OrgCriteria {
  if (raw == null) return {};
  const refuse = (): never => { throw new SubmissionError('configCriteria'); };
  if (typeof raw !== 'object' || Array.isArray(raw)) return refuse();
  const given = raw as Record<string, unknown>, out: Record<string, string[] | string | number> = {};
  if (Object.keys(given).some((k) => !ELIGIBILITY_FIELDS.includes(k))) refuse();
  const empty = (v: unknown) => v == null || v === '' || (Array.isArray(v) && !v.length);
  for (const field of ELIGIBILITY_LIST_FIELDS) {
    const value = given[field];
    if (empty(value)) continue;
    if (!Array.isArray(value) || value.length > CRITERIA_MAX_VALUES || value.some((v) => typeof v !== 'string' || !v || v.length > CRITERIA_VALUE_MAX)) return refuse();
    const values = value as string[], known = VALUE_LISTS[field];
    if (known ? values.some((v) => !known.includes(v)) : ID_FIELDS.includes(field) && !values.every(isId)) refuse();
    out[field] = [...new Set(ID_FIELDS.includes(field) ? values.map((v) => v.toLowerCase()) : values)];
  }
  for (const field of ORG_CRITERIA_DATE_FIELDS) {
    const value = given[field];
    if (empty(value)) continue;
    if (typeof value !== 'string' || !realDay(value)) return refuse();
    out[field] = value;
  }
  for (const field of ORG_CRITERIA_NUMBER_FIELDS) {
    const value = given[field];
    if (empty(value)) continue;
    const years = Number(value);
    if (!Number.isInteger(years) || years < 0 || years > 100) refuse();
    out[field] = years;
  }
  return out as OrgCriteria;
}

/** Employees employed today who match, in the caller's session. One statement for every rule given to it. */
const eligibleToday = (rules: SQL, today: string) => sql`app.payroll_txn_criteria_employments(${rules}, ${today}::date, ${today}::date, null)`;

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────────────────────────
type ConfigBase = {
  id: string; name: string; description: string | null; active: boolean; version: number;
  criteria: OrgCriteria; cutoffDay: number | null; afterCutoff: AfterCutoff;
  /** Companies in it the caller does not administer payroll for: a count, never a name. */
  outsideCompanies: number;
  /** The caller administers every company in it, so may change it. */
  manageable: boolean;
  /** A submission was sent under it: it can be deactivated, not deleted. */
  used: boolean;
};
export type SubmissionConfigSummary = ConfigBase & {
  /** The first names and how many there are, of the companies the caller administers and of the Master Employees in them. */
  companyNames: string[]; companies: number; employeeNames: string[]; masterEmployees: number; payItems: number;
  /** Employees of those companies who match its eligibility fields today. */
  eligibleToday: number;
  /** The change of 10690 left something in it to look at. */
  needsReview: boolean;
};
const baseOf = (r: Record<string, unknown>): ConfigBase => ({
  id: String(r.id), name: String(r.name), description: (r.description as string | null) ?? null, active: r.active === true, version: Number(r.version),
  criteria: (r.criteria as OrgCriteria | null) ?? {}, cutoffDay: r.cutoff_day == null ? null : Number(r.cutoff_day), afterCutoff: r.after_cutoff === 'refuse' ? 'refuse' : 'late',
  outsideCompanies: Number(r.outside_companies ?? 0), manageable: r.manageable === true, used: r.used === true,
});

/** The configurations that hold a company the caller administers payroll for, by name (at most CONFIG_LIST_LIMIT), the names
 *  of what their eligibility fields hold, and the companies the caller administers. Two statements, whatever their number. */
export async function submissionConfigs(s: SessionContext, today: string): Promise<{ configs: SubmissionConfigSummary[]; truncated: boolean; companies: { id: string; name: string }[]; catalogues: OrgCriteriaCatalogues }> {
  return withTenant(s, async (tx) => {
    const [r] = await tx.execute<{ companies: { id: string; name: string }[] | null; configs: Record<string, unknown>[] | null }>(sql`
      with page as materialized (
        select c.*, f.outside_companies, f.manageable, f.used from payroll_txn_submission_config c join app.payroll_txn_config_facts() f on f.config_id = c.id
        where c.tenant_id = ${s.tenantId}::uuid order by lower(c.name), c.id limit ${CONFIG_LIST_LIMIT + 1}
      ), held as materialized (
        select g.config_id, g.app_user_id, g.company_id from payroll_txn_submitter_grant g join page on page.id = g.config_id where g.active and g.company_id = any (${adminCompanies})
      ), people as (
        select x.config_id, count(*)::int as n, jsonb_agg(x.full_name order by x.place) filter (where x.place <= ${CONFIG_LIST_NAMES}) as names
        from (select h.config_id, n.full_name, row_number() over (partition by h.config_id order by n.full_name, h.app_user_id) as place
          from (select distinct config_id, app_user_id from held) h
          left join app.actor_display_names((select array_agg(distinct app_user_id) from held)) n on n.id = h.app_user_id) x group by x.config_id
      ), places as materialized (
        select x.config_id, count(*)::int as n, jsonb_agg(x.legal_name order by x.place) filter (where x.place <= ${CONFIG_LIST_NAMES}) as names, jsonb_agg(x.company_id order by x.company_id) as ids
        from (select h.config_id, h.company_id, co.legal_name, row_number() over (partition by h.config_id order by co.legal_name, co.id) as place
          from (select distinct config_id, company_id from held) h join company co on co.id = h.company_id) x group by x.config_id
      ), rules as materialized (
        -- Configurations with the same companies and the same fields are asked about once.
        select (array_agg(page.id order by page.id))[1] as id, array_agg(page.id) as configs, places.ids, page.criteria
        from page join places on places.config_id = page.id group by places.ids, page.criteria
      ), matched as materialized (
        select m.rule_id, count(*) filter (where m.employed)::int as n
        from ${eligibleToday(sql`(select jsonb_agg(jsonb_build_object('id', r.id, 'companies', r.ids, 'criteria', r.criteria)) from rules r)`, today)} m group by m.rule_id
      )
      select (select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name) order by c.legal_name, c.id) from company c where c.id = any (${adminCompanies})) as companies,
        (select jsonb_agg(jsonb_build_object('id', page.id, 'name', page.name, 'description', page.description, 'active', page.active, 'version', page.version, 'criteria', page.criteria,
            'cutoff_day', page.cutoff_day, 'after_cutoff', page.after_cutoff, 'needs_review', page.review_notes is not null, 'outside_companies', page.outside_companies,
            'manageable', page.manageable, 'used', page.used, 'pay_items', (select count(*)::int from payroll_txn_submission_config_pay_item i where i.config_id = page.id),
            'employee_names', people.names, 'employees', people.n, 'company_names', places.names, 'companies', places.n, 'eligible', matched.n) order by lower(page.name), page.id)
          from page left join people on people.config_id = page.id left join places on places.config_id = page.id
          left join rules on page.id = any (rules.configs) left join matched on matched.rule_id = rules.id) as configs`);
    const configs = (r?.configs ?? []).slice(0, CONFIG_LIST_LIMIT).map((c): SubmissionConfigSummary => ({ ...baseOf(c),
      companyNames: (c.company_names as string[] | null) ?? [], companies: Number(c.companies ?? 0), employeeNames: ((c.employee_names as (string | null)[] | null) ?? []).map((n) => n ?? '—'),
      masterEmployees: Number(c.employees ?? 0), payItems: Number(c.pay_items ?? 0), eligibleToday: Number(c.eligible ?? 0), needsReview: c.needs_review === true }));
    return { configs, truncated: (r?.configs?.length ?? 0) > CONFIG_LIST_LIMIT, companies: r?.companies ?? [], catalogues: await criteriaCataloguesTx(tx, [], configs.map((c) => c.criteria)) };
  }, { readOnlySnapshot: true });
}

/** The lists behind the eligibility fields: what can be chosen in `companyIds` (the System Labels each of them may use), and
 *  the values `held` already has, under their own names even when they are archived. One statement; none when nothing is asked. */
async function criteriaCataloguesTx(tx: Tx, companyIds: readonly string[], held: readonly OrgCriteria[]): Promise<OrgCriteriaCatalogues> {
  const none: OrgCriteriaCatalogues = { companies: [], departments: [], grades: [], positions: [], costCenters: [], businessUnits: [], locations: [], profileOptions: {} };
  const kept = (field: string): string[] => [...new Set(held.flatMap((c) => (c as Record<string, string[] | undefined>)[field] ?? []))];
  const keptText = ORG_ASSIGNMENT_CRITERIA.flatMap((c) => kept(c.key).map((value) => ({ category: c.category, value })));
  if (!companyIds.length && !ID_FIELDS.some((f) => kept(f).length) && !keptText.length) return none;
  const companies = uuidArray(companyIds), categories = `{${ORG_ASSIGNMENT_CRITERIA.map((c) => c.category).join(',')}}`;
  const scoped = (column: SQL) => sql`(${column} is null or ${column} && ${companies}) and cardinality(${companies}) > 0`;
  const [r] = await tx.execute<{ departments: OrgCriteriaCatalogues['departments'] | null; positions: OrgCriteriaCatalogues['positions'] | null; units: OrgCriteriaCatalogues['businessUnits'] | null;
    centres: OrgCriteriaCatalogues['costCenters'] | null; grades: OrgCriteriaCatalogues['grades'] | null; locations: { id: string; code: string; name: string }[] | null;
    options: (NonNullable<OrgCriteriaCatalogues['profileOptions']['division']>[number])[] | null }>(sql`select
    (select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'code', name, 'label', label) order by name, id) from department
      where (archived_at is null and ${visibleLabelIdsCondition(department, 'department', [...companyIds])}) or id = any (${uuidArray(kept('departmentIds'))})) as departments,
    (select jsonb_agg(jsonb_build_object('id', id, 'title', title, 'code', title, 'label', label) order by title, id) from position
      where (archived_at is null and ${visibleLabelIdsCondition(position, 'position', [...companyIds])}) or id = any (${uuidArray(kept('positionIds'))})) as positions,
    (select jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name, 'label', label) order by code, id) from business_unit
      where (archived_at is null and ${visibleLabelIdsCondition(businessUnit, 'business_unit', [...companyIds])}) or id = any (${uuidArray(kept('businessUnitIds'))})) as units,
    (select jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name, 'label', label) order by code, id) from cost_center
      where (archived_at is null and ${visibleLabelIdsCondition(costCenter, 'cost_center', [...companyIds])}) or id = any (${uuidArray(kept('costCenterIds'))})) as centres,
    (select jsonb_agg(jsonb_build_object('id', g.id, 'code', g.code, 'name', g.name) order by g.rank, g.name, g.id) from job_grade g
      where (g.archived_at is null and ${scoped(sql`g.scope_company_ids`)}) or g.id = any (${uuidArray(kept('gradeIds'))})) as grades,
    (select jsonb_agg(jsonb_build_object('id', l.id, 'code', l.code, 'name', l.name) order by l.name, l.code, l.id) from location l
      where (l.archived_at is null and l.company_id = any (${companies})) or l.id = any (${uuidArray(kept('workLocationIds'))})) as locations,
    (select jsonb_agg(jsonb_build_object('id', o.id, 'category', o.category, 'value', o.value, 'label', o.label, 'description', o.description, 'sortOrder', o.sort_order, 'isActive', true,
        'scopeCompanyIds', o.scope_company_ids) order by o.category, o.sort_order, o.value) from profile_option o
      where o.category = any (${categories}::text[]) and ((o.is_active and ${scoped(sql`o.scope_company_ids`)})
        or exists (select 1 from jsonb_to_recordset(${JSON.stringify(keptText)}::jsonb) as k(category text, value text) where k.category = o.category and k.value = o.value))) as options`);
  const profileOptions: OrgCriteriaCatalogues['profileOptions'] = {};
  for (const o of r?.options ?? []) (profileOptions[o.category] ??= []).push(o);
  return { companies: [], departments: r?.departments ?? [], grades: r?.grades ?? [], positions: r?.positions ?? [], costCenters: r?.centres ?? [], businessUnits: r?.units ?? [],
    locations: r?.locations ?? [], profileOptions };
}

export type ConfigPerson = { appUserId: string; name: string; employeeCode: string | null; employedBy: string | null };
export type SubmissionConfigDetail = ConfigBase & {
  /** The companies in it the caller administers payroll for. */
  companyIds: string[]; masterEmployees: ConfigPerson[];
  /** People carried over with every company switched off (10480): no access, and gone from it once it is saved. */
  switchedOff: ConfigPerson[];
  payItems: { id: string; code: string; name: string }[];
  /** What the change of 10690 left to look at, until the configuration is saved: who was a Master Person (watched only), the
   *  configuration it was split from, and the different cut-off days its companies had. */
  review: { formerMasters: string[]; splitFrom: string | null; cutoffDays: { company: string; day: number | null }[] } | null };

/** One configuration as its form shows it. Companies outside the caller's administration are counted, not named. */
export async function submissionConfig(s: SessionContext, id: string): Promise<SubmissionConfigDetail | null> {
  if (!isId(id)) return null;
  return withTenant(s, async (tx) => {
    const [c] = await tx.execute<Record<string, unknown>>(sql`select c.*, f.outside_companies, f.manageable, f.used,
        (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name) order by p.code, p.id), '[]'::jsonb)
          from payroll_txn_submission_config_pay_item i join pay_component p on p.id = i.component_id where i.config_id = c.id) as items,
        case when c.review_notes ? 'formerMasters' then (select jsonb_agg(n.full_name order by n.full_name) from app.actor_display_names(
          (select array_agg(m.app_user_id) from payroll_txn_submission_config_master m where m.config_id = c.id)) n) end as former_masters,
        (select o.name from payroll_txn_submission_config o where o.id = (c.review_notes ->> 'splitFrom')::uuid) as split_from,
        (select jsonb_agg(jsonb_build_object('company', co.legal_name, 'day', d.day) order by d.day nulls last, co.legal_name)
          from jsonb_to_recordset(c.review_notes -> 'cutoffDays') as d("companyId" uuid, day int) join company co on co.id = d."companyId" and co.id = any (${adminCompanies})) as cutoff_days
      from payroll_txn_submission_config c join app.payroll_txn_config_facts() f on f.config_id = c.id
      where c.id = ${id}::uuid and c.tenant_id = ${s.tenantId}::uuid`);
    if (!c) return null;
    const people = await tx.execute<{ app_user_id: string; name: string | null; code: string | null; employer: string | null; companies: string[]; active: boolean }>(sql`
      with g as materialized (select app_user_id, company_id, active from payroll_txn_submitter_grant where config_id = ${id}::uuid and company_id = any (${adminCompanies})),
        ids as materialized (select app_user_id, bool_or(active) as active, array_agg(company_id::text order by company_id) filter (where active) as on_now,
          array_agg(company_id::text order by company_id) as all_of_them from g group by app_user_id)
      select i.app_user_id, n.full_name as name, e.employee_code as code, e.legal_name as employer, i.active, coalesce(i.on_now, i.all_of_them) as companies
      from ids i left join app.actor_display_names((select array_agg(app_user_id) from ids)) n on n.id = i.app_user_id
      left join lateral (select e.employee_code, co.legal_name from app_user u join employment e on e.person_id = u.person_id and e.tenant_id = u.tenant_id
          join company co on co.id = e.company_id where u.id = i.app_user_id order by e.terminated_on desc nulls first, e.hired_on desc, e.id limit 1) e on true
      order by n.full_name, i.app_user_id`);
    const personOf = (p: (typeof people)[number]): ConfigPerson => ({ appUserId: p.app_user_id, name: p.name ?? '—', employeeCode: p.code, employedBy: p.employer });
    const on = people.filter((p) => p.active);
    return {
      ...baseOf(c), companyIds: [...new Set((on.length ? on : [...people]).flatMap((p) => p.companies))], masterEmployees: on.map(personOf), switchedOff: people.filter((p) => !p.active).map(personOf),
      payItems: c.items as { id: string; code: string; name: string }[],
      review: c.review_notes == null ? null : { formerMasters: ((c.former_masters as (string | null)[] | null) ?? []).filter((n): n is string => !!n), splitFrom: (c.split_from as string | null) ?? null,
        cutoffDays: (c.cutoff_days as { company: string; day: number | null }[] | null) ?? [] },
    };
  }, { readOnlySnapshot: true });
}

/** What the form offers: the companies the caller administers payroll for, the Pay Items that can be permitted (those a Master
 *  Employee can key, applying to at least one of those companies) and the lists behind the eligibility fields, which keep the
 *  values the configuration already holds. Two statements. */
export async function submissionConfigChoices(s: SessionContext, held: OrgCriteria = {}): Promise<{ companies: { id: string; name: string }[]; payItems: OfferedPayItem[]; catalogues: OrgCriteriaCatalogues }> {
  return withTenant(s, async (tx) => {
    const [r] = await tx.execute<{ companies: { id: string; name: string }[] | null; items: PayItemRow[] | null }>(sql`
      select (select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name) order by c.legal_name, c.id) from company c where c.id = any (${adminCompanies})) as companies,
        (select jsonb_agg(to_jsonb(p)) from (select p.id, p.code, p.name, p.kind::text as kind, p.rule, false as archived from pay_component p
          where p.tenant_id = ${s.tenantId}::uuid and p.archived_at is null and p.pending_input_kind is null
            and (p.applied_company_ids is null or p.applied_company_ids && ${adminCompanies}) order by p.code, p.id limit 500) p) as items`);
    const companies = r?.companies ?? [];
    return { companies, payItems: offeredItems(r?.items ?? []), catalogues: await criteriaCataloguesTx(tx, companies.map((c) => c.id), [held]) };
  }, { readOnlySnapshot: true });
}
type PayItemRow = { id: string; code: string; name: string; kind: string; rule: PayRule | null; archived: boolean };
const offeredItems = (rows: readonly PayItemRow[]): OfferedPayItem[] => rows.flatMap((r) => {
  const entry: PayItemEntry | null = payItemEntry(r);
  return entry ? [{ id: r.id, code: r.code, name: r.name, entry }] : [];
});

export type EligibleEmployee = { employeeCode: string | null; name: string; company: string };
/** The form's "N employees match today": how many employees of these companies match these fields, and the first of them by
 *  name. Read with the administrator's own rights, for companies they administer payroll for only. One statement. */
export async function submissionEligibility(s: SessionContext, p: { companyIds: readonly unknown[]; criteria: unknown; today: string }): Promise<{ count: number; employees: EligibleEmployee[] }> {
  const criteria = eligibilityCriteria(p.criteria), companyIds = unique(p.companyIds);
  if (companyIds.length !== new Set(p.companyIds).size) throw new SubmissionError('invalid');
  return withTenant(s, async (tx) => {
    const rules = sql`(select jsonb_build_array(jsonb_build_object('id', ${randomUUID()}::uuid, 'companies', to_jsonb(${uuidArray(companyIds)}), 'criteria', ${JSON.stringify(criteria)}::jsonb))
      from ok where ok.administered)`;
    const [r] = await tx.execute<{ admin: boolean; administered: boolean; count: number; employees: EligibleEmployee[] | null }>(sql`
      with ok as materialized (select cardinality(${adminCompanies}) > 0 as admin, ${uuidArray(companyIds)} <@ ${adminCompanies} as administered),
        found as materialized (select m.employment_id from ${eligibleToday(rules, p.today)} m where m.employed)
      select ok.admin, ok.administered, (select count(*)::int from found) as count,
        (select jsonb_agg(to_jsonb(x)) from (select e.employee_code as "employeeCode", pe.full_name as name, co.legal_name as company from found f join employment e on e.id = f.employment_id
          join person pe on pe.id = e.person_id join company co on co.id = e.company_id order by lower(pe.full_name), e.id limit ${ELIGIBLE_LIST_LIMIT}) x) as employees from ok`);
    if (r?.admin !== true) throw new SubmissionError('forbidden');
    if (!r.administered) throw new SubmissionError('configOtherCompany');
    return { count: Number(r.count), employees: r.employees ?? [] };
  }, { readOnlySnapshot: true });
}

/** Logins of people employed in any company the caller administers payroll for, by Employee ID or name (at most 20). It
 *  finds existing logins only; it never creates or links one. */
export async function searchSubmissionPeople(s: SessionContext, term: string): Promise<ConfigPerson[]> {
  const q = term.trim();
  if (q.length < 2 || q.length > 100) return [];
  const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return withTenant(s, async (tx) => {
    const rows = await tx.execute<{ app_user_id: string; name: string; code: string | null; employer: string }>(sql`
      select * from (select distinct on (u.id) u.id as app_user_id, pe.full_name as name, e.employee_code as code, co.legal_name as employer
        from employment e join person pe on pe.id = e.person_id and pe.tenant_id = e.tenant_id
        join app_user u on u.person_id = pe.id and u.tenant_id = pe.tenant_id and u.archived_at is null
        join company co on co.id = e.company_id
        where e.tenant_id = ${s.tenantId}::uuid and e.company_id = any (${adminCompanies}) and (e.employee_code ilike ${pattern} or pe.full_name ilike ${pattern})
        order by u.id, e.terminated_on desc nulls first, e.hired_on desc) found
      order by name, app_user_id limit 20`);
    return rows.map((r) => ({ appUserId: r.app_user_id, name: r.name, employeeCode: r.code, employedBy: r.employer }));
  }, { readOnlySnapshot: true });
}

// ── Writing ─────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The configuration, proved to be the caller's to change and locked. `forbidden` when the caller administers no payroll,
 *  `configOtherCompany` when it holds a company outside their administration. */
async function lockConfigTx(tx: Tx, s: SessionContext, id: unknown, expectedVersion: unknown): Promise<{ id: string; version: number; active: boolean; used: boolean }> {
  if (!isId(id)) throw new SubmissionError('notFound');
  const [f] = await tx.execute<{ admin: boolean; facts: { manageable: boolean; used: boolean } | null }>(sql`select cardinality(${adminCompanies}) > 0 as admin,
    (select jsonb_build_object('manageable', f.manageable, 'used', f.used) from app.payroll_txn_config_facts() f where f.config_id = ${id}::uuid) as facts`);
  if (f?.admin !== true) throw new SubmissionError('forbidden');
  if (!f.facts) throw new SubmissionError('notFound');
  if (!f.facts.manageable) throw new SubmissionError('configOtherCompany');
  const [row] = await tx.execute<{ version: number; active: boolean }>(sql`select version, active from payroll_txn_submission_config
    where id = ${id}::uuid and tenant_id = ${s.tenantId}::uuid for update`);
  if (!row) throw new SubmissionError('notFound');
  if (Number(expectedVersion) !== Number(row.version)) throw new SubmissionError('stale');
  return { id, version: Number(row.version), active: row.active, used: f.facts.used };
}

export type SubmissionConfigInput = {
  /** Absent for a new configuration. */
  id?: unknown; expectedVersion?: unknown; name: unknown;
  /** Left out, the stored description stays. */
  description?: unknown; active: boolean; masterEmployeeIds: readonly unknown[]; companyIds: readonly unknown[]; componentIds: readonly unknown[];
  /** OrgCriteria without the company and personal fields (ELIGIBILITY_FIELDS); empty = every employee of the companies. */
  criteria: unknown;
  /** 1 to 31, or none. */
  cutoffDay: unknown; afterCutoff: unknown };

const cleanLine = (v: unknown, max: number): string => {
  const t = String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length > max) throw new SubmissionError('invalid');
  return t;
};

/** Create a configuration, or save every part of one. The companies must all be ones the caller administers payroll for; a
 *  person added must be a login employed in one of them; a Pay Item added must be one a submitter can key. Every person gets
 *  every company, and any other access row of the configuration goes. Saving clears what 10690 left to look at. */
export async function saveSubmissionConfig(s: SessionContext, p: SubmissionConfigInput): Promise<{ id: string; version: number }> {
  const actor = userOf(s);
  const name = cleanLine(p.name, CONFIG_NAME_MAX);
  if (!name) throw new SubmissionError('configNameRequired');
  const keepsDescription = p.description === undefined;
  const description = p.description == null ? null : String(p.description).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim() || null;
  if (description && description.length > CONFIG_DESCRIPTION_MAX) throw new SubmissionError('invalid');
  if (![p.masterEmployeeIds, p.companyIds, p.componentIds].every((list) => list.every(isId))) throw new SubmissionError('invalid');
  const people = unique(p.masterEmployeeIds), companies = unique(p.companyIds), components = unique(p.componentIds);
  if (!companies.length) throw new SubmissionError('configCompanies');
  if (!people.length) throw new SubmissionError('configPeople');
  if (people.length > CONFIG_MAX_EMPLOYEES || components.length > CONFIG_MAX_PAY_ITEMS || people.length * companies.length > CONFIG_MAX_ACCESS) throw new SubmissionError('configTooLarge');
  const criteria = eligibilityCriteria(p.criteria);
  const cutoffDay = p.cutoffDay == null || p.cutoffDay === '' ? null : Number(p.cutoffDay);
  const afterCutoff = AFTER_CUTOFF.find((a) => a === p.afterCutoff);
  if ((cutoffDay !== null && !(Number.isInteger(cutoffDay) && cutoffDay >= 1 && cutoffDay <= 31)) || !afterCutoff) throw new SubmissionError('configCutoff');
  try {
    return await withTenant(s, async (tx) => {
      const existing = p.id == null ? null : await lockConfigTx(tx, s, p.id, p.expectedVersion);
      const id = existing?.id ?? randomUUID();
      const [checked] = await tx.execute<{ admin: string[]; people: { id: string; known: boolean; listed: boolean }[] | null; items: (PayItemRow & { applies: boolean; listed: boolean })[] | null }>(sql`
        select ${adminCompanies} as admin,
          (select jsonb_agg(jsonb_build_object('id', u.id,
              'known', u.archived_at is null and exists (select 1 from employment e where e.person_id = u.person_id and e.tenant_id = u.tenant_id and e.company_id = any (${adminCompanies})),
              'listed', exists (select 1 from payroll_txn_submitter_grant g where g.config_id = ${id}::uuid and g.app_user_id = u.id)))
            from app_user u where u.tenant_id = ${s.tenantId}::uuid and u.id = any (${uuidArray(people)})) as people,
          (select jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name, 'kind', p.kind::text, 'rule', p.rule, 'archived', p.archived_at is not null,
              'applies', p.pending_input_kind is null and (p.applied_company_ids is null or p.applied_company_ids && ${adminCompanies}),
              'listed', exists (select 1 from payroll_txn_submission_config_pay_item i where i.config_id = ${id}::uuid and i.component_id = p.id)))
            from pay_component p where p.tenant_id = ${s.tenantId}::uuid and p.id = any (${uuidArray(components)})) as items`);
      const administered = new Set((checked?.admin ?? []).map(String));
      if (!administered.size) throw new SubmissionError('forbidden');
      if (companies.some((c) => !administered.has(c))) throw new SubmissionError('configOtherCompany');
      const personOf = new Map((checked?.people ?? []).map((x) => [x.id, x]));
      if (people.some((u) => { const x = personOf.get(u); return !x || !(x.known || x.listed); })) throw new SubmissionError('configPerson');
      const items = checked?.items ?? [];
      if (items.length !== components.length || items.some((i) => !i.listed && !(i.applies && payItemEntry(i)))) throw new SubmissionError('payItemNotOffered');

      // Written without RETURNING: a new row is not yet in the set the read rule asks for in the same statement.
      if (existing) {
        await tx.execute(sql`update payroll_txn_submission_config set name = ${name}, ${keepsDescription ? sql`` : sql`description = ${description},`} active = ${p.active},
          criteria = ${JSON.stringify(criteria)}::jsonb, cutoff_day = ${cutoffDay}, after_cutoff = ${afterCutoff}, review_notes = null, version = version + 1,
          updated_by = ${actor}::uuid, updated_at = now() where id = ${id}::uuid`);
      } else {
        await tx.execute(sql`insert into payroll_txn_submission_config (id, tenant_id, name, description, active, criteria, cutoff_day, after_cutoff, created_by, updated_by)
          values (${id}::uuid, ${s.tenantId}::uuid, ${name}, ${description}, ${p.active}, ${JSON.stringify(criteria)}::jsonb, ${cutoffDay}, ${afterCutoff}, ${actor}::uuid, ${actor}::uuid)`);
      }
      await tx.execute(sql`with gone_items as (delete from payroll_txn_submission_config_pay_item where config_id = ${id}::uuid and not (component_id = any (${uuidArray(components)})))
        insert into payroll_txn_submission_config_pay_item (config_id, tenant_id, component_id, created_by)
        select ${id}::uuid, ${s.tenantId}::uuid, c, ${actor}::uuid from unnest(${uuidArray(components)}) c on conflict (config_id, component_id) do nothing`);
      const [changed] = await tx.execute<{ added: AccessPair[] | null; removed: AccessPair[] | null }>(sql`
        with wanted as materialized (select u, c from unnest(${uuidArray(people)}) u cross join unnest(${uuidArray(companies)}) c),
          held as materialized (select g.id, g.app_user_id as u, g.company_id as c, g.active from payroll_txn_submitter_grant g where g.config_id = ${id}::uuid),
          removed as (delete from payroll_txn_submitter_grant g using held h where g.id = h.id and not exists (select 1 from wanted w where w.u = h.u and w.c = h.c)
            returning g.app_user_id as u, g.company_id as c),
          restored as (update payroll_txn_submitter_grant g set active = true, updated_by = ${actor}::uuid, updated_at = now() from held h
            where g.id = h.id and not h.active and exists (select 1 from wanted w where w.u = h.u and w.c = h.c) returning g.app_user_id as u, g.company_id as c),
          added as (insert into payroll_txn_submitter_grant (tenant_id, config_id, app_user_id, company_id, active, created_by, updated_by)
            select ${s.tenantId}::uuid, ${id}::uuid, w.u, w.c, true, ${actor}::uuid, ${actor}::uuid from wanted w
            where not exists (select 1 from held h where h.u = w.u and h.c = w.c) returning app_user_id as u, company_id as c)
        select (select jsonb_agg(jsonb_build_object('userId', x.u, 'companyId', x.c)) from (select * from added union all select * from restored) x) as added,
          (select jsonb_agg(jsonb_build_object('userId', x.u, 'companyId', x.c)) from removed x) as removed`);
      await appendEvent(tx, { tenantId: s.tenantId, aggregateType: 'payroll-txn-submission-config', aggregateId: id, eventType: 'payroll.txn-submission.config-saved',
        actor: actorOf(s), payload: { created: !existing, active: p.active, companyIds: companies, payItemIds: components, submitters: people.length, access: people.length * companies.length,
          criteria, cutoffDay, afterCutoff, added: changed?.added ?? [], removed: changed?.removed ?? [] } });
      return { id, version: existing ? existing.version + 1 : 1 };
    });
  } catch (e) {
    throw configWriteError(e);
  }
}
type AccessPair = { userId: string; companyId: string };
function configWriteError(e: unknown): unknown {
  if (e instanceof SubmissionError) return e;
  const state = pgSqlState(e);
  if (state === '23505') return new SubmissionError('configName');
  if (state === '23503') return new SubmissionError('configUsed');
  if (state === '42501') return new SubmissionError('forbidden');
  return e;
}

/** Switch a configuration on or off. Off, it gives no access: its drafts and returned submissions can no longer
 *  be sent under it; anything already submitted stays with HR. */
export async function setSubmissionConfigActive(s: SessionContext, p: { id: unknown; expectedVersion: unknown; active: boolean }): Promise<{ version: number }> {
  const actor = userOf(s);
  return withTenant(s, async (tx) => {
    const row = await lockConfigTx(tx, s, p.id, p.expectedVersion);
    if (row.active === p.active) return { version: row.version };
    await tx.execute(sql`update payroll_txn_submission_config set active = ${p.active}, version = version + 1, updated_by = ${actor}::uuid, updated_at = now() where id = ${row.id}::uuid`);
    await appendEvent(tx, { tenantId: s.tenantId, aggregateType: 'payroll-txn-submission-config', aggregateId: row.id,
      eventType: p.active ? 'payroll.txn-submission.config-activated' : 'payroll.txn-submission.config-deactivated', actor: actorOf(s), payload: {} });
    return { version: row.version + 1 };
  });
}

/** Delete a configuration no submission belongs to. A used one can only be deactivated: its record stays with its submissions
 *  (the submission's own reference to it refuses the delete, also for a draft HR does not see). */
export async function deleteSubmissionConfig(s: SessionContext, p: { id: unknown; expectedVersion: unknown }): Promise<void> {
  userOf(s);
  try {
    await withTenant(s, async (tx) => {
      const row = await lockConfigTx(tx, s, p.id, p.expectedVersion);
      if (row.used) throw new SubmissionError('configUsed');
      // One statement: who may delete it is decided by the companies in it, so while its access rows are still there. Two
      // statements would leave a configuration without a company, which another administrator can no longer see or delete.
      const [gone] = await tx.execute<{ access: number; configs: number }>(sql`with access as (delete from payroll_txn_submitter_grant where config_id = ${row.id}::uuid returning id),
          config as (delete from payroll_txn_submission_config where id = ${row.id}::uuid returning id)
        select (select count(*)::int from access) as access, (select count(*)::int from config) as configs`);
      if (Number(gone?.configs ?? 0) !== 1) throw new SubmissionError('forbidden');
      await appendEvent(tx, { tenantId: s.tenantId, aggregateType: 'payroll-txn-submission-config', aggregateId: row.id, eventType: 'payroll.txn-submission.config-deleted',
        actor: actorOf(s), payload: { access: Number(gone.access) } });
    });
  } catch (e) {
    throw configWriteError(e);
  }
}

// ── Notifications, per company ──────────────────────────────────────────────────────────────────────────────────────
export type SubmissionNoticeRecipient = { id: string; appUserId: string; name: string;
  /** Still administers payroll for the company. Someone who no longer does is not notified. */
  active: boolean };
export type SubmissionCompanySettings = { recipients: SubmissionNoticeRecipient[]; candidates: { appUserId: string; name: string }[] };

/** One company's notice recipients and the payroll administrators who can be chosen. With no recipient who can be told, every
 *  payroll administrator of the company is notified (app.payroll_txn_submission_notice_recipients). */
export async function submissionCompanySettings(s: SessionContext, companyId: string): Promise<SubmissionCompanySettings> {
  if (!isId(companyId)) return { recipients: [], candidates: [] };
  return withTenant(s, async (tx) => {
    const [r] = await tx.execute<{ ok: boolean; candidates: { appUserId: string; name: string }[] | null; recipients: { id: string; appUserId: string; name: string | null }[] | null }>(sql`
      with admins as materialized (select a.app_user_id, a.full_name from app.payroll_txn_company_payroll_admins(${companyId}::uuid) a),
        chosen as materialized (select r.id, r.app_user_id from payroll_txn_submission_reviewer r where r.tenant_id = ${s.tenantId}::uuid and r.company_id = ${companyId}::uuid
          order by r.created_at, r.id limit 200)
      select ${companyId}::uuid = any (${adminCompanies}) as ok,
        (select jsonb_agg(jsonb_build_object('appUserId', a.app_user_id, 'name', a.full_name) order by a.full_name, a.app_user_id) from admins a) as candidates,
        (select jsonb_agg(jsonb_build_object('id', c.id, 'appUserId', c.app_user_id, 'name', n.full_name) order by n.full_name, c.id)
          from chosen c left join app.actor_display_names((select array_agg(app_user_id) from chosen)) n on n.id = c.app_user_id) as recipients`);
    if (r?.ok !== true) throw new SubmissionError('forbidden');
    const candidates = r.candidates ?? [];
    const admins = new Set(candidates.map((c) => c.appUserId));
    return { candidates, recipients: (r.recipients ?? []).map((x) => ({ id: x.id, appUserId: x.appUserId, name: x.name ?? '—', active: admins.has(x.appUserId) })) };
  }, { readOnlySnapshot: true });
}

/** Choose a payroll administrator of the company to be told about its submissions. It gives no access: every payroll
 *  administrator of the company reviews (owner, 22 Dec 2026). */
export async function addSubmissionReviewer(s: SessionContext, p: { companyId: unknown; appUserId: unknown }): Promise<void> {
  const actor = userOf(s);
  if (!isId(p.companyId) || !isId(p.appUserId)) throw new SubmissionError('invalid');
  const companyId = p.companyId, appUserId = p.appUserId;
  await withTenant(s, async (tx) => {
    const [r] = await tx.execute<{ ok: boolean; candidate: boolean }>(sql`select ${companyId}::uuid = any (${adminCompanies}) as ok,
      exists (select 1 from app.payroll_txn_company_payroll_admins(${companyId}::uuid) a where a.app_user_id = ${appUserId}::uuid) as candidate`);
    if (r?.ok !== true) throw new SubmissionError('forbidden');
    if (!r.candidate) throw new SubmissionError('recipient');
    const [row] = await tx.execute<{ id: string }>(sql`insert into payroll_txn_submission_reviewer (tenant_id, app_user_id, company_id, created_by)
      values (${s.tenantId}::uuid, ${appUserId}::uuid, ${companyId}::uuid, ${actor}::uuid) on conflict (tenant_id, app_user_id, company_id) do nothing returning id`);
    if (row) await appendEvent(tx, { tenantId: s.tenantId, aggregateType: 'payroll-txn-submission-reviewer', aggregateId: row.id,
      eventType: 'payroll.txn-submission.reviewer-added', actor: actorOf(s), payload: { companyId, appUserId } });
  });
}

export async function removeSubmissionReviewer(s: SessionContext, p: { reviewerId: unknown }): Promise<void> {
  if (!isId(p.reviewerId)) throw new SubmissionError('invalid');
  const id = p.reviewerId;
  await withTenant(s, async (tx) => {
    const [row] = await tx.execute<{ company_id: string; app_user_id: string }>(sql`delete from payroll_txn_submission_reviewer where id = ${id}::uuid
      and company_id = any (${adminCompanies}) returning company_id, app_user_id`);
    if (!row) throw new SubmissionError('notFound');
    await appendEvent(tx, { tenantId: s.tenantId, aggregateType: 'payroll-txn-submission-reviewer', aggregateId: id,
      eventType: 'payroll.txn-submission.reviewer-removed', actor: actorOf(s), payload: { companyId: row.company_id, appUserId: row.app_user_id } });
  });
}
