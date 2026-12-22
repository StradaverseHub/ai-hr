/**
 * Board 6e7d2d2f (plan revision 2) — Payroll > Settings > Transaction Submission Settings. The ONE owner of every write to
 * the access tables (migrations 10180 and 10480): named configurations with their permitted Pay Items, Master Persons and
 * submitters, each submitter with the companies ticked for them; and, per company, who is notified and the cut-off day.
 *
 * WHAT A CONFIGURATION GIVES. A submitter may key a Pay Item of the configuration for a company ticked for them in the
 * SAME configuration, while it is active. Several configurations add up pair by pair, never company list with Pay Item
 * list (app.payroll_txn_submit_items). There is no "all companies" choice, and being employed by a company ticks nothing.
 *
 * WHO MAY CHANGE ONE. A payroll administrator of EVERY company in it. An administrator of only some sees it read-only with a
 * count for the others. Row security (10480) refuses the same if a check here is ever bypassed. A screen opened before
 * someone else saved is refused by the configuration's version.
 *
 * A Master Person coordinates: they follow the status of submissions sent under the configuration (header columns only,
 * core/payroll-txn-submission.ts listMasterSubmissions). Being one gives no right to key, review or change anything.
 *
 * READS are bounded and set-based. EVENTS carry ids and counts only.
 */
import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { pgSqlState } from '../lib/db-error';
import { isoInstant, type PayItemEntry } from '../lib/payroll-txn-submission-model';
import type { PayRule } from './pay-rule';
import { SubmissionError, payItemEntry, type OfferedPayItem } from './payroll-txn-submission';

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
export const CONFIG_MAX_SUBMITTERS = 500;
export const CONFIG_MAX_MASTERS = 100;
export const CONFIG_MAX_PAY_ITEMS = 200;
export const CONFIG_MAX_ACCESS = 5000;

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export type SubmissionConfigSummary = {
  id: string; name: string; description: string | null; active: boolean; version: number; masters: number; submitters: number; companies: number;
  payItems: number; createdBy: string | null; createdAt: string;
  /** Companies in it the caller does not administer payroll for: a count, never a name. */
  outsideCompanies: number;
  /** The caller administers every company in it, so may change it. */
  manageable: boolean;
  /** A submission was sent under it: it can be deactivated, not deleted. */
  used: boolean;
};

/** The configurations that hold a company the caller administers payroll for, by name (at most CONFIG_LIST_LIMIT). */
export async function submissionConfigs(s: SessionContext): Promise<{ configs: SubmissionConfigSummary[]; truncated: boolean }> {
  return withTenant(s, async (tx) => {
    const rows = await tx.execute<Record<string, unknown>>(sql`
      with page as materialized (
        select c.*, f.outside_companies, f.manageable, f.used from payroll_txn_submission_config c join app.payroll_txn_config_facts() f on f.config_id = c.id
        where c.tenant_id = ${s.tenantId}::uuid order by lower(c.name), c.id limit ${CONFIG_LIST_LIMIT + 1}
      )
      select page.id, page.name, page.description, page.active, page.version, page.created_at, page.outside_companies, page.manageable, page.used, n.full_name as created_by_name,
        (select count(*)::int from payroll_txn_submission_config_master m where m.config_id = page.id) as masters,
        (select count(*)::int from payroll_txn_submission_config_pay_item i where i.config_id = page.id) as pay_items,
        coalesce(g.people, 0) as submitters, coalesce(g.companies, 0) as companies
      from page
      left join (select g.config_id, count(distinct g.app_user_id)::int as people, count(distinct g.company_id)::int as companies
        from payroll_txn_submitter_grant g where g.company_id = any (${adminCompanies}) group by g.config_id) g on g.config_id = page.id
      left join app.actor_display_names((select array_agg(distinct page.created_by) from page where page.created_by is not null)) n on n.id = page.created_by
      order by lower(page.name), page.id`);
    return { configs: rows.slice(0, CONFIG_LIST_LIMIT).map(summaryOf), truncated: rows.length > CONFIG_LIST_LIMIT };
  }, { readOnlySnapshot: true });
}
const summaryOf = (r: Record<string, unknown>): SubmissionConfigSummary => ({
  id: String(r.id), name: String(r.name), description: (r.description as string | null) ?? null, active: r.active === true, version: Number(r.version),
  masters: Number(r.masters ?? 0), submitters: Number(r.submitters ?? 0), companies: Number(r.companies ?? 0), payItems: Number(r.pay_items ?? 0),
  createdBy: (r.created_by_name as string | null) ?? null, createdAt: isoInstant(r.created_at)!, outsideCompanies: Number(r.outside_companies ?? 0),
  manageable: r.manageable === true, used: r.used === true,
});

