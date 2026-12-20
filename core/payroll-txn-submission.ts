/**
 * Board 6e7d2d2f (stage 1) — Payroll > Transaction Submission. The ONE owner of every write to the submission tables
 * (migration 10180): settings (submitter grants, their Pay Items, reviewers), submissions and their rows, attachments,
 * the status machine and the start of a transfer. The transfer itself is the bulk-job kind in
 * core/payroll-txn-submission-transfer.ts, which writes each row through Individual Transaction's own writer.
 *
 * AUTHORITY. Every command re-checks on the server, in its own transaction: the caller's active grant for the company and
 * each Pay Item (submitter), the reviewer row for the company (reviewer), the caller's administration of the company
 * (settings). Row security (10180) and the status guard trigger refuse the same things again if a check here is ever
 * bypassed. A stale screen is refused by the submission's version (expectedVersion).
 *
 * READS are authorize-first and bounded: one statement per concern, keyset pages with capped counts for the lists, the
 * submitter's employee lookup through app.payroll_txn_submitter_employees (Employee ID, name and whether employed in
 * the month — nothing from pay). No per-row or per-company loop.
 *
 * EVENTS carry references and counts only, never an amount (ADR-0030 Layer 0).
 */
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import { actorOf, appendEvent } from '../db/events';
import { payRuleDerivesAmount, payRuleInputUnit, type PayRule } from './pay-rule';
import { enqueueBulkJobTx, BulkJobError } from './bulk-job';
import { parseCsvWithLineNumbers } from '../lib/csv';
import { cappedTotal, keysetReadLimit, keysetSlice, listCountCap, type KeysetPageQuery, type KeysetRead } from '../lib/pagination';
import { pgSqlState } from '../lib/db-error';
import {
  ATTACHMENT_MAX_BYTES, ATTACHMENT_MAX_FILES, ATTACHMENT_TYPES, PAY_PERIOD_RE, SUBMISSION_DESCRIPTION_MAX, SUBMISSION_IMPORT_JOB_MAX_CSV_BYTES,
  SUBMISSION_IMPORT_JOB_MAX_ROWS, SUBMISSION_IMPORT_MAX_CSV_BYTES, SUBMISSION_IMPORT_MAX_ROWS, SUBMISSION_LINES_PAGE, SUBMISSION_MAX_LINES,
  SUBMISSION_REASON_MAX, attachmentType, canTransition, importedDate, importedMonth, importedRows, importedUnit, isEditableBySubmitter, isIsoDate,
  isLateSubmission, isSubmissionStatus, isTransferable, lineSignature, lineValueProblems, normaliseLine, parseDecimal, safeFileName,
  submissionCutoffDate, submissionReference, type ImportHeaderProblem, type ImportedRow, type LineProblem, type PayItemEntry, type SubmissionLineInput,
  type SubmissionStatus,
} from '../lib/payroll-txn-submission-model';
import type { TxnUnit } from '../lib/payroll-transaction-units';
import { chooseEmployeeCodePeriodForRange, EmployeeCodeIndex, type EmployeeCodePeriodFacts } from '../lib/employee-code-period';

export const PAYROLL_TXN_SUBMISSION_TRANSFER_JOB = 'payroll_txn_submission_transfer';
/** Owner, 19 Dec 2026: a file of more than SUBMISSION_IMPORT_MAX_ROWS rows is added by this background job (10210). */
export const PAYROLL_TXN_SUBMISSION_IMPORT_JOB = 'payroll_txn_submission_import';
const ACTIVE_JOB_STATES = ['queued', 'preparing', 'running', 'finalizing', 'discarding'];

export type SubmissionErrorCode =
  | 'forbidden' | 'notFound' | 'stale' | 'notEditable' | 'invalid' | 'lines' | 'tooManyLines' | 'noLines' | 'selfConfirm'
  | 'reasonRequired' | 'transferRunning' | 'attachment' | 'attachmentCount' | 'import' | 'payItemNotOffered' | 'jobUnavailable' | 'importRunning';
export class SubmissionError extends Error {
  constructor(readonly code: SubmissionErrorCode, readonly detail?: { problems?: LineProblem[]; header?: ImportHeaderProblem; columns?: string[] }) {
    super(`Transaction submission refused: ${code}`);
    this.name = 'SubmissionError';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
const iso = (v: unknown): string | null => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));
const userOf = (s: SessionContext): string => {
  if (!s.userId) throw new SubmissionError('forbidden');
  return s.userId;
};
/** A SQL uuid[] literal from validated ids (one array parameter whatever the length). */
const uuidArray = (ids: readonly string[]) => sql`${`{${ids.filter(isId).join(',')}}`}::uuid[]`;
const textArray = (vals: readonly string[]) => sql`${JSON.stringify(vals)}::jsonb`;

// ── Pay Items ─────────────────────────────────────────────────────────────────────────────────────────────────────────
type PayItemRow = { id: string; code: string; name: string; kind: string; rule: PayRule | null; archived: boolean; companyIds: string[] | null };
/** How a submitter keys this Pay Item, or null when it cannot be offered to submitters: a contribution, an archived item,
 *  or a Pay Formula Builder item (its price needs the operator's choice of method and cycle — Individual Transaction). */
export function payItemEntry(item: Pick<PayItemRow, 'kind' | 'rule' | 'archived'>): PayItemEntry | null {
  if (item.archived || !['allowance', 'non_payable', 'deduction'].includes(item.kind)) return null;
  if (item.rule?.kind === 'formula_builder') return null;
  if (!payRuleDerivesAmount(item.rule)) return { mode: 'amount' };
  const unit = payRuleInputUnit(item.rule);
  return unit ? { mode: 'quantity', unit } : { mode: 'none' };
}
export type OfferedPayItem = { id: string; code: string; name: string; entry: PayItemEntry };
const appliesTo = (item: Pick<PayItemRow, 'companyIds'>, companyId: string) => item.companyIds == null || item.companyIds.includes(companyId);

/** The Pay Items an administrator may grant on a company (bounded catalogue read). */
export async function grantablePayItems(s: SessionContext, companyId: string): Promise<OfferedPayItem[]> {
  return withTenant(s, async (tx) => {
    const rows = await tx.execute<PayItemRow>(sql`select p.id, p.code, p.name, p.kind::text as kind, p.rule, p.archived_at is not null as archived,
      p.applied_company_ids as "companyIds" from pay_component p
      where p.tenant_id = ${s.tenantId}::uuid and p.archived_at is null and p.pending_input_kind is null
        and (p.applied_company_ids is null or ${companyId}::uuid = any (p.applied_company_ids))
      order by p.code, p.id limit 500`);
    return rows.flatMap((r) => { const entry = payItemEntry(r); return entry ? [{ id: r.id, code: r.code, name: r.name, entry }] : []; });
  }, { readOnlySnapshot: true });
}

/** The caller's granted Pay Items on the company that can still be offered, keyed by id. */
async function grantedPayItemsTx(tx: Tx, s: SessionContext, companyId: string, submitter: string): Promise<Map<string, OfferedPayItem & { kind: string }>> {
  const rows = await tx.execute<PayItemRow>(sql`select p.id, p.code, p.name, p.kind::text as kind, p.rule, p.archived_at is not null as archived,
      p.applied_company_ids as "companyIds"
    from payroll_txn_submitter_grant g
    join payroll_txn_submitter_pay_item gi on gi.grant_id = g.id
    join pay_component p on p.id = gi.component_id and p.tenant_id = g.tenant_id
    where g.tenant_id = ${s.tenantId}::uuid and g.app_user_id = ${submitter}::uuid and g.company_id = ${companyId}::uuid and g.active
    order by p.code, p.id limit 500`);
  const out = new Map<string, OfferedPayItem & { kind: string }>();
  for (const r of rows) {
    const entry = payItemEntry(r);
    if (entry && appliesTo(r, companyId)) out.set(r.id, { id: r.id, code: r.code, name: r.name, entry, kind: r.kind });
  }
  return out;
}

// ── Settings (administrators of the company) ────────────────────────────────────────────────────────────────────────
export type SubmitterGrantRow = { id: string; appUserId: string; name: string; employeeCode: string | null; companyId: string; active: boolean;
  payItems: { id: string; code: string; name: string }[]; updatedAt: string };
export type ReviewerRow = { id: string; appUserId: string; name: string; employeeCode: string | null; companyId: string };
export const SETTINGS_ROW_LIMIT = 500;

