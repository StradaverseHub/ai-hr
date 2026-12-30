/**
 * Auto Email Address Generator (board 59c30760, migration 11050; docs/adr/2026-12-29-work-email-generator.md).
 *
 * HR keeps templates that say how a company's work emails are formed (lib/work-email-rule.ts). While the switch is on and an
 * active template covers the company, the new employee form fills in an address nobody else has, Generate Email does the same
 * for a draft or an existing employee, and a save checks that the address is free. OFF is the absence of a row, and then, or
 * without a template for the company, every form and every save is what it was.
 *
 * WHICH TEMPLATE: the server reads it from the company on every use, the company's own first and the all-companies one for the
 * companies without their own. Nothing the browser sends names a template.
 *
 * WHO HAS AN ADDRESS: app.work_emails_taken looks in the whole tenant, because an administrator of one company cannot read
 * another company's people. It answers with the taken addresses and nothing else, so no refusal here can name anybody.
 *
 * TWO PEOPLE AT THE SAME MOMENT: a save takes the lock app.create_login_person takes for the same address and asks again in the
 * same transaction. The second one is told the next free address; nothing is ever changed behind HR's back.
 *
 * NOT HERE: a login is never created, linked or changed, and an address that is not being changed is never judged, so people
 * who share an address today can still have the rest of their record saved.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { workEmailTemplate, workEmailTemplateCompany } from '../db/schema';
import { anyUuid, uuidArrayParam } from '../db/sql-arrays';
import { isAdmin, isGroupAdmin } from '../lib/authz-model';
import { pgErrorDetail, pgSqlState } from '../lib/db-error';
import { cappedTotal, keysetReadLimit, keysetSlice, listCountCap, type KeysetPageQuery, type KeysetRead } from '../lib/pagination';
import {
  isGeneratedWorkEmail, normalizeWorkEmail, normalizeWorkEmailDomain, workEmailCandidates, workEmailUsername,
  WORK_EMAIL_USERNAME_RULES, WORK_EMAIL_WHEN_TAKEN,
  type WorkEmailNameProblem, type WorkEmailRandom, type WorkEmailRule, type WorkEmailUsernameRule, type WorkEmailWhenTaken,
} from '../lib/work-email-rule';
import { lockAccessConfigurationTx } from './access-configuration-lock';
import { withPersonnelRead } from './personnel-read-bounds';
import { workforceCompanies, workforceCompanyPredicate, workforceEmploymentPredicate } from './workforce-access';

export const WORK_EMAIL_TEMPLATE_NAME_MAX = 120;

export type WorkEmailTemplateProblem =
  | 'admin_required' | 'group_admin_required' | 'other_company' | 'not_found' | 'stale' | 'active'
  | 'name_required' | 'name_too_long' | 'companies_required' | 'rule_invalid' | 'domain_invalid'
  | 'company_has_template' | 'all_companies_has_template';

const SENTENCE: Record<WorkEmailTemplateProblem, string> = {
  admin_required: 'Only an HR administrator can manage email address templates.',
  group_admin_required: 'Only an administrator for all companies can do this.',
  other_company: 'This template names a company you do not administer.',
  not_found: 'This template no longer exists.',
  stale: 'Someone else changed this template after you opened it.',
  active: 'Deactivate this template before you delete it.',
  name_required: 'Enter a template name.',
  name_too_long: `A template name can be at most ${WORK_EMAIL_TEMPLATE_NAME_MAX} characters.`,
  companies_required: 'Choose at least one company.',
  rule_invalid: 'Choose a username condition and what to do with a duplicate.',
  domain_invalid: 'Enter a domain, for example company.com.',
  company_has_template: 'A company you chose already has an active template.',
  all_companies_has_template: 'There is already an active template for all companies.',
};

/** Every refusal of the settings page. `conflict` names the company and the template it already has; both are the caller's to read. */
export class WorkEmailTemplateError extends Error {
  constructor(readonly problem: WorkEmailTemplateProblem, readonly conflict: { company: string | null; template: string } | null = null) {
    super(SENTENCE[problem]);
    this.name = 'WorkEmailTemplateError';
  }
}

/** A save whose address somebody else has. `suggestion` is the next free one when the address was generated; a typed address
 *  is never replaced. Thrown before anything is written, and never says who has it. */
