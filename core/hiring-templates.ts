/**
 * Hiring Default Templates (board 85115f2d, migration 10630; docs/adr/2026-12-23-hiring-default-templates.md).
 *
 * HR prepares the employee information that is the same for a kind of hire. `applyHiringTemplateTx` COPIES it into a new
 * Draft Employee once, inside the transaction that creates the draft. Nothing links the two afterwards: saving a draft
 * never writes here, and editing or deleting a template never writes to a draft or an employee.
 *
 * WHAT A TEMPLATE MAY HOLD is lib/hiring-template-schema.ts, asked on every save and again on every use, so a value that
 * belongs to one person never travels, whatever was posted and however an older row was written.
 *
 * WHO: an administrator of a company maintains its templates (Workforce maintain, checked live); a group administrator
 * maintains the all-companies ones; every administrator may use an all-companies template. Row security (10630) holds the
 * same rules, so a read here needs no filter of its own to stay inside the caller's companies.
 *
 * VALUES STAY HERE. Events carry a template's name, company and changed field KEYS; the list and the create form's choices
 * carry no value except the join date, which the form needs for its warning.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { company, employeeDraftHiringTemplate, hiringDefaultTemplate } from '../db/schema';
import { uuidArrayParam } from '../db/sql-arrays';
import { isAdmin, isGroupAdmin } from '../lib/authz-model';
import { pgErrorDetail, pgSqlState } from '../lib/db-error';
import { DRAFT_TABS, type DraftTabKey, type EmployeeDraftData } from '../lib/employee-draft-schema';
import {
  HIRING_TEMPLATE_CHOICE_IDS,
  HIRING_TEMPLATE_DATA_MAX_BYTES,
  HIRING_TEMPLATE_LABEL_CATEGORY,
  HIRING_TEMPLATE_NAME_MAX,
  HIRING_TEMPLATE_REFERENCES,
  hiringTemplateIssues,
  hiringTemplateValues,
  mergeHiringTemplate,
  sanitizeHiringTemplate,
  withFreshRowKeys,
  withoutUnusable,
  type HiringTemplateFieldId,
  type HiringTemplateReferenceKind,
  type HiringTemplateScope,
} from '../lib/hiring-template-schema';
import { cappedTotal, keysetReadLimit, keysetSlice, listCountCap, type KeysetPageQuery, type KeysetRead } from '../lib/pagination';
import { clientPackFor } from '../localization/registry.client';
import { lockAccessConfigurationTx } from './access-configuration-lock';
import { isModuleEnabled, settingEnabled } from './entitlements';
import { assertWorkforceCompanyTx, workforceCompanies } from './workforce-access';

export const HIRING_TEMPLATES_SETTING = 'people.hiring_templates_enabled';

export type HiringTemplateProblem =
  | 'admin_required' | 'off' | 'not_found' | 'inactive' | 'other_company'
  | 'group_admin_required' | 'name_required' | 'name_too_long' | 'name_taken'
  | 'stale' | 'wrong_values' | 'unavailable_values' | 'too_large';

const SENTENCE: Record<HiringTemplateProblem, string> = {
  admin_required: 'Only an HR administrator can manage hiring default templates.',
  off: 'Hiring Default Templates are switched off.',
  not_found: 'This template no longer exists.',
  inactive: 'This template is no longer active.',
  other_company: 'This template belongs to another company.',
  group_admin_required: 'Only an administrator for all companies can change this template.',
  name_required: 'Enter a template name.',
  name_too_long: `A template name can be at most ${HIRING_TEMPLATE_NAME_MAX} characters.`,
  name_taken: 'Another template for the same company already has this name.',
  stale: 'Someone else changed this template after you opened it.',
  wrong_values: 'Some fields on the template are not valid.',
  unavailable_values: 'Some choices on the template are not available.',
  too_large: 'This template holds too much information.',
};

/** Every refusal of this module. `issues` names fields, never their values. */
export class HiringTemplateError extends Error {
  constructor(readonly problem: HiringTemplateProblem, readonly issues: readonly { tab: DraftTabKey; field: string }[] = [], readonly unavailable: readonly HiringTemplateFieldId[] = []) {
    super(SENTENCE[problem]);
    this.name = 'HiringTemplateError';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const scopeOf = (companyId: string | null): HiringTemplateScope => (companyId ? 'company' : 'all');

/** The one switch. The key is written out because the catalogue guard reads it here; a page asks settingEnabledOrDefault. */
const switchedOn = (ctx: SessionContext): boolean => settingEnabled(ctx, 'people.hiring_templates_enabled');

function assertOn(ctx: SessionContext): void {
  if (!isAdmin(ctx)) throw new HiringTemplateError('admin_required');
  if (!switchedOn(ctx)) throw new HiringTemplateError('off');
}

/** The rules of the form's own country boxes (EPF, tax residency), the ones the draft form judges with. */
const formRules = () => clientPackFor('MY')?.statutory;

// ── Which stored choices a company can still use ────────────────────────────────────────────────────────────────

type Choice = { companyId: string | null; id: HiringTemplateFieldId; value: string };
const PAYROLL_KINDS: ReadonlySet<HiringTemplateReferenceKind> = new Set(['payroll_policy', 'pay_component']);
const keyOf = (c: Choice) => `${c.companyId ?? ''}|${c.id}|${c.value}`;
const kindOf = (id: HiringTemplateFieldId) => (HIRING_TEMPLATE_REFERENCES as Partial<Record<string, HiringTemplateReferenceKind>>)[id];
const choicesOf = (companyId: string | null, data: EmployeeDraftData): Choice[] =>
  HIRING_TEMPLATE_CHOICE_IDS.flatMap((id) => hiringTemplateValues(data, id).map((value) => ({ companyId, id, value })));

/** A department, position or cost centre a company may use: global, or named for the company (visibleLabelIdsCondition). */
const labelRow = (table: 'department' | 'position' | 'cost_center') => sql`select w.n from wanted w join ${sql.identifier(table)} l on l.id = w.id
  where w.kind = ${table} and l.tenant_id = app.current_tenant_id() and l.archived_at is null and (l.is_global or exists (
    select 1 from label_company_assignment a where a.tenant_id = l.tenant_id and a.label_kind = ${table} and a.label_id = l.id and a.company_id = w.company_id))`;

/** One read per kind of record. The rules are the ones the draft form's lists and Activate apply. */
const USABLE: Record<HiringTemplateReferenceKind | 'label', SQL> = {
  department: labelRow('department'),
  position: labelRow('position'),
  cost_center: labelRow('cost_center'),
  grade: sql`select w.n from wanted w join job_grade g on g.id = w.id where w.kind = 'grade' and g.tenant_id = app.current_tenant_id()
    and g.archived_at is null and (g.scope_company_ids is null or w.company_id = any (g.scope_company_ids))`,
  manager: sql`select w.n from wanted w join employment e on e.id = w.id where w.kind = 'manager' and e.tenant_id = app.current_tenant_id()
    and e.terminated_on is null and e.voided_at is null`,
  payroll_policy: sql`select w.n from wanted w join payroll_policy p on p.id = w.id where w.kind = 'payroll_policy' and p.tenant_id = app.current_tenant_id()
    and p.company_id = w.company_id and p.status = 'active'`,
  pay_component: sql`select w.n from wanted w join pay_component p on p.id = w.id where w.kind = 'pay_component' and p.tenant_id = app.current_tenant_id()
    and p.archived_at is null and p.pending_input_kind is null and (p.applied_company_ids is null or w.company_id = any (p.applied_company_ids))`,
  // A System Label list with no entries takes any text, as on the draft form (app.profile_option_value_allowed). For an
  // all-companies template a label is judged only by whether it is still active somewhere; the company is asked on use.
  label: sql`select w.n from wanted w where w.kind = 'label' and (
    not exists (select 1 from profile_option o where o.tenant_id = app.current_tenant_id() and o.category = w.category)
    or exists (select 1 from profile_option o where o.tenant_id = app.current_tenant_id() and o.category = w.category and o.value = w.value and o.is_active
      and (w.company_id is null or o.scope_company_ids is null or w.company_id = any (o.scope_company_ids))))`,
};

/**
 * Which of these choices can no longer be used, answered for any number of templates in ONE statement. A payroll choice of
 * a company where Payroll is off is not judged: the form does not show it and Activate ignores it.
 */
async function unusableChoicesTx(tx: Tx, ctx: SessionContext, choices: readonly Choice[]): Promise<(companyId: string | null) => (id: HiringTemplateFieldId, value: string) => boolean> {
  const unusable = new Set<string>();
  const wanted = new Map<string, Choice>();
  for (const c of choices) {
    const kind = kindOf(c.id);
    if (kind && PAYROLL_KINDS.has(kind) && c.companyId && !isModuleEnabled(ctx, 'payroll', c.companyId)) continue;
    if (kind && (!UUID.test(c.value) || !c.companyId)) { unusable.add(keyOf(c)); continue; }
    wanted.set(keyOf(c), c);
  }
  const asked = [...wanted.entries()];
  if (asked.length) {
    const rows = asked.map(([, c], n) => {
      const kind = kindOf(c.id);
      return { n, kind: kind ?? ('label' as const), category: kind ? null : HIRING_TEMPLATE_LABEL_CATEGORY[c.id as keyof typeof HIRING_TEMPLATE_LABEL_CATEGORY], company_id: c.companyId, id: kind ? c.value : null, value: kind ? null : c.value };
    });
    const parts = [...new Set(rows.map((r) => r.kind))].map((kind) => USABLE[kind]);
    const usable = new Set(Array.from(await tx.execute<{ n: number }>(sql`with wanted as materialized (
        select * from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as r(n integer, kind text, category text, company_id uuid, id uuid, value text))
      ${sql.join(parts, sql` union all `)}`), (r) => Number(r.n)));
    asked.forEach(([key], n) => { if (!usable.has(n)) unusable.add(key); });
  }
  return (companyId) => (id, value) => unusable.has(keyOf({ companyId, id, value }));
}

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Only the choices of a template, in the draft's shape, picked in SQL so a list never reads a salary. */
const choicesOnly: SQL = (() => {
  const bySection = new Map<string, string[]>();
  for (const id of HIRING_TEMPLATE_CHOICE_IDS) {
    const at = id.indexOf('.');
    bySection.set(id.slice(0, at), [...(bySection.get(id.slice(0, at)) ?? []), id.slice(at + 1)]);
  }
  const LISTS = new Set(['emergencyContacts', 'qualifications', 'payItems', 'costAllocations']);
  // Built from this module's constants only, never from input.
  const pick = (from: string, keys: string[]) => `jsonb_build_object(${keys.map((k) => `'${k}', ${from} -> '${k}'`).join(', ')})`;
  return sql.raw(`jsonb_build_object(${[...bySection].map(([section, keys]) => LISTS.has(section)
    ? `'${section}', (select jsonb_agg(${pick('r', keys)}) from jsonb_array_elements(case when jsonb_typeof(x.data -> '${section}') = 'array' then x.data -> '${section}' else '[]'::jsonb end) r)`
    : `'${section}', ${pick(`(x.data -> '${section}')`, keys)}`).join(', ')})`);
})();

export type HiringTemplateListRow = {
  id: string; name: string; companyId: string | null; company: string | null; active: boolean;
  /** Fields whose choice can no longer be used; empty on a template that needs nothing. */
  attention: HiringTemplateFieldId[];
  /** Employees created with it, from the audit trail: the draft row is gone once it is activated. */
  used: number;
  /** An administrator for one company uses an all-companies template but does not change it. */
  editable: boolean;
};
export type HiringTemplateListFilter = { companyIds?: readonly string[]; q?: string | null; status?: 'all' | 'active' | 'inactive' };
const likeTerm = (v: string) => `%${v.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** One keyset page of templates by name: those of the companies named (all the caller administers when none are) and the
 *  all-companies ones. The usage counts and the "needs attention" answers are read once for the page's rows. */
export async function listHiringTemplates(ctx: SessionContext, p: HiringTemplateListFilter & { page: Pick<KeysetPageQuery, 'limit' | 'after' | 'before' | 'last' | 'exactCount' | 'size'> }):
  Promise<{ rows: HiringTemplateListRow[] } & KeysetRead> {
  assertOn(ctx);
  const q = (p.q ?? '').trim().slice(0, 100);
  const population = sql`from hiring_default_template x where x.tenant_id = ${ctx.tenantId}::uuid
    ${p.companyIds?.length ? sql`and (x.company_id is null or x.company_id = any (${uuidArrayParam(p.companyIds)}))` : sql``}
    ${p.status === 'active' ? sql`and x.active` : p.status === 'inactive' ? sql`and not x.active` : sql``}
    ${q ? sql`and x.name ilike ${likeTerm(q)}` : sql``}`;
  return withTenant(ctx, async (tx) => {
    const read = async (cursor: Pick<KeysetPageQuery, 'after' | 'before' | 'last'>) => {
      const backwards = cursor.before !== undefined || cursor.last;
      const anchor = (id: string) => sql`(select lower(a.name), a.id from hiring_default_template a where a.id = ${id}::uuid)`;
      const seek = cursor.after ? sql`and (lower(x.name), x.id) > ${anchor(cursor.after)}` : cursor.before ? sql`and (lower(x.name), x.id) < ${anchor(cursor.before)}` : sql``;
      return Array.from(await tx.execute<{ id: string; name: string; company_id: string | null; company: string | null; active: boolean; choices: EmployeeDraftData }>(sql`
        select x.id, x.name, x.company_id, (select c.legal_name from company c where c.id = x.company_id) as company, x.active, ${choicesOnly} as choices
        ${population} ${seek} order by ${backwards ? sql`lower(x.name) desc, x.id desc` : sql`lower(x.name), x.id`} limit ${keysetReadLimit(p.page)}`));
    };
    const cursor = { after: p.page.after, before: p.page.before, last: p.page.last };
    let fetched = await read(cursor);
    let anchorFound = true;
    if (fetched.length === 0 && (p.page.after || p.page.before)) { anchorFound = false; fetched = await read({ last: false }); }
    const page = keysetSlice(fetched, { ...(anchorFound ? cursor : { last: false }), limit: p.page.limit }, anchorFound);
    const cap = listCountCap(p.page.size);
    const [counted] = await tx.execute<{ n: number }>(p.page.exactCount ? sql`select count(*)::int as n ${population}`
      : sql`select count(*)::int as n from (select 1 ${population} limit ${cap + 1}) bounded`);
    const used = await usedCountsTx(tx, ctx, page.rows.map((r) => r.id));
    const unusable = await unusableChoicesTx(tx, ctx, page.rows.flatMap((r) => choicesOf(r.company_id, r.choices)));
    return {
      rows: page.rows.map((r) => ({
        id: r.id, name: r.name, companyId: r.company_id, company: r.company, active: r.active,
        attention: withoutUnusable(r.choices, unusable(r.company_id)).unfilled,
        used: used.get(r.id) ?? 0, editable: r.company_id !== null || isGroupAdmin(ctx),
      })),
      total: cappedTotal(Number(counted?.n ?? 0), cap, p.page.exactCount), hasPrev: page.hasPrev, hasNext: page.hasNext, anchorFound,
    };
  }, { readOnlySnapshot: true });
}

/** One `hiring-template.used` event per employee created, found by (tenant, aggregate, id), so no other event is read. */
async function usedCountsTx(tx: Tx, ctx: SessionContext, ids: readonly string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map();
  const rows = await tx.execute<{ id: string; n: number }>(sql`select e.aggregate_id::text as id, count(*)::int as n from domain_event e
    where e.tenant_id = ${ctx.tenantId}::uuid and e.aggregate_type = 'hiring-template' and e.aggregate_id = any (${uuidArrayParam(ids)})
      and e.event_type = 'hiring-template.used' group by e.aggregate_id`);
  return new Map(Array.from(rows, (r) => [r.id, Number(r.n)]));
}

export type HiringTemplate = {
  id: string; name: string; companyId: string | null; company: string | null; active: boolean; version: number;
  /** Cleaned, without the choices that can no longer be used, and with row keys for the form. */
  data: EmployeeDraftData;
  /** The fields those choices were on. */
  attention: HiringTemplateFieldId[];
  editable: boolean;
};

/** One template for its View and Edit pages; null when there is none the caller may read. */
export async function getHiringTemplate(ctx: SessionContext, id: string): Promise<HiringTemplate | null> {
  assertOn(ctx);
  if (!UUID.test(id)) return null;
  return withTenant(ctx, async (tx) => {
    const [row] = await tx.select({ id: hiringDefaultTemplate.id, name: hiringDefaultTemplate.name, companyId: hiringDefaultTemplate.companyId, company: company.legalName,
      active: hiringDefaultTemplate.active, version: hiringDefaultTemplate.version, data: hiringDefaultTemplate.data })
      .from(hiringDefaultTemplate).leftJoin(company, eq(company.id, hiringDefaultTemplate.companyId)).where(eq(hiringDefaultTemplate.id, id)).limit(1);
    if (!row) return null;
    const data = sanitizeHiringTemplate(row.data, scopeOf(row.companyId));
    const unusable = await unusableChoicesTx(tx, ctx, choicesOf(row.companyId, data));
    const kept = withoutUnusable(data, unusable(row.companyId));
    const editable = row.companyId ? (await workforceCompanies(ctx, 'maintain', tx)).includes(row.companyId) : isGroupAdmin(ctx);
    return { ...row, data: withFreshRowKeys(kept.data, randomUUID), attention: kept.unfilled, editable };
  });
}

export type HiringTemplateChoice = { id: string; name: string; companyId: string | null; hiredOn: string | null };
/** More active templates than this and the create form lists the first ones by name. */
export const HIRING_TEMPLATE_CHOICE_LIMIT = 2000;

/** What the create form's dropdown offers: active templates in the caller's companies and the all-companies ones, in one
 *  read. Empty when the switch is off. The join date is the only value sent, for the "already passed" warning. */
export async function listHiringTemplateChoices(ctx: SessionContext, outerTx?: Tx): Promise<HiringTemplateChoice[]> {
  if (!isAdmin(ctx) || !switchedOn(ctx)) return [];
  const run = async (tx: Tx) => Array.from(await tx.execute<HiringTemplateChoice>(sql`
    select x.id, x.name, x.company_id as "companyId", nullif(x.data -> 'employment' ->> 'hiredOn', '') as "hiredOn"
    from hiring_default_template x where x.tenant_id = ${ctx.tenantId}::uuid and x.active
    order by lower(x.name), x.id limit ${HIRING_TEMPLATE_CHOICE_LIMIT}`), (r) => ({ id: r.id, name: r.name, companyId: r.companyId, hiredOn: r.hiredOn }));
  return outerTx ? run(outerTx) : withTenant(ctx, run);
}

/** The companies whose templates the caller may write, and whether the all-companies ones too: the form's "For" list. */
export async function hiringTemplateOwners(ctx: SessionContext): Promise<{ companyIds: string[]; allCompanies: boolean }> {
  assertOn(ctx);
  return { companyIds: await workforceCompanies(ctx, 'maintain'), allCompanies: isGroupAdmin(ctx) };
}

// ── Writing ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Trimmed, inner runs of spaces folded to one, not blank, and no longer than the column takes. */
function cleanName(raw: unknown): string {
  const name = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw new HiringTemplateError('name_required');
  if ([...name].length > HIRING_TEMPLATE_NAME_MAX) throw new HiringTemplateError('name_too_long');
  return name;
}

/** The posted form, cleaned and judged: what is written must be valid and usable, never complete. */
async function acceptedDataTx(tx: Tx, ctx: SessionContext, companyId: string | null, input: unknown): Promise<EmployeeDraftData> {
  const data = sanitizeHiringTemplate(input, scopeOf(companyId));
  const wrong = hiringTemplateIssues(data, formRules());
  const issues = DRAFT_TABS.flatMap((tab) => wrong[tab].map((field) => ({ tab, field })));
  if (issues.length) throw new HiringTemplateError('wrong_values', issues);
  // An indented text is never shorter than the one the database measures, so this always refuses first.
  if (Buffer.byteLength(JSON.stringify(data, null, 1)) > HIRING_TEMPLATE_DATA_MAX_BYTES) throw new HiringTemplateError('too_large');
  const unusable = await unusableChoicesTx(tx, ctx, choicesOf(companyId, data));
  const { unfilled } = withoutUnusable(data, unusable(companyId));
  if (unfilled.length) throw new HiringTemplateError('unavailable_values', [], unfilled);
  return data;
}

/** Live authority for one owner. All-companies: the session's answer here, the database's own in the write policy. */
async function assertMayWriteTx(tx: Tx, ctx: SessionContext, companyId: string | null): Promise<void> {
  if (companyId) await assertWorkforceCompanyTx(tx, ctx, companyId, 'maintain');
  else if (!isGroupAdmin(ctx)) throw new HiringTemplateError('group_admin_required');
}

function writeRefusal(e: unknown): never {
  if (pgSqlState(e) === '23505' && pgErrorDetail(e).constraint === 'hiring_default_template_name_uq') throw new HiringTemplateError('name_taken');
  throw e;
}

/** The names of the fields a save changed: a list counts as one field. Never a value. */
function changedKeys(before: EmployeeDraftData, after: EmployeeDraftData): string[] {
  const flat = (data: EmployeeDraftData) => new Map(Object.entries(data).flatMap(([section, value]) => Array.isArray(value) || typeof value !== 'object' || value === null
    ? [[section, JSON.stringify(value)] as const] : Object.entries(value).map(([key, v]) => [`${section}.${key}`, JSON.stringify(v)] as const)));
  const a = flat(before), b = flat(after);
  return [...new Set([...a.keys(), ...b.keys()])].filter((key) => a.get(key) !== b.get(key)).sort();
}

type Verb = 'created' | 'updated' | 'activated' | 'deactivated' | 'deleted' | 'used';
const event = (tx: Tx, ctx: SessionContext, verb: Verb, id: string, payload: Record<string, unknown>) => appendEvent(tx, {
  tenantId: ctx.tenantId, aggregateType: 'hiring-template', aggregateId: id, eventType: `hiring-template.${verb}`, actor: actorOf(ctx), payload,
});

export async function createHiringTemplate(ctx: SessionContext, p: { name: string; companyId: string | null; data: unknown }): Promise<{ id: string }> {
  assertOn(ctx);
  const name = cleanName(p.name);
  if (p.companyId !== null && !UUID.test(p.companyId)) throw new HiringTemplateError('other_company');
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationTx(tx, ctx.tenantId);
    await assertMayWriteTx(tx, ctx, p.companyId);
    const data = await acceptedDataTx(tx, ctx, p.companyId, p.data);
    const [row] = await tx.insert(hiringDefaultTemplate)
      .values({ tenantId: ctx.tenantId, companyId: p.companyId, name, data, createdByUserId: ctx.userId ?? null, updatedByUserId: ctx.userId ?? null })
      .returning({ id: hiringDefaultTemplate.id }).catch(writeRefusal);
    await event(tx, ctx, 'created', row.id, { name, companyId: p.companyId, fields: changedKeys({}, data) });
    return row;
  });
}

/** The row to change, locked. Row security shows an all-companies row to every administrator but lets only a group
 *  administrator lock it, so "not found" and "not yours" are told apart by reading first. */
async function rowToChangeTx(tx: Tx, ctx: SessionContext, id: string) {
  if (!UUID.test(id)) throw new HiringTemplateError('not_found');
  const [seen] = await tx.select({ companyId: hiringDefaultTemplate.companyId }).from(hiringDefaultTemplate).where(eq(hiringDefaultTemplate.id, id)).limit(1);
  if (!seen) throw new HiringTemplateError('not_found');
  await assertMayWriteTx(tx, ctx, seen.companyId);
  const [row] = await tx.select({ id: hiringDefaultTemplate.id, name: hiringDefaultTemplate.name, companyId: hiringDefaultTemplate.companyId, active: hiringDefaultTemplate.active,
    version: hiringDefaultTemplate.version, data: hiringDefaultTemplate.data }).from(hiringDefaultTemplate).where(eq(hiringDefaultTemplate.id, id)).limit(1).for('update');
  if (!row) throw new HiringTemplateError(seen.companyId ? 'not_found' : 'group_admin_required');
  return row;
}

/** Save the whole form. Who the template is for never changes: its choices belong to that company. `version` is the one
 *  the form was opened with; an older one is refused, so two people never overwrite each other. */
export async function updateHiringTemplate(ctx: SessionContext, p: { id: string; version: number; name: string; data: unknown }): Promise<void> {
  assertOn(ctx);
  const name = cleanName(p.name);
  await withTenant(ctx, async (tx) => {
    await lockAccessConfigurationTx(tx, ctx.tenantId);
    const before = await rowToChangeTx(tx, ctx, p.id);
    if (before.version !== p.version) throw new HiringTemplateError('stale');
    const data = await acceptedDataTx(tx, ctx, before.companyId, p.data);
    const fields = changedKeys(sanitizeHiringTemplate(before.data, scopeOf(before.companyId)), data);
    if (before.name === name && fields.length === 0) return;
    await tx.update(hiringDefaultTemplate)
      .set({ name, data, version: before.version + 1, updatedByUserId: ctx.userId ?? null, updatedAt: sql`now()` })
      .where(and(eq(hiringDefaultTemplate.id, before.id), eq(hiringDefaultTemplate.version, before.version))).catch(writeRefusal);
    await event(tx, ctx, 'updated', before.id, { name, ...(before.name === name ? {} : { previousName: before.name }), companyId: before.companyId, fields });
  });
}

/** Offer a template on Create New Employee, or stop offering it. An open Edit page can still be saved. */
export async function setHiringTemplateActive(ctx: SessionContext, p: { id: string; active: boolean }): Promise<{ name: string }> {
  assertOn(ctx);
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationTx(tx, ctx.tenantId);
    const row = await rowToChangeTx(tx, ctx, p.id);
    if (row.active !== p.active) {
      await tx.update(hiringDefaultTemplate).set({ active: p.active, updatedByUserId: ctx.userId ?? null, updatedAt: sql`now()` }).where(eq(hiringDefaultTemplate.id, row.id));
      await event(tx, ctx, p.active ? 'activated' : 'deactivated', row.id, { name: row.name, companyId: row.companyId });
    }
    return { name: row.name };
  });
}

/** Delete a template, used or not. Its drafts are not written: their values stay, and in the row beside each (10630) the
 *  template's name stays and the database empties the link. Employees were never linked. */
export async function deleteHiringTemplate(ctx: SessionContext, p: { id: string }): Promise<{ name: string }> {
  assertOn(ctx);
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationTx(tx, ctx.tenantId);
    const row = await rowToChangeTx(tx, ctx, p.id);
    await tx.delete(hiringDefaultTemplate).where(eq(hiringDefaultTemplate.id, row.id));
    await event(tx, ctx, 'deleted', row.id, { name: row.name, companyId: row.companyId });
    return { name: row.name };
  });
}

// ── Using ───────────────────────────────────────────────────────────────────────────────────────────────────────

export type AppliedHiringTemplate = {
  id: string; name: string;
  /** Template first, what HR typed second. */
  data: EmployeeDraftData;
  /** Fields the template sets that this company can no longer use; they stay empty on the draft. */
  unfilled: HiringTemplateFieldId[];
};

/**
 * Fill in a new draft. Runs inside the create transaction after the company check and BEFORE an Employee ID is taken: every
 * refusal here leaves the counter where it was. The template is read again now, so one that was deactivated, deleted or
 * moved out of reach since the form was opened is refused by name, not used from what the browser remembers.
 */
export async function applyHiringTemplateTx(tx: Tx, ctx: SessionContext, p: { templateId: string; companyId: string; typed: EmployeeDraftData }): Promise<AppliedHiringTemplate> {
  assertOn(ctx);
  if (!UUID.test(p.templateId)) throw new HiringTemplateError('not_found');
  const [row] = await tx.select({ id: hiringDefaultTemplate.id, name: hiringDefaultTemplate.name, companyId: hiringDefaultTemplate.companyId, active: hiringDefaultTemplate.active, data: hiringDefaultTemplate.data })
    .from(hiringDefaultTemplate).where(eq(hiringDefaultTemplate.id, p.templateId)).limit(1);
  if (!row) throw new HiringTemplateError('not_found');
  if (row.companyId !== null && row.companyId !== p.companyId) throw new HiringTemplateError('other_company');
  if (!row.active) throw new HiringTemplateError('inactive');
  const data = sanitizeHiringTemplate(row.data, scopeOf(row.companyId));
  // Where Payroll is off the draft shows neither field and Activate ignores both, so neither is copied nor reported.
  if (!isModuleEnabled(ctx, 'payroll', p.companyId)) {
    delete data.payItems;
    if (data.payroll) delete data.payroll.payrollPolicyId;
  }
  const unusable = await unusableChoicesTx(tx, ctx, choicesOf(p.companyId, data));
  const kept = withoutUnusable(data, unusable(p.companyId));
  return { id: row.id, name: row.name, data: mergeHiringTemplate(withFreshRowKeys(kept.data, randomUUID), p.typed), unfilled: kept.unfilled };
}

/**
 * Said beside the new draft (its name today and what it could not fill), and recorded, so the list can count the employees
 * created with a template after the drafts are gone.
 */
export async function recordHiringTemplateUseTx(tx: Tx, ctx: SessionContext, p: { template: AppliedHiringTemplate; companyId: string; draftId: string }): Promise<void> {
  await tx.insert(employeeDraftHiringTemplate)
    .values({ draftId: p.draftId, tenantId: ctx.tenantId, hiringTemplateId: p.template.id, templateName: p.template.name, unfilled: p.template.unfilled })
    .catch((e) => {
      // The draft is this transaction's own, so it is the template that went away while this ran: gone (row security) or
      // going (its key). The whole create rolls back, the Employee ID with it.
      if (pgSqlState(e) === '42501' || pgSqlState(e) === '23503') throw new HiringTemplateError('not_found');
      throw e;
    });
  await event(tx, ctx, 'used', p.template.id, { companyId: p.companyId, draftId: p.draftId });
}