/** One company's settings: its submitters (with Pay Items) and reviewers. Row security limits it to administrators. */
export async function submissionSettings(s: SessionContext, companyId: string):
  Promise<{ grants: SubmitterGrantRow[]; reviewers: ReviewerRow[]; truncated: boolean; cutoffDay: number | null }> {
  if (!isId(companyId)) return { grants: [], reviewers: [], truncated: false, cutoffDay: null };
  return withTenant(s, async (tx) => {
    // The administrator check and the company's cut-off day in one statement.
    const [setting] = await tx.execute<{ ok: boolean; cutoff_day: number | null }>(sql`select ${companyId}::uuid = any ((select app.payroll_admin_company_ids())::uuid[]) as ok,
      (select st.cutoff_day from payroll_txn_submission_setting st where st.tenant_id = ${s.tenantId}::uuid and st.company_id = ${companyId}::uuid) as cutoff_day`);
    if (setting?.ok !== true) throw new SubmissionError('forbidden');
    const grants = await tx.execute<{ id: string; app_user_id: string; name: string | null; code: string | null; company_id: string; active: boolean;
      items: { id: string; code: string; name: string }[]; updated_at: Date | string }>(sql`
      with page as (select g.* from payroll_txn_submitter_grant g where g.tenant_id = ${s.tenantId}::uuid and g.company_id = ${companyId}::uuid
        order by g.created_at, g.id limit ${SETTINGS_ROW_LIMIT + 1})
      select page.id, page.app_user_id, page.company_id, page.active, page.updated_at, pe.full_name as name,
        (select e.employee_code from employment e where e.person_id = u.person_id and e.company_id = page.company_id and e.tenant_id = page.tenant_id
          order by e.terminated_on desc nulls first, e.hired_on desc limit 1) as code,
        coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name) order by p.code)
          from payroll_txn_submitter_pay_item gi join pay_component p on p.id = gi.component_id where gi.grant_id = page.id), '[]'::jsonb) as items
      from page join app_user u on u.id = page.app_user_id left join person pe on pe.id = u.person_id
      order by page.created_at, page.id`);
    const reviewers = await tx.execute<{ id: string; app_user_id: string; name: string | null; code: string | null; company_id: string }>(sql`
      select r.id, r.app_user_id, r.company_id, pe.full_name as name,
        (select e.employee_code from employment e where e.person_id = u.person_id and e.company_id = r.company_id and e.tenant_id = r.tenant_id
          order by e.terminated_on desc nulls first, e.hired_on desc limit 1) as code
      from payroll_txn_submission_reviewer r join app_user u on u.id = r.app_user_id left join person pe on pe.id = u.person_id
      where r.tenant_id = ${s.tenantId}::uuid and r.company_id = ${companyId}::uuid order by pe.full_name, r.id limit ${SETTINGS_ROW_LIMIT}`);
    return {
      grants: grants.slice(0, SETTINGS_ROW_LIMIT).map((g) => ({ id: g.id, appUserId: g.app_user_id, name: g.name ?? '—', employeeCode: g.code, companyId: g.company_id,
        active: g.active, payItems: g.items, updatedAt: iso(g.updated_at)! })),
      reviewers: reviewers.map((r) => ({ id: r.id, appUserId: r.app_user_id, name: r.name ?? '—', employeeCode: r.code, companyId: r.company_id })),
      truncated: grants.length > SETTINGS_ROW_LIMIT,
      cutoffDay: setting?.cutoff_day == null ? null : Number(setting.cutoff_day),
    };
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
  const [r] = await tx.execute<{ ok: boolean }>(sql`select ${companyId}::uuid = any ((select app.payroll_admin_company_ids())::uuid[]) as ok`);
  if (r?.ok !== true) throw new SubmissionError('forbidden');
}

/** Logins of people employed by the company, for the settings pickers (at most 20, by name or Employee ID). */
export async function searchCompanyLogins(s: SessionContext, companyId: string, term: string): Promise<{ appUserId: string; name: string; employeeCode: string | null }[]> {
  const q = term.trim();
  if (!isId(companyId) || q.length < 2 || q.length > 100) return [];
  const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return withTenant(s, async (tx) => {
    await assertAdministersTx(tx, companyId);
    const rows = await tx.execute<{ app_user_id: string; name: string; code: string | null }>(sql`
      select distinct on (u.id) u.id as app_user_id, pe.full_name as name, e.employee_code as code
      from employment e join person pe on pe.id = e.person_id and pe.tenant_id = e.tenant_id
      join app_user u on u.person_id = pe.id and u.tenant_id = pe.tenant_id and u.archived_at is null
      where e.tenant_id = ${s.tenantId}::uuid and e.company_id = ${companyId}::uuid
        and (e.employee_code ilike ${pattern} or pe.full_name ilike ${pattern})
      order by u.id, e.terminated_on desc nulls first limit 20`);
    return rows.map((r) => ({ appUserId: r.app_user_id, name: r.name, employeeCode: r.code })).sort((a, b) => a.name.localeCompare(b.name));
  }, { readOnlySnapshot: true });
}

async function assertLoginOfCompanyTx(tx: Tx, s: SessionContext, companyId: string, appUserId: string): Promise<void> {
  const [r] = await tx.execute<{ ok: boolean }>(sql`select exists (select 1 from app_user u join employment e on e.person_id = u.person_id and e.tenant_id = u.tenant_id
    where u.id = ${appUserId}::uuid and u.tenant_id = ${s.tenantId}::uuid and u.archived_at is null and e.company_id = ${companyId}::uuid) as ok`);
  if (r?.ok !== true) throw new SubmissionError('invalid');
}

/** Grant (or update) a login's submission access on a company with exactly these Pay Items. */
export async function saveSubmitterGrant(s: SessionContext, p: { companyId: unknown; appUserId: unknown; active: boolean; componentIds: unknown[] }): Promise<{ id: string }> {
  const actor = userOf(s);
  if (!isId(p.companyId) || !isId(p.appUserId)) throw new SubmissionError('invalid');
  const componentIds = [...new Set(p.componentIds.filter(isId))];
  if (componentIds.length > 200) throw new SubmissionError('invalid');
  const companyId = p.companyId, appUserId = p.appUserId;
  return withTenant(s, async (tx) => {
    await assertAdministersTx(tx, companyId);
    await assertLoginOfCompanyTx(tx, s, companyId, appUserId);
    if (componentIds.length) {
      const items = await tx.execute<PayItemRow>(sql`select p.id, p.code, p.name, p.kind::text as kind, p.rule, p.archived_at is not null as archived,
        p.applied_company_ids as "companyIds" from pay_component p where p.tenant_id = ${s.tenantId}::uuid and p.id = any (${uuidArray(componentIds)})`);
      if (items.length !== componentIds.length || items.some((i) => !payItemEntry(i) || !appliesTo(i, companyId))) throw new SubmissionError('payItemNotOffered');
    }
    const [grant] = await tx.execute<{ id: string }>(sql`insert into payroll_txn_submitter_grant (tenant_id, app_user_id, company_id, active, created_by, updated_by)
      values (${s.tenantId}::uuid, ${appUserId}::uuid, ${companyId}::uuid, ${p.active}, ${actor}::uuid, ${actor}::uuid)
      on conflict (tenant_id, app_user_id, company_id) do update set active = excluded.active, updated_by = excluded.updated_by, updated_at = now()
      returning id`);
    await tx.execute(sql`delete from payroll_txn_submitter_pay_item where grant_id = ${grant.id}::uuid and not (component_id = any (${uuidArray(componentIds)}))`);
    if (componentIds.length) {
      await tx.execute(sql`insert into payroll_txn_submitter_pay_item (grant_id, tenant_id, app_user_id, company_id, component_id, created_by)
        select ${grant.id}::uuid, ${s.tenantId}::uuid, ${appUserId}::uuid, ${companyId}::uuid, c, ${actor}::uuid from unnest(${uuidArray(componentIds)}) c
        on conflict (grant_id, component_id) do nothing`);
    }
    await appendEvent(tx, { tenantId: s.tenantId, aggregateType: 'payroll-txn-submitter-grant', aggregateId: grant.id, eventType: 'payroll.txn-submission.grant-saved',
      actor: actorOf(s), payload: { companyId, appUserId, active: p.active, payItemIds: componentIds } });
    return { id: grant.id };
  });
}

export async function addSubmissionReviewer(s: SessionContext, p: { companyId: unknown; appUserId: unknown }): Promise<void> {
  const actor = userOf(s);
  if (!isId(p.companyId) || !isId(p.appUserId)) throw new SubmissionError('invalid');
  const companyId = p.companyId, appUserId = p.appUserId;
  await withTenant(s, async (tx) => {
    await assertAdministersTx(tx, companyId);
    await assertLoginOfCompanyTx(tx, s, companyId, appUserId);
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
      and company_id = any ((select app.payroll_admin_company_ids())::uuid[]) returning company_id, app_user_id`);
    if (!row) throw new SubmissionError('notFound');
    await appendEvent(tx, { tenantId: s.tenantId, aggregateType: 'payroll-txn-submission-reviewer', aggregateId: id,
      eventType: 'payroll.txn-submission.reviewer-removed', actor: actorOf(s), payload: { companyId: row.company_id, appUserId: row.app_user_id } });
  });
}

// ── The caller's access ─────────────────────────────────────────────────────────────────────────────────────────────
export type SubmissionAccess = { submitCompanies: { id: string; name: string }[]; reviewCompanyIds: string[] };
/** The companies the caller may submit for (active grants) and review. One statement. */
export async function submissionAccess(s: SessionContext): Promise<SubmissionAccess> {
  if (!s.userId) return { submitCompanies: [], reviewCompanyIds: [] };
  return withTenant(s, async (tx) => {
    const [r] = await tx.execute<{ submit: { id: string; name: string }[] | null; review: string[] }>(sql`
      select (select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name) order by c.legal_name, c.id)
          from company c where c.id = any ((select app.payroll_txn_submit_company_ids())::uuid[])) as submit,
        (select app.payroll_txn_review_company_ids()) as review`);
    return { submitCompanies: r?.submit ?? [], reviewCompanyIds: (r?.review ?? []).map(String) };
  }, { readOnlySnapshot: true });
}
/** Navigation: whether the caller holds an active grant or a reviewer row. One cheap statement; failure hides the row. */
export async function hasSubmissionAccess(s: SessionContext): Promise<boolean> {
  if (!s.userId) return false;
  return withTenant(s, async (tx) => {
    const [r] = await tx.execute<{ ok: boolean }>(sql`select cardinality((select app.payroll_txn_submit_company_ids())) > 0
      or cardinality((select app.payroll_txn_review_company_ids())) > 0 as ok`);
    return r?.ok === true;
  }, { readOnlySnapshot: true });
}

/** The Pay Items the caller may key on a company (empty without an active grant). */
export async function submitterPayItems(s: SessionContext, companyId: string): Promise<OfferedPayItem[]> {
  if (!isId(companyId) || !s.userId) return [];
  const submitter = s.userId;
  return withTenant(s, async (tx) => [...(await grantedPayItemsTx(tx, s, companyId, submitter)).values()].map(({ kind: _k, ...r }) => r), { readOnlySnapshot: true });
}

export type SubmitterEmployee = { employmentId: string; employeeCode: string | null; name: string; employedInPeriod: boolean };
/** A looked-up employment with the period facts the shared Employee ID resolver chooses by (never sent to a screen). */
type EmployeeCandidate = SubmitterEmployee & { facts: EmployeeCodePeriodFacts };
/** The submitter's employee search for one company and month (at most 30). */
export async function searchSubmitterEmployees(s: SessionContext, p: { companyId: string; payPeriod: string; term: string }): Promise<SubmitterEmployee[]> {
  if (!isId(p.companyId) || !PAY_PERIOD_RE.test(p.payPeriod)) return [];
  const rows = await withTenant(s, (tx) => lookupEmployeesTx(tx, { companyId: p.companyId, payPeriod: p.payPeriod, term: p.term }), { readOnlySnapshot: true });
  return rows.map(({ facts: _f, ...e }) => e);
}
/** The definer answers at most LOOKUP_CHUNK codes or ids per call (10180); a larger set (a submission of up to
 *  SUBMISSION_MAX_LINES rows) is read in chunks of that size: at most ten statements, never one per row. */
const LOOKUP_CHUNK = 2000;
async function lookupEmployeesTx(tx: Tx, p: { companyId: string; payPeriod: string; term?: string; codes?: string[]; ids?: string[] }): Promise<EmployeeCandidate[]> {
  const many = p.codes ?? p.ids;
  if (many && many.length > LOOKUP_CHUNK) {
    const out: EmployeeCandidate[] = [];
    for (let i = 0; i < many.length; i += LOOKUP_CHUNK) {
      const part = many.slice(i, i + LOOKUP_CHUNK);
      out.push(...await lookupEmployeesTx(tx, { companyId: p.companyId, payPeriod: p.payPeriod, ...(p.codes ? { codes: part } : { ids: part }) }));
    }
    return out;
  }
  const rows = await tx.execute<{ employment_id: string; employee_code: string | null; display_name: string; employed_in_period: boolean;
    person_id: string | null; period_end: string | null; period_order: string | null; period_start: string | null }>(sql`
    select employment_id, employee_code, display_name, employed_in_period, person_id, period_end, period_order, period_start
    from app.payroll_txn_submitter_employees(${p.companyId}::uuid, ${p.payPeriod},
      ${p.term ?? null}, ${p.codes ? sql`array(select jsonb_array_elements_text(${textArray(p.codes)}))` : sql`null::text[]`},
      ${p.ids ? uuidArray(p.ids) : sql`null::uuid[]`}, ${p.codes || p.ids ? 2000 : 30})`);
  return rows.map((r) => ({ employmentId: r.employment_id, employeeCode: r.employee_code, name: r.display_name, employedInPeriod: r.employed_in_period,
    facts: { id: r.employment_id, personId: r.person_id, end: r.period_end, order: r.period_order, start: r.period_start } }));
}

// ── Submissions: reading ────────────────────────────────────────────────────────────────────────────────────────────
export type SubmissionListRow = {
  id: string; reference: string; companyId: string; company: string; payPeriod: string; description: string | null; status: SubmissionStatus;
  submittedBy: string; submittedByMe: boolean; submittedAt: string | null; createdAt: string; employees: number; rows: number;
  /** Sum of the keyed amounts; rows the Pay Item prices are not in it (`pricedRows`). */
  keyedTotal: string; pricedRows: number; transferred: number; failed: number; decisionReason: string | null;
  /** Sent after the company's cut-off day for the month (owner, 19 Dec 2026): accepted, shown as Late. */
  late: boolean; cutoffOn: string | null; duplicates: number;
};
export type SubmissionListFilter = { scope: 'mine' | 'review'; companyIds?: string[]; payPeriod?: string | null; q?: string | null; statuses?: SubmissionStatus[] | null };

/** A keyset page of submissions: the caller's own (`mine`) or those of companies the caller reviews (`review`,
 *  narrowed to `companyIds`). Newest first; the count is capped. */
export async function listSubmissions(s: SessionContext, p: SubmissionListFilter & { page: Pick<KeysetPageQuery, 'limit' | 'after' | 'before' | 'last' | 'exactCount' | 'size'> }):
  Promise<{ rows: SubmissionListRow[] } & KeysetRead> {
  const me = userOf(s);
  const q = (p.q ?? '').trim().slice(0, 60);
  const statuses = (p.statuses ?? []).filter(isSubmissionStatus);
  const population = sql`from payroll_txn_submission x where x.tenant_id = ${s.tenantId}::uuid
    ${p.scope === 'mine' ? sql`and x.submitted_by = ${me}::uuid` : sql`and x.company_id = any ((select app.payroll_txn_review_company_ids())::uuid[]) and x.status <> 'draft' and x.status <> 'withdrawn'`}
    ${p.companyIds ? sql`and x.company_id = any (${uuidArray(p.companyIds)})` : sql``}
    ${p.payPeriod && PAY_PERIOD_RE.test(p.payPeriod) ? sql`and x.pay_period = ${p.payPeriod}` : sql``}
    ${statuses.length ? sql`and x.status = any (${`{${statuses.join(',')}}`}::text[])` : sql``}
    ${q ? sql`and x.reference ilike ${`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`}` : sql``}`;
  return withTenant(s, async (tx) => {
    const read = async (cursor: Pick<KeysetPageQuery, 'after' | 'before' | 'last'>) => {
      const backwards = cursor.before !== undefined || cursor.last;
      const anchor = (id: string) => sql`(select ax.created_at, ax.id from payroll_txn_submission ax where ax.id = ${id}::uuid)`;
      const seek = cursor.after ? sql`and (x.created_at, x.id) < ${anchor(cursor.after)}` : cursor.before ? sql`and (x.created_at, x.id) > ${anchor(cursor.before)}` : sql``;
      const order = backwards ? sql`x.created_at asc, x.id asc` : sql`x.created_at desc, x.id desc`;
      return Array.from(await tx.execute<Record<string, unknown>>(sql`
        with page as (select x.* ${population} ${seek} order by ${order} limit ${keysetReadLimit(p.page)})
        select page.id, page.reference, page.company_id, c.legal_name as company, page.pay_period, page.description, page.status, page.submitted_by,
          page.submitted_at, page.created_at, page.decision_reason, page.submitter_name, page.late, page.cutoff_on::text as cutoff_on, agg.*
        from page join company c on c.id = page.company_id
        left join lateral (select count(distinct l.employment_id)::int as employees, count(*)::int as rows,
            coalesce(sum(l.amount), 0)::text as keyed_total, count(*) filter (where l.amount is null)::int as priced_rows,
            count(*) filter (where l.txn_id is not null)::int as transferred, count(*) filter (where l.transfer_error is not null and l.txn_id is null)::int as failed,
            count(*) filter (where l.duplicate_of_submission_id is not null or l.duplicate_of_txn_id is not null)::int as duplicates
          from payroll_txn_submission_line l where l.submission_id = page.id) agg on true
        order by ${backwards ? sql`page.created_at asc, page.id asc` : sql`page.created_at desc, page.id desc`}`));
    };
    const cursor = { after: p.page.after, before: p.page.before, last: p.page.last };
    let fetched = await read(cursor);
    let anchorFound = true;
    if (fetched.length === 0 && (p.page.after || p.page.before)) { anchorFound = false; fetched = await read({ last: false }); }
    const page = keysetSlice(fetched, { ...(anchorFound ? cursor : { last: false }), limit: p.page.limit }, anchorFound);
    const cap = listCountCap(p.page.size);
    const [counted] = await tx.execute<{ n: number }>(p.page.exactCount ? sql`select count(*)::int as n ${population}`
      : sql`select count(*)::int as n from (select 1 ${population} limit ${cap + 1}) bounded`);
    return {
      rows: page.rows.map((r) => ({
        id: String(r.id), reference: String(r.reference), companyId: String(r.company_id), company: String(r.company), payPeriod: String(r.pay_period),
        description: (r.description as string | null) ?? null, status: r.status as SubmissionStatus, submittedBy: String(r.submitter_name ?? '—'),
        submittedByMe: r.submitted_by === me, submittedAt: iso(r.submitted_at), createdAt: iso(r.created_at)!, employees: Number(r.employees ?? 0),
        rows: Number(r.rows ?? 0), keyedTotal: String(r.keyed_total ?? '0'), pricedRows: Number(r.priced_rows ?? 0), transferred: Number(r.transferred ?? 0),
        failed: Number(r.failed ?? 0), decisionReason: (r.decision_reason as string | null) ?? null,
        late: r.late === true, cutoffOn: (r.cutoff_on as string | null) ?? null, duplicates: Number(r.duplicates ?? 0),
      })),
      total: cappedTotal(Number(counted?.n ?? 0), cap, p.page.exactCount), hasPrev: page.hasPrev, hasNext: page.hasNext, anchorFound,
    };
  }, { readOnlySnapshot: true });
}

export type SubmissionLineRow = {
  id: string; lineNo: number; employmentId: string; employeeCode: string | null; employeeName: string; componentId: string; payItemCode: string;
  payItemName: string; txnDate: string; unit: TxnUnit | null; quantity: string | null; amount: string | null; remarks: string | null;
  source: 'manual' | 'import'; importRow: number | null; txnId: string | null; transferredAt: string | null; transferError: string | null;
  /** Owner, 19 Dec 2026 (Q5): the first other submission or Individual Transaction row with the same employee, Pay Item,
   *  month and amount. A flag for the reviewer, never a refusal. */
  duplicateOf: { submissionId: string; reference: string } | { txnId: string } | null;
};
export type SubmissionImportJob = { id: string; state: string; stepsTotal: number; stepsDone: number; counters: Record<string, number>; error: string | null;
  errors: ImportRowError[]; errorsTotal: number; running: boolean };
export type SubmissionDetail = {
  id: string; reference: string; companyId: string; company: string; payPeriod: string; description: string | null; status: SubmissionStatus;
  version: number; round: number; submittedById: string; submittedBy: string; submittedAt: string | null; createdAt: string; decisionReason: string | null;
  decidedAt: string | null; confirmedAt: string | null; transferredAt: string | null; transferJobId: string | null;
  mine: boolean; reviewer: boolean;
  /** The caller administers payroll for the company: only then can a reviewer transfer (the writes are Individual Transaction's). */
  payrollAdmin: boolean; lines: SubmissionLineRow[];
  /** Rows are read a page at a time (SUBMISSION_LINES_PAGE) from line number `lineFrom`. */
  lineCount: number; lineFrom: number; nextLineFrom: number | null; prevLineFrom: number | null; duplicates: number;
  late: boolean; cutoffOn: string | null; purged: boolean; importJob: SubmissionImportJob | null;
  attachments: { id: string; fileName: string; sizeBytes: number; uploadedAt: string; uploadedBy: string }[];
  history: { action: string; actor: string; at: string; reason: string | null; round: number; counts: Record<string, number> | null }[];
  versions: { round: number; rows: number; createdAt: string }[];
};

/** One submission with one page of its rows, its attachments (names only) and its history. Row security decides who
 *  reads it. Rows are read by line number from `lineFrom` (keyset; at most SUBMISSION_LINES_PAGE). */
export async function getSubmission(s: SessionContext, id: string, opts: { lineFrom?: number } = {}): Promise<SubmissionDetail | null> {
  if (!isId(id)) return null;
  const lineFrom = Number.isInteger(opts.lineFrom) && (opts.lineFrom ?? 0) > 0 ? Number(opts.lineFrom) : 1;
  const me = userOf(s);
  return withTenant(s, async (tx) => {
    // The header, the row count, possible duplicates, the previous page's first row and the background import's job
    // row (bulk_job row security: its creator) in one statement.
    const [h] = await tx.execute<Record<string, unknown>>(sql`select x.*, x.cutoff_on::text as cutoff_on_text, c.legal_name as company,
        x.company_id = any ((select app.payroll_txn_review_company_ids())::uuid[]) as is_reviewer,
        x.company_id = any ((select app.payroll_admin_company_ids())::uuid[]) as is_payroll_admin,
        t.n as line_total, t.dup as line_duplicates,
        (select min(p.line_no) from (select line_no from payroll_txn_submission_line where submission_id = x.id and line_no < ${lineFrom}
          order by line_no desc limit ${SUBMISSION_LINES_PAGE}) p)::int as prev_line_from,
        (select to_jsonb(j) from (select id, state, steps_total, steps_done, counters, error,
            -- the kept refused rows only, never the plan's rows (up to 20,000)
            jsonb_build_object('errors', plan -> 'errors', 'errorsTotal', plan -> 'errorsTotal') as plan from bulk_job
          where id = x.import_job_id and kind = ${PAYROLL_TXN_SUBMISSION_IMPORT_JOB}) j) as import_job
      from payroll_txn_submission x join company c on c.id = x.company_id
      cross join lateral (select count(*)::int as n,
          count(*) filter (where l.duplicate_of_submission_id is not null or l.duplicate_of_txn_id is not null)::int as dup
        from payroll_txn_submission_line l where l.submission_id = x.id) t
      where x.id = ${id}::uuid and x.tenant_id = ${s.tenantId}::uuid`);
    if (!h) return null;
    const lines = await tx.execute<Record<string, unknown>>(sql`select l.*, p.code as pay_item_code, p.name as pay_item_name
      from payroll_txn_submission_line l join pay_component p on p.id = l.component_id
      where l.submission_id = ${id}::uuid and l.line_no >= ${lineFrom} order by l.line_no limit ${SUBMISSION_LINES_PAGE + 1}`);
    const tally = { n: h.line_total, dup: h.line_duplicates, prev: h.prev_line_from as number | null };
    const importJob = importJobOf(h.import_job as ImportJobRow | null);
    const attachments = await tx.execute<{ id: string; file_name: string; size_bytes: number; uploaded_at: Date | string; name: string | null }>(sql`
      select a.id, a.file_name, a.size_bytes, a.uploaded_at, x.submitter_name as name from payroll_txn_submission_attachment a
      join payroll_txn_submission x on x.id = a.submission_id
      where a.submission_id = ${id}::uuid order by a.uploaded_at, a.id limit 50`);
    const history = await tx.execute<{ action: string; name: string | null; created_at: Date | string; reason: string | null; round: number; counts: Record<string, number> | null }>(sql`
      select a.action, a.actor_name as name, a.created_at, a.reason, a.round, a.counts from payroll_txn_submission_action a
      where a.submission_id = ${id}::uuid order by a.created_at desc, a.id desc limit 200`);
    const versions = await tx.execute<{ round: number; rows: number; created_at: Date | string }>(sql`
      select v.round, jsonb_array_length(v.lines) as rows, v.created_at from payroll_txn_submission_line_version v
      where v.submission_id = ${id}::uuid order by v.round desc limit 50`);
    return {
      id: String(h.id), reference: String(h.reference), companyId: String(h.company_id), company: String(h.company), payPeriod: String(h.pay_period),
      description: (h.description as string | null) ?? null, status: h.status as SubmissionStatus, version: Number(h.version), round: Number(h.round),
      submittedById: String(h.submitted_by), submittedBy: String(h.submitter_name ?? '—'), submittedAt: iso(h.submitted_at), createdAt: iso(h.created_at)!,
      decisionReason: (h.decision_reason as string | null) ?? null, decidedAt: iso(h.decided_at), confirmedAt: iso(h.confirmed_at),
      transferredAt: iso(h.transferred_at), transferJobId: (h.transfer_job_id as string | null) ?? null,
      mine: h.submitted_by === me, reviewer: h.is_reviewer === true, payrollAdmin: h.is_payroll_admin === true,
      lineCount: Number(tally?.n ?? 0), lineFrom, duplicates: Number(tally?.dup ?? 0),
      nextLineFrom: lines.length > SUBMISSION_LINES_PAGE ? Number(lines[SUBMISSION_LINES_PAGE].line_no) : null,
      prevLineFrom: tally?.prev == null ? null : Number(tally.prev),
      late: h.late === true, cutoffOn: (h.cutoff_on_text as string | null) ?? null, purged: h.purged_at != null, importJob,
      lines: lines.slice(0, SUBMISSION_LINES_PAGE).map((l) => ({
        id: String(l.id), lineNo: Number(l.line_no), employmentId: String(l.employment_id), employeeCode: (l.employee_code as string | null) ?? null,
        employeeName: String(l.employee_name), componentId: String(l.component_id), payItemCode: String(l.pay_item_code), payItemName: String(l.pay_item_name),
        txnDate: String(iso(l.txn_date)).slice(0, 10), unit: (l.unit as TxnUnit | null) ?? null, quantity: l.quantity == null ? null : String(l.quantity),
        amount: l.amount == null ? null : String(l.amount), remarks: (l.remarks as string | null) ?? null, source: l.source as 'manual' | 'import',
        importRow: l.import_row == null ? null : Number(l.import_row), txnId: (l.txn_id as string | null) ?? null, transferredAt: iso(l.transferred_at),
        transferError: (l.transfer_error as string | null) ?? null,
        duplicateOf: l.duplicate_of_submission_id ? { submissionId: String(l.duplicate_of_submission_id), reference: String(l.duplicate_of_reference ?? '') }
          : l.duplicate_of_txn_id ? { txnId: String(l.duplicate_of_txn_id) } : null,
      })),
      attachments: attachments.map((a) => ({ id: a.id, fileName: a.file_name, sizeBytes: Number(a.size_bytes), uploadedAt: iso(a.uploaded_at)!, uploadedBy: a.name ?? '—' })),
      history: history.map((a) => ({ action: a.action, actor: a.name ?? '—', at: iso(a.created_at)!, reason: a.reason, round: Number(a.round), counts: a.counts })),
      versions: versions.map((v) => ({ round: Number(v.round), rows: Number(v.rows), createdAt: iso(v.created_at)! })),
    };
  }, { readOnlySnapshot: true });
}

/** The background import of a large file (10210) as its submitter's page shows it: progress, counts and the refused
 *  rows the job kept (bulk_job row security: its creator). */
type ImportJobRow = { id: string; state: string; steps_total: number; steps_done: number; counters: Record<string, number> | null; error: string | null;
  plan: { errors?: ImportRowError[]; errorsTotal?: number } | null };
function importJobOf(j: ImportJobRow | null): SubmissionImportJob | null {
  if (!j) return null;
  const errors = Array.isArray(j.plan?.errors) ? j.plan.errors : [];
  return { id: j.id, state: j.state, stepsTotal: Number(j.steps_total ?? 0), stepsDone: Number(j.steps_done ?? 0), counters: j.counters ?? {}, error: j.error,
    errors, errorsTotal: Number(j.plan?.errorsTotal ?? errors.length), running: ACTIVE_JOB_STATES.includes(j.state) };
}

/** The submission an Individual Transaction row's source reference (a line id) belongs to, if the caller may read it. */
export async function submissionOfLine(s: SessionContext, lineId: string): Promise<string | null> {
  if (!isId(lineId)) return null;
  return withTenant(s, async (tx) => {
    const [r] = await tx.execute<{ id: string }>(sql`select submission_id as id from payroll_txn_submission_line where id = ${lineId}::uuid and tenant_id = ${s.tenantId}::uuid`);
    return r?.id ?? null;
  }, { readOnlySnapshot: true });
}

/** One attachment's bytes for the submitter or a reviewer of the company (row security); null otherwise. */
export async function readSubmissionAttachment(s: SessionContext, id: string): Promise<{ fileName: string; mimeType: string; content: Buffer } | null> {
  if (!isId(id)) return null;
  return withTenant(s, async (tx) => {
    const [r] = await tx.execute<{ file_name: string; mime_type: string; content: Buffer }>(sql`select file_name, mime_type, content
      from payroll_txn_submission_attachment where id = ${id}::uuid and tenant_id = ${s.tenantId}::uuid`);
    return r ? { fileName: r.file_name, mimeType: r.mime_type, content: Buffer.from(r.content) } : null;
  }, { readOnlySnapshot: true });
}

// ── Submissions: commands ───────────────────────────────────────────────────────────────────────────────────────────
type Locked = { payroll_admin?: boolean; id: string; tenant_id: string; company_id: string; pay_period: string; reference: string; status: SubmissionStatus; version: number;
  round: number; submitted_by: string; transfer_job_id: string | null; company?: string | null; import_job_id?: string | null;
  /** Read with the lock (one statement): the submitter's person (Q8), the company's cut-off day (Q3), the state of the
   *  submission's background import and, with `tally`, its row count and highest row number. */
  submitter_person?: string | null; cutoff_day?: number | null; import_state?: string | null; line_count?: number; max_line_no?: number };
/** Lock the submission, prove the caller's role on it and the expected version. */
/** The facts every submitter command needs beside the submission row, as scalar subqueries of the same statement. */
const submissionFactsSql = (tally: boolean) => sql`(select c.legal_name from company c where c.id = x.company_id) as company,
      (select u.person_id from app_user u where u.id = x.submitted_by) as submitter_person,
      (select st.cutoff_day from payroll_txn_submission_setting st where st.tenant_id = x.tenant_id and st.company_id = x.company_id) as cutoff_day,
      (select j.state from bulk_job j where j.id = x.import_job_id) as import_state,
      ${tally ? sql`(select count(*)::int from payroll_txn_submission_line l where l.submission_id = x.id) as line_count,
      (select coalesce(max(l.line_no), 0)::int from payroll_txn_submission_line l where l.submission_id = x.id) as max_line_no,` : sql``}`;
async function lockTx(tx: Tx, s: SessionContext, id: unknown, expectedVersion: unknown, role: 'submitter' | 'reviewer', opts: { tally?: boolean } = {}): Promise<Locked> {
  if (!isId(id)) throw new SubmissionError('notFound');
  const me = userOf(s);
  const [row] = await tx.execute<Locked & { is_reviewer: boolean; granted: boolean; payroll_admin: boolean }>(sql`select x.id, x.tenant_id, x.company_id, x.pay_period, x.reference,
      x.status, x.version, x.round, x.submitted_by, x.transfer_job_id, x.import_job_id,
      ${submissionFactsSql(opts.tally === true)}
      x.company_id = any ((select app.payroll_txn_review_company_ids())::uuid[]) as is_reviewer,
      x.company_id = any ((select app.payroll_txn_submit_company_ids())::uuid[]) as granted,
      x.company_id = any ((select app.payroll_admin_company_ids())::uuid[]) as payroll_admin
    from payroll_txn_submission x where x.id = ${id}::uuid and x.tenant_id = ${s.tenantId}::uuid for update`);
  if (!row) throw new SubmissionError('notFound');
  if (role === 'submitter' && (row.submitted_by !== me || !row.granted)) throw new SubmissionError('forbidden');
  if (role === 'reviewer' && !row.is_reviewer) throw new SubmissionError('forbidden');
  if (expectedVersion !== undefined && Number(expectedVersion) !== Number(row.version)) throw new SubmissionError('stale');
  return { ...row, version: Number(row.version), round: Number(row.round), line_count: Number(row.line_count ?? 0), max_line_no: Number(row.max_line_no ?? 0),
    cutoff_day: row.cutoff_day == null ? null : Number(row.cutoff_day) };
}
async function bumpTx(tx: Tx, row: Locked, set: ReturnType<typeof sql>): Promise<number> {
  try {
    const [r] = await tx.execute<{ version: number }>(sql`update payroll_txn_submission set ${set}, version = version + 1, updated_at = now()
      where id = ${row.id}::uuid and version = ${row.version} returning version`);
    if (!r) throw new SubmissionError('stale');
    return Number(r.version);
  } catch (e) {
    const state = pgSqlState(e);
    if (state === '40001') throw new SubmissionError('stale');
    if (state === '42501' || state === '23514') throw new SubmissionError('forbidden');
    throw e;
  }
}
async function logTx(tx: Tx, s: SessionContext, row: Pick<Locked, 'id' | 'tenant_id' | 'company_id' | 'submitted_by' | 'pay_period' | 'reference' | 'company'>,
  action: string, p: { round: number; reason?: string | null; counts?: Record<string, number> | null; duplicates?: boolean }): Promise<number> {
  // With `duplicates`, the same statement first marks the submission's possible duplicates (duplicatesSql).
  const [logged] = await tx.execute<{ marked: number | null }>(sql`${p.duplicates ? sql`with ${duplicatesSql(row.id)} ` : sql``}insert into payroll_txn_submission_action
      (tenant_id, submission_id, company_id, submitter_user_id, action, actor_user_id, actor_name, round, reason, counts)
    values (${row.tenant_id}::uuid, ${row.id}::uuid, ${row.company_id}::uuid, ${row.submitted_by}::uuid, ${action}, ${userOf(s)}::uuid, ${myNameSql(userOf(s))}, ${p.round},
      ${p.reason ?? null}, ${p.counts ? JSON.stringify(p.counts) : null}::jsonb)
    returning ${p.duplicates ? sql`(select count(*)::int from dup_found)` : sql`null::int`} as marked`);
  // References and counts only: no amount, no employee, no reason text. The company's name (owner, 19 Dec 2026) is
  // carried for the notice, which is drawn from the event alone.
  await appendEvent(tx, { tenantId: s.tenantId, aggregateType: 'payroll-txn-submission', aggregateId: row.id, eventType: `payroll.txn-submission.${action.replace(/_/g, '-')}`,
    actor: actorOf(s), payload: { companyId: row.company_id, ...(row.company ? { company: row.company } : {}), payPeriod: row.pay_period, reference: row.reference,
      round: p.round, ...(p.counts ? { counts: p.counts } : {}) } });
  return Number(logged?.marked ?? 0);
}

/** The caller's own name, for the snapshots reviewers who are not HR can read. */
const myNameSql = (me: string) => sql`(select left(pe.full_name, 300) from app_user u join person pe on pe.id = u.person_id where u.id = ${me}::uuid)`;

const cleanText = (v: unknown, max: number): string | null => {
  if (v == null) return null;
  const t = String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (t.length > max) throw new SubmissionError('invalid');
  return t || null;
};

/** Start a draft for one company and payroll month the caller holds an active grant for. */
export async function createSubmission(s: SessionContext, p: { companyId: unknown; payPeriod: unknown; description?: unknown; today: string }): Promise<{ id: string; reference: string }> {
  const me = userOf(s);
  if (!isId(p.companyId) || typeof p.payPeriod !== 'string' || !PAY_PERIOD_RE.test(p.payPeriod)) throw new SubmissionError('invalid');
  const description = cleanText(p.description, SUBMISSION_DESCRIPTION_MAX);
  const companyId = p.companyId, payPeriod = p.payPeriod, year = Number(p.today.slice(0, 4));
  return withTenant(s, async (tx) => {
    const [g] = await tx.execute<{ ok: boolean }>(sql`select ${companyId}::uuid = any ((select app.payroll_txn_submit_company_ids())::uuid[]) as ok`);
    if (g?.ok !== true) throw new SubmissionError('forbidden');
    const [n] = await tx.execute<{ seq: number | null }>(sql`select app.payroll_txn_submission_next_seq(${year}) as seq`);
    if (!n?.seq) throw new SubmissionError('forbidden');
    const reference = submissionReference(year, Number(n.seq));
    const [row] = await tx.execute<Locked>(sql`insert into payroll_txn_submission (tenant_id, company_id, pay_period, ref_year, ref_seq, reference, description, submitted_by, submitter_name)
      values (${s.tenantId}::uuid, ${companyId}::uuid, ${payPeriod}, ${year}, ${n.seq}, ${reference}, ${description}, ${me}::uuid, ${myNameSql(me)})
      returning id, tenant_id, company_id, pay_period, reference, status, version, round, submitted_by, transfer_job_id,
        (select c.legal_name from company c where c.id = ${companyId}::uuid) as company`);
    await logTx(tx, s, row, 'created', { round: 0 });
    return { id: row.id, reference };
  });
}

export async function saveSubmissionDescription(s: SessionContext, p: { id: unknown; expectedVersion: unknown; description: unknown }): Promise<void> {
  const description = cleanText(p.description, SUBMISSION_DESCRIPTION_MAX);
  await withTenant(s, async (tx) => {
    const row = await lockTx(tx, s, p.id, p.expectedVersion, 'submitter');
    if (!isEditableBySubmitter(row.status)) throw new SubmissionError('notEditable');
    await bumpTx(tx, row, sql`description = ${description}`);
  });
}

export type LineDraft = { employeeCode?: string; employmentId?: string; componentId: string; txnDate: string; unit: string | null; quantity: string | number | null;
  amount: string | number | null; remarks: string | null };
type ValidLine = SubmissionLineInput & { employeeCode: string | null; employeeName: string; source: 'manual' | 'import'; importRow: number | null };
export type DraftLine = LineDraft & { source: 'manual' | 'import'; importRow: number | null };

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
/** The first and last day of a 'YYYY-MM' pay month, as 'YYYY-MM-DD' (null outside that shape). */
function payMonthBounds(period: string): { first: string | null; last: string | null } {
  if (!PAY_PERIOD_RE.test(period)) return { first: null, last: null };
  const [y, m] = period.split('-').map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { first: `${period}-01`, last: `${period}-${String(days).padStart(2, '0')}` };
}
/** Validate drafted rows against the caller's grant, Pay Items, the company's employees in the month, the submitter
 *  themself (owner, 19 Dec 2026, Q8: nobody submits a row for their own person, whichever employment it names) and each
 *  other. With `against`, also against that submission's saved rows of the same employees. Set-based: one Pay Item read,
 *  one employee lookup per 2,000 rows, one read of the submitter's person and at most one of the saved rows. */
async function validateLinesTx(tx: Tx, s: SessionContext, row: Locked, drafts: readonly DraftLine[], against: { submissionId: string } | null):
  Promise<{ valid: ValidLine[]; problems: { index: number; problems: LineProblem[] }[] }> {
  const items = await grantedPayItemsTx(tx, s, row.company_id, row.submitted_by);
  const codes = [...new Set(drafts.flatMap((d) => (d.employmentId ? [] : d.employeeCode ? [d.employeeCode.trim()] : [])).filter(Boolean))];
  const ids = [...new Set(drafts.flatMap((d) => (isId(d.employmentId) ? [d.employmentId] : [])))];
  const byCodeRows = codes.length ? await lookupEmployeesTx(tx, { companyId: row.company_id, payPeriod: row.pay_period, codes }) : [];
  const byIdRows = ids.length ? await lookupEmployeesTx(tx, { companyId: row.company_id, payPeriod: row.pay_period, ids }) : [];
  // The submitter's person, read with the submission's lock (lockTx): a row naming any employment of that person is refused.
  const myPerson = row.submitter_person ?? null;
  // board a1412a3d: an Employee ID may name several employment periods of one person (Rehired, Keep existing Employee
  // ID), so the period is chosen by the shared resolver, never by "the first row read": a dated row takes the period
  // current on its date, an undated one the one period that overlaps the pay month; two people, or two periods in the
  // month, are ambiguous and the row is refused ("choose an employee"), never silently picked.
  const periods = new EmployeeCodeIndex(byCodeRows, (e) => (e.employeeCode ?? '').trim(), (e) => e.facts);
  const month = payMonthBounds(row.pay_period);
  const byId = new Map(byIdRows.map((e) => [e.employmentId, e]));
  const resolved = drafts.map((d) => {
    if (d.employmentId) return isId(d.employmentId) ? byId.get(d.employmentId) : undefined;
    const key = (d.employeeCode ?? '').trim();
    const meant = ISO_DAY_RE.test(d.txnDate ?? '') ? periods.resolve(key, d.txnDate)
      : chooseEmployeeCodePeriodForRange(periods.candidates(key), month.first, month.last, (e) => e.facts);
    return meant === 'ambiguous' ? undefined : meant;
  });
  const seen = new Set(against ? await savedSignaturesTx(tx, against.submissionId, [...new Set(resolved.flatMap((e) => (e ? [e.employmentId] : [])))]) : []);
  const valid: ValidLine[] = [];
  const problems: { index: number; problems: LineProblem[] }[] = [];
  drafts.forEach((d, index) => {
    const out: LineProblem[] = [];
    const emp = resolved[index];
    if (!emp) out.push('employee');
    else if (myPerson && emp.facts.personId === myPerson) out.push('self');
    else if (!emp.employedInPeriod) out.push('employeeNotEmployed');
    const item = isId(d.componentId) ? items.get(d.componentId) : undefined;
    if (!item) out.push('payItem');
    const quantity = parseDecimal(d.quantity), amount = parseDecimal(d.amount);
    if (quantity === 'invalid') out.push('quantity');
    if (amount === 'invalid') out.push('amount');
    const unit = d.unit == null || d.unit === '' ? null : (d.unit as TxnUnit);
    const remarks = d.remarks == null ? null : String(d.remarks).trim() || null;
    if (item && quantity !== 'invalid' && amount !== 'invalid') {
      out.push(...lineValueProblems({ txnDate: d.txnDate, unit, quantity, amount, remarks }, item.entry));
    }
    if (out.length || !emp || !item || quantity === 'invalid' || amount === 'invalid') { problems.push({ index, problems: [...new Set(out)] }); return; }
    const line = normaliseLine({ employmentId: emp.employmentId, componentId: item.id, txnDate: d.txnDate, unit, quantity, amount, remarks }, item.entry);
    const sig = lineSignature(line);
    if (seen.has(sig)) { problems.push({ index, problems: ['duplicate'] }); return; }
    seen.add(sig);
    valid.push({ ...line, employeeCode: emp.employeeCode, employeeName: emp.name, source: d.source, importRow: d.importRow });
  });
  return { valid, problems };
}

/** The saved rows' signatures of these employees on one submission (one statement, by the employment index). */
async function savedSignaturesTx(tx: Tx, submissionId: string, employmentIds: readonly string[]): Promise<string[]> {
  if (!employmentIds.length) return [];
  const rows = await tx.execute<{ employment_id: string; component_id: string; txn_date: string; unit: string | null; quantity: string | null; amount: string | null }>(sql`
    select employment_id, component_id, txn_date::text as txn_date, unit, quantity::text as quantity, amount::text as amount
    from payroll_txn_submission_line where submission_id = ${submissionId}::uuid and employment_id = any (${uuidArray(employmentIds)})`);
  return rows.map((r) => lineSignature({ employmentId: r.employment_id, componentId: r.component_id, txnDate: r.txn_date, unit: r.unit as TxnUnit | null,
    quantity: r.quantity == null ? null : Number(r.quantity), amount: r.amount == null ? null : Number(r.amount) }));
}

/** How many rows a submission holds and its highest row number, as read with its lock (lockTx `tally`). */
const lineTally = (row: Locked): { count: number; maxNo: number } => ({ count: Number(row.line_count ?? 0), maxNo: Number(row.max_line_no ?? 0) });

async function insertLinesTx(tx: Tx, row: Locked, lines: readonly ValidLine[], firstNo: number): Promise<void> {
  if (!lines.length) return;
  const payload = lines.map((l, i) => ({ line_no: firstNo + i, employment_id: l.employmentId, employee_code: l.employeeCode, employee_name: l.employeeName.slice(0, 300),
    component_id: l.componentId, txn_date: l.txnDate, unit: l.unit, quantity: l.quantity, amount: l.amount, remarks: l.remarks, source: l.source, import_row: l.importRow }));
  await tx.execute(sql`insert into payroll_txn_submission_line (tenant_id, submission_id, company_id, submitter_user_id, line_no, employment_id, employee_code,
      employee_name, component_id, txn_date, unit, quantity, amount, remarks, source, import_row)
    select ${row.tenant_id}::uuid, ${row.id}::uuid, ${row.company_id}::uuid, ${row.submitted_by}::uuid, r.line_no, r.employment_id, r.employee_code, r.employee_name,
      r.component_id, r.txn_date, r.unit, r.quantity, r.amount, r.remarks, r.source, r.import_row
    from jsonb_to_recordset(${JSON.stringify(payload)}::jsonb) as r(line_no int, employment_id uuid, employee_code text, employee_name text, component_id uuid,
      txn_date date, unit text, quantity numeric, amount numeric, remarks text, source text, import_row int)`);
}

/** Owner, 19 Dec 2026 (Q5): mark each row of the caller's submission that matches another sent submission's row or an
 *  Individual Transaction row of the month as a possible duplicate (and clear marks that no longer hold). One definer
 *  read (app.payroll_txn_submission_duplicates, 10210) and one update of only the rows whose mark changes, whatever the
 *  number of rows. Returns how many rows are marked. Never refuses. */
export async function refreshDuplicatesTx(tx: Tx, submissionId: string): Promise<number> {
  const [r] = await tx.execute<{ marked: number }>(sql`with ${duplicatesSql(submissionId)} select (select count(*)::int from dup_found) as marked`);
  return Number(r?.marked ?? 0);
}
/** The common table expressions that mark them (dup_found, dup_target, dup_changed), to lead another statement of the
 *  same command (the history row or the round's version), so marking costs no statement of its own. The rows must be
 *  the submitter's to change (draft or returned): the 10180/10210 row guard refuses otherwise. */
function duplicatesSql(submissionId: string) {
  return sql`dup_found as (select line_id, other_submission_id, other_reference, other_txn_id from app.payroll_txn_submission_duplicates(${submissionId}::uuid)),
    dup_target as (
      select l.id, f.other_submission_id, f.other_reference, f.other_txn_id from payroll_txn_submission_line l left join dup_found f on f.line_id = l.id
      where l.submission_id = ${submissionId}::uuid
        and (l.duplicate_of_submission_id, l.duplicate_of_reference, l.duplicate_of_txn_id) is distinct from (f.other_submission_id, f.other_reference, f.other_txn_id)
    ), dup_changed as (
      update payroll_txn_submission_line l set duplicate_of_submission_id = t.other_submission_id, duplicate_of_reference = t.other_reference,
        duplicate_of_txn_id = t.other_txn_id, updated_at = now()
      from dup_target t where l.id = t.id returning l.id
    )`;
}

/** Add one hand-keyed row. Refused with the row's problems. */
export async function addSubmissionLine(s: SessionContext, p: { id: unknown; expectedVersion: unknown; line: LineDraft }): Promise<{ version: number; duplicates: number }> {
  return withTenant(s, async (tx) => {
    const row = await lockTx(tx, s, p.id, p.expectedVersion, 'submitter', { tally: true });
    if (!isEditableBySubmitter(row.status)) throw new SubmissionError('notEditable');
    const tally = lineTally(row);
    if (tally.count + 1 > SUBMISSION_MAX_LINES) throw new SubmissionError('tooManyLines');
    const { valid, problems } = await validateLinesTx(tx, s, row, [{ ...p.line, source: 'manual', importRow: null }], { submissionId: row.id });
    if (problems.length) throw new SubmissionError('lines', { problems: problems[0].problems });
    await insertLinesTx(tx, row, valid, tally.maxNo + 1);
    const version = await bumpTx(tx, row, sql`status = status`);
    const duplicates = await logTx(tx, s, row, 'saved', { round: row.round, counts: { added: 1 }, duplicates: true });
    return { version, duplicates };
  });
}

export async function removeSubmissionLines(s: SessionContext, p: { id: unknown; expectedVersion: unknown; lineIds: unknown[] }): Promise<{ version: number }> {
  const ids = p.lineIds.filter(isId);
  if (!ids.length || ids.length > SUBMISSION_MAX_LINES) throw new SubmissionError('invalid');
  return withTenant(s, async (tx) => {
    const row = await lockTx(tx, s, p.id, p.expectedVersion, 'submitter');
    if (!isEditableBySubmitter(row.status)) throw new SubmissionError('notEditable');
    if (importRunning(row)) throw new SubmissionError('importRunning');
    const removed = await tx.execute(sql`delete from payroll_txn_submission_line where submission_id = ${row.id}::uuid and id = any (${uuidArray(ids)}) returning id`);
    const version = await bumpTx(tx, row, sql`status = status`);
    await logTx(tx, s, row, 'saved', { round: row.round, counts: { removed: removed.length } });
    return { version };
  });
}

/** Whether the submission's background import (10210) is still running (its state is read with the lock). */
const importRunning = (row: Pick<Locked, 'import_job_id' | 'import_state'>): boolean =>
  !!row.import_job_id && !!row.import_state && ACTIVE_JOB_STATES.includes(row.import_state);

export type ImportRowError = { rowNumber: number; employeeCode: string; payItem: string; problems: (LineProblem | 'month')[] };

/** The template's rows as drafts for one submission, with the rows whose month is not the submission's. */
export function importDrafts(rows: readonly ImportedRow[], payPeriod: string, payItemIdOf: ReadonlyMap<string, string>):
  { drafts: DraftLine[]; monthErrors: Set<number> } {
  const monthErrors = new Set<number>();
  const drafts = rows.map((r, i) => {
    const month = r.month ? importedMonth(r.month) : payPeriod;
    if (month !== payPeriod) monthErrors.add(i);
    const unit = importedUnit(r.inputType);
    return {
      employeeCode: r.employeeCode, componentId: payItemIdOf.get(r.payItem.trim().toUpperCase()) ?? '', txnDate: importedDate(r.txnDate) ?? '',
      unit: unit === 'invalid' ? 'invalid' : unit, quantity: r.quantity || null, amount: r.amount || null, remarks: r.remarks || null,
      source: 'import' as const, importRow: r.rowNumber,
    };
  });
  return { drafts, monthErrors };
}

/** Validate an imported file's rows for one submission: the rows to add and the refused rows with their reasons. */
export async function validateImportTx(tx: Tx, s: SessionContext, row: Locked, rows: readonly ImportedRow[]):
  Promise<{ accepted: ValidLine[]; errors: ImportRowError[] }> {
  const items = await grantedPayItemsTx(tx, s, row.company_id, row.submitted_by);
  const payItemIdOf = new Map([...items.values()].map((i) => [i.code.trim().toUpperCase(), i.id]));
  const { drafts, monthErrors } = importDrafts(rows, row.pay_period, payItemIdOf);
  const { valid, problems } = await validateLinesTx(tx, s, row, drafts, { submissionId: row.id });
  const byIndex = new Map(problems.map((x) => [x.index, x.problems as (LineProblem | 'month')[]]));
  for (const i of monthErrors) byIndex.set(i, [...(byIndex.get(i) ?? []), 'month']);
  const errors: ImportRowError[] = [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(([i, probs]) => ({
    rowNumber: rows[i].rowNumber, employeeCode: rows[i].employeeCode, payItem: rows[i].payItem, problems: probs }));
  const refusedRows = new Set(monthErrors.size ? [...monthErrors].map((i) => drafts[i].importRow) : []);
  return { accepted: valid.filter((v) => !refusedRows.has(v.importRow)), errors };
}

/** Import the Excel template (converted to CSV text in the browser). Up to SUBMISSION_IMPORT_MAX_ROWS rows are added
 *  here: valid rows go into the draft, the others are returned with their spreadsheet row number, Employee ID, Pay Item
 *  and reasons, in a constant number of statements. A larger file (owner, 19 Dec 2026: up to
 *  SUBMISSION_IMPORT_JOB_MAX_ROWS rows) is handed to the background import job and its id returned; its rows land in
 *  the draft chunk by chunk while the page shows its progress. */
export async function importSubmissionLines(s: SessionContext, p: { id: unknown; expectedVersion: unknown; csvText: unknown }):
  Promise<{ version: number; added: number; errors: ImportRowError[]; duplicates: number; jobId?: string }> {
  if (typeof p.csvText !== 'string' || p.csvText.length > SUBMISSION_IMPORT_JOB_MAX_CSV_BYTES) throw new SubmissionError('import', { header: 'tooManyRows' });
  const csvText = p.csvText;
  let cells: { cells: string[]; line: number }[];
  try { cells = parseCsvWithLineNumbers(csvText, true); } catch { throw new SubmissionError('import', { header: 'empty' }); }
  const parsed = importedRows(cells, SUBMISSION_IMPORT_JOB_MAX_ROWS);
  if ('problem' in parsed) throw new SubmissionError('import', { header: parsed.problem, columns: parsed.columns });
  const background = parsed.rows.length > SUBMISSION_IMPORT_MAX_ROWS || csvText.length > SUBMISSION_IMPORT_MAX_CSV_BYTES;
  return withTenant(s, async (tx) => {
    const row = await lockTx(tx, s, p.id, p.expectedVersion, 'submitter', { tally: true });
    if (!isEditableBySubmitter(row.status)) throw new SubmissionError('notEditable');
    if (importRunning(row)) throw new SubmissionError('importRunning');
    const tally = lineTally(row);
    if (background) {
      if (tally.count + parsed.rows.length > SUBMISSION_MAX_LINES) throw new SubmissionError('tooManyLines');
      let admitted: Awaited<ReturnType<typeof enqueueBulkJobTx>>;
      try {
        const h = createHash('sha256').update(`payroll-txn-submission-import:${row.id}:${row.version}:`).update(csvText).digest('hex');
        admitted = await enqueueBulkJobTx(tx, s, { kind: PAYROLL_TXN_SUBMISSION_IMPORT_JOB,
          operationKey: `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`,
          companyIds: [row.company_id], source: { name: 'transaction-submission.csv', content: Buffer.from(csvText, 'utf8') }, input: { submissionId: row.id } });
      } catch (e) {
        if (e instanceof BulkJobError) throw new SubmissionError('jobUnavailable');
        throw e;
      }
      const version = await bumpTx(tx, row, sql`status = status, import_job_id = ${admitted.row.id}::uuid`);
      return { version, added: 0, errors: [], duplicates: 0, jobId: admitted.row.id };
    }
    const { accepted, errors } = await validateImportTx(tx, s, row, parsed.rows);
    if (tally.count + accepted.length > SUBMISSION_MAX_LINES) throw new SubmissionError('tooManyLines');
    await insertLinesTx(tx, row, accepted, tally.maxNo + 1);
    const version = await bumpTx(tx, row, sql`status = status`);
    const duplicates = await logTx(tx, s, row, 'imported', { round: row.round, counts: { rows: parsed.rows.length, added: accepted.length, refused: errors.length },
      duplicates: true });
    return { version, added: accepted.length, errors, duplicates };
  });
}

/** Submit (or resubmit after a return): every row is checked again against the current grant, Pay Items and employees,
 *  possible duplicates are marked again, and the rows are kept as this round's version. Sent after the company's
 *  cut-off day for the month (owner, 19 Dec 2026, Q3) it is accepted and marked late; `today` is the HR date. */
export async function submitSubmission(s: SessionContext, p: { id: unknown; expectedVersion: unknown; today: string }): Promise<{ version: number; status: SubmissionStatus; late: boolean }> {
  if (!isIsoDate(p.today)) throw new SubmissionError('invalid');
  return withTenant(s, async (tx) => {
    const row = await lockTx(tx, s, p.id, p.expectedVersion, 'submitter');
    const next: SubmissionStatus = row.status === 'returned' ? 'resubmitted' : 'submitted';
    if (!canTransition('submitter', row.status, next)) throw new SubmissionError('notEditable');
    if (importRunning(row)) throw new SubmissionError('importRunning');
    const lines = await tx.execute<{ employment_id: string; component_id: string; txn_date: string; unit: string | null; quantity: string | null;
      amount: string | null; remarks: string | null; source: string; import_row: number | null }>(sql`
      select employment_id, component_id, txn_date::text as txn_date, unit, quantity::text as quantity, amount::text as amount, remarks, source, import_row
      from payroll_txn_submission_line where submission_id = ${row.id}::uuid order by line_no limit ${SUBMISSION_MAX_LINES + 1}`);
    if (!lines.length) throw new SubmissionError('noLines');
    const { problems } = await validateLinesTx(tx, s, row, lines.map((l) => ({ employmentId: l.employment_id, componentId: l.component_id, txnDate: l.txn_date,
      unit: l.unit, quantity: l.quantity, amount: l.amount, remarks: l.remarks, source: l.source as 'manual' | 'import', importRow: l.import_row })), null);
    if (problems.length) throw new SubmissionError('lines', { problems: [...new Set(problems.flatMap((x) => x.problems))] });
    const round = row.round + 1;
    // The round's version is built in the database from the saved rows (one statement, whatever the number of rows),
    // led by the marking of possible duplicates against what was sent since the rows were saved.
    await tx.execute(sql`with ${duplicatesSql(row.id)} insert into payroll_txn_submission_line_version (tenant_id, submission_id, company_id, submitter_user_id, round, lines, created_by)
      select ${row.tenant_id}::uuid, ${row.id}::uuid, ${row.company_id}::uuid, ${row.submitted_by}::uuid, ${round},
        coalesce(jsonb_agg(jsonb_build_object('lineNo', l.line_no, 'employmentId', l.employment_id, 'employeeCode', l.employee_code, 'employeeName', l.employee_name,
          'componentId', l.component_id, 'txnDate', l.txn_date::text, 'unit', l.unit, 'quantity', l.quantity::text, 'amount', l.amount::text, 'remarks', l.remarks)
          order by l.line_no), '[]'::jsonb), ${userOf(s)}::uuid
      from payroll_txn_submission_line l where l.submission_id = ${row.id}::uuid`);
    const cutoffOn = submissionCutoffDate(row.pay_period, row.cutoff_day ?? null);
    const late = isLateSubmission(p.today, cutoffOn);
    const version = await bumpTx(tx, row, sql`status = ${next}, round = ${round}, submitted_at = now(), decided_by = null, decided_at = null, decision_reason = null,
      late = ${late}, cutoff_on = ${cutoffOn}::date`);
    await logTx(tx, s, row, next, { round, counts: { rows: lines.length, employees: new Set(lines.map((l) => l.employment_id)).size, ...(late ? { late: 1 } : {}) } });
    return { version, status: next, late };
  });
}

/** The submitter withdraws a draft, or a submission no reviewer has started on. */
export async function withdrawSubmission(s: SessionContext, p: { id: unknown; expectedVersion: unknown }): Promise<void> {
  await withTenant(s, async (tx) => {
    const row = await lockTx(tx, s, p.id, p.expectedVersion, 'submitter');
    if (!canTransition('submitter', row.status, 'withdrawn')) throw new SubmissionError('notEditable');
    if (importRunning(row)) throw new SubmissionError('importRunning');
    await bumpTx(tx, row, sql`status = 'withdrawn'`);
    await logTx(tx, s, row, 'withdrawn', { round: row.round });
  });
}

/** A reviewer of the company starts, returns, rejects or confirms. Return and Reject need a reason; nobody confirms
 *  their own submission. */
export async function decideSubmission(s: SessionContext, p: { id: unknown; expectedVersion: unknown; decision: 'start' | 'return' | 'reject' | 'confirm'; reason?: unknown }):
  Promise<{ version: number; status: SubmissionStatus }> {
  const reason = cleanText(p.reason, SUBMISSION_REASON_MAX);
  const to: Record<typeof p.decision, SubmissionStatus> = { start: 'in_review', return: 'returned', reject: 'rejected', confirm: 'confirmed' };
  const next = to[p.decision];
  if (!next) throw new SubmissionError('invalid');
  if ((p.decision === 'return' || p.decision === 'reject') && !reason) throw new SubmissionError('reasonRequired');
  return withTenant(s, async (tx) => {
    const row = await lockTx(tx, s, p.id, p.expectedVersion, 'reviewer');
    if (!canTransition('reviewer', row.status, next)) throw new SubmissionError('notEditable');
    if (p.decision === 'confirm' && row.submitted_by === userOf(s)) throw new SubmissionError('selfConfirm');
    const set = p.decision === 'start' ? sql`status = 'in_review', review_started_by = ${userOf(s)}::uuid, review_started_at = now()`
      : p.decision === 'confirm' ? sql`status = 'confirmed', confirmed_by = ${userOf(s)}::uuid, confirmed_at = now(), decided_by = ${userOf(s)}::uuid, decided_at = now(), decision_reason = null`
      : sql`status = ${next}, decided_by = ${userOf(s)}::uuid, decided_at = now(), decision_reason = ${reason}`;
    const version = await bumpTx(tx, row, set);
    const action = p.decision === 'start' ? 'review_started' : next;
    await logTx(tx, s, row, action, { round: row.round, reason: p.decision === 'return' || p.decision === 'reject' ? reason : null });
    return { version, status: next };
  });
}

/** Deterministic job operation key, so a double press admits one job per submission version. */
function operationKeyOf(id: string, version: number): string {
  const h = createHash('sha256').update(`payroll-txn-submission-transfer:${id}:${version}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Start the transfer of a confirmed (or partly transferred) submission into Individual Transaction, as a background
 *  job of the reviewer (one step per row not yet transferred). Pressing again while it runs returns the same job. */
export async function startSubmissionTransfer(s: SessionContext, p: { id: unknown; expectedVersion: unknown }): Promise<{ jobId: string; existing: boolean }> {
  return withTenant(s, async (tx) => {
    const row = await lockTx(tx, s, p.id, undefined, 'reviewer');
    // The rows are written by Individual Transaction's own writer under this session, so only a reviewer who also
    // administers payroll for the company can transfer them.
    if (row.payroll_admin !== true) throw new SubmissionError('forbidden');
    if (!isTransferable(row.status)) throw new SubmissionError('notEditable');
    if (row.transfer_job_id) {
      const [job] = await tx.execute<{ state: string }>(sql`select state from bulk_job where id = ${row.transfer_job_id}::uuid`);
      if (job && !['completed', 'failed', 'cancelled'].includes(job.state)) return { jobId: row.transfer_job_id, existing: true };
    }
    if (p.expectedVersion !== undefined && Number(p.expectedVersion) !== row.version) throw new SubmissionError('stale');
    const [pending] = await tx.execute<{ n: number }>(sql`select count(*)::int as n from payroll_txn_submission_line where submission_id = ${row.id}::uuid and txn_id is null`);
    if (!pending || Number(pending.n) === 0) throw new SubmissionError('noLines');
    let admitted: Awaited<ReturnType<typeof enqueueBulkJobTx>>;
    try {
      admitted = await enqueueBulkJobTx(tx, s, { kind: PAYROLL_TXN_SUBMISSION_TRANSFER_JOB, operationKey: operationKeyOf(row.id, row.version),
        companyIds: [row.company_id], input: { submissionId: row.id } });
    } catch (e) {
      if (e instanceof BulkJobError) throw new SubmissionError('jobUnavailable');
      throw e;
    }
    await bumpTx(tx, row, sql`status = status, transfer_job_id = ${admitted.row.id}::uuid`);
    await logTx(tx, s, row, 'transfer_started', { round: row.round, counts: { rows: Number(pending.n) } });
    return { jobId: admitted.row.id, existing: admitted.existing };
  });
}

/** Attach a supporting file (declared type checked against its first bytes; at most 5 MB; ten per submission). */
export async function addSubmissionAttachment(s: SessionContext, p: { id: unknown; fileName: unknown; bytes: Uint8Array }): Promise<{ id: string }> {
  const fileName = safeFileName(String(p.fileName ?? ''));
  if (!p.bytes?.length || p.bytes.length > ATTACHMENT_MAX_BYTES) throw new SubmissionError('attachment');
  const type = attachmentType(fileName, p.bytes);
  if (!type) throw new SubmissionError('attachment');
  return withTenant(s, async (tx) => {
    const row = await lockTx(tx, s, p.id, undefined, 'submitter');
    if (!isEditableBySubmitter(row.status)) throw new SubmissionError('notEditable');
    const [c] = await tx.execute<{ n: number }>(sql`select count(*)::int as n from payroll_txn_submission_attachment where submission_id = ${row.id}::uuid`);
    if (Number(c?.n ?? 0) >= ATTACHMENT_MAX_FILES) throw new SubmissionError('attachmentCount');
    const sha = createHash('sha256').update(p.bytes).digest('hex');
    const [a] = await tx.execute<{ id: string }>(sql`insert into payroll_txn_submission_attachment (tenant_id, submission_id, company_id, submitter_user_id, file_name,
        mime_type, size_bytes, sha256, content, uploaded_by)
      values (${row.tenant_id}::uuid, ${row.id}::uuid, ${row.company_id}::uuid, ${row.submitted_by}::uuid, ${fileName}, ${ATTACHMENT_TYPES[type]}, ${p.bytes.length},
        ${sha}, ${Buffer.from(p.bytes)}, ${userOf(s)}::uuid) returning id`);
    await logTx(tx, s, row, 'attached', { round: row.round, counts: { files: 1 } });
    return { id: a.id };
  });
}

/** A draft's own attachment can be removed before the first submission; afterwards files are kept. */
export async function removeSubmissionAttachment(s: SessionContext, p: { id: unknown; attachmentId: unknown }): Promise<void> {
  if (!isId(p.attachmentId)) throw new SubmissionError('notFound');
  const attachmentId = p.attachmentId;
  await withTenant(s, async (tx) => {
    const row = await lockTx(tx, s, p.id, undefined, 'submitter');
    if (row.status !== 'draft' || row.round !== 0) throw new SubmissionError('notEditable');
    const gone = await tx.execute(sql`delete from payroll_txn_submission_attachment where id = ${attachmentId}::uuid and submission_id = ${row.id}::uuid returning id`);
    if (!gone.length) throw new SubmissionError('notFound');
  });
}

// ── Background import of a large file (owner, 19 Dec 2026; migration 10210) ──────────────────────────────────────────
/** One chunk of an imported file's accepted rows, by employment (the Employee ID was resolved when the file was read). */
export type SubmissionImportChunk = { lines: (Omit<LineDraft, 'employeeCode'> & { employmentId: string; importRow: number })[] };
/** Refused rows kept on the job for the screen and the errors file; the count of all of them is kept beside. */
export const SUBMISSION_IMPORT_ERRORS_KEPT = 2000;

/** The worker's read of the file (core/payroll-txn-submission-transfer.ts payrollTxnSubmissionImportJobHandler prepare): the submission must still be the
 *  creator's editable draft or returned submission with this job as its import. Every row is checked as the in-request
 *  import checks it, in one read-only snapshot; the accepted rows become chunks of SUBMISSION_IMPORT_JOB_CHUNK rows. */
export async function prepareSubmissionImport(s: SessionContext, job: { id: string; submissionId: string; content: Buffer | null; chunk: number }):
  Promise<{ refused: string; plan?: unknown } | { chunks: SubmissionImportChunk[]; plan: { submissionId: string; rows: number; errors: ImportRowError[]; errorsTotal: number };
    counters: Record<string, number> }> {
  if (!isId(job.submissionId) || !job.content?.length || job.content.length > SUBMISSION_IMPORT_JOB_MAX_CSV_BYTES) return { refused: 'import' };
  let cells: { cells: string[]; line: number }[];
  try { cells = parseCsvWithLineNumbers(job.content.toString('utf8'), true); } catch { return { refused: 'import' }; }
  const parsed = importedRows(cells, SUBMISSION_IMPORT_JOB_MAX_ROWS);
  if ('problem' in parsed) return { refused: 'import' };
  const me = userOf(s);
  return withTenant(s, async (tx) => {
    const [row] = await tx.execute<Locked & { granted: boolean }>(sql`select x.id, x.tenant_id, x.company_id, x.pay_period, x.reference, x.status, x.version,
        x.round, x.submitted_by, x.transfer_job_id, x.import_job_id, ${submissionFactsSql(true)}
        x.company_id = any ((select app.payroll_txn_submit_company_ids())::uuid[]) as granted
      from payroll_txn_submission x where x.id = ${job.submissionId}::uuid and x.tenant_id = ${s.tenantId}::uuid`);
    if (!row || row.submitted_by !== me || row.granted !== true || !isEditableBySubmitter(row.status) || row.import_job_id !== job.id) return { refused: 'notEditable' };
    const { accepted, errors } = await validateImportTx(tx, s, row, parsed.rows);
    if (Number(row.line_count ?? 0) + accepted.length > SUBMISSION_MAX_LINES) return { refused: 'tooManyLines' };
    const chunks: SubmissionImportChunk[] = [];
    for (let i = 0; i < accepted.length; i += job.chunk) {
      chunks.push({ lines: accepted.slice(i, i + job.chunk).map((l) => ({ employmentId: l.employmentId, componentId: l.componentId, txnDate: l.txnDate, unit: l.unit,
        quantity: l.quantity, amount: l.amount, remarks: l.remarks, importRow: l.importRow ?? 0 })) });
    }
    return { chunks, plan: { submissionId: row.id, rows: parsed.rows.length, errors: errors.slice(0, SUBMISSION_IMPORT_ERRORS_KEPT), errorsTotal: errors.length },
      counters: { rows: parsed.rows.length, accepted: accepted.length, refused: errors.length } };
  }, { readOnlySnapshot: true });
}

/** One chunk, in the worker's transaction under the creator's session: the submission is locked, each row is checked
 *  again (grant, Pay Item, employee in the month, not the submitter, not already in the submission) and the accepted
 *  rows are added after the last row. A submission that left draft/returned, or whose import is another job, takes none. */
export async function applySubmissionImportChunkTx(tx: Tx, s: SessionContext, job: { id: string; submissionId: string }, chunk: SubmissionImportChunk):
  Promise<{ added: number; refused: number }> {
  let row: Locked;
  try {
    row = await lockTx(tx, s, job.submissionId, undefined, 'submitter', { tally: true });
  } catch (e) {
    if (e instanceof SubmissionError) return { added: 0, refused: chunk.lines.length };
    throw e;
  }
  if (!isEditableBySubmitter(row.status) || row.import_job_id !== job.id) return { added: 0, refused: chunk.lines.length };
  const { valid, problems } = await validateLinesTx(tx, s, row, chunk.lines.map((l) => ({ ...l, source: 'import' as const })), { submissionId: row.id });
  const tally = lineTally(row);
  if (tally.count + valid.length > SUBMISSION_MAX_LINES) return { added: 0, refused: chunk.lines.length };
  await insertLinesTx(tx, row, valid, tally.maxNo + 1);
  return { added: valid.length, refused: problems.length };
}

/** After the last chunk: possible duplicates are marked once for the whole submission, the version moves on (an open
 *  page reloads what was added) and the import is recorded in the history with its counts. */
export async function finalizeSubmissionImport(s: SessionContext, job: { id: string; submissionId: string }):
  Promise<{ submissionId: string; added: number; refused: number; duplicates: number; recorded: boolean }> {
  return withTenant(s, async (tx) => {
    const [j] = await tx.execute<{ counters: Record<string, number> | null }>(sql`select counters from bulk_job where id = ${job.id}::uuid`);
    const c = j?.counters ?? {};
    const added = Number(c.added ?? 0), refused = Number(c.refused ?? 0) + Number(c.refusedLater ?? 0);
    let row: Locked;
    try {
      row = await lockTx(tx, s, job.submissionId, undefined, 'submitter');
    } catch (e) {
      if (e instanceof SubmissionError) return { submissionId: job.submissionId, added, refused, duplicates: 0, recorded: false };
      throw e;
    }
    if (!isEditableBySubmitter(row.status) || row.import_job_id !== job.id) return { submissionId: row.id, added, refused, duplicates: 0, recorded: false };
    await bumpTx(tx, row, sql`status = status`);
    const duplicates = await logTx(tx, s, row, 'imported', { round: row.round, counts: { rows: Number(c.rows ?? 0), added, refused }, duplicates: true });
    return { submissionId: row.id, added, refused, duplicates, recorded: true };
  });
}