export type ConfigPerson = { appUserId: string; name: string; employeeCode: string | null; employedBy: string | null };
export type ConfigSubmitter = ConfigPerson & { companyIds: string[];
  /** Access carried over switched off (10480 backfill): shown unticked, kept until it is ticked or the person is removed. */
  inactiveCompanyIds: string[] };
export type SubmissionConfigDetail = Omit<SubmissionConfigSummary, 'masters' | 'submitters' | 'companies' | 'payItems'> & {
  masters: ConfigPerson[]; submitters: ConfigSubmitter[]; payItems: { id: string; code: string; name: string }[] };

/** One configuration as its editor shows it. Companies and submitters outside the caller's administration are not in it. */
export async function submissionConfig(s: SessionContext, id: string): Promise<SubmissionConfigDetail | null> {
  if (!isId(id)) return null;
  return withTenant(s, async (tx) => {
    const [c] = await tx.execute<Record<string, unknown>>(sql`select c.*, f.outside_companies, f.manageable, f.used,
        (select n.full_name from app.actor_display_names(array[c.created_by]) n) as created_by_name,
        (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name) order by p.code, p.id), '[]'::jsonb)
          from payroll_txn_submission_config_pay_item i join pay_component p on p.id = i.component_id where i.config_id = c.id) as items
      from payroll_txn_submission_config c join app.payroll_txn_config_facts() f on f.config_id = c.id
      where c.id = ${id}::uuid and c.tenant_id = ${s.tenantId}::uuid`);
    if (!c) return null;
    const people = await tx.execute<{ app_user_id: string; name: string | null; code: string | null; employer: string | null; master: boolean;
      companies: string[] | null; inactive: string[] | null }>(sql`
      with m as (select app_user_id from payroll_txn_submission_config_master where config_id = ${id}::uuid),
        g as (select app_user_id, company_id, active from payroll_txn_submitter_grant where config_id = ${id}::uuid and company_id = any (${adminCompanies})),
        ids as materialized (select app_user_id from m union select app_user_id from g)
      select i.app_user_id, n.full_name as name, e.employee_code as code, e.legal_name as employer, exists (select 1 from m where m.app_user_id = i.app_user_id) as master,
        (select array_agg(g.company_id::text) from g where g.app_user_id = i.app_user_id and g.active) as companies,
        (select array_agg(g.company_id::text) from g where g.app_user_id = i.app_user_id and not g.active) as inactive
      from ids i left join app.actor_display_names((select array_agg(app_user_id) from ids)) n on n.id = i.app_user_id
      left join lateral (select e.employee_code, co.legal_name from app_user u join employment e on e.person_id = u.person_id and e.tenant_id = u.tenant_id
          join company co on co.id = e.company_id where u.id = i.app_user_id order by e.terminated_on desc nulls first, e.hired_on desc, e.id limit 1) e on true
      order by n.full_name, i.app_user_id`);
    const personOf = (p: (typeof people)[number]): ConfigPerson => ({ appUserId: p.app_user_id, name: p.name ?? '—', employeeCode: p.code, employedBy: p.employer });
    return {
      id: String(c.id), name: String(c.name), description: (c.description as string | null) ?? null, active: c.active === true, version: Number(c.version),
      createdBy: (c.created_by_name as string | null) ?? null, createdAt: isoInstant(c.created_at)!, outsideCompanies: Number(c.outside_companies ?? 0),
      manageable: c.manageable === true, used: c.used === true, payItems: c.items as { id: string; code: string; name: string }[],
      masters: people.filter((p) => p.master).map(personOf),
      submitters: people.filter((p) => p.companies || p.inactive).map((p) => ({ ...personOf(p), companyIds: p.companies ?? [], inactiveCompanyIds: p.inactive ?? [] })),
    };
  }, { readOnlySnapshot: true });
}

/** What the editor offers: the companies the caller administers payroll for, and the Pay Items that can be permitted (those
 *  a submitter can key, applying to at least one of those companies). One statement. */