export class WorkEmailTakenError extends Error {
  constructor(readonly email: string, readonly suggestion: string | null) {
    super(suggestion ? `This work email was just taken. The next free address is ${suggestion}.` : 'Another employee already uses this work email.');
    this.name = 'WorkEmailTakenError';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TENANT = sql`(select app.current_tenant_id())`;
const ENABLED = sql`exists (select 1 from work_email_setting s where s.tenant_id = ${TENANT} and s.enabled)`;

// ── Which template a company has ────────────────────────────────────────────────────────────────────────────────

/** The template in force for one company. */
export type WorkEmailTemplateInForce = WorkEmailRule & { id: string; name: string };

/**
 * The template in force for a company, or null, as ONE expression, so that a save adds it to a statement it already sends. The
 * switch is asked first: while it is off nothing else is read. `companyId` is a uuid expression of the enclosing statement.
 */
export const workEmailTemplateSql = (companyId: SQL): SQL<WorkEmailTemplateInForce | null> => sql<WorkEmailTemplateInForce | null>`(case when ${ENABLED} then (
  select jsonb_build_object('id', wt.id, 'name', wt.name, 'rule', wt.username_rule, 'whenTaken', wt.when_taken, 'domain', wt.domain)
  from work_email_template wt where wt.tenant_id = ${TENANT} and wt.active and (wt.all_companies
    or exists (select 1 from work_email_template_company wc where wc.template_id = wt.id and wc.company_id = ${companyId} and wc.active))
  order by wt.all_companies limit 1) end)`;

/** The template for an existing person: of the record that is open when it is theirs, otherwise of the newest employment they
 *  still have. Read from their employments here; an id that is not one of them changes nothing. */
export async function workEmailTemplateForPersonTx(tx: Tx, personId: string, employmentId?: string): Promise<WorkEmailTemplateInForce | null> {
  const open = employmentId && UUID.test(employmentId) ? employmentId : null;
  const [row] = await tx.execute<{ template: WorkEmailTemplateInForce | null }>(sql`select x.template from (
      select e.id, e.terminated_on, e.hired_on, ${workEmailTemplateSql(sql`e.company_id`)} as template
      from employment e where ${ENABLED} and e.person_id = ${personId}::uuid and e.tenant_id = ${TENANT} and e.voided_at is null) x
    where x.template is not null
    order by (x.id = ${open}::uuid) desc nulls last, (x.terminated_on is null) desc, x.hired_on desc nulls last, x.id limit 1`);
  return row?.template ?? null;
}

/** For which companies the forms offer Generate Email. */
export type WorkEmailCompanies = { all: boolean; companyIds: string[] };
/** The same as one expression, for a page that already sends a statement. Null when the switch is off. */
export const workEmailCompaniesSql: SQL<WorkEmailCompanies | null> = sql<WorkEmailCompanies | null>`(case when ${ENABLED} then jsonb_build_object(
  'all', exists (select 1 from work_email_template wt where wt.tenant_id = ${TENANT} and wt.active and wt.all_companies),
  'companyIds', coalesce((select jsonb_agg(wc.company_id) from work_email_template_company wc where wc.tenant_id = ${TENANT} and wc.active), '[]'::jsonb)) end)`;
/** Which of a form's companies the generator fills in for. Null: none, and the form is then what it was. The ids of companies
 *  that are not on the form stay here. */
export function workEmailCompanyIds(covered: WorkEmailCompanies | null | undefined, companyIds: readonly string[]): string[] | null {
  const ids = covered ? companyIds.filter((id) => covered.all || covered.companyIds.includes(id)) : [];
  return ids.length ? ids : null;
}
export async function workEmailCompanies(ctx: SessionContext): Promise<WorkEmailCompanies | null> {
  if (!isAdmin(ctx)) return null;
  return withTenant(ctx, async (tx) => {
    const [row] = await tx.execute<{ companies: WorkEmailCompanies | null }>(sql`select ${workEmailCompaniesSql} as companies`);
    return row?.companies ?? null;
  });
}

// ── Asking for an address ───────────────────────────────────────────────────────────────────────────────────────

type Except = { personId?: string | null; draftId?: string | null };
/** The addresses in the list that somebody has, small letters, in one statement. An address holds no comma, quote or brace that
 *  this module put there, and one that was typed is quoted, so the array literal always means the same list. */
async function takenTx(tx: Tx, emails: readonly string[], except: Except): Promise<Set<string>> {
  const list = '{' + emails.map((email) => `"${email.replace(/[\\"]/g, (c) => `\\${c}`)}"`).join(',') + '}';
  const rows = await tx.execute<{ email: string }>(sql`select t.email from app.work_emails_taken(${list}::text[], ${except.personId ?? null}::uuid, ${except.draftId ?? null}::uuid) as t(email)`);
  return new Set(Array.from(rows, (row) => row.email));
}
/** The first free address of a rule. One question to the database; a second and last one when every address of the first is taken. */
async function firstFreeTx(tx: Tx, username: string, rule: WorkEmailRule, except: Except, random?: WorkEmailRandom): Promise<string | null> {
  for (const round of [0, 1] as const) {
    const candidates = workEmailCandidates(username, rule, round, random);
    const taken = await takenTx(tx, candidates, except);
    const free = candidates.find((email) => !taken.has(email));
    if (free) return free;
  }
  return null;
}

export type WorkEmailSuggestion =
  /** `taken` is the plain address of the rule when somebody has it, for the line under the field. */
  | { ok: true; email: string; template: string; taken: string | null }
  /** 'none': the switch is off, or no template covers the company. */
  | { ok: false; reason: 'none' | 'permission' | 'no_free' | WorkEmailNameProblem };
export type WorkEmailSubject =
  /** The new employee form, or a draft, which keeps its own address when it already has the right one. */
  | { companyId: string; fullName: string; draftId?: string }
  /** An existing employee. The company, and the name when none is given, are read from the record. */
  | { employmentId: string; fullName?: string };

/**
 * The address the form fills in. It reads and never writes: the address is not held, and the save asks again. The right is the
 * one to edit the work email (Workforce maintain) for that company or that employee, and refusals are answers, not errors.
 */
export async function suggestWorkEmail(ctx: SessionContext, subject: WorkEmailSubject, random?: WorkEmailRandom): Promise<WorkEmailSuggestion> {
  if (!isAdmin(ctx)) return { ok: false, reason: 'permission' };
  const id = 'companyId' in subject ? subject.companyId : subject.employmentId;
  if (!UUID.test(id)) return { ok: false, reason: 'permission' };
  return withPersonnelRead(ctx, async (tx): Promise<WorkEmailSuggestion> => {
    const [row] = await tx.execute<{ allowed: boolean; template: WorkEmailTemplateInForce | null; personId: string | null; fullName: string | null }>('companyId' in subject
      ? sql`select ${workforceCompanyPredicate(sql`${id}::uuid`, 'maintain')} as allowed, ${workEmailTemplateSql(sql`${id}::uuid`)} as template, null::uuid as "personId", null::text as "fullName"`
      : sql`select ${workforceEmploymentPredicate(sql`e.id`, 'maintain')} as allowed, ${workEmailTemplateSql(sql`e.company_id`)} as template, p.id as "personId", p.full_name as "fullName"
          from employment e join person p on p.id = e.person_id where e.id = ${id}::uuid and e.tenant_id = ${TENANT} and e.voided_at is null`);
    if (!row?.allowed) return { ok: false, reason: 'permission' };
    if (!row.template) return { ok: false, reason: 'none' };
    const formed = workEmailUsername(subject.fullName?.trim() || row.fullName, row.template.rule);
    if (!formed.ok) return { ok: false, reason: formed.problem };
    const draftId = 'companyId' in subject && subject.draftId && UUID.test(subject.draftId) ? subject.draftId : null;
    const email = await firstFreeTx(tx, formed.username, row.template, { personId: row.personId, draftId }, random);
    if (!email) return { ok: false, reason: 'no_free' };
    const plain = `${formed.username}@${row.template.domain}`;
    return { ok: true, email, template: row.template.name, taken: email === plain ? null : plain };
  });
}

/**
 * The check of a save, for an address that is new or changed. Call it with the template the same transaction read for the
 * company; without one nothing is asked and nothing is refused. The caller holds the Access lock already and saves one address,
 * so this lock is always the second one and two saves cannot wait for each other.
 *
 * `generated` is what the browser says; the template and the name have to agree before it counts. Answers with the template to
 * name in the event when the address was generated, and throws WorkEmailTakenError when somebody has it.
 */
export async function claimWorkEmailTx(tx: Tx, ctx: SessionContext, p: {
  template: WorkEmailTemplateInForce | null | undefined; email: string | null | undefined; fullName: string | null | undefined; generated?: boolean; except?: Except;
}): Promise<{ workEmailTemplateId: string } | null> {
  const email = normalizeWorkEmail(p.email);
  if (!p.template || !email) return null;
  const generated = p.generated === true && isGeneratedWorkEmail(email, p.fullName, p.template);
  // The key of app.create_login_person (0676). The question is a statement of its own, so it sees what the last holder saved.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`login-person:${ctx.tenantId}:${email}`}, 0))`);
  if (!(await takenTx(tx, [email], p.except ?? {})).size) return generated ? { workEmailTemplateId: p.template.id } : null;
  const formed = generated ? workEmailUsername(p.fullName, p.template.rule) : null;
  throw new WorkEmailTakenError(email, formed?.ok ? await firstFreeTx(tx, formed.username, p.template, p.except ?? {}) : null);
}

// ── The settings page ───────────────────────────────────────────────────────────────────────────────────────────

export type WorkEmailTemplateListRow = {
  id: string; name: string; allCompanies: boolean; rule: WorkEmailUsernameRule; whenTaken: WorkEmailWhenTaken; domain: string; active: boolean;
  /** How many companies it names, and the first of them by name, for the row's tooltip. */
  companyCount: number; companyNames: string[];
  /** An all-companies template, or one that also names a company of somebody else, is used but not changed. */
  editable: boolean;
};
export type WorkEmailTemplate = {
  id: string; name: string; allCompanies: boolean; companyIds: string[]; rule: WorkEmailUsernameRule; whenTaken: WorkEmailWhenTaken; domain: string;
  active: boolean; version: number; editable: boolean;
};
export type WorkEmailSettingsPage = {
  enabled: boolean;
  /** Whether the caller may use the switch and write all-companies templates. */
  groupAdmin: boolean;
  list: { rows: WorkEmailTemplateListRow[] } & KeysetRead;
  /** The companies the caller administers, A to Z, for the form. An archived one is there only when the open template names it. */
  companies: { id: string; name: string }[];
  /** The template asked for, or null when there is none the caller may read. */
  template: WorkEmailTemplate | null;
};
const NAMES_SHOWN = 12;
/** The companies the template `x` names. */
const COMPANY_IDS = sql`coalesce((select jsonb_agg(c.company_id) from work_email_template_company c where c.template_id = x.id), '[]'::jsonb)`;
const likeTerm = (v: string) => `%${v.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** Everything the page shows, from one read-only snapshot. `companyIds` is the top bar's scope; an all-companies template is in every scope. */
export async function readWorkEmailSettings(ctx: SessionContext, p: {
  companyIds?: readonly string[]; q?: string | null; templateId?: string | null;
  page: Pick<KeysetPageQuery, 'limit' | 'after' | 'before' | 'last' | 'exactCount' | 'size'>;
}): Promise<WorkEmailSettingsPage> {
  if (!isAdmin(ctx)) throw new WorkEmailTemplateError('admin_required');
  const groupAdmin = isGroupAdmin(ctx);
  const q = (p.q ?? '').trim().slice(0, 100);
  const population = sql`from work_email_template x where x.tenant_id = ${TENANT}
    ${p.companyIds?.length ? sql`and (x.all_companies or exists (select 1 from work_email_template_company c where c.template_id = x.id and c.company_id = any (${uuidArrayParam(p.companyIds)}))
      or not exists (select 1 from work_email_template_company c where c.template_id = x.id))` : sql``}
    ${q ? sql`and (x.name ilike ${likeTerm(q)} or exists (select 1 from work_email_template_company c join company o on o.id = c.company_id where c.template_id = x.id and o.legal_name ilike ${likeTerm(q)}))` : sql``}`;
  return withTenant(ctx, async (tx) => {
    const own = Array.from(await tx.execute<{ id: string; name: string; archived: boolean }>(sql`select o.id, o.legal_name as name, o.archived_at is not null as archived
      from company o where o.tenant_id = ${TENANT} and ${workforceCompanyPredicate(sql`o.id`, 'maintain')} order by lower(o.legal_name), o.id`));
    const mine = new Set(own.map((company) => company.id));
    const mayChange = (row: { all_companies: boolean; company_ids: string[] }) => (row.all_companies ? groupAdmin : row.company_ids.every((id) => mine.has(id)) && (groupAdmin || row.company_ids.length > 0));

    const read = async (cursor: Pick<KeysetPageQuery, 'after' | 'before' | 'last'>) => {
      const backwards = cursor.before !== undefined || cursor.last;
      const anchor = (id: string) => sql`(select lower(a.name), a.id from work_email_template a where a.id = ${id}::uuid)`;
      const seek = cursor.after ? sql`and (lower(x.name), x.id) > ${anchor(cursor.after)}` : cursor.before ? sql`and (lower(x.name), x.id) < ${anchor(cursor.before)}` : sql``;
      return Array.from(await tx.execute<{ id: string; name: string; all_companies: boolean; rule: WorkEmailUsernameRule; when_taken: WorkEmailWhenTaken; domain: string; active: boolean; company_ids: string[]; company_names: string[] }>(sql`
        select x.id, x.name, x.all_companies, x.username_rule as rule, x.when_taken, x.domain, x.active, ${COMPANY_IDS} as company_ids,
          coalesce((select jsonb_agg(n.legal_name order by lower(n.legal_name)) from (select o.legal_name from work_email_template_company c join company o on o.id = c.company_id
            where c.template_id = x.id order by lower(o.legal_name) limit ${NAMES_SHOWN}) n), '[]'::jsonb) as company_names
        ${population} ${seek} order by ${backwards ? sql`lower(x.name) desc, x.id desc` : sql`lower(x.name), x.id`} limit ${keysetReadLimit(p.page)}`));
    };
    const cursor = { after: p.page.after, before: p.page.before, last: p.page.last };
    let fetched = await read(cursor);
    let anchorFound = true;
    if (fetched.length === 0 && (p.page.after || p.page.before)) { anchorFound = false; fetched = await read({ last: false }); }
    const page = keysetSlice(fetched, { ...(anchorFound ? cursor : { last: false }), limit: p.page.limit }, anchorFound);
    const cap = listCountCap(p.page.size);
    // The switch travels with the count: the page needs both and neither depends on the other.
    const [counted] = await tx.execute<{ n: number; enabled: boolean }>(p.page.exactCount ? sql`select (select count(*)::int ${population}) as n, ${ENABLED} as enabled`
      : sql`select (select count(*)::int from (select 1 ${population} limit ${cap + 1}) bounded) as n, ${ENABLED} as enabled`);

    const open = p.templateId && UUID.test(p.templateId) ? Array.from(await tx.execute<{ id: string; name: string; all_companies: boolean; rule: WorkEmailUsernameRule; when_taken: WorkEmailWhenTaken; domain: string; active: boolean; version: number; company_ids: string[] }>(sql`
      select x.id, x.name, x.all_companies, x.username_rule as rule, x.when_taken, x.domain, x.active, x.version, ${COMPANY_IDS} as company_ids
      from work_email_template x where x.id = ${p.templateId}::uuid and x.tenant_id = ${TENANT}`))[0] : undefined;
    return {
      enabled: counted?.enabled === true, groupAdmin,
      list: {
        rows: page.rows.map((r) => ({
          id: r.id, name: r.name, allCompanies: r.all_companies, rule: r.rule, whenTaken: r.when_taken, domain: r.domain, active: r.active,
          companyCount: r.company_ids.length, companyNames: r.company_names, editable: mayChange(r),
        })),
        total: cappedTotal(Number(counted?.n ?? 0), cap, p.page.exactCount), hasPrev: page.hasPrev, hasNext: page.hasNext, anchorFound,
      },
      companies: own.filter((company) => !company.archived || open?.company_ids.includes(company.id)).map(({ id, name }) => ({ id, name })),
      template: open ? {
        id: open.id, name: open.name, allCompanies: open.all_companies, companyIds: open.company_ids, rule: open.rule, whenTaken: open.when_taken, domain: open.domain,
        active: open.active, version: Number(open.version), editable: mayChange(open),
      } : null,
    };
  }, { readOnlySnapshot: true });
}

// ── Writing ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** What the form posts. Everything is judged again here. */
export type WorkEmailTemplateInput = {
  name: string; allCompanies: boolean; companyIds: readonly string[]; rule: string; whenTaken: string; domain: string; active: boolean;
};
type Accepted = { name: string; allCompanies: boolean; companyIds: string[]; usernameRule: WorkEmailUsernameRule; whenTaken: WorkEmailWhenTaken; domain: string; active: boolean };

function accepted(input: WorkEmailTemplateInput): Accepted {
  const name = String(input.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw new WorkEmailTemplateError('name_required');
  if ([...name].length > WORK_EMAIL_TEMPLATE_NAME_MAX) throw new WorkEmailTemplateError('name_too_long');
  const allCompanies = input.allCompanies === true;
  const companyIds = allCompanies ? [] : [...new Set((Array.isArray(input.companyIds) ? input.companyIds : []).map((id) => String(id).toLowerCase()))];
  if (!allCompanies && companyIds.length === 0) throw new WorkEmailTemplateError('companies_required');
  if (companyIds.some((id) => !UUID.test(id))) throw new WorkEmailTemplateError('other_company');
  const usernameRule = WORK_EMAIL_USERNAME_RULES.find((rule) => rule === input.rule);
  const whenTaken = WORK_EMAIL_WHEN_TAKEN.find((mode) => mode === input.whenTaken);
  if (!usernameRule || !whenTaken) throw new WorkEmailTemplateError('rule_invalid');
  const domain = normalizeWorkEmailDomain(input.domain);
  if (!domain) throw new WorkEmailTemplateError('domain_invalid');
  return { name, allCompanies, companyIds, usernameRule, whenTaken, domain, active: input.active === true };
}

/** Live authority for who a template is for: the group administrator for all companies, and Workforce maintain in EVERY company
 *  named. The caller's companies are read once for a save, however many it names and however often it asks: nobody's access
 *  changes while the save holds the Access lock. Row security (11050) holds the same rule. */
type AssertMayWrite = (allCompanies: boolean, companyIds: readonly string[]) => Promise<void>;
function mayWriteTx(tx: Tx, ctx: SessionContext): AssertMayWrite {
  let mine: ReadonlySet<string> | undefined;
  return async (allCompanies, companyIds) => {
    if (allCompanies) {
      if (!isGroupAdmin(ctx)) throw new WorkEmailTemplateError('group_admin_required');
      return;
    }
    mine ??= new Set(await workforceCompanies(ctx, 'maintain', tx));
    for (const id of companyIds) if (!mine.has(id)) throw new WorkEmailTemplateError('other_company');
  };
}

/** The friendly half of "one active template for each company": it names what is in the way. The unique indexes are the other. */
async function assertNoOtherActiveTx(tx: Tx, p: { id: string; allCompanies: boolean; companyIds: readonly string[] }): Promise<void> {
  const [other] = Array.from(await tx.execute<{ company: string | null; template: string }>(p.allCompanies
    ? sql`select null::text as company, x.name as template from work_email_template x where x.tenant_id = ${TENANT} and x.all_companies and x.active and x.id <> ${p.id}::uuid limit 1`
    : sql`select o.legal_name as company, x.name as template from work_email_template_company c join work_email_template x on x.id = c.template_id join company o on o.id = c.company_id
        where c.tenant_id = ${TENANT} and c.active and c.company_id = any (${uuidArrayParam(p.companyIds)}) and c.template_id <> ${p.id}::uuid order by lower(o.legal_name), o.id limit 1`));
  if (other) throw new WorkEmailTemplateError(p.allCompanies ? 'all_companies_has_template' : 'company_has_template', { company: other.company, template: other.template });
}
/** Two administrators at the same moment pass the check above; the index refuses the second, who cannot be told by whom. */
function writeRefusal(e: unknown): never {
  const constraint = pgSqlState(e) === '23505' ? pgErrorDetail(e).constraint : null;
  if (constraint === 'work_email_template_company_active_uq') throw new WorkEmailTemplateError('company_has_template');
  if (constraint === 'work_email_template_active_all_uq') throw new WorkEmailTemplateError('all_companies_has_template');
  throw e;
}

type Verb = 'created' | 'updated' | 'activated' | 'deactivated' | 'deleted';
const event = (tx: Tx, ctx: SessionContext, verb: Verb, id: string, payload: Record<string, unknown>) => appendEvent(tx, {
  tenantId: ctx.tenantId, aggregateType: 'work-email-template', aggregateId: id, eventType: `work-email-template.${verb}`, actor: actorOf(ctx), payload,
});
const linksOf = (ctx: SessionContext, templateId: string, companyIds: readonly string[], active: boolean) => companyIds.map((companyId) => ({ templateId, tenantId: ctx.tenantId, companyId, active }));

export async function createWorkEmailTemplate(ctx: SessionContext, input: WorkEmailTemplateInput): Promise<{ id: string }> {
  if (!isAdmin(ctx)) throw new WorkEmailTemplateError('admin_required');
  const { companyIds, ...row } = accepted(input);
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationTx(tx, ctx.tenantId);
    await mayWriteTx(tx, ctx)(row.allCompanies, companyIds);
    // The id is made here: until the companies are written the new row is nobody's to read, so it could not be returned.
    const id = randomUUID();
    if (row.active) await assertNoOtherActiveTx(tx, { id, allCompanies: row.allCompanies, companyIds });
    await tx.insert(workEmailTemplate).values({ id, tenantId: ctx.tenantId, ...row, createdByUserId: ctx.userId ?? null, updatedByUserId: ctx.userId ?? null }).catch(writeRefusal);
    if (companyIds.length) await tx.insert(workEmailTemplateCompany).values(linksOf(ctx, id, companyIds, row.active)).catch(writeRefusal);
    await event(tx, ctx, 'created', id, { name: row.name, allCompanies: row.allCompanies, companyIds, active: row.active });
    return { id };
  });
}

/** The template to change, locked. A template the caller may read but not change is told apart from one that is gone. */
async function templateToChangeTx(tx: Tx, assertMayWrite: AssertMayWrite, id: string) {
  if (!UUID.test(id)) throw new WorkEmailTemplateError('not_found');
  const [seen] = Array.from(await tx.execute<{ all_companies: boolean; company_ids: string[] }>(sql`select x.all_companies, ${COMPANY_IDS} as company_ids from work_email_template x where x.id = ${id}::uuid and x.tenant_id = ${TENANT}`));
  if (!seen) throw new WorkEmailTemplateError('not_found');
  await assertMayWrite(seen.all_companies, seen.company_ids);
  const [row] = await tx.select({
    id: workEmailTemplate.id, name: workEmailTemplate.name, allCompanies: workEmailTemplate.allCompanies, usernameRule: workEmailTemplate.usernameRule,
    whenTaken: workEmailTemplate.whenTaken, domain: workEmailTemplate.domain, active: workEmailTemplate.active, version: workEmailTemplate.version,
  }).from(workEmailTemplate).where(eq(workEmailTemplate.id, id)).limit(1).for('update');
  if (!row) throw new WorkEmailTemplateError('not_found');
  // Read again under the row lock: another save may have changed who the template is for while this one waited, and the right
  // to change it was judged for the companies it had before.
  const links = await tx.select({ companyId: workEmailTemplateCompany.companyId }).from(workEmailTemplateCompany).where(eq(workEmailTemplateCompany.templateId, id));
  const companyIds = links.map((link) => link.companyId);
  if (row.allCompanies !== seen.all_companies || companyIds.length !== seen.company_ids.length || companyIds.some((company) => !seen.company_ids.includes(company))) throw new WorkEmailTemplateError('stale');
  return { ...row, companyIds };
}

/** Save the whole form. `version` is the one it was opened with; an older one is refused, so two people never overwrite each other. */
export async function updateWorkEmailTemplate(ctx: SessionContext, p: { id: string; version: number } & WorkEmailTemplateInput): Promise<void> {
  if (!isAdmin(ctx)) throw new WorkEmailTemplateError('admin_required');
  const { companyIds, ...after } = accepted(p);
  await withTenant(ctx, async (tx) => {
    await lockAccessConfigurationTx(tx, ctx.tenantId);
    const assertMayWrite = mayWriteTx(tx, ctx);
    const before = await templateToChangeTx(tx, assertMayWrite, p.id);
    if (before.version !== p.version) throw new WorkEmailTemplateError('stale');
    await assertMayWrite(after.allCompanies, companyIds);
    const added = companyIds.filter((id) => !before.companyIds.includes(id));
    const removed = before.companyIds.filter((id) => !companyIds.includes(id));
    const fields = [
      ...(['name', 'allCompanies', 'usernameRule', 'whenTaken', 'domain', 'active'] as const).filter((key) => before[key] !== after[key]),
      ...(added.length || removed.length ? ['companies'] : []),
    ].sort();
    if (!fields.length) return;
    if (after.active) await assertNoOtherActiveTx(tx, { id: p.id, allCompanies: after.allCompanies, companyIds });

    const save = async () => {
      const saved = await tx.update(workEmailTemplate).set({ ...after, version: before.version + 1, updatedByUserId: ctx.userId ?? null, updatedAt: sql`now()` })
        .where(and(eq(workEmailTemplate.id, before.id), eq(workEmailTemplate.version, before.version))).returning({ id: workEmailTemplate.id }).catch(writeRefusal);
      if (!saved.length) throw new WorkEmailTemplateError('stale');
    };
    // The companies carry the template's own status (a foreign key keeps the two equal), and a company added to a template that
    // is being switched off must not be active for a moment beside the one it has. So switching off comes first and every other
    // change last. New companies go in before old ones leave: a template that names nobody cannot be seen by its administrator.
    const offFirst = before.active && !after.active;
    if (offFirst) await save();
    if (added.length) await tx.insert(workEmailTemplateCompany).values(linksOf(ctx, before.id, added, before.active && after.active)).catch(writeRefusal);
    if (removed.length) await tx.delete(workEmailTemplateCompany).where(and(eq(workEmailTemplateCompany.templateId, before.id), anyUuid(workEmailTemplateCompany.companyId, removed)));
    if (!offFirst) await save();
    await event(tx, ctx, 'updated', before.id, { name: after.name, ...(before.name === after.name ? {} : { previousName: before.name }), fields, allCompanies: after.allCompanies, companyIds });
  });
}

export async function setWorkEmailTemplateActive(ctx: SessionContext, p: { id: string; active: boolean }): Promise<{ name: string }> {
  if (!isAdmin(ctx)) throw new WorkEmailTemplateError('admin_required');
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationTx(tx, ctx.tenantId);
    const row = await templateToChangeTx(tx, mayWriteTx(tx, ctx), p.id);
    if (row.active !== p.active) {
      if (p.active) await assertNoOtherActiveTx(tx, row);
      await tx.update(workEmailTemplate).set({ active: p.active, version: row.version + 1, updatedByUserId: ctx.userId ?? null, updatedAt: sql`now()` }).where(eq(workEmailTemplate.id, row.id)).catch(writeRefusal);
      await event(tx, ctx, p.active ? 'activated' : 'deactivated', row.id, { name: row.name, allCompanies: row.allCompanies, companyIds: row.companyIds });
    }
    return { name: row.name };
  });
}

/** Only an inactive template (owner decision D6). The addresses it made are on the employees and stay as they are. */
export async function deleteWorkEmailTemplate(ctx: SessionContext, p: { id: string }): Promise<{ name: string }> {
  if (!isAdmin(ctx)) throw new WorkEmailTemplateError('admin_required');
  return withTenant(ctx, async (tx) => {
    await lockAccessConfigurationTx(tx, ctx.tenantId);
    const row = await templateToChangeTx(tx, mayWriteTx(tx, ctx), p.id);
    if (row.active) throw new WorkEmailTemplateError('active');
    await tx.delete(workEmailTemplate).where(eq(workEmailTemplate.id, row.id));
    await event(tx, ctx, 'deleted', row.id, { name: row.name, allCompanies: row.allCompanies, companyIds: row.companyIds });
    return { name: row.name };
  });
}

/** The switch, for the whole tenant. No address changes when it is used. */
export async function setWorkEmailGeneratorEnabled(ctx: SessionContext, p: { enabled: boolean }): Promise<void> {
  if (!isGroupAdmin(ctx)) throw new WorkEmailTemplateError(isAdmin(ctx) ? 'group_admin_required' : 'admin_required');
  const enabled = p.enabled === true;
  await withTenant(ctx, async (tx) => {
    await lockAccessConfigurationTx(tx, ctx.tenantId);
    const changed = await tx.execute<{ enabled: boolean }>(sql`insert into work_email_setting as s (tenant_id, enabled, updated_by_user_id) values (${ctx.tenantId}::uuid, ${enabled}, ${ctx.userId ?? null}::uuid)
      on conflict (tenant_id) do update set enabled = excluded.enabled, version = s.version + 1, updated_by_user_id = excluded.updated_by_user_id, updated_at = now() where s.enabled is distinct from excluded.enabled
      returning s.enabled`);
    if (Array.from(changed).length) await appendEvent(tx, {
      tenantId: ctx.tenantId, aggregateType: 'work-email-setting', aggregateId: ctx.tenantId, eventType: enabled ? 'work-email-setting.switched-on' : 'work-email-setting.switched-off', actor: actorOf(ctx), payload: { fields: ['enabled'] },
    });
  });
}