export async function submissionConfigChoices(s: SessionContext): Promise<{ companies: { id: string; name: string }[]; payItems: OfferedPayItem[] }> {
  return withTenant(s, async (tx) => {
    const [r] = await tx.execute<{ companies: { id: string; name: string }[] | null; items: PayItemRow[] | null }>(sql`
      select (select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name) order by c.legal_name, c.id) from company c where c.id = any (${adminCompanies})) as companies,
        (select jsonb_agg(to_jsonb(p)) from (select p.id, p.code, p.name, p.kind::text as kind, p.rule, false as archived from pay_component p
          where p.tenant_id = ${s.tenantId}::uuid and p.archived_at is null and p.pending_input_kind is null
            and (p.applied_company_ids is null or p.applied_company_ids && ${adminCompanies}) order by p.code, p.id limit 500) p) as items`);
    return { companies: r?.companies ?? [], payItems: offeredItems(r?.items ?? []) };
  }, { readOnlySnapshot: true });
}
type PayItemRow = { id: string; code: string; name: string; kind: string; rule: PayRule | null; archived: boolean };
const offeredItems = (rows: readonly PayItemRow[]): OfferedPayItem[] => rows.flatMap((r) => {
  const entry: PayItemEntry | null = payItemEntry(r);
  return entry ? [{ id: r.id, code: r.code, name: r.name, entry }] : [];
});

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
  id?: unknown; expectedVersion?: unknown; name: unknown; description?: unknown; active: boolean; masterIds: readonly unknown[];
  submitters: readonly { appUserId: unknown; companyIds: readonly unknown[] }[]; componentIds: readonly unknown[] };

const cleanLine = (v: unknown, max: number): string => {
  const t = String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length > max) throw new SubmissionError('invalid');
  return t;
};

/** Create a configuration, or save every part of one. The companies ticked must all be ones the caller administers payroll
 *  for; a person added must be a login employed in one of them; a Pay Item added must be one a submitter can key. */
export async function saveSubmissionConfig(s: SessionContext, p: SubmissionConfigInput): Promise<{ id: string; version: number }> {
  const actor = userOf(s);
  const name = cleanLine(p.name, CONFIG_NAME_MAX);
  if (!name) throw new SubmissionError('configNameRequired');
  const description = p.description == null ? null : String(p.description).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim() || null;
  if (description && description.length > CONFIG_DESCRIPTION_MAX) throw new SubmissionError('invalid');
  const masters = unique(p.masterIds), components = unique(p.componentIds);
  const wanted = new Map<string, string[]>();
  for (const x of p.submitters) {
    if (!isId(x.appUserId)) throw new SubmissionError('invalid');
    const user = x.appUserId.toLowerCase();
    wanted.set(user, unique([...(wanted.get(user) ?? []), ...x.companyIds]));
  }
  const access = [...wanted].flatMap(([u, companies]) => companies.map((c) => ({ u, c })));
  if (masters.length > CONFIG_MAX_MASTERS || wanted.size > CONFIG_MAX_SUBMITTERS || components.length > CONFIG_MAX_PAY_ITEMS || access.length > CONFIG_MAX_ACCESS) {
    throw new SubmissionError('invalid');
  }
  const people = unique([...masters, ...wanted.keys()]);
  try {
    return await withTenant(s, async (tx) => {
      const existing = p.id == null ? null : await lockConfigTx(tx, s, p.id, p.expectedVersion);
      const id = existing?.id ?? randomUUID();
      const [checked] = await tx.execute<{ admin: string[]; people: { id: string; known: boolean; listed: boolean; inactive: boolean }[] | null; items: (PayItemRow & { applies: boolean; listed: boolean })[] | null }>(sql`
        select ${adminCompanies} as admin,
          (select jsonb_agg(jsonb_build_object('id', u.id,
              'known', u.archived_at is null and exists (select 1 from employment e where e.person_id = u.person_id and e.tenant_id = u.tenant_id and e.company_id = any (${adminCompanies})),
              'listed', exists (select 1 from payroll_txn_submitter_grant g where g.config_id = ${id}::uuid and g.app_user_id = u.id)
                or exists (select 1 from payroll_txn_submission_config_master m where m.config_id = ${id}::uuid and m.app_user_id = u.id),
              'inactive', exists (select 1 from payroll_txn_submitter_grant g where g.config_id = ${id}::uuid and g.app_user_id = u.id and not g.active)))
            from app_user u where u.tenant_id = ${s.tenantId}::uuid and u.id = any (${uuidArray(people)})) as people,
          (select jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name, 'kind', p.kind::text, 'rule', p.rule, 'archived', p.archived_at is not null,
              'applies', p.pending_input_kind is null and (p.applied_company_ids is null or p.applied_company_ids && ${adminCompanies}),
              'listed', exists (select 1 from payroll_txn_submission_config_pay_item i where i.config_id = ${id}::uuid and i.component_id = p.id)))
            from pay_component p where p.tenant_id = ${s.tenantId}::uuid and p.id = any (${uuidArray(components)})) as items`);
      const administered = new Set((checked?.admin ?? []).map(String));
      if (!administered.size) throw new SubmissionError('forbidden');
      if (access.some((a) => !administered.has(a.c))) throw new SubmissionError('configOtherCompany');
      const personOf = new Map((checked?.people ?? []).map((x) => [x.id, x]));
      if (people.some((u) => { const x = personOf.get(u); return !x || !(x.known || x.listed); })) throw new SubmissionError('configPerson');
      if ([...wanted].some(([u, companies]) => !companies.length && !personOf.get(u)?.inactive)) throw new SubmissionError('configCompanies');
      const items = checked?.items ?? [];
      if (items.length !== components.length || items.some((i) => !i.listed && !(i.applies && payItemEntry(i)))) throw new SubmissionError('payItemNotOffered');

      // Written without RETURNING: a new row is not yet in the set the read rule asks for in the same statement.
      if (existing) {
        await tx.execute(sql`update payroll_txn_submission_config set name = ${name}, description = ${description}, active = ${p.active}, version = version + 1,
          updated_by = ${actor}::uuid, updated_at = now() where id = ${id}::uuid`);
      } else {
        await tx.execute(sql`insert into payroll_txn_submission_config (id, tenant_id, name, description, active, created_by, updated_by)
          values (${id}::uuid, ${s.tenantId}::uuid, ${name}, ${description}, ${p.active}, ${actor}::uuid, ${actor}::uuid)`);
      }
      await tx.execute(sql`with gone_masters as (delete from payroll_txn_submission_config_master where config_id = ${id}::uuid and not (app_user_id = any (${uuidArray(masters)}))),
          gone_items as (delete from payroll_txn_submission_config_pay_item where config_id = ${id}::uuid and not (component_id = any (${uuidArray(components)}))),
          new_masters as (insert into payroll_txn_submission_config_master (config_id, tenant_id, app_user_id, created_by)
            select ${id}::uuid, ${s.tenantId}::uuid, u, ${actor}::uuid from unnest(${uuidArray(masters)}) u on conflict (config_id, app_user_id) do nothing)
        insert into payroll_txn_submission_config_pay_item (config_id, tenant_id, component_id, created_by)
        select ${id}::uuid, ${s.tenantId}::uuid, c, ${actor}::uuid from unnest(${uuidArray(components)}) c on conflict (config_id, component_id) do nothing`);
      const [changed] = await tx.execute<{ added: AccessPair[] | null; removed: AccessPair[] | null }>(sql`
        with wanted as (select w.u, w.c from jsonb_to_recordset(${JSON.stringify(access)}::jsonb) as w(u uuid, c uuid)),
          held as materialized (select g.id, g.app_user_id as u, g.company_id as c, g.active from payroll_txn_submitter_grant g where g.config_id = ${id}::uuid),
          removed as (delete from payroll_txn_submitter_grant g using held h where g.id = h.id and not exists (select 1 from wanted w where w.u = h.u and w.c = h.c)
            and (h.active or not (h.u = any (${uuidArray([...wanted.keys()])}))) returning g.app_user_id as u, g.company_id as c),
          restored as (update payroll_txn_submitter_grant g set active = true, updated_by = ${actor}::uuid, updated_at = now() from held h
            where g.id = h.id and not h.active and exists (select 1 from wanted w where w.u = h.u and w.c = h.c) returning g.app_user_id as u, g.company_id as c),
          added as (insert into payroll_txn_submitter_grant (tenant_id, config_id, app_user_id, company_id, active, created_by, updated_by)
            select ${s.tenantId}::uuid, ${id}::uuid, w.u, w.c, true, ${actor}::uuid, ${actor}::uuid from wanted w
            where not exists (select 1 from held h where h.u = w.u and h.c = w.c) returning app_user_id as u, company_id as c)
        select (select jsonb_agg(jsonb_build_object('userId', x.u, 'companyId', x.c)) from (select * from added union all select * from restored) x) as added,
          (select jsonb_agg(jsonb_build_object('userId', x.u, 'companyId', x.c)) from removed x) as removed`);
      await appendEvent(tx, { tenantId: s.tenantId, aggregateType: 'payroll-txn-submission-config', aggregateId: id, eventType: 'payroll.txn-submission.config-saved',
        actor: actorOf(s), payload: { created: !existing, active: p.active, masterIds: masters, payItemIds: components, submitters: wanted.size, access: access.length,
          added: changed?.added ?? [], removed: changed?.removed ?? [] } });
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

/** Switch a configuration on or off. Off, it gives no access: drafts and returned submissions sent only under it can no
 *  longer be sent; anything already submitted stays with HR. */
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

/** Delete a configuration no submission was ever sent under. A used one can only be deactivated: its record stays with the
 *  submissions sent under it. */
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

// ── Notifications and cut-off day, per company ──────────────────────────────────────────────────────────────────────
export type SubmissionNoticeRecipient = { id: string; appUserId: string; name: string;
  /** Still administers payroll for the company. Someone who no longer does is not notified. */
  active: boolean };
export type SubmissionCompanySettings = { recipients: SubmissionNoticeRecipient[]; candidates: { appUserId: string; name: string }[]; cutoffDay: number | null };

/** One company's notice recipients, the payroll administrators who can be chosen, and its cut-off day. With no recipient
 *  who can be told, every payroll administrator of the company is notified (app.payroll_txn_submission_notice_recipients). */
export async function submissionCompanySettings(s: SessionContext, companyId: string): Promise<SubmissionCompanySettings> {
  if (!isId(companyId)) return { recipients: [], candidates: [], cutoffDay: null };
  return withTenant(s, async (tx) => {
    const [r] = await tx.execute<{ ok: boolean; cutoff_day: number | null; candidates: { appUserId: string; name: string }[] | null;
      recipients: { id: string; appUserId: string; name: string | null }[] | null }>(sql`
      with admins as materialized (select a.app_user_id, a.full_name from app.payroll_txn_company_payroll_admins(${companyId}::uuid) a),
        chosen as materialized (select r.id, r.app_user_id from payroll_txn_submission_reviewer r where r.tenant_id = ${s.tenantId}::uuid and r.company_id = ${companyId}::uuid
          order by r.created_at, r.id limit 200)
      select ${companyId}::uuid = any (${adminCompanies}) as ok,
        (select st.cutoff_day from payroll_txn_submission_setting st where st.tenant_id = ${s.tenantId}::uuid and st.company_id = ${companyId}::uuid) as cutoff_day,
        (select jsonb_agg(jsonb_build_object('appUserId', a.app_user_id, 'name', a.full_name) order by a.full_name, a.app_user_id) from admins a) as candidates,
        (select jsonb_agg(jsonb_build_object('id', c.id, 'appUserId', c.app_user_id, 'name', n.full_name) order by n.full_name, c.id)
          from chosen c left join app.actor_display_names((select array_agg(app_user_id) from chosen)) n on n.id = c.app_user_id) as recipients`);
    if (r?.ok !== true) throw new SubmissionError('forbidden');
    const candidates = r.candidates ?? [];
    const admins = new Set(candidates.map((c) => c.appUserId));
    return { candidates, cutoffDay: r.cutoff_day == null ? null : Number(r.cutoff_day),
      recipients: (r.recipients ?? []).map((x) => ({ id: x.id, appUserId: x.appUserId, name: x.name ?? '—', active: admins.has(x.appUserId) })) };
  }, { readOnlySnapshot: true });
}

/** Owner, 19 Dec 2026 (Q3): a company's optional monthly cut-off day (1–31, or none). A submission sent after that day
 *  of its payroll month is accepted and marked late; nothing is refused. Payroll administrators of the company only. */
export async function saveSubmissionCutoff(s: SessionContext, p: { companyId: unknown; cutoffDay: unknown }): Promise<void> {
  const actor = userOf(s);
  if (!isId(p.companyId)) throw new SubmissionError('invalid');
  const raw = p.cutoffDay;
  const day = raw == null || raw === '' ? null : Number(raw);
  if (day !== null && !(Number.isInteger(day) && day >= 1 && day <= 31)) throw new SubmissionError('invalid');
  const companyId = p.companyId;
  await withTenant(s, async (tx) => {
    await assertAdministersTx(tx, companyId);
    const [row] = await tx.execute<{ id: string }>(sql`insert into payroll_txn_submission_setting (tenant_id, company_id, cutoff_day, updated_by)
      values (${s.tenantId}::uuid, ${companyId}::uuid, ${day}, ${actor}::uuid)
      on conflict (tenant_id, company_id) do update set cutoff_day = excluded.cutoff_day, updated_by = excluded.updated_by, updated_at = now()
      returning id`);
    await appendEvent(tx, { tenantId: s.tenantId, aggregateType: 'payroll-txn-submission-setting', aggregateId: row.id,
      eventType: 'payroll.txn-submission.cutoff-saved', actor: actorOf(s), payload: { companyId, cutoffDay: day } });
  });
}
async function assertAdministersTx(tx: Tx, companyId: string): Promise<void> {
  const [r] = await tx.execute<{ ok: boolean }>(sql`select ${companyId}::uuid = any (${adminCompanies}) as ok`);
  if (r?.ok !== true) throw new SubmissionError('forbidden');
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
