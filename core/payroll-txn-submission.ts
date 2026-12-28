/**
 * Board 6e7d2d2f — Payroll > Transaction Submission. The ONE owner of every write to the submission tables (migrations
 * 10180, 10210, 10480, 10490, 10690 and 10760): submissions and their rows, attachments, the status machine, the start of the check
 * before transfer and of the transfer itself, and closing the rows that will not be transferred. Who
 * may submit what is owned by core/payroll-txn-submission-config.ts (named configurations). The transfer itself is the
 * bulk-job kind in core/payroll-txn-submission-transfer.ts, which writes each row through Individual Transaction's own writer.
 *
 * ONE CONFIGURATION (board aa66fa72, plan revision 1). A submission belongs to one configuration, chosen by its submitter. Its
 * companies, employees, Pay Items and cut-off day all come from that one: two configurations never add up. Which employees
 * is decided by app.payroll_txn_config_employees alone (the database twin of orgCriteriaPredicate, for the payroll month),
 * when an employee is searched for, when a row is saved or imported and again when the submission is sent.
 *
 * AUTHORITY. Every command re-checks on the server, in its own transaction. A submitter: a Master Employee of the
 * submission's active configuration, for its company. A reviewer: administers payroll for the company (owner, 22 Dec 2026), did not send the submission and has no
 * pay of their own in it (by person, not by employment). Row security and the status guard trigger refuse the
 * same things again if a check here is ever bypassed. A stale screen is refused by the submission's version (expectedVersion).
 *
 * PAYROLL MONTH AND CYCLE (board c464e05a). The submitter names the month; a payroll administrator who may review the submission
 * chooses the cycle when they check it before the transfer (startSubmissionCheck), and can change it for the rows still open.
 * Until then cycle_pending is true: payroll_cycle_id is null then as well, and null alone means the regular payroll, so
 * cycle_pending is asked first, everywhere. A submitter neither chooses nor is told the cycle. Whether a payroll still takes
 * transactions is asked with the rule the Individual Transaction writer itself uses (lib/payroll-collecting-run.ts): at create,
 * submit and confirm of any payroll of the month, at check and transfer of the chosen one; the writer decides again for each row.
 *
 * READS are authorize-first and bounded: one statement per concern, keyset pages with capped counts for the lists, the
 * submitter's employee lookup through app.payroll_txn_config_employees (Employee ID, name and whether employed in the
 * month — nothing from pay). No per-row or per-company loop.
 *
 * ENTERING (aa66fa72, stage 2). A row or a file is saved for what its submitter chose (configuration, company, month):
 * into their open draft for it, which the first saved row starts (entryPlaceTx). Nothing here writes an Individual
 * Transaction: that is only the transfer HR starts.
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
  ATTACHMENT_MAX_BYTES, ATTACHMENT_MAX_FILES, ATTACHMENT_TYPES, PAY_PERIOD_RE, REGULAR_PAYROLL, SUBMISSION_DESCRIPTION_MAX, SUBMISSION_IMPORT_JOB_MAX_CSV_BYTES,
  SUBMISSION_EMPLOYEES_PAGE, SUBMISSION_ENTRY_ROWS, SUBMISSION_IMPORT_JOB_MAX_ROWS, SUBMISSION_IMPORT_MAX_CSV_BYTES, SUBMISSION_IMPORT_MAX_ROWS, SUBMISSION_LINES_PAGE, SUBMISSION_MAX_LINES,
  SUBMISSION_REASON_MAX, attachmentType, canTransition, importedDate, importedMonth, importedRows, importedUnit, isEditableBySubmitter, isIsoDate,
  type AfterCutoff, isLateSubmission, isSubmissionStatus, isoInstant as iso, isTransferable, lineSignature, lineValueProblems, monthTakesTransactions, normaliseLine, parseDecimal, safeFileName,
  submissionCutoffDate, submissionReference, type ImportHeaderProblem, type ImportedRow, type LineProblem, type PayItemEntry, type SubmissionLineInput,
  type SubmissionPeriodChoices, type SubmissionStatus, type TransferProblem,
} from '../lib/payroll-txn-submission-model';
import type { TxnUnit } from '../lib/payroll-transaction-units';
import { payrollPeriodState, periodAcceptsTransactions, type PayrollPeriodState, type PayrollRunFact } from '../lib/payroll-collecting-run';
import { chooseEmployeeCodePeriodForRange, EmployeeCodeIndex, type EmployeeCodePeriodFacts } from '../lib/employee-code-period';

export const PAYROLL_TXN_SUBMISSION_TRANSFER_JOB = 'payroll_txn_submission_transfer';
/** Owner, 19 Dec 2026: a file of more than SUBMISSION_IMPORT_MAX_ROWS rows is added by this background job (10210). */
export const PAYROLL_TXN_SUBMISSION_IMPORT_JOB = 'payroll_txn_submission_import';
/** Check before transfer (10490): what Individual Transaction would answer for every row still to be transferred. */
export const PAYROLL_TXN_SUBMISSION_CHECK_JOB = 'payroll_txn_submission_check';
const ACTIVE_JOB_STATES = ['queued', 'preparing', 'running', 'finalizing', 'discarding'];

export type SubmissionErrorCode =
  | 'forbidden' | 'notFound' | 'stale' | 'notEditable' | 'invalid' | 'lines' | 'tooManyLines' | 'noLines' | 'ownSubmission' | 'ownPay'
  | 'reasonRequired' | 'transferRunning' | 'attachment' | 'attachmentCount' | 'import' | 'payItemNotOffered' | 'jobUnavailable' | 'importRunning'
  // The payroll month and cycle: it takes no more transactions; HR has chosen none; the one chosen is not in use.
  | 'periodClosed' | 'cycleRequired' | 'cycle'
  // The submission's configuration: none is chosen (or the one it had no longer gives access), or its cut-off day has passed
  // and it accepts no new submission after it.
  | 'configRequired' | 'cutoffPassed'
  // Check before transfer: none for the submission as it stands; one is running; it found rows with a problem and the
  // valid ones were not chosen knowingly; it found no valid row. And a submission with a transferred row is not returned.
  | 'checkFirst' | 'checkChanged' | 'checkRunning' | 'checkInvalid' | 'checkNoneValid' | 'alreadyTransferred'
  // Settings (core/payroll-txn-submission-config.ts).
  | 'configNameRequired' | 'configName' | 'configPerson' | 'configPeople' | 'configCompanies' | 'configOtherCompany' | 'configUsed' | 'configCriteria' | 'configCutoff' | 'configTooLarge' | 'recipient';
/** A saved row that keeps the submission from being sent, named as it was entered. */
export type BlockedRow = { lineNo: number; employeeCode: string | null; employeeName: string; problems: LineProblem[] };
/** Named rows in one refusal: enough to act on. The rest show again after these are corrected. */
export const BLOCKED_ROWS_NAMED = 20;
export class SubmissionError extends Error {
  constructor(readonly code: SubmissionErrorCode, readonly detail?: { problems?: LineProblem[]; header?: ImportHeaderProblem; columns?: string[]; rows?: BlockedRow[]; cutoffOn?: string }) {
    super(`Transaction submission refused: ${code}`);
    this.name = 'SubmissionError';
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isId = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);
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

/** The Pay Items of one of the caller's own configurations on a company of it: a SELECT to run by itself or inside another
 *  read. The permission is the database's own answer for the login (app.payroll_txn_config_items). */
const payItemsSql = (s: SessionContext, configId: ReturnType<typeof sql>, companyId: ReturnType<typeof sql>) => sql`select p.id, p.code, p.name, p.kind::text as kind, p.rule,
      p.archived_at is not null as archived, p.applied_company_ids as "companyIds"
    from app.payroll_txn_config_items(${configId}, ${companyId}) permitted join pay_component p on p.id = permitted.component_id and p.tenant_id = ${s.tenantId}::uuid
    order by p.code, p.id limit 500`;
/** …and of those, the ones that can still be offered for the company, keyed by id. */
function permittedOf(rows: Iterable<PayItemRow>, companyId: string): Map<string, OfferedPayItem & { kind: string }> {
  const out = new Map<string, OfferedPayItem & { kind: string }>();
  for (const r of rows) {
    const entry = payItemEntry(r);
    if (entry && appliesTo(r, companyId)) out.set(r.id, { id: r.id, code: r.code, name: r.name, entry, kind: r.kind });
  }
  return out;
}
const permittedPayItemsTx = async (tx: Tx, s: SessionContext, configId: string, companyId: string) =>
  permittedOf(await tx.execute<PayItemRow>(payItemsSql(s, sql`${configId}::uuid`, sql`${companyId}::uuid`)), companyId);
/** The Pay Items as a screen may show them. */
const offered = (items: Map<string, OfferedPayItem & { kind: string }>): OfferedPayItem[] => [...items.values()].map(({ kind: _k, ...r }) => r);

// ── The caller's access ─────────────────────────────────────────────────────────────────────────────────────────────
/** One of the caller's own active configurations, as a Master Employee may know it: never its eligibility fields, only
 *  whether it has any (`limited`). */
export type SubmitConfig = { id: string; name: string; cutoffDay: number | null; afterCutoff: AfterCutoff; limited: boolean };
export type SubmissionAccess = { submitCompanies: { id: string; name: string; currency: string }[]; configs: (SubmitConfig & { companyIds: string[] })[]; reviewCompanyIds: string[];
  /** Payroll > Management Transaction Submission has something for the caller: a configuration, or submissions of their own. */
  myPage: boolean };
type SubmitConfigRow = { id: string; name: string; cutoffDay: number | null; afterCutoff: string; limited: boolean };
const submitConfigOf = (c: SubmitConfigRow): SubmitConfig => ({ id: c.id, name: c.name, cutoffDay: c.cutoffDay == null ? null : Number(c.cutoffDay),
  afterCutoff: c.afterCutoff === 'refuse' ? 'refuse' : 'late', limited: c.limited === true });
/** The caller's configurations that give them one company (jsonb array, by name). */
const submitConfigsSql = (companyId: ReturnType<typeof sql>) => sql`(select jsonb_agg(jsonb_build_object('id', sc.config_id, 'name', sc.name, 'cutoffDay', sc.cutoff_day,
    'afterCutoff', sc.after_cutoff, 'limited', sc.limited) order by lower(sc.name), sc.config_id) from app.payroll_txn_submit_configs() sc where sc.company_id = ${companyId})`;
/** The configurations the caller may submit under with their companies, and the companies they review. One statement. */
export async function submissionAccess(s: SessionContext): Promise<SubmissionAccess> {
  if (!s.userId) return { submitCompanies: [], configs: [], reviewCompanyIds: [], myPage: false };
  return withTenant(s, async (tx) => {
    const [r] = await tx.execute<{ submit: { id: string; name: string; currency: string }[] | null; configs: (SubmitConfigRow & { companyIds: string[] })[] | null; review: string[]; my_page: boolean }>(sql`
      select (select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name, 'currency', c.currency) order by c.legal_name, c.id)
          from company c where c.id = any ((select app.payroll_txn_submit_company_ids())::uuid[])) as submit,
        (select jsonb_agg(to_jsonb(g) order by lower(g.name), g.id) from (select sc.config_id as id, sc.name, sc.cutoff_day as "cutoffDay", sc.after_cutoff as "afterCutoff", sc.limited,
          array_agg(sc.company_id) as "companyIds" from app.payroll_txn_submit_configs() sc group by sc.config_id, sc.name, sc.cutoff_day, sc.after_cutoff, sc.limited) g) as configs,
        (select app.payroll_txn_review_company_ids()) as review, app.payroll_txn_my_page_available() as my_page`);
    return { submitCompanies: r?.submit ?? [], configs: (r?.configs ?? []).map((c) => ({ ...submitConfigOf(c), companyIds: c.companyIds.map(String) })),
      reviewCompanyIds: (r?.review ?? []).map(String), myPage: r?.my_page === true };
  }, { readOnlySnapshot: true });
}

/** The Pay Items the caller may key under one of their configurations, on a company of it (empty without access to it). */
export async function submitterPayItems(s: SessionContext, p: { configId: string; companyId: string }): Promise<OfferedPayItem[]> {
  if (!isId(p.configId) || !isId(p.companyId) || !s.userId) return [];
  return withTenant(s, async (tx) => offered(await permittedPayItemsTx(tx, s, p.configId, p.companyId)), { readOnlySnapshot: true });
}

// ── Payroll month and cycle ─────────────────────────────────────────────────────────────────────────────────────────
/** app.payroll_txn_submission_cycles for one company and month: its active cycles and the month's runs. Null when the
 *  caller neither submits for the company nor administers its payroll. */
type PeriodRead = { cycles: { id: string; name: string; code: string | null; runType: string }[]; runs: PayrollRunFact[] } | null;
const periodSql = (companyId: ReturnType<typeof sql>, payPeriod: ReturnType<typeof sql>) =>
  sql`(select to_jsonb(pc) from app.payroll_txn_submission_cycles(${companyId}, ${payPeriod}) pc)`;
/** The state of the submission's month and cycle; null when the cycle it names is no longer in use. No cycle is the
 *  regular payroll. */
function periodStateOf(read: NonNullable<PeriodRead>, cycleId: string | null): PayrollPeriodState | null {
  const cycle = cycleId ? read.cycles.find((c) => c.id === cycleId) : undefined;
  if (cycleId && !cycle) return null;
  return payrollPeriodState(read.runs, cycle ?? null);
}
/** Refuse a month and cycle that takes no more transactions: closed, or being processed. */
function assertPeriodOpen(read: PeriodRead | undefined, cycleId: string | null): void {
  if (!read) throw new SubmissionError('forbidden');
  const state = periodStateOf(read, cycleId);
  if (state === null) throw new SubmissionError('cycle');
  if (!periodAcceptsTransactions(state)) throw new SubmissionError('periodClosed');
}
/** The company has no active cycle for its regular payroll, so the regular payroll itself (null) is a choice. */
const offersRegular = (read: NonNullable<PeriodRead>): boolean => !read.cycles.some((c) => c.runType === 'regular');
/** The cycle HR chooses for a submission: one of the company's active cycles, or its regular payroll
 *  (REGULAR_PAYROLL, stored as null) when none of them is the regular one. With no cycle at all there is nothing to choose. */
function chosenCycle(read: PeriodRead | undefined, raw: unknown): string | null {
  if (!read) throw new SubmissionError('forbidden');
  const blank = raw == null || raw === '';
  if (raw === REGULAR_PAYROLL || (blank && !read.cycles.length)) {
    if (!offersRegular(read)) throw new SubmissionError('cycleRequired');
    return null;
  }
  if (blank) throw new SubmissionError('cycleRequired');
  if (!isId(raw) || !read.cycles.some((c) => c.id === raw)) throw new SubmissionError('cycle');
  return raw;
}
const choicesOf = (read: NonNullable<PeriodRead>): SubmissionPeriodChoices => ({
  cycles: read.cycles.map((c) => ({ id: c.id, name: c.name, state: payrollPeriodState(read.runs, c) })), regular: payrollPeriodState(read.runs, null),
  offersRegular: offersRegular(read) });
/** What a submitter is told of a month: whether any payroll of it still takes transactions, never which ones there are. */
const monthStateOf = (read: NonNullable<PeriodRead>): PayrollPeriodState => {
  const choices = choicesOf(read);
  return monthTakesTransactions(choices) ? 'open' : [choices.regular, ...choices.cycles.map((c) => c.state)].includes('processing') ? 'processing' : 'closed';
};
/** Refuse a month in which every payroll is closed or being processed (plan c464e05a, D3). */
function assertMonthOpen(read: PeriodRead | undefined): asserts read is NonNullable<PeriodRead> {
  if (!read) throw new SubmissionError('forbidden');
  if (!monthTakesTransactions(choicesOf(read))) throw new SubmissionError('periodClosed');
}
/** A submitter chooses no payroll cycle. Only a page that was opened before they stopped doing so still sends one, or a forged
 *  request: nothing is saved, and the page is to be loaded again. */
function refuseCycle(p: object): void {
  const sent = (p as { payrollCycleId?: unknown }).payrollCycleId;
  if (sent != null && sent !== '') throw new SubmissionError('stale');
}
/** Whether a company's month still takes transactions, for its submitters; null for anyone else. */
export async function submissionMonthOpen(s: SessionContext, p: { companyId: unknown; payPeriod: unknown }): Promise<boolean | null> {
  if (!isId(p.companyId) || typeof p.payPeriod !== 'string' || !PAY_PERIOD_RE.test(p.payPeriod)) return null;
  const companyId = p.companyId, payPeriod = p.payPeriod;
  return withTenant(s, async (tx) => {
    const [r] = await tx.execute<{ period: PeriodRead }>(sql`select ${periodSql(sql`${companyId}::uuid`, sql`${payPeriod}`)} as period`);
    return r?.period ? monthTakesTransactions(choicesOf(r.period)) : null;
  }, { readOnlySnapshot: true });
}

export type SubmitterEmployee = { employmentId: string; employeeCode: string | null; name: string; employedInPeriod: boolean };
/** An employee as the entry page lists them: beside who they are, the rows the caller already entered for them in the submission
 *  being filled, and whether it is the caller (nobody submits a row for themself). Nothing from pay. */
export type ListedEmployee = SubmitterEmployee & { rows: number; self: boolean };
/** A looked-up employment with the period facts the shared Employee ID resolver chooses by (never sent to a screen). */
type EmployeeCandidate = SubmitterEmployee & { facts: EmployeeCodePeriodFacts };
type Sql = ReturnType<typeof sql>;
/** One page of a configuration's employees for a company and month (app.payroll_txn_config_employees), as one jsonb array to
 *  run by itself or inside another read: those employed in the month, or with `term` those it finds. One more than a page is
 *  read, which says that there is a next one. Rows are counted in the caller's own submission only. */
const employeesPageSql = (p: { configId: Sql; companyId: Sql; payPeriod: Sql; term: string | null; after: string | null; submissionId: Sql }) => sql`(select jsonb_agg(jsonb_build_object(
      'employmentId', e.employment_id, 'employeeCode', e.employee_code, 'name', e.display_name, 'employedInPeriod', e.employed_in_period,
      'self', coalesce(e.person_id = (select u.person_id from app_user u where u.id = app.current_user_id()), false),
      'rows', (select count(*)::int from payroll_txn_submission_line l where l.submission_id = ${p.submissionId} and l.employment_id = e.employment_id
        and l.submitter_user_id = app.current_user_id())) order by e.ordinality)
    from app.payroll_txn_config_employees(${p.configId}, ${p.companyId}, ${p.payPeriod}, ${p.term}::text, null::text[], null::uuid[], ${p.after}::uuid, ${SUBMISSION_EMPLOYEES_PAGE + 1}) with ordinality e)`;
/** The employees of one of the caller's configurations, for a company of it and a month: a page after the employment `after`, or
 *  a search by Employee ID or name. Up to SUBMISSION_EMPLOYEES_PAGE and one more, which says that there is a next page. */
export async function searchSubmitterEmployees(s: SessionContext, p: { configId: string; companyId: string; payPeriod: string; term?: string | null; after?: string | null;
  submissionId?: string | null }): Promise<ListedEmployee[]> {
  if (!isId(p.configId) || !isId(p.companyId) || typeof p.payPeriod !== 'string' || !PAY_PERIOD_RE.test(p.payPeriod) || !s.userId) return [];
  const { configId, companyId, payPeriod } = p, term = String(p.term ?? '').trim().slice(0, 100) || null;
  return withTenant(s, async (tx) => {
    const [r] = await tx.execute<{ employees: ListedEmployee[] | null }>(sql`select ${employeesPageSql({ configId: sql`${configId}::uuid`, companyId: sql`${companyId}::uuid`,
      payPeriod: sql`${payPeriod}`, term, after: isId(p.after) ? p.after : null, submissionId: sql`${isId(p.submissionId) ? p.submissionId : null}::uuid` })} as employees`);
    return r?.employees ?? [];
  }, { readOnlySnapshot: true });
}
/** The same question for the employees named by a row or a file, by Employee ID or employment: one statement whatever their
 *  number. An employee who is not in the configuration is not answered. */
async function lookupEmployeesTx(tx: Tx, p: { configId: string; companyId: string; payPeriod: string } & ({ codes: string[] } | { ids: string[] })): Promise<EmployeeCandidate[]> {
  const rows = await tx.execute<{ employment_id: string; employee_code: string | null; display_name: string; employed_in_period: boolean;
    person_id: string | null; period_end: string | null; period_order: string | null; period_start: string | null }>(sql`
    select employment_id, employee_code, display_name, employed_in_period, person_id, period_end, period_order, period_start
    from app.payroll_txn_config_employees(${p.configId}::uuid, ${p.companyId}::uuid, ${p.payPeriod}, null::text,
      ${'codes' in p ? sql`array(select jsonb_array_elements_text(${textArray(p.codes)}))` : sql`null::text[]`}, ${'ids' in p ? uuidArray(p.ids) : sql`null::uuid[]`}, null::uuid, null::int)`);
  return rows.map((r) => ({ employmentId: r.employment_id, employeeCode: r.employee_code, name: r.display_name, employedInPeriod: r.employed_in_period,
    facts: { id: r.employment_id, personId: r.person_id, end: r.period_end, order: r.period_order, start: r.period_start } }));
}

// ── Submissions: reading ────────────────────────────────────────────────────────────────────────────────────────────
export type SubmissionListRow = {
  id: string; reference: string; companyId: string; company: string; payPeriod: string; description: string | null; status: SubmissionStatus;
  /** For reviewers: HR has not chosen the payroll cycle yet, and its name (null for the regular payroll). Both null in the
   *  caller's own list. */
  cyclePending: boolean | null; cycle: string | null;
  /** In the caller's own list: its configuration, as it was called when it was last sent. */
  configuration: string | null;
  submittedBy: string; submittedByMe: boolean; submittedAt: string | null; createdAt: string; employees: number; rows: number;
  /** Sum of the keyed amounts; rows the Pay Item prices are not in it (`pricedRows`). */
  keyedTotal: string; pricedRows: number; transferred: number; failed: number; decisionReason: string | null;
  /** Sent after the company's cut-off day for the month (owner, 19 Dec 2026): accepted, shown as Late. */
  late: boolean; cutoffOn: string | null; duplicates: number;
  /** Partly transferred, and the rows left over were closed: nothing more to do. */
  restClosed: boolean;
};
export type SubmissionListFilter = { scope: 'mine' | 'review'; companyIds?: string[]; payPeriod?: string | null; q?: string | null; statuses?: SubmissionStatus[] | null;
  /** For reviewers: a payroll cycle by name (each company has its own row for it), or those without one yet, and part of the
   *  submitter's name. */
  cycleName?: string | null; cyclePending?: boolean; submittedBy?: string | null;
  /** Leave out a partly transferred submission whose remaining rows were closed (HR's list of what still waits). */
  openOnly?: boolean };
const likeTerm = (v: string) => `%${v.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

/** The name of the configuration of a submission of the caller's own (`x`: an alias of payroll_txn_submission). While it can be
 *  changed, the one it is under now (`own`: the caller's app.payroll_txn_submit_configs()); once sent, the one it was sent under
 *  (before 10690 there could be several). */
const configurationSql = (x: Sql, own: Sql) => sql`coalesce(case when ${x}.status in ('draft', 'returned') then (select min(mc.name) from ${own} mc
      where mc.company_id = ${x}.company_id and mc.config_id = ${x}.config_id) end,
    (select string_agg(u.config_name, ', ' order by lower(u.config_name), u.config_id) from payroll_txn_submission_config_use u where u.submission_id = ${x}.id
      and u.round = (select max(v.round) from payroll_txn_submission_config_use v where v.submission_id = ${x}.id)))`;

/** A keyset page of submissions: the caller's own (`mine`) or those of companies the caller reviews (`review`,
 *  narrowed to `companyIds`). Newest first; the count is capped. */
export async function listSubmissions(s: SessionContext, p: SubmissionListFilter & { page: Pick<KeysetPageQuery, 'limit' | 'after' | 'before' | 'last' | 'exactCount' | 'size'> }):
  Promise<{ rows: SubmissionListRow[] } & KeysetRead> {
  const me = userOf(s);
  const q = (p.q ?? '').trim().slice(0, 60);
  const statuses = (p.statuses ?? []).filter(isSubmissionStatus);
  const by = (p.submittedBy ?? '').trim().slice(0, 100), cycleName = (p.cycleName ?? '').trim().slice(0, 200);
  const population = sql`from payroll_txn_submission x where x.tenant_id = ${s.tenantId}::uuid
    ${p.scope === 'mine' ? sql`and x.submitted_by = ${me}::uuid` : sql`and x.company_id = any ((select app.payroll_txn_review_company_ids())::uuid[]) and x.status <> 'draft' and x.status <> 'withdrawn'`}
    ${p.companyIds ? sql`and x.company_id = any (${uuidArray(p.companyIds)})` : sql``}
    ${p.payPeriod && PAY_PERIOD_RE.test(p.payPeriod) ? sql`and x.pay_period = ${p.payPeriod}` : sql``}
    ${statuses.length ? sql`and x.status = any (${`{${statuses.join(',')}}`}::text[])` : sql``}
    ${p.openOnly ? sql`and x.rest_closed_at is null` : sql``}
    ${q ? sql`and x.reference ilike ${likeTerm(q)}` : sql``}
    ${by ? sql`and x.submitter_name ilike ${likeTerm(by)}` : sql``}
    ${p.scope === 'review' && p.cyclePending ? sql`and x.cycle_pending` : sql``}
    ${p.scope === 'review' && cycleName ? sql`and x.payroll_cycle_id in (select y.id from payroll_cycle y where y.tenant_id = ${s.tenantId}::uuid and lower(y.name) = lower(${cycleName}))` : sql``}`;
  return withTenant(s, async (tx) => {
    const read = async (cursor: Pick<KeysetPageQuery, 'after' | 'before' | 'last'>) => {
      const backwards = cursor.before !== undefined || cursor.last;
      const anchor = (id: string) => sql`(select ax.created_at, ax.id from payroll_txn_submission ax where ax.id = ${id}::uuid)`;
      const seek = cursor.after ? sql`and (x.created_at, x.id) < ${anchor(cursor.after)}` : cursor.before ? sql`and (x.created_at, x.id) > ${anchor(cursor.before)}` : sql``;
      const order = backwards ? sql`x.created_at asc, x.id asc` : sql`x.created_at desc, x.id desc`;
      return Array.from(await tx.execute<Record<string, unknown>>(sql`
        with page as (select x.* ${population} ${seek} order by ${order} limit ${keysetReadLimit(p.page)})
          ${p.scope === 'mine' ? sql`, my_configs as materialized (select * from app.payroll_txn_submit_configs())` : sql``}
        select ${p.scope === 'mine' ? configurationSql(sql`page`, sql`my_configs`) : sql`null::text`} as configuration, page.id, page.reference, page.company_id, c.legal_name as company, page.pay_period, page.description, page.status, page.submitted_by,
          page.submitted_at, page.created_at, page.decision_reason, page.submitter_name, page.late, page.cutoff_on::text as cutoff_on, page.rest_closed_at, page.cycle_pending, ${p.scope === 'mine' ? sql`null::text` : sql`y.name`} as cycle, agg.*
        from page join company c on c.id = page.company_id
        ${p.scope === 'mine' ? sql`` : sql`left join app.payroll_txn_submission_cycle_names((select array_agg(distinct p.payroll_cycle_id) from page p where p.payroll_cycle_id is not null)) y on y.id = page.payroll_cycle_id`}
        left join lateral (select count(distinct l.employment_id)::int as employees, count(*)::int as rows,
            coalesce(sum(l.amount), 0)::text as keyed_total, count(*) filter (where l.amount is null)::int as priced_rows,
            count(*) filter (where l.txn_id is not null)::int as transferred, count(*) filter (where l.transfer_error is not null and l.txn_id is null and l.closed_at is null)::int as failed,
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
        cyclePending: p.scope === 'mine' ? null : r.cycle_pending === true, cycle: (r.cycle as string | null) ?? null, configuration: (r.configuration as string | null) ?? null, rows: Number(r.rows ?? 0), keyedTotal: String(r.keyed_total ?? '0'), pricedRows: Number(r.priced_rows ?? 0), transferred: Number(r.transferred ?? 0),
        failed: Number(r.failed ?? 0), decisionReason: (r.decision_reason as string | null) ?? null,
        late: r.late === true, cutoffOn: (r.cutoff_on as string | null) ?? null, duplicates: Number(r.duplicates ?? 0), restClosed: r.rest_closed_at != null,
      })),
      total: cappedTotal(Number(counted?.n ?? 0), cap, p.page.exactCount), hasPrev: page.hasPrev, hasNext: page.hasNext, anchorFound,
    };
  }, { readOnlySnapshot: true });
}

/** What the HR list opens with, in one statement: the companies the caller administers payroll for, the names of their
 *  payroll cycles (for the filter; each company has its own row for one), and whether the caller has a page of their own. */
export type ReviewFilters = { companies: { id: string; name: string }[]; cycles: string[]; myPage: boolean };
export async function reviewFilters(s: SessionContext): Promise<ReviewFilters> {
  if (!s.userId) return { companies: [], cycles: [], myPage: false };
  return withTenant(s, async (tx) => {
    const [r] = await tx.execute<{ companies: { id: string; name: string }[] | null; cycles: string[] | null; my_page: boolean }>(sql`
      select (select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.legal_name) order by c.legal_name, c.id)
          from company c where c.id = any ((select app.payroll_txn_review_company_ids())::uuid[])) as companies,
        (select jsonb_agg(y.name order by lower(y.name)) from (select min(name) as name from payroll_cycle where tenant_id = ${s.tenantId}::uuid
          and company_id = any ((select app.payroll_txn_review_company_ids())::uuid[]) and archived_at is null group by lower(name) order by lower(min(name)) limit 200) y) as cycles,
        app.payroll_txn_my_page_available() as my_page`);
    return { companies: r?.companies ?? [], cycles: r?.cycles ?? [], myPage: r?.my_page === true };
  }, { readOnlySnapshot: true });
}

export type SubmissionLineRow = {
  id: string; lineNo: number; employmentId: string; employeeCode: string | null; employeeName: string; componentId: string; payItemCode: string;
  payItemName: string; txnDate: string; unit: TxnUnit | null; quantity: string | null; amount: string | null; remarks: string | null;
  source: 'manual' | 'import'; importRow: number | null; txnId: string | null; transferredAt: string | null; transferError: string | null;
  /** Owner, 19 Dec 2026 (Q5): the first other submission or Individual Transaction row with the same employee, Pay Item,
   *  month and amount. A flag for the reviewer, never a refusal. */
  duplicateOf: { submissionId: string; reference: string } | { txnId: string } | null;
  /** Closed by a payroll administrator after a partial transfer: never transferred, with the reason given. */
  closedReason: string | null;
  /** Its transaction was deleted from Individual Transaction since. It is still never transferred again. */
  txnRemoved: boolean;
  /** What the latest check of the submission as it stands found. For its reviewers; null for anyone else. */
  check: { problem: TransferProblem | null; amount: string | null; sameTxnId: string | null } | null;
};
/** Check before transfer, as HR reads it: the rows still to be transferred, valid and not, with why. */
export type SubmissionCheck = { /** Which check it is: a transfer names the one HR was looking at. */ id: string; finished: boolean; checkedBy: string | null; checkedAt: string | null; rows: number; employees: number; total: string;
  valid: { rows: number; employees: number; total: string }; invalid: { rows: number; total: string }; problems: { problem: TransferProblem; rows: number }[];
  /** Rows for which the month already holds an Individual Transaction of the same employee, Pay Item and amount. */
  same: number };
/** A configuration as it was when the submission was sent (payroll_txn_submission_config_use). Before 10690 there could be
 *  several per round, each with the Master Persons it had then: kept as history. */
export type SubmissionSentUnder = { round: number; name: string; masters: string[]; payItems: string[] };
export type SubmissionImportJob = { id: string; state: string; stepsTotal: number; stepsDone: number; counters: Record<string, number>; error: string | null;
  errors: ImportRowError[]; errorsTotal: number; running: boolean };
export type SubmissionDetail = {
  id: string; reference: string; companyId: string; company: string; currency: string; payPeriod: string; description: string | null; status: SubmissionStatus;
  version: number; round: number; submittedById: string; submittedBy: string; submittedAt: string | null; createdAt: string; decisionReason: string | null;
  decidedAt: string | null; confirmedAt: string | null; transferredAt: string | null; transferJobId: string | null;
  /** The caller's login sent it. */
  mine: boolean;
  /** …or another login of the same person did: it is reviewed by someone else all the same. */
  ownSubmission: boolean;
  /** The caller administers payroll for the company, so reviews its submissions. */
  reviewer: boolean;
  /** …and may act on this one: it is not their own and holds no pay of theirs. */
  canReview: boolean; ownPay: boolean;
  /** For its reviewers (null for its submitter, who is not told the cycle): HR has not chosen one yet, the one chosen, and its
   *  name. Not pending and without one it is the regular payroll. */
  cyclePending: boolean | null; cycleId: string | null; cycle: string | null;
  /** The state of the chosen cycle in that month, 'cycleEnded' when it is no longer in use. For its submitter, and while none is
   *  chosen, that of the month as a whole. Null when the caller may not ask. */
  periodState: PayrollPeriodState | 'cycleEnded' | null;
  /** Any payroll of the month still takes transactions. */
  monthOpen: boolean;
  /** For its reviewers: what they choose the payroll cycle from. The regular payroll stays a choice where it was the earlier one. */
  choices: SubmissionPeriodChoices | null;
  /** Whether the submitter is still a Master Employee of its configuration for the company, and the Pay Items in it that
   *  configuration does not permit (any more). */
  submitterHasAccess: boolean; blockedPayItems: string[];
  /** For its submitter: its configuration, null while one must be chosen first, and the ones to choose from; and while it can
   *  be changed, the Pay Items its rows may use. */
  config: SubmitConfig | null; configChoices: SubmitConfig[]; payItems: OfferedPayItem[];
  /** For its submitter: what its configuration is called (configurationSql); and while it can be changed, the first page of the
   *  employees rows are entered for. */
  configuration: string | null; entryEmployees: ListedEmployee[];
  /** For its submitter while it can be changed: the last day of the configuration for its month, and the employees in it who
   *  are not in the configuration, or not employed, in that month (at most BLOCKED_ROWS_NAMED). It is not sent with them. */
  submitBy: string | null; blockedEmployees: { employeeCode: string | null; name: string }[];
  lines: SubmissionLineRow[];
  /** Rows are read a page at a time (SUBMISSION_LINES_PAGE) from line number `lineFrom`. */
  lineCount: number; employees: number; keyedTotal: string; pricedRows: number; lineFrom: number; nextLineFrom: number | null; prevLineFrom: number | null; duplicates: number;
  late: boolean; cutoffOn: string | null; purged: boolean; importJob: SubmissionImportJob | null;
  attachments: { id: string; fileName: string; sizeBytes: number; uploadedAt: string; uploadedBy: string }[];
  history: { action: string; actor: string; at: string; reason: string | null; round: number; counts: Record<string, number> | null;
    /** Of a payroll cycle chosen by HR: its name then, null for the regular payroll. Such an entry is for reviewers only. */
    cycleName: string | null }[];
  versions: { round: number; rows: number; createdAt: string }[];
  /** Rows already in Individual Transaction, and rows neither there nor closed. */
  transferredRows: number; openRows: number; restClosedAt: string | null;
  /** For its reviewers (false, null and empty for anyone else). */
  transferRunning: boolean; checkRunning: boolean; check: SubmissionCheck | null; sentUnder: SubmissionSentUnder[];
};

/** One submission with one page of its rows, its attachments (names only) and its history. Row security decides who
 *  reads it. Rows are read by line number from `lineFrom` (keyset; at most SUBMISSION_LINES_PAGE). */
export async function getSubmission(s: SessionContext, id: string, opts: { lineFrom?: number } = {}): Promise<SubmissionDetail | null> {
  if (!isId(id)) return null;
  const lineFrom = Number.isInteger(opts.lineFrom) && (opts.lineFrom ?? 0) > 0 ? Number(opts.lineFrom) : 1;
  const me = userOf(s);
  // Not for the submitter, whatever else they administer and whichever login they use: a check says what a Pay Item prices.
  const reviewing = sql`(not app.payroll_txn_same_person(x.submitted_by) and x.company_id = any ((select app.payroll_txn_review_company_ids())::uuid[]))`;
  return withTenant(s, async (tx) => {
    // The header, the row count, possible duplicates, the previous page's first row and the background import's job
    // row (bulk_job row security: its creator) in one statement.
    const [h] = await tx.execute<Record<string, unknown>>(sql`select x.*, x.cutoff_on::text as cutoff_on_text, c.legal_name as company, c.currency,
        x.company_id = any ((select app.payroll_txn_review_company_ids())::uuid[]) as is_reviewer,
        app.payroll_txn_same_person(x.submitted_by) as own_submission, app.payroll_txn_submission_own_pay(x.id) as own_pay, ${periodSql(sql`x.company_id`, sql`x.pay_period`)} as period,
        case when x.submitted_by <> ${me}::uuid then (select y.name from app.payroll_txn_submission_cycle_names(array[x.payroll_cycle_id]) y) end as cycle_name,
        case when x.submitted_by = ${me}::uuid then x.company_id = any ((select app.payroll_txn_submit_company_ids())::uuid[]) else exists (select 1
          from payroll_txn_submitter_grant g join payroll_txn_submission_config f on f.id = g.config_id and f.active
          where g.app_user_id = x.submitted_by and g.company_id = x.company_id and g.active and (x.config_id is null or f.id = x.config_id)) end as submitter_has_access,
        case when x.submitted_by = ${me}::uuid then ${submitConfigsSql(sql`x.company_id`)} end as configs,
        (select array_agg(p.code order by p.code) from (select distinct l.component_id from payroll_txn_submission_line l where l.submission_id = x.id) used
          join pay_component p on p.id = used.component_id
          where case when x.submitted_by = ${me}::uuid then own.config_id is not null and used.component_id not in (select i.component_id from app.payroll_txn_config_items(own.config_id, x.company_id) i)
            else not exists (select 1 from payroll_txn_submitter_grant g join payroll_txn_submission_config f on f.id = g.config_id and f.active
              join payroll_txn_submission_config_pay_item i on i.config_id = f.id and i.component_id = used.component_id
              where g.app_user_id = x.submitted_by and g.company_id = x.company_id and g.active and (x.config_id is null or f.id = x.config_id)) end) as blocked_items,
        case when x.submitted_by = ${me}::uuid and x.status in ('draft', 'returned') and own.config_id is not null then (select jsonb_agg(jsonb_build_object('employeeCode', o.employee_code, 'name', o.employee_name))
          from (select l.employee_code, min(l.employee_name) as employee_name from payroll_txn_submission_line l where l.submission_id = x.id and l.employment_id not in (select e.employment_id
              from app.payroll_txn_config_employees(own.config_id, x.company_id, x.pay_period, null, null, array(select distinct n.employment_id from payroll_txn_submission_line n where n.submission_id = x.id), null, null) e
              where e.employed_in_period)
            group by l.employment_id, l.employee_code order by l.employee_code, l.employment_id limit ${BLOCKED_ROWS_NAMED}) o) end as blocked_employees,
        case when x.submitted_by = ${me}::uuid and x.status in ('draft', 'returned') and x.purged_at is null and own.config_id is not null
          then (select jsonb_agg(to_jsonb(i) order by i.code, i.id) from (${payItemsSql(s, sql`own.config_id`, sql`x.company_id`)}) i) end as own_items,
        case when x.submitted_by = ${me}::uuid and x.status in ('draft', 'returned') and x.purged_at is null and own.config_id is not null
          then ${employeesPageSql({ configId: sql`own.config_id`, companyId: sql`x.company_id`, payPeriod: sql`x.pay_period`, term: null, after: null, submissionId: sql`x.id` })} end as own_employees,
        case when x.submitted_by = ${me}::uuid then ${configurationSql(sql`x`, sql`app.payroll_txn_submit_configs()`)} end as configuration,
        t.employees as line_employees, t.keyed as line_keyed, t.priced as line_priced, t.n as line_total, t.dup as line_duplicates, t.done as lines_done, t.open as lines_open,
        case when ${reviewing} then (select to_jsonb(j) from app.payroll_txn_submission_jobs(x.id) j) end as jobs,
        case when ${reviewing} and x.rest_closed_at is null then ${checkSql} end as check_found,
        case when ${reviewing} then (select jsonb_agg(jsonb_build_object('round', u.round, 'name', u.config_name, 'masters', u.masters, 'items', u.pay_items)
            order by u.round desc, lower(u.config_name), u.config_id)
          from payroll_txn_submission_config_use u where u.submission_id = x.id) end as sent_under,
        (select min(p.line_no) from (select line_no from payroll_txn_submission_line where submission_id = x.id and line_no < ${lineFrom}
          order by line_no desc limit ${SUBMISSION_LINES_PAGE}) p)::int as prev_line_from,
        (select to_jsonb(j) from (select id, state, steps_total, steps_done, counters, error,
            -- the kept refused rows only, never the plan's rows (up to 20,000)
            jsonb_build_object('errors', plan -> 'errors', 'errorsTotal', plan -> 'errorsTotal') as plan from bulk_job
          where id = x.import_job_id and kind = ${PAYROLL_TXN_SUBMISSION_IMPORT_JOB}) j) as import_job
      from payroll_txn_submission x join company c on c.id = x.company_id
      cross join lateral (select count(*)::int as n, count(distinct l.employment_id)::int as employees, round(coalesce(sum(l.amount), 0), 2)::text as keyed,
          count(*) filter (where l.amount is null)::int as priced,
          count(*) filter (where l.duplicate_of_submission_id is not null or l.duplicate_of_txn_id is not null)::int as dup,
          count(*) filter (where l.txn_id is not null)::int as done, count(*) filter (where l.txn_id is null and l.closed_at is null)::int as open
        from payroll_txn_submission_line l where l.submission_id = x.id) t
      left join lateral (select case when x.config_id is null then case when count(*) = 1 then (array_agg(sc.config_id))[1] end
          else (array_agg(sc.config_id) filter (where sc.config_id = x.config_id))[1] end as config_id
        from app.payroll_txn_submit_configs() sc where sc.company_id = x.company_id and x.submitted_by = ${me}::uuid) own on true
      where x.id = ${id}::uuid and x.tenant_id = ${s.tenantId}::uuid`);
    if (!h) return null;
    const mine = h.submitted_by === me;
    // Reviewers see what was sent: another person's draft, or one discarded before it was ever sent, is not theirs to read.
    if (!mine && (h.is_reviewer !== true || h.status === 'draft' || Number(h.round) === 0)) return null;
    // The submitter is not told which payroll takes the rows, nor whether HR has chosen one.
    const cycleId = mine ? null : (h.payroll_cycle_id as string | null) ?? null, pending = h.cycle_pending === true, period = h.period as PeriodRead;
    const configs = ((mine ? h.configs : null) as SubmitConfigRow[] | null ?? []).map(submitConfigOf), config = ownConfig(configs, h.config_id as string | null);
    // With each row, what the latest check found, while that check is still about the submission as it stands: read once for the page.
    const lines = await tx.execute<Record<string, unknown>>(sql`with page as materialized (select l.*, p.code as pay_item_code, p.name as pay_item_name
        from payroll_txn_submission_line l join pay_component p on p.id = l.component_id
        where l.submission_id = ${id}::uuid and l.line_no >= ${lineFrom} order by l.line_no limit ${SUBMISSION_LINES_PAGE + 1})
      select page.*, (select jsonb_object_agg(c.line_id, jsonb_build_object('problem', c.problem, 'amount', c.amount::text, 'same', c.same_txn_id)) from payroll_txn_submission_check_line c
          where c.line_id = any (array(select o.id from page o where o.txn_id is null and o.closed_at is null)) and c.job_id = (select k.job_id
            from payroll_txn_submission_check k join payroll_txn_submission x on x.id = k.submission_id and x.version = k.submission_version where k.submission_id = ${id}::uuid)
        ) -> page.id::text as found,
        page.id = any ((select array(select app.payroll_txn_submission_removed(${id}::uuid, array(select g.id from page g where g.txn_id is not null))))::uuid[]) as removed
      from page order by page.line_no`);
    const tally = { n: h.line_total, dup: h.line_duplicates, prev: h.prev_line_from as number | null };
    const importJob = importJobOf(h.import_job as ImportJobRow | null);
    const attachments = await tx.execute<{ id: string; file_name: string; size_bytes: number; uploaded_at: Date | string; name: string | null }>(sql`
      select a.id, a.file_name, a.size_bytes, a.uploaded_at, x.submitter_name as name from payroll_txn_submission_attachment a
      join payroll_txn_submission x on x.id = a.submission_id
      where a.submission_id = ${id}::uuid order by a.uploaded_at, a.id limit 50`);
    const history = await tx.execute<{ action: string; name: string | null; created_at: Date | string; reason: string | null; round: number; counts: Record<string, number> | null;
      cycle_name: string | null }>(sql`
      select a.action, a.actor_name as name, a.created_at, a.reason, a.round, a.counts, a.cycle_name from payroll_txn_submission_action a
      where a.submission_id = ${id}::uuid ${mine ? sql`and a.action <> 'cycle_chosen'` : sql``} order by a.created_at desc, a.id desc limit 200`);
    const versions = await tx.execute<{ round: number; rows: number; created_at: Date | string }>(sql`
      select v.round, jsonb_array_length(v.lines) as rows, v.created_at from payroll_txn_submission_line_version v
      where v.submission_id = ${id}::uuid order by v.round desc limit 50`);
    return {
      id: String(h.id), reference: String(h.reference), companyId: String(h.company_id), company: String(h.company), currency: String(h.currency), payPeriod: String(h.pay_period),
      description: (h.description as string | null) ?? null, status: h.status as SubmissionStatus, version: Number(h.version), round: Number(h.round),
      submittedById: String(h.submitted_by), submittedBy: String(h.submitter_name ?? '—'), submittedAt: iso(h.submitted_at), createdAt: iso(h.created_at)!,
      decisionReason: (h.decision_reason as string | null) ?? null, decidedAt: iso(h.decided_at), confirmedAt: iso(h.confirmed_at),
      transferredAt: iso(h.transferred_at), transferJobId: (h.transfer_job_id as string | null) ?? null,
      mine, ownSubmission: h.own_submission !== false, reviewer: h.is_reviewer === true, ownPay: h.own_pay === true,
      canReview: h.is_reviewer === true && !mine && h.own_submission === false && h.own_pay !== true,
      cyclePending: mine ? null : pending, cycleId, cycle: (h.cycle_name as string | null) ?? null,
      periodState: !period ? null : mine || pending ? monthStateOf(period) : periodStateOf(period, cycleId) ?? 'cycleEnded', monthOpen: !!period && monthTakesTransactions(choicesOf(period)),
      choices: mine || !period ? null : { ...choicesOf(period), offersRegular: offersRegular(period) || (!pending && !cycleId) }, submitterHasAccess: h.submitter_has_access === true, blockedPayItems: (h.blocked_items as string[] | null) ?? [],
      configuration: (h.configuration as string | null) ?? config?.name ?? null, entryEmployees: (h.own_employees as ListedEmployee[] | null) ?? [],
      config, configChoices: configs, payItems: offered(permittedOf((h.own_items as PayItemRow[] | null) ?? [], String(h.company_id))), submitBy: submissionCutoffDate(String(h.pay_period), config?.cutoffDay ?? null),
      blockedEmployees: (h.blocked_employees as { employeeCode: string | null; name: string }[] | null) ?? [],
      lineCount: Number(tally?.n ?? 0), employees: Number(h.line_employees ?? 0), keyedTotal: String(h.line_keyed ?? '0'), pricedRows: Number(h.line_priced ?? 0), lineFrom, duplicates: Number(tally?.dup ?? 0),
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
        closedReason: (l.closed_reason as string | null) ?? null,
        txnRemoved: l.removed === true,
        check: h.own_submission === false ? foundOf(l.found as FoundRow) : null,
      })),
      attachments: attachments.map((a) => ({ id: a.id, fileName: a.file_name, sizeBytes: Number(a.size_bytes), uploadedAt: iso(a.uploaded_at)!, uploadedBy: a.name ?? '—' })),
      history: history.map((a) => ({ action: a.action, actor: a.name ?? '—', at: iso(a.created_at)!, reason: a.reason, round: Number(a.round), counts: a.counts, cycleName: a.cycle_name })),
      versions: versions.map((v) => ({ round: Number(v.round), rows: Number(v.rows), createdAt: iso(v.created_at)! })),
      transferredRows: Number(h.lines_done ?? 0), openRows: Number(h.lines_open ?? 0), restClosedAt: iso(h.rest_closed_at),
      transferRunning: (h.jobs as ReviewJobs)?.transfer_running === true, checkRunning: (h.jobs as ReviewJobs)?.check_running === true,
      check: checkOf(h.check_found as CheckRow | null), sentUnder: ((h.sent_under as SentUnderRow[] | null) ?? []).map((u) => ({ round: Number(u.round), name: u.name,
        masters: (u.masters ?? []).map((m) => m.name ?? '—'), payItems: (u.items ?? []).map((i) => i.code ?? '—') })),
    };
  }, { readOnlySnapshot: true });
}

type FoundRow = { problem: TransferProblem | null; amount: string | null; same: string | null } | null;
const foundOf = (f: FoundRow): SubmissionLineRow['check'] => (f ? { problem: f.problem ?? null, amount: f.amount ?? null, sameTxnId: f.same ?? null } : null);
type ReviewJobs = { transfer_running: boolean; check_running: boolean } | null;
type SentUnderRow = { round: number; name: string; masters: { name?: string }[] | null; items: { code?: string }[] | null };
type CheckRow = { id: string; finished: boolean; checked_by_name: string | null; finished_at: string | null; rows: number; employees: number; total: string; valid_rows: number; valid_employees: number;
  valid_total: string; invalid_rows: number; invalid_total: string; same_rows: number; problems: Record<string, number> | null };
/** The latest check of submission x, while the submission has not changed since (x is the outer row). Tallied from its rows, so
 *  a row transferred or closed meanwhile is no longer counted. The totals count what was typed where something was: only on a
 *  row refused for it does that differ from the calculated amount. */
const checkSql = sql`(select to_jsonb(f) from (select k.job_id as id, k.finished_at is not null as finished, k.checked_by_name, k.finished_at, r.* from payroll_txn_submission_check k
    cross join lateral (select count(*)::int as rows, count(distinct l.employment_id)::int as employees, coalesce(sum(coalesce(l.amount, c.amount)), 0)::numeric(16,2)::text as total,
        count(*) filter (where c.problem is null)::int as valid_rows, count(distinct l.employment_id) filter (where c.problem is null)::int as valid_employees,
        coalesce(sum(coalesce(l.amount, c.amount)) filter (where c.problem is null), 0)::numeric(16,2)::text as valid_total, count(*) filter (where c.problem is not null)::int as invalid_rows,
        coalesce(sum(coalesce(l.amount, c.amount)) filter (where c.problem is not null), 0)::numeric(16,2)::text as invalid_total, count(c.same_txn_id)::int as same_rows,
        (select jsonb_object_agg(why.problem, why.n) from (select c2.problem, count(*)::int as n from payroll_txn_submission_check_line c2
          join payroll_txn_submission_line l2 on l2.id = c2.line_id and l2.txn_id is null and l2.closed_at is null
          where c2.submission_id = k.submission_id and c2.job_id = k.job_id and c2.problem is not null group by c2.problem) why) as problems
      from payroll_txn_submission_check_line c join payroll_txn_submission_line l on l.id = c.line_id and l.txn_id is null and l.closed_at is null
      where c.submission_id = k.submission_id and c.job_id = k.job_id) r
    where k.submission_id = x.id and k.submission_version = x.version) f)`;
function checkOf(c: CheckRow | null): SubmissionCheck | null {
  if (!c) return null;
  return { id: c.id, finished: c.finished === true, checkedBy: c.checked_by_name, checkedAt: iso(c.finished_at), rows: Number(c.rows), employees: Number(c.employees), total: String(c.total),
    valid: { rows: Number(c.valid_rows), employees: Number(c.valid_employees), total: String(c.valid_total) }, invalid: { rows: Number(c.invalid_rows), total: String(c.invalid_total) },
    problems: Object.entries(c.problems ?? {}).map(([problem, rows]) => ({ problem: problem as TransferProblem, rows: Number(rows) })).sort((a, b) => b.rows - a.rows || a.problem.localeCompare(b.problem)),
    same: Number(c.same_rows) };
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

// ── Entering transactions: reading (plan aa66fa72, stage 2) ─────────────────────────────────────────────────────────
/** A saved row as the entry page shows it beside the chosen employee. */
export type EntryLine = Pick<SubmissionLineRow, 'id' | 'lineNo' | 'componentId' | 'payItemCode' | 'payItemName' | 'txnDate' | 'unit' | 'quantity' | 'amount' | 'remarks'>;
/** What the entry page shows of the submission being filled: its totals (rows the Pay Item prices are not in the total), and of
 *  one employee the rows, SUBMISSION_ENTRY_ROWS at most, with how many there are. */
export type EntryState = { id: string; reference: string; version: number; rows: number; employees: number; total: string; pricedRows: number;
  employmentId: string | null; lineCount: number; lines: EntryLine[] };
type EntryTotals = Omit<EntryState, 'id' | 'reference' | 'version' | 'employmentId' | 'lines'> & { lines: EntryLine[] | null };
/** The totals and the employee's rows as one jsonb value: to run in a read, or in the statement that ends a change. */
const entryTotalsSql = (id: Sql, employmentId: string | null) => sql`(select jsonb_build_object('rows', count(*)::int, 'employees', count(distinct l.employment_id)::int,
      'total', round(coalesce(sum(l.amount), 0), 2)::text, 'pricedRows', count(*) filter (where l.amount is null)::int,
      'lineCount', count(*) filter (where l.employment_id = ${employmentId}::uuid)::int,
      'lines', (select jsonb_agg(jsonb_build_object('id', o.id, 'lineNo', o.line_no, 'componentId', o.component_id, 'payItemCode', o.code, 'payItemName', o.name, 'txnDate', o.txn_date::text,
          'unit', o.unit, 'quantity', o.quantity::text, 'amount', o.amount::text, 'remarks', o.remarks) order by o.line_no)
        from (select n.*, i.code, i.name from payroll_txn_submission_line n join pay_component i on i.id = n.component_id
          where n.submission_id = ${id} and n.employment_id = ${employmentId}::uuid order by n.line_no limit ${SUBMISSION_ENTRY_ROWS}) o))
    from payroll_txn_submission_line l where l.submission_id = ${id})`;
const entryStateOf = (x: { id: string; reference: string; version: number }, totals: EntryTotals, employmentId: string | null): EntryState =>
  ({ ...totals, id: x.id, reference: x.reference, version: Number(x.version), employmentId, lines: totals.lines ?? [] });

/** The caller's own submissions that they can still change, for one configuration, company and month, as columns to
 *  select from. The newest draft of them is the one a saved row goes into (D3), also one started when its submitter still chose a
 *  payroll cycle (it keeps that one until HR chooses another). One started before submissions named their
 *  configuration belongs to the only one that gives the company. */
const ownOpenSql = (s: SessionContext, p: { configId: string; companyId: string; payPeriod: string }) => sql`select x.id, x.reference, x.version, x.status, x.import_job_id, x.created_at
    from payroll_txn_submission x where x.tenant_id = ${s.tenantId}::uuid and x.submitted_by = ${userOf(s)}::uuid and x.company_id = ${p.companyId}::uuid and x.pay_period = ${p.payPeriod}
      and x.status in ('draft', 'returned') and x.purged_at is null
      and (x.config_id = ${p.configId}::uuid or (x.config_id is null and (select count(*) from app.payroll_txn_submit_configs() sc where sc.company_id = ${p.companyId}::uuid) = 1))`;

/** What Enter Transactions opens with for one configuration, company and month: the Pay Items, the open draft that is
 *  continued, one that HR returned, and the first employees. */
export type SubmissionEntry = { payItems: OfferedPayItem[];
  /** Any payroll of the month still takes transactions. */
  monthOpen: boolean;
  draft: (EntryState & { attachments: { id: string; fileName: string }[]; importing: boolean }) | null;
  returned: { id: string; reference: string } | null; employees: ListedEmployee[] };
/** Null when the configuration is not the caller's or does not hold the company. One transaction, two statements. */
export async function submissionEntry(s: SessionContext, p: { configId: unknown; companyId: unknown; payPeriod: unknown }): Promise<SubmissionEntry | null> {
  if (!s.userId || !isId(p.configId) || !isId(p.companyId) || typeof p.payPeriod !== 'string' || !PAY_PERIOD_RE.test(p.payPeriod)) return null;
  const configId = p.configId, companyId = p.companyId, payPeriod = p.payPeriod;
  return withTenant(s, async (tx) => {
    const [h] = await tx.execute<{ granted: boolean; period: PeriodRead; items: PayItemRow[] | null }>(sql`select exists (select 1 from app.payroll_txn_submit_configs() sc
        where sc.config_id = ${configId}::uuid and sc.company_id = ${companyId}::uuid) as granted, ${periodSql(sql`${companyId}::uuid`, sql`${payPeriod}`)} as period,
      (select jsonb_agg(to_jsonb(i) order by i.code, i.id) from (${payItemsSql(s, sql`${configId}::uuid`, sql`${companyId}::uuid`)}) i) as items`);
    if (h?.granted !== true || !h.period) return null;
    const [r] = await tx.execute<{ draft: { id: string; reference: string; version: number; totals: EntryTotals; attachments: { id: string; fileName: string }[] | null; importing: boolean } | null;
      returned: { id: string; reference: string } | null; employees: ListedEmployee[] | null }>(sql`
      with own as materialized (${ownOpenSql(s, { configId, companyId, payPeriod })}),
        draft as materialized (select * from own where status = 'draft' order by created_at desc, id desc limit 1)
      select (select jsonb_build_object('id', d.id, 'reference', d.reference, 'version', d.version, 'totals', ${entryTotalsSql(sql`d.id`, null)},
            'attachments', (select jsonb_agg(jsonb_build_object('id', a.id, 'fileName', a.file_name) order by a.uploaded_at, a.id) from payroll_txn_submission_attachment a where a.submission_id = d.id),
            'importing', coalesce((select j.state = any (${`{${ACTIVE_JOB_STATES.join(',')}}`}::text[]) from bulk_job j where j.id = d.import_job_id), false)) from draft d) as draft,
        (select jsonb_build_object('id', o.id, 'reference', o.reference) from own o where o.status = 'returned' order by o.created_at desc, o.id desc limit 1) as returned,
        ${employeesPageSql({ configId: sql`${configId}::uuid`, companyId: sql`${companyId}::uuid`, payPeriod: sql`${payPeriod}`, term: null, after: null, submissionId: sql`(select d.id from draft d)` })} as employees`);
    const d = r?.draft ?? null;
    return { monthOpen: monthTakesTransactions(choicesOf(h.period)), payItems: offered(permittedOf(h.items ?? [], companyId)), returned: r?.returned ?? null, employees: r?.employees ?? [],
      draft: d && { ...entryStateOf(d, d.totals, null), attachments: d.attachments ?? [], importing: d.importing === true } };
  }, { readOnlySnapshot: true });
}

/** The rows of one employee in a submission of the caller's own, with its totals and version as they are now. */
export async function submissionEntryRows(s: SessionContext, p: { id: unknown; employmentId: unknown }): Promise<EntryState | null> {
  if (!s.userId || !isId(p.id) || !isId(p.employmentId)) return null;
  const id = p.id, employmentId = p.employmentId;
  return withTenant(s, async (tx) => {
    const [r] = await tx.execute<{ id: string; reference: string; version: number; totals: EntryTotals }>(sql`select x.id, x.reference, x.version, ${entryTotalsSql(sql`x.id`, employmentId)} as totals
      from payroll_txn_submission x where x.id = ${id}::uuid and x.tenant_id = ${s.tenantId}::uuid and x.submitted_by = ${userOf(s)}::uuid`);
    return r ? entryStateOf(r, r.totals, employmentId) : null;
  }, { readOnlySnapshot: true });
}

/** The submission an Individual Transaction row's source reference (a line id) belongs to, if the caller may read it. */
export async function submissionOfLine(s: SessionContext, lineId: string): Promise<string | null> {
  if (!isId(lineId)) return null;
  return withTenant(s, async (tx) => {
    const [r] = await tx.execute<{ id: string }>(sql`select submission_id as id from payroll_txn_submission_line where id = ${lineId}::uuid and tenant_id = ${s.tenantId}::uuid`);
    return r?.id ?? null;
  }, { readOnlySnapshot: true });
}

/** The submissions Individual Transaction rows came from, by the row's id, for the rows the caller may read a submission of
 *  (row security: the company's payroll administrators, and the submitter). One statement for the rows on screen. */
export async function submissionsOfTxns(s: SessionContext, txnIds: readonly string[]): Promise<Record<string, { id: string; reference: string }>> {
  const ids = [...new Set(txnIds.filter(isId))];
  if (!ids.length || !s.userId) return {};
  return withTenant(s, async (tx) => {
    const rows = await tx.execute<{ txn_id: string; id: string; reference: string }>(sql`select l.txn_id, x.id, x.reference from payroll_txn_submission_line l
      join payroll_txn_submission x on x.id = l.submission_id where l.tenant_id = ${s.tenantId}::uuid and l.txn_id = any (${uuidArray(ids)})`);
    return Object.fromEntries(rows.map((r) => [r.txn_id, { id: r.id, reference: r.reference }]));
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
type Locked = { id: string; tenant_id: string; company_id: string; pay_period: string; cycle_pending: boolean; payroll_cycle_id: string | null; reference: string; status: SubmissionStatus; version: number;
  round: number; submitted_by: string; transfer_job_id: string | null; rest_closed_at: Date | string | null; company?: string | null; import_job_id?: string | null;
  /** Read with the lock (one statement): the submitter's person (Q8), the state of the submission's background import, with
   *  `tally` its row count and highest row number, and with `period` the company's cycles and runs of the month. */
  period?: PeriodRead; config_id?: string | null;
  /** The caller's own configurations for the company, and the submission's among them: null while one must be chosen. */
  configs?: SubmitConfigRow[] | null; config?: SubmitConfig | null;
  submitter_person?: string | null; import_state?: string | null; line_count?: number; max_line_no?: number };
/** The configuration a submission is entered and sent under: its own while it still gives its submitter the company. One started
 *  before submissions named theirs has the only one there is; with several, its submitter chooses. */
const ownConfig = (configs: readonly SubmitConfig[], id: string | null | undefined): SubmitConfig | null =>
  (id ? configs.find((c) => c.id === id) : configs.length === 1 ? configs[0] : undefined) ?? null;
const configOf = (row: Pick<Locked, 'config'>): SubmitConfig => {
  if (!row.config) throw new SubmissionError('configRequired');
  return row.config;
};
/** Lock the submission, prove the caller's role on it and the expected version. */
/** The facts every submitter command needs beside the submission row, as scalar subqueries of the same statement. */
const submissionFactsSql = (tally: boolean, period: boolean) => sql`(select c.legal_name from company c where c.id = x.company_id) as company,
      (select u.person_id from app_user u where u.id = x.submitted_by) as submitter_person,
      x.config_id, ${submitConfigsSql(sql`x.company_id`)} as configs,
      (select j.state from bulk_job j where j.id = x.import_job_id) as import_state,
      ${period ? sql`${periodSql(sql`x.company_id`, sql`x.pay_period`)} as period,` : sql``}
      ${tally ? sql`(select count(*)::int from payroll_txn_submission_line l where l.submission_id = x.id) as line_count,
      (select coalesce(max(l.line_no), 0)::int from payroll_txn_submission_line l where l.submission_id = x.id) as max_line_no,` : sql``}`;
async function lockTx(tx: Tx, s: SessionContext, id: unknown, expectedVersion: unknown, role: 'submitter' | 'reviewer', opts: { tally?: boolean; period?: boolean } = {}): Promise<Locked> {
  if (!isId(id)) throw new SubmissionError('notFound');
  const me = userOf(s);
  const [row] = await tx.execute<Locked & { is_reviewer: boolean; granted: boolean; own_submission: boolean; own_pay: boolean }>(sql`select x.id, x.tenant_id, x.company_id, x.pay_period, x.cycle_pending, x.payroll_cycle_id, x.reference,
      x.status, x.version, x.round, x.submitted_by, x.transfer_job_id, x.import_job_id, x.rest_closed_at,
      ${submissionFactsSql(opts.tally === true, opts.period === true)}
      x.company_id = any ((select app.payroll_txn_review_company_ids())::uuid[]) as is_reviewer,
      x.company_id = any ((select app.payroll_txn_submit_company_ids())::uuid[]) as granted,
      ${role === 'reviewer' ? sql`app.payroll_txn_same_person(x.submitted_by) as own_submission, app.payroll_txn_submission_own_pay(x.id)` : sql`false as own_submission, false`} as own_pay
    from payroll_txn_submission x where x.id = ${id}::uuid and x.tenant_id = ${s.tenantId}::uuid for update`);
  if (!row) throw new SubmissionError('notFound');
  if (role === 'submitter' && (row.submitted_by !== me || !row.granted)) throw new SubmissionError('forbidden');
  if (role === 'reviewer') {
    if (!row.is_reviewer) throw new SubmissionError('forbidden');
    // Owner, 22 Dec 2026: nobody takes a review action on their own submission, or on one that contains their own pay. Both
    // by person: someone with a second login is still the one who sent it.
    if (row.submitted_by === me || row.own_submission !== false) throw new SubmissionError('ownSubmission');
    if (row.own_pay) throw new SubmissionError('ownPay');
  }
  if (expectedVersion !== undefined && Number(expectedVersion) !== Number(row.version)) throw new SubmissionError('stale');
  return { ...row, version: Number(row.version), round: Number(row.round), line_count: Number(row.line_count ?? 0), max_line_no: Number(row.max_line_no ?? 0),
    config: role === 'submitter' ? ownConfig((row.configs ?? []).map(submitConfigOf), row.config_id) : null };
}
/** Whether a transfer or a check of the submission is running, whoever started it. Asked in a statement AFTER lockTx's: the
 *  locking statement itself still sees the jobs as they were before it waited for the lock. */
const jobsSql = (id: string) => sql`(select to_jsonb(j) from app.payroll_txn_submission_jobs(${id}::uuid) j)`;
async function bumpTx(tx: Tx, row: Pick<Locked, 'id' | 'version'>, set: ReturnType<typeof sql>): Promise<number> {
  return Number((await bumpReturningTx<{ version: number }>(tx, row, set, sql`version`)).version);
}
/** The same after a change of rows, answering with what the entry page shows then: the totals and that employee's rows. */
async function bumpEntryTx(tx: Tx, row: Pick<Locked, 'id' | 'version' | 'reference'>, set: ReturnType<typeof sql>, employmentId: string | null): Promise<EntryState> {
  const r = await bumpReturningTx<{ version: number; totals: EntryTotals }>(tx, row, set, sql`version, ${entryTotalsSql(sql`${row.id}::uuid`, employmentId)} as totals`);
  return entryStateOf({ id: row.id, reference: row.reference, version: r.version }, r.totals, employmentId);
}
async function bumpReturningTx<T extends Record<string, unknown>>(tx: Tx, row: Pick<Locked, 'id' | 'version'>, set: Sql, returning: Sql): Promise<T> {
  try {
    const [r] = await tx.execute<T>(sql`update payroll_txn_submission set ${set}, version = version + 1, updated_at = now()
      where id = ${row.id}::uuid and version = ${row.version} returning ${returning}`);
    if (!r) throw new SubmissionError('stale');
    return r as T;
  } catch (e) {
    const state = pgSqlState(e);
    if (state === '40001') throw new SubmissionError('stale');
    if (state === '42501' || state === '23514') throw new SubmissionError('forbidden');
    throw e;
  }
}
async function logTx(tx: Tx, s: SessionContext, row: Pick<Locked, 'id' | 'tenant_id' | 'company_id' | 'submitted_by' | 'pay_period' | 'reference' | 'company'>,
  action: string, p: { round: number; reason?: string | null; counts?: Record<string, number> | null; cycleName?: string | null; duplicates?: boolean; event?: Record<string, unknown> }): Promise<number> {
  // The time is that of the moment, under the submission's lock, not of the transaction's start: the first saved row records
  // two actions, and a save may have waited for another one. The history then reads in the order things happened.
  // With `duplicates`, the same statement first marks the submission's possible duplicates (duplicatesSql).
  const [logged] = await tx.execute<{ marked: number | null }>(sql`${p.duplicates ? sql`with ${duplicatesSql(row.id)} ` : sql``}insert into payroll_txn_submission_action
      (tenant_id, submission_id, company_id, submitter_user_id, action, actor_user_id, actor_name, round, reason, counts, cycle_name, created_at)
    values (${row.tenant_id}::uuid, ${row.id}::uuid, ${row.company_id}::uuid, ${row.submitted_by}::uuid, ${action}, ${userOf(s)}::uuid, ${myNameSql(userOf(s))}, ${p.round},
      ${p.reason ?? null}, ${p.counts ? JSON.stringify(p.counts) : null}::jsonb, ${p.cycleName ?? null}, clock_timestamp())
    returning ${p.duplicates ? sql`(select count(*)::int from dup_found)` : sql`null::int`} as marked`);
  // References and counts only: no amount, no employee, no reason text. The company's name (owner, 19 Dec 2026) is
  // carried for the notice, which is drawn from the event alone.
  await appendEvent(tx, { tenantId: s.tenantId, aggregateType: 'payroll-txn-submission', aggregateId: row.id, eventType: `payroll.txn-submission.${action.replace(/_/g, '-')}`,
    actor: actorOf(s), payload: { companyId: row.company_id, ...(row.company ? { company: row.company } : {}), payPeriod: row.pay_period, reference: row.reference,
      round: p.round, ...(p.counts ? { counts: p.counts } : {}), ...p.event } });
  return Number(logged?.marked ?? 0);
}

type OutcomeRow = Pick<Locked, 'id' | 'tenant_id' | 'company_id' | 'submitted_by' | 'pay_period' | 'reference' | 'company' | 'status' | 'version' | 'round'>;
/** What a transfer came to: the submission's status, its history and one event. The caller holds the submission's lock and
 *  has made sure it is not on record yet. */
export async function writeTransferOutcomeTx(tx: Tx, s: SessionContext, x: OutcomeRow, counts: { rows: number; transferred: number; failed: number }, jobId: string):
  Promise<{ status: SubmissionStatus; version: number }> {
  const status: SubmissionStatus = counts.transferred === counts.rows ? 'transferred' : counts.transferred > 0 ? 'partly_transferred' : 'transfer_failed';
  // Whoever started the transfer sent the rows, also when someone else records its outcome (recordMissedOutcomeTx).
  const version = await bumpTx(tx, x, sql`status = ${status}, transferred_by = ${counts.transferred > 0 ? sql`coalesce((select a.actor_user_id from payroll_txn_submission_action a
        where a.submission_id = ${x.id}::uuid and a.action = 'transfer_started' order by a.created_at desc, a.id desc limit 1), ${userOf(s)}::uuid)` : sql`transferred_by`},
      transferred_at = ${status === 'transferred' ? sql`now()` : sql`transferred_at`}`);
  // Plan point 7: the submitter is told only when this transfer changed the status (a retry that moves nothing new is silent).
  await logTx(tx, s, x, status, { round: Number(x.round), counts, event: { jobId, notify: counts.transferred > 0 && status !== x.status } });
  return { status, version };
}
/** Every row is in Individual Transaction, but the transfer stopped before that was recorded: the person who started it lost
 *  their access, or its job ran out of retries. Whatever a payroll administrator who may review it presses next (check,
 *  transfer, return, close the rest) records it, once, instead of what they pressed. `n` is what that step read of the rows
 *  under the submission's lock. Null when there is nothing of the kind. */
async function recordMissedOutcomeTx(tx: Tx, s: SessionContext, row: Locked, n: { open: number; done: number; jobs: ReviewJobs } | undefined):
  Promise<{ status: SubmissionStatus; version: number; jobId: string } | null> {
  const done = Number(n?.done ?? 0);
  if (!row.transfer_job_id || row.rest_closed_at || !done || Number(n?.open ?? 0) || n?.jobs?.transfer_running !== false) return null;
  return { ...await writeTransferOutcomeTx(tx, s, row, { rows: done, transferred: done, failed: 0 }, row.transfer_job_id), jobId: row.transfer_job_id };
}

/** The caller's own name, for the snapshots reviewers who are not HR can read. */
const myNameSql = (me: string) => sql`(select left(pe.full_name, 300) from app_user u join person pe on pe.id = u.person_id where u.id = ${me}::uuid)`;

const cleanText = (v: unknown, max: number): string | null => {
  if (v == null) return null;
  const t = String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
  if (t.length > max) throw new SubmissionError('invalid');
  return t || null;
};

/** Start an empty draft under one of the caller's configurations, for a company of it and a payroll month, while a payroll of
 *  that month still takes transactions. HR chooses which one. Without a configuration it is the only one that gives the company; with
 *  several, one is chosen. The entry page starts none this way: there the first saved row does (addSubmissionLine). */
export async function createSubmission(s: SessionContext, p: { configId?: unknown; companyId: unknown; payPeriod: unknown; description?: unknown; today: string }): Promise<{ id: string; reference: string }> {
  userOf(s);
  refuseCycle(p);
  if (!isId(p.companyId) || typeof p.payPeriod !== 'string' || !PAY_PERIOD_RE.test(p.payPeriod)) throw new SubmissionError('invalid');
  const configId = p.configId == null || p.configId === '' ? null : p.configId;
  if (configId !== null && !isId(configId)) throw new SubmissionError('invalid');
  const description = cleanText(p.description, SUBMISSION_DESCRIPTION_MAX);
  const companyId = p.companyId, payPeriod = p.payPeriod, year = Number(p.today.slice(0, 4));
  return withTenant(s, async (tx) => {
    const [g] = await tx.execute<{ configs: SubmitConfigRow[] | null; period: PeriodRead }>(sql`select ${submitConfigsSql(sql`${companyId}::uuid`)} as configs,
      ${periodSql(sql`${companyId}::uuid`, sql`${payPeriod}`)} as period`);
    const configs = (g?.configs ?? []).map(submitConfigOf), config = ownConfig(configs, configId?.toLowerCase());
    // A configuration of someone else, or one that does not hold the company, reads the same as none.
    if (!configs.length || (configId && !config)) throw new SubmissionError('forbidden');
    if (!config) throw new SubmissionError('configRequired');
    assertMonthOpen(g.period);
    const row = await startDraftTx(tx, s, { companyId, configId: config.id, payPeriod, description, year });
    return { id: row.id, reference: row.reference };
  });
}
/** The new draft itself, its payroll cycle not chosen yet. The caller has checked that the configuration is the submitter's and
 *  that the month is open. */
async function startDraftTx(tx: Tx, s: SessionContext, p: { companyId: string; configId: string; payPeriod: string; description: string | null; year: number }): Promise<Locked> {
  const me = userOf(s);
  const [n] = await tx.execute<{ seq: number | null }>(sql`select app.payroll_txn_submission_next_seq(${p.year}) as seq`);
  if (!n?.seq) throw new SubmissionError('forbidden');
  const [row] = await tx.execute<Locked>(sql`insert into payroll_txn_submission (tenant_id, company_id, config_id, pay_period, cycle_pending, ref_year, ref_seq, reference, description, submitted_by, submitter_name)
    values (${s.tenantId}::uuid, ${p.companyId}::uuid, ${p.configId}::uuid, ${p.payPeriod}, true, ${p.year}, ${n.seq}, ${submissionReference(p.year, Number(n.seq))}, ${p.description},
      ${me}::uuid, ${myNameSql(me)})
    returning id, tenant_id, company_id, pay_period, cycle_pending, payroll_cycle_id, reference, status, version, round, submitted_by, transfer_job_id,
      (select c.legal_name from company c where c.id = ${p.companyId}::uuid) as company`);
  await logTx(tx, s, row, 'created', { round: 0 });
  return { ...row, version: Number(row.version), round: Number(row.round) };
}

/** What a Master Employee chose at the top of the entry page: one of their configurations, a company of it and a payroll month. */
export type EntryHeader = { configId: string; companyId: string; payPeriod: string };
/** Where a row or a file is saved: a submission of the caller's own as they last saw it, or whatever draft is open for what they
 *  chose. `today` is the HR date. */
export type EntryTarget = { id: unknown; expectedVersion: unknown } | { header: EntryHeader; today: string };
/** What decides whether a row may be saved there. */
type EntryPlace = Pick<Locked, 'company_id' | 'pay_period' | 'config' | 'submitter_person'> & { id?: string };
/** Find it, locked. For a header that is the caller's open draft for the same configuration, company and month; without
 *  one, `open` starts it, which is only done once there is a row to save in it. Two first rows saved at the same moment end up in
 *  one draft: the second waits for the first (an advisory lock per person and choice) and then finds the draft it made. A draft
 *  that was sent meanwhile is not reopened: the row starts a new submission. */
async function entryPlaceTx(tx: Tx, s: SessionContext, p: EntryTarget): Promise<{ saved: Locked | null; at: EntryPlace; open: () => Promise<Locked> }> {
  if (!('header' in p)) {
    const row = await lockTx(tx, s, p.id, p.expectedVersion, 'submitter', { tally: true });
    if (!isEditableBySubmitter(row.status)) throw new SubmissionError('notEditable');
    return { saved: row, at: row, open: async () => row };
  }
  const me = userOf(s), h: Partial<EntryHeader> = p.header ?? {};
  refuseCycle(h);
  if (!isId(h.configId) || !isId(h.companyId) || typeof h.payPeriod !== 'string' || !PAY_PERIOD_RE.test(h.payPeriod)) throw new SubmissionError('invalid');
  const configId = h.configId.toLowerCase(), companyId = h.companyId, payPeriod = h.payPeriod;
  const [g] = await tx.execute<{ configs: SubmitConfigRow[] | null; period: PeriodRead; person: string | null }>(sql`select ${submitConfigsSql(sql`${companyId}::uuid`)} as configs,
    ${periodSql(sql`${companyId}::uuid`, sql`${payPeriod}`)} as period, (select u.person_id from app_user u where u.id = ${me}::uuid) as person,
    pg_advisory_xact_lock(hashtextextended(${`payroll-txn-submission-draft:${s.tenantId}:${me}:${configId}:${companyId.toLowerCase()}:${payPeriod}`}, 0)) as waited`);
  // A configuration of someone else, or one that does not hold the company, reads the same as none.
  const config = (g?.configs ?? []).map(submitConfigOf).find((c) => c.id === configId);
  if (!config) throw new SubmissionError('forbidden');
  // A statement of its own after the lock: only now is a draft visible that another save made while this one waited.
  const [open] = await tx.execute<{ id: string }>(sql`select o.id from (${ownOpenSql(s, { configId, companyId, payPeriod })}) o where o.status = 'draft' order by o.created_at desc, o.id desc limit 1`);
  const row = open ? await lockTx(tx, s, open.id, undefined, 'submitter', { tally: true }) : null;
  if (row?.status === 'draft') return { saved: row, at: row, open: async () => row };
  assertMonthOpen(g.period);
  return { saved: null, at: { company_id: companyId, pay_period: payPeriod, config, submitter_person: g.person },
    open: () => startDraftTx(tx, s, { companyId, configId, payPeriod, description: null, year: Number(p.today.slice(0, 4)) }) };
}

/** Change the configuration, payroll month and description of a draft or returned submission. Its rows stay as they are;
 *  they are checked against the new configuration and month when it is sent, and possible duplicates are marked again now.
 *  Without a configuration it keeps the one it has. */
export async function saveSubmissionHeader(s: SessionContext, p: { id: unknown; expectedVersion: unknown; configId?: unknown; payPeriod: unknown; description?: unknown }):
  Promise<{ version: number; duplicates: number }> {
  refuseCycle(p);
  if (typeof p.payPeriod !== 'string' || !PAY_PERIOD_RE.test(p.payPeriod)) throw new SubmissionError('invalid');
  const payPeriod = p.payPeriod, description = cleanText(p.description, SUBMISSION_DESCRIPTION_MAX);
  return withTenant(s, async (tx) => {
    const row = await lockTx(tx, s, p.id, p.expectedVersion, 'submitter');
    if (!isEditableBySubmitter(row.status)) throw new SubmissionError('notEditable');
    if (importRunning(row)) throw new SubmissionError('importRunning');
    const [r] = await tx.execute<{ period: PeriodRead }>(sql`select ${periodSql(sql`${row.company_id}::uuid`, sql`${payPeriod}`)} as period`);
    assertMonthOpen(r?.period);
    const asked = p.configId == null || p.configId === '' ? null : String(p.configId).toLowerCase();
    const config = asked ? (row.configs ?? []).map(submitConfigOf).find((c) => c.id === asked) : configOf(row);
    if (!config) throw new SubmissionError('forbidden');
    const version = await bumpTx(tx, row, sql`config_id = ${config.id}::uuid, pay_period = ${payPeriod}, description = ${description}`);
    const duplicates = await logTx(tx, s, { ...row, pay_period: payPeriod }, 'saved', { round: row.round, duplicates: true });
    return { version, duplicates };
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
/** Validate drafted rows against the submission's one configuration (its Pay Items, its employees in the month), the submitter
 *  themself (owner, 19 Dec 2026, Q8: nobody submits a row for their own person, whichever employment it names) and each
 *  other. With `against`, also against that submission's saved rows of the same employees. Set-based: one Pay Item read, one
 *  employee lookup by Employee ID and one by employment, and at most one read of the saved rows. */
async function validateLinesTx(tx: Tx, s: SessionContext, row: EntryPlace, drafts: readonly DraftLine[], against: { submissionId: string; exceptLineId?: string } | null):
  Promise<{ valid: ValidLine[]; problems: { index: number; problems: LineProblem[] }[] }> {
  const config = configOf(row), scope = { configId: config.id, companyId: row.company_id, payPeriod: row.pay_period };
  const items = await permittedPayItemsTx(tx, s, config.id, row.company_id);
  const codes = [...new Set(drafts.flatMap((d) => (d.employmentId ? [] : d.employeeCode ? [d.employeeCode.trim()] : [])).filter(Boolean))];
  const ids = [...new Set(drafts.flatMap((d) => (isId(d.employmentId) ? [d.employmentId] : [])))];
  const byCodeRows = codes.length ? await lookupEmployeesTx(tx, { ...scope, codes }) : [];
  const byIdRows = ids.length ? await lookupEmployeesTx(tx, { ...scope, ids }) : [];
  // The submitter's person, read with the submission's lock (lockTx): a row naming any employment of that person is refused.
  const myPerson = row.submitter_person ?? null;
  // board a1412a3d: an Employee ID may name several employment periods of one person (Rehired, Keep existing Employee
  // ID), so the period is chosen by the shared resolver, never by "the first row read": a dated row takes the period
  // current on its date, an undated one the one period that overlaps the pay month; two people, or two periods in the
  // month, are ambiguous and the row is refused ("choose an employee"), never silently picked.
  const periods = new EmployeeCodeIndex(byCodeRows, (e) => (e.employeeCode ?? '').trim(), (e) => e.facts);
  const month = payMonthBounds(row.pay_period);
  const byId = new Map(byIdRows.map((e) => [e.employmentId, e]));
  // Who the row names, or why nobody. A configuration with eligibility fields does not say whether someone outside it exists.
  const unknown: LineProblem = config.limited ? 'notEligible' : 'employee';
  const named = drafts.map((d): EmployeeCandidate | LineProblem => {
    if (d.employmentId) return (isId(d.employmentId) ? byId.get(d.employmentId) : undefined) ?? unknown;
    const key = (d.employeeCode ?? '').trim(), dated = ISO_DAY_RE.test(d.txnDate ?? '');
    if (!key) return 'employee';
    const meant = dated ? periods.resolve(key, d.txnDate) : chooseEmployeeCodePeriodForRange(periods.candidates(key), month.first, month.last, (e) => e.facts);
    if (meant === 'ambiguous') return 'employee';
    // Rehired, and only the later period is in the configuration: a row dated before it began means the earlier one.
    if (meant && config.limited && dated && meant.facts.start && meant.facts.start > d.txnDate) return 'notEligible';
    return meant ?? unknown;
  });
  const resolved = named.map((e) => (typeof e === 'string' ? undefined : e));
  const seen = new Set(against ? await savedSignaturesTx(tx, against.submissionId, [...new Set(resolved.flatMap((e) => (e ? [e.employmentId] : [])))], against.exceptLineId) : []);
  const valid: ValidLine[] = [];
  const problems: { index: number; problems: LineProblem[] }[] = [];
  drafts.forEach((d, index) => {
    const out: LineProblem[] = [];
    const emp = resolved[index];
    if (!emp) out.push(named[index] as LineProblem);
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
async function savedSignaturesTx(tx: Tx, submissionId: string, employmentIds: readonly string[], exceptLineId?: string): Promise<string[]> {
  if (!employmentIds.length) return [];
  const rows = await tx.execute<{ employment_id: string; component_id: string; txn_date: string; unit: string | null; quantity: string | null; amount: string | null }>(sql`
    select employment_id, component_id, txn_date::text as txn_date, unit, quantity::text as quantity, amount::text as amount
    from payroll_txn_submission_line where submission_id = ${submissionId}::uuid and employment_id = any (${uuidArray(employmentIds)})
      ${exceptLineId ? sql`and id <> ${exceptLineId}::uuid` : sql``}`);
  return rows.map((r) => lineSignature({ employmentId: r.employment_id, componentId: r.component_id, txnDate: r.txn_date, unit: r.unit as TxnUnit | null,
    quantity: r.quantity == null ? null : Number(r.quantity), amount: r.amount == null ? null : Number(r.amount) }));
}

/** How many rows a submission holds and its highest row number, as read with its lock (lockTx `tally`). */
const lineTally = (row: Pick<Locked, 'line_count' | 'max_line_no'>): { count: number; maxNo: number } => ({ count: Number(row.line_count ?? 0), maxNo: Number(row.max_line_no ?? 0) });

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

/** What a change of rows answers: the submission as the entry page shows it then, and whether the change started it. */
export type EntrySaved = { version: number; duplicates: number; state: EntryState };
/** Add one hand-keyed row, to a submission or to the open draft for what was chosen; the first row of one starts it. Refused with
 *  the row's problems, and then nothing is started. */
export async function addSubmissionLine(s: SessionContext, p: EntryTarget & { line: LineDraft }): Promise<EntrySaved & { started: boolean }> {
  return withTenant(s, async (tx) => {
    const { saved, at, open } = await entryPlaceTx(tx, s, p);
    if ((saved ? lineTally(saved).count : 0) + 1 > SUBMISSION_MAX_LINES) throw new SubmissionError('tooManyLines');
    const { valid, problems } = await validateLinesTx(tx, s, at, [{ ...p.line, source: 'manual', importRow: null }], saved && { submissionId: saved.id });
    if (problems.length) throw new SubmissionError('lines', { problems: problems[0].problems });
    const row = await open();
    await insertLinesTx(tx, row, valid, lineTally(row).maxNo + 1);
    const state = await bumpEntryTx(tx, row, sql`status = status`, valid[0].employmentId);
    const duplicates = await logTx(tx, s, row, 'saved', { round: row.round, counts: { added: 1 }, duplicates: true });
    return { version: state.version, duplicates, started: !saved, state };
  });
}

/** Change one saved row in place (it keeps its number and where it came from). Checked exactly as a new row is, against the
 *  submission's other rows. */
export async function updateSubmissionLine(s: SessionContext, p: { id: unknown; expectedVersion: unknown; lineId: unknown; line: LineDraft }): Promise<EntrySaved> {
  if (!isId(p.lineId)) throw new SubmissionError('invalid');
  const lineId = p.lineId;
  return withTenant(s, async (tx) => {
    const row = await lockTx(tx, s, p.id, p.expectedVersion, 'submitter');
    if (!isEditableBySubmitter(row.status)) throw new SubmissionError('notEditable');
    if (importRunning(row)) throw new SubmissionError('importRunning');
    const { valid, problems } = await validateLinesTx(tx, s, row, [{ ...p.line, source: 'manual', importRow: null }], { submissionId: row.id, exceptLineId: lineId });
    if (problems.length) throw new SubmissionError('lines', { problems: problems[0].problems });
    const [l] = valid;
    const changed = await tx.execute(sql`update payroll_txn_submission_line set employment_id = ${l.employmentId}::uuid, employee_code = ${l.employeeCode},
        employee_name = ${l.employeeName.slice(0, 300)}, component_id = ${l.componentId}::uuid, txn_date = ${l.txnDate}::date, unit = ${l.unit}, quantity = ${l.quantity},
        amount = ${l.amount}, remarks = ${l.remarks}, updated_at = now()
      where id = ${lineId}::uuid and submission_id = ${row.id}::uuid returning id`);
    if (!changed.length) throw new SubmissionError('notFound');
    const state = await bumpEntryTx(tx, row, sql`status = status`, l.employmentId);
    const duplicates = await logTx(tx, s, row, 'saved', { round: row.round, counts: { changed: 1 }, duplicates: true });
    return { version: state.version, duplicates, state };
  });
}

/** Remove rows. With `employmentId`, the answer shows what that employee has left. */
export async function removeSubmissionLines(s: SessionContext, p: { id: unknown; expectedVersion: unknown; lineIds: unknown[]; employmentId?: unknown }): Promise<{ version: number; state: EntryState }> {
  const ids = Array.isArray(p.lineIds) ? p.lineIds.filter(isId) : [], employmentId = isId(p.employmentId) ? p.employmentId : null;
  if (!ids.length || ids.length > SUBMISSION_MAX_LINES) throw new SubmissionError('invalid');
  return withTenant(s, async (tx) => {
    const row = await lockTx(tx, s, p.id, p.expectedVersion, 'submitter');
    if (!isEditableBySubmitter(row.status)) throw new SubmissionError('notEditable');
    if (importRunning(row)) throw new SubmissionError('importRunning');
    const removed = await tx.execute(sql`delete from payroll_txn_submission_line where submission_id = ${row.id}::uuid and id = any (${uuidArray(ids)}) returning id`);
    const state = await bumpEntryTx(tx, row, sql`status = status`, employmentId);
    await logTx(tx, s, row, 'saved', { round: row.round, counts: { removed: removed.length } });
    return { version: state.version, state };
  });
}

/** Whether the submission's background import (10210) is still running (its state is read with the lock). */
const importRunning = (row: Pick<Locked, 'import_job_id' | 'import_state'>): boolean =>
  !!row.import_job_id && !!row.import_state && ACTIVE_JOB_STATES.includes(row.import_state);

/** Problems of an imported row that are not about its own values: another payroll month. */
export type ImportRowProblem = LineProblem | 'month';
export type ImportRowError = { rowNumber: number; employeeCode: string; payItem: string; problems: ImportRowProblem[] };

/** The template's rows as drafts for one submission, with the rows whose month is not the submission's. A blank month means the
 *  submission's own. A pay cycle, which older files name, is not used: HR chooses it. */
export function importDrafts(rows: readonly ImportedRow[], payPeriod: string, payItemIdOf: ReadonlyMap<string, string>): { drafts: DraftLine[]; monthErrors: Set<number> } {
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
export async function validateImportTx(tx: Tx, s: SessionContext, row: EntryPlace, rows: readonly ImportedRow[]):
  Promise<{ accepted: ValidLine[]; errors: ImportRowError[] }> {
  const items = await permittedPayItemsTx(tx, s, configOf(row).id, row.company_id);
  const payItemIdOf = new Map([...items.values()].map((i) => [i.code.trim().toUpperCase(), i.id]));
  const { drafts, monthErrors } = importDrafts(rows, row.pay_period, payItemIdOf);
  const { valid, problems } = await validateLinesTx(tx, s, row, drafts, row.id ? { submissionId: row.id } : null);
  const byIndex = new Map(problems.map((x) => [x.index, x.problems as ImportRowProblem[]]));
  for (const i of monthErrors) byIndex.set(i, [...(byIndex.get(i) ?? []), 'month']);
  const errors: ImportRowError[] = [...byIndex.entries()].sort((a, b) => a[0] - b[0]).map(([i, probs]) => ({
    rowNumber: rows[i].rowNumber, employeeCode: rows[i].employeeCode, payItem: rows[i].payItem, problems: probs }));
  const refusedRows = new Set([...monthErrors].map((i) => drafts[i].importRow));
  return { accepted: valid.filter((v) => !refusedRows.has(v.importRow)), errors };
}

/** Import the Excel template (converted to CSV text in the browser). Up to SUBMISSION_IMPORT_MAX_ROWS rows are added
 *  here: valid rows go into the draft, the others are returned with their spreadsheet row number, Employee ID, Pay Item
 *  and reasons, in a constant number of statements. A larger file (owner, 19 Dec 2026: up to
 *  SUBMISSION_IMPORT_JOB_MAX_ROWS rows) is handed to the background import job and its id returned; its rows land in
 *  the draft chunk by chunk while the page shows its progress. Like a first row, a file starts the draft it goes into; one with
 *  no valid row starts nothing (`state` is null). With `employmentId`, the answer shows that employee's rows. `cycleIgnored`: the
 *  file names pay cycles, as older templates did, and they were not used. */
export async function importSubmissionLines(s: SessionContext, p: EntryTarget & { csvText: unknown; employmentId?: unknown }):
  Promise<{ version: number; added: number; errors: ImportRowError[]; duplicates: number; jobId?: string; started: boolean; state: EntryState | null; cycleIgnored: boolean }> {
  if (typeof p.csvText !== 'string' || p.csvText.length > SUBMISSION_IMPORT_JOB_MAX_CSV_BYTES) throw new SubmissionError('import', { header: 'tooManyRows' });
  const csvText = p.csvText, employmentId = isId(p.employmentId) ? p.employmentId : null;
  let cells: { cells: string[]; line: number }[];
  try { cells = parseCsvWithLineNumbers(csvText, true); } catch { throw new SubmissionError('import', { header: 'empty' }); }
  const parsed = importedRows(cells, SUBMISSION_IMPORT_JOB_MAX_ROWS);
  if ('problem' in parsed) throw new SubmissionError('import', { header: parsed.problem, columns: parsed.columns });
  const background = parsed.rows.length > SUBMISSION_IMPORT_MAX_ROWS || csvText.length > SUBMISSION_IMPORT_MAX_CSV_BYTES;
  const cycleIgnored = parsed.rows.some((r) => r.payCycle !== '');
  return withTenant(s, async (tx) => {
    const { saved, at, open } = await entryPlaceTx(tx, s, p);
    if (saved && importRunning(saved)) throw new SubmissionError('importRunning');
    const held = saved ? lineTally(saved).count : 0;
    if (background) {
      if (held + parsed.rows.length > SUBMISSION_MAX_LINES) throw new SubmissionError('tooManyLines');
      const row = await open();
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
      const state = await bumpEntryTx(tx, row, sql`status = status, import_job_id = ${admitted.row.id}::uuid`, employmentId);
      return { version: state.version, added: 0, errors: [], duplicates: 0, jobId: admitted.row.id, started: !saved, state, cycleIgnored };
    }
    const { accepted, errors } = await validateImportTx(tx, s, at, parsed.rows);
    if (held + accepted.length > SUBMISSION_MAX_LINES) throw new SubmissionError('tooManyLines');
    if (!saved && !accepted.length) return { version: 0, added: 0, errors, duplicates: 0, started: false, state: null, cycleIgnored };
    const row = await open();
    await insertLinesTx(tx, row, accepted, lineTally(row).maxNo + 1);
    const state = await bumpEntryTx(tx, row, sql`status = status`, employmentId);
    const duplicates = await logTx(tx, s, row, 'imported', { round: row.round, counts: { rows: parsed.rows.length, added: accepted.length, refused: errors.length },
      duplicates: true });
    return { version: state.version, added: accepted.length, errors, duplicates, started: !saved, state, cycleIgnored };
  });
}

/** Submit (or resubmit after a return): every row is checked again against the submission's configuration as it is now (its
 *  Pay Items and its employees in the payroll month), possible duplicates are marked again, and the rows are kept as this
 *  round's version. Refused, naming the rows, while one of them does not pass, and once no payroll of the month takes
 *  transactions any more. One that comes back from HR keeps the payroll cycle HR chose. After the configuration's cut-off day for the month (plan aa66fa72, D1 and D2) a first submission is
 *  refused or accepted and marked late, as the configuration says; one HR returned is always accepted and marked late.
 *  `today` is the HR date. */
export async function submitSubmission(s: SessionContext, p: { id: unknown; expectedVersion: unknown; today: string }): Promise<{ version: number; status: SubmissionStatus; late: boolean }> {
  if (!isIsoDate(p.today)) throw new SubmissionError('invalid');
  return withTenant(s, async (tx) => {
    const row = await lockTx(tx, s, p.id, p.expectedVersion, 'submitter', { period: true });
    const next: SubmissionStatus = row.status === 'returned' ? 'resubmitted' : 'submitted';
    if (!canTransition('submitter', row.status, next)) throw new SubmissionError('notEditable');
    if (importRunning(row)) throw new SubmissionError('importRunning');
    const config = configOf(row);
    const cutoffOn = submissionCutoffDate(row.pay_period, config.cutoffDay);
    const late = isLateSubmission(p.today, cutoffOn);
    if (late && config.afterCutoff === 'refuse' && next === 'submitted') throw new SubmissionError('cutoffPassed', { cutoffOn: cutoffOn! });
    assertMonthOpen(row.period);
    const lines = await tx.execute<{ line_no: number; employee_code: string | null; employee_name: string; employment_id: string; component_id: string; txn_date: string;
      unit: string | null; quantity: string | null; amount: string | null; remarks: string | null; source: string; import_row: number | null }>(sql`
      select line_no, employee_code, employee_name, employment_id, component_id, txn_date::text as txn_date, unit, quantity::text as quantity, amount::text as amount, remarks, source, import_row
      from payroll_txn_submission_line where submission_id = ${row.id}::uuid order by line_no limit ${SUBMISSION_MAX_LINES + 1}`);
    if (!lines.length) throw new SubmissionError('noLines');
    const { problems } = await validateLinesTx(tx, s, row, lines.map((l) => ({ employmentId: l.employment_id, componentId: l.component_id, txnDate: l.txn_date,
      unit: l.unit, quantity: l.quantity, amount: l.amount, remarks: l.remarks, source: l.source as 'manual' | 'import', importRow: l.import_row })), null);
    if (problems.length) {
      throw new SubmissionError('lines', { problems: [...new Set(problems.flatMap((x) => x.problems))], rows: problems.slice(0, BLOCKED_ROWS_NAMED).map((x) => ({
        lineNo: Number(lines[x.index].line_no), employeeCode: lines[x.index].employee_code, employeeName: lines[x.index].employee_name, problems: x.problems })) });
    }
    const round = row.round + 1;
    // The round's version is built in the database from the saved rows (one statement, whatever the number of rows),
    // led by the marking of possible duplicates against what was sent since the rows were saved.
    await tx.execute(sql`with ${duplicatesSql(row.id)} insert into payroll_txn_submission_line_version (tenant_id, submission_id, company_id, submitter_user_id, round, lines, created_by)
      select ${row.tenant_id}::uuid, ${row.id}::uuid, ${row.company_id}::uuid, ${row.submitted_by}::uuid, ${round},
        coalesce(jsonb_agg(jsonb_build_object('lineNo', l.line_no, 'employmentId', l.employment_id, 'employeeCode', l.employee_code, 'employeeName', l.employee_name,
          'componentId', l.component_id, 'txnDate', l.txn_date::text, 'unit', l.unit, 'quantity', l.quantity::text, 'amount', l.amount::text, 'remarks', l.remarks)
          order by l.line_no), '[]'::jsonb), ${userOf(s)}::uuid
      from payroll_txn_submission_line l where l.submission_id = ${row.id}::uuid`);
    // The status guard (10690) records the configuration it is sent under, with its name and Pay Items now, in this same change,
    // and refuses to send a Pay Item or an employee that is not in it.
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

/** A payroll administrator of the company starts the review, returns, rejects or confirms. Return and Reject need a reason.
 *  Nobody does any of it on their own submission or on one with their own pay (lockTx). Confirm is refused once no payroll of
 *  the month takes transactions any more (while another one does, the cycle is chosen after confirming); returning or rejecting stays possible. A confirmed submission, or one
 *  whose transfer failed, can still be returned while none of its rows is in Individual Transaction and no transfer runs.
 *  The answer's status is the one it has now: 'transferred' when a transfer's missing outcome was recorded instead. */
export async function decideSubmission(s: SessionContext, p: { id: unknown; expectedVersion: unknown; decision: 'start' | 'return' | 'reject' | 'confirm'; reason?: unknown }):
  Promise<{ version: number; status: SubmissionStatus }> {
  const reason = cleanText(p.reason, SUBMISSION_REASON_MAX);
  const to: Record<typeof p.decision, SubmissionStatus> = { start: 'in_review', return: 'returned', reject: 'rejected', confirm: 'confirmed' };
  const next = to[p.decision];
  if (!next) throw new SubmissionError('invalid');
  if ((p.decision === 'return' || p.decision === 'reject') && !reason) throw new SubmissionError('reasonRequired');
  return withTenant(s, async (tx) => {
    const row = await lockTx(tx, s, p.id, p.expectedVersion, 'reviewer', { period: p.decision === 'confirm' });
    if (p.decision === 'return' && isTransferable(row.status)) {
      if (row.rest_closed_at) throw new SubmissionError('alreadyTransferred');
      // The submitter gets the rows back clean. Marked while the submission is still HR's: the row guard asks that.
      const [n] = await tx.execute<{ open: number; done: number; jobs: ReviewJobs }>(sql`with cleared as (update payroll_txn_submission_line set transfer_error = null, updated_at = now()
          where submission_id = ${row.id}::uuid and txn_id is null and transfer_error is not null returning 1)
        select count(*) filter (where txn_id is null)::int as open, count(txn_id)::int as done, (select count(*) from cleared) as cleared, ${jobsSql(row.id)} as jobs
        from payroll_txn_submission_line where submission_id = ${row.id}::uuid`);
      if (n?.jobs?.transfer_running) throw new SubmissionError('transferRunning');
      const missed = await recordMissedOutcomeTx(tx, s, row, n);
      if (missed) return missed;
      if (Number(n?.done ?? 0) > 0) throw new SubmissionError('alreadyTransferred');
    }
    // Confirmed → confirmed is the start of a transfer (startSubmissionTransfer), never a second confirmation.
    if (!canTransition('reviewer', row.status, next) || row.status === next) throw new SubmissionError('notEditable');
    if (p.decision === 'confirm' && !(row.period && monthTakesTransactions(choicesOf(row.period)))) {
      if (!row.cycle_pending) assertPeriodOpen(row.period, row.payroll_cycle_id);
      assertMonthOpen(row.period);
    }
    const set = p.decision === 'start' ? sql`status = 'in_review', review_started_by = ${userOf(s)}::uuid, review_started_at = now()`
      : p.decision === 'confirm' ? sql`status = 'confirmed', confirmed_by = ${userOf(s)}::uuid, confirmed_at = now(), decided_by = ${userOf(s)}::uuid, decided_at = now(), decision_reason = null`
      : sql`status = ${next}, confirmed_by = null, confirmed_at = null, decided_by = ${userOf(s)}::uuid, decided_at = now(), decision_reason = ${reason}`;
    const version = await bumpTx(tx, row, set);
    const action = p.decision === 'start' ? 'review_started' : next;
    await logTx(tx, s, row, action, { round: row.round, reason: p.decision === 'return' || p.decision === 'reject' ? reason : null });
    return { version, status: next };
  });
}

/** Deterministic job operation key, so a double press admits one job per submission version (and, for a check, per check). */
function operationKeyOf(what: string): string {
  const h = createHash('sha256').update(what).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
async function admitJobTx(tx: Tx, s: SessionContext, row: Locked, kind: string, key: string): Promise<{ id: string; existing: boolean }> {
  try {
    const admitted = await enqueueBulkJobTx(tx, s, { kind, operationKey: operationKeyOf(key), companyIds: [row.company_id], input: { submissionId: row.id } });
    return { id: admitted.row.id, existing: admitted.existing };
  } catch (e) {
    if (e instanceof BulkJobError) throw new SubmissionError('jobUnavailable');
    throw e;
  }
}

/** Check before transfer, in the payroll cycle HR chooses here (plan c464e05a): a background job asks, for every row not
 *  transferred yet, what Individual Transaction would answer now (core/payroll-txn-submission-transfer.ts
 *  payrollTxnSubmissionCheckJobHandler). It writes no payroll row. A choice that differs from the one on the submission is saved
 *  first, with its history: that changes the submission's version, so an earlier check cannot be transferred from and another
 *  payroll administrator's open page is refused as stale. Without `payrollCycleId` the choice stays as it is. Pressing again while it runs returns the same job; a later press checks again. With no row left to
 *  check because a transfer wrote them all without recording it, that is recorded and the transfer's job returned. */
export async function startSubmissionCheck(s: SessionContext, p: { id: unknown; expectedVersion: unknown; payrollCycleId?: unknown }): Promise<{ jobId: string; existing: boolean }> {
  return withTenant(s, async (tx) => {
    let row = await lockTx(tx, s, p.id, p.expectedVersion, 'reviewer', { period: true });
    if (!isTransferable(row.status) || row.rest_closed_at) throw new SubmissionError('notEditable');
    const [now] = await tx.execute<{ open: number; done: number; last_job: string | null; jobs: ReviewJobs }>(sql`select ${jobsSql(row.id)} as jobs,
        count(*) filter (where txn_id is null and closed_at is null)::int as open, count(txn_id)::int as done,
        (select job_id from payroll_txn_submission_check where submission_id = ${row.id}::uuid) as last_job
      from payroll_txn_submission_line where submission_id = ${row.id}::uuid`);
    if (now?.jobs?.transfer_running) throw new SubmissionError('transferRunning');
    const missed = await recordMissedOutcomeTx(tx, s, row, now);
    if (missed) return { jobId: missed.jobId, existing: true };
    const asked = p.payrollCycleId == null || p.payrollCycleId === '' ? null : p.payrollCycleId;
    // The choice on the submission stays while nothing else is asked for, also the regular payroll of one sent before the
    // company had a cycle for it.
    const same = !row.cycle_pending && (asked === null || asked === (row.payroll_cycle_id ?? REGULAR_PAYROLL));
    const cycleId = same ? row.payroll_cycle_id : chosenCycle(row.period, asked);
    assertPeriodOpen(row.period, cycleId);
    if (now?.jobs?.check_running && now.last_job) {
      if (!same) throw new SubmissionError('checkRunning');
      return { jobId: now.last_job, existing: true };
    }
    if (!Number(now?.open ?? 0)) throw new SubmissionError('noLines');
    if (!same) {
      row = { ...row, version: await bumpTx(tx, row, sql`payroll_cycle_id = ${cycleId}::uuid, cycle_pending = false`), cycle_pending: false, payroll_cycle_id: cycleId };
      await logTx(tx, s, row, 'cycle_chosen', { round: row.round, cycleName: row.period?.cycles.find((c) => c.id === cycleId)?.name.slice(0, 200) ?? null });
    }
    const job = await admitJobTx(tx, s, row, PAYROLL_TXN_SUBMISSION_CHECK_JOB, `payroll-txn-submission-check:${row.id}:${row.version}:${now?.last_job ?? ''}`);
    await tx.execute(sql`insert into payroll_txn_submission_check (submission_id, tenant_id, company_id, submitter_user_id, submission_version, job_id, checked_by, checked_by_name)
      values (${row.id}::uuid, ${row.tenant_id}::uuid, ${row.company_id}::uuid, ${row.submitted_by}::uuid, ${row.version}, ${job.id}::uuid, ${userOf(s)}::uuid, ${myNameSql(userOf(s))})
      on conflict (submission_id) do update set submission_version = excluded.submission_version, job_id = excluded.job_id, checked_by = excluded.checked_by,
        checked_by_name = excluded.checked_by_name, started_at = now(), finished_at = null, transfer_job_id = null`);
    return { jobId: job.id, existing: job.existing };
  });
}
/** The check job's end: finished only when every row still to be transferred was answered for the submission as it stands. */
export async function finishSubmissionCheck(ctx: SessionContext, job: { id: string; submissionId: string }): Promise<{ submissionId: string; finished: boolean; rows: number; invalid: number; same: number }> {
  return withTenant(ctx, async (tx) => {
    const [r] = await tx.execute<Pick<Locked, 'id' | 'tenant_id' | 'company_id' | 'submitted_by' | 'pay_period' | 'reference' | 'company' | 'round'> & { rows: number; invalid: number; same: number }>(sql`
      with done as (update payroll_txn_submission_check k set finished_at = now() from payroll_txn_submission x
        where k.submission_id = ${job.submissionId}::uuid and k.tenant_id = ${ctx.tenantId}::uuid and k.job_id = ${job.id}::uuid and k.finished_at is null
          and x.id = k.submission_id and x.version = k.submission_version
          and not exists (select 1 from payroll_txn_submission_line l where l.submission_id = x.id and l.txn_id is null and l.closed_at is null
            and not exists (select 1 from payroll_txn_submission_check_line c where c.line_id = l.id and c.job_id = k.job_id))
        returning x.id, x.tenant_id, x.company_id, x.submitted_by, x.pay_period, x.reference, x.round, k.job_id)
      select done.*, (select legal_name from company where id = done.company_id) as company, n.* from done
      cross join lateral (select count(*)::int as rows, count(c.problem)::int as invalid, count(c.same_txn_id)::int as same from payroll_txn_submission_check_line c
        where c.submission_id = done.id and c.job_id = done.job_id) n`);
    if (!r) return { submissionId: job.submissionId, finished: false, rows: 0, invalid: 0, same: 0 };
    const counts = { rows: Number(r.rows), invalid: Number(r.invalid), same: Number(r.same) };
    await logTx(tx, ctx, r, 'checked', { round: Number(r.round), counts });
    return { submissionId: job.submissionId, finished: true, ...counts };
  });
}

/** Start the transfer of a confirmed (or failed, or partly transferred) submission into Individual Transaction, as a
 *  background job of the reviewer. It needs a finished check of the submission as it stands, and takes the rows that check
 *  found valid: when it refused some, only with `validOnly`, which HR chooses knowingly (owner, 22 Dec 2026). `checkId` is the
 *  check HR was looking at: when another replaced it, nothing starts, so "valid rows" are always the ones on their screen.
 *  Pressing again while it runs returns the same job. */
export async function startSubmissionTransfer(s: SessionContext, p: { id: unknown; expectedVersion: unknown; checkId?: unknown; validOnly?: unknown }): Promise<{ jobId: string; existing: boolean }> {
  return withTenant(s, async (tx) => {
    // The rows are written by Individual Transaction's own writer under this session: a payroll administrator of the company.
    const row = await lockTx(tx, s, p.id, undefined, 'reviewer', { period: true });
    if (!isTransferable(row.status) || row.rest_closed_at) throw new SubmissionError('notEditable');
    const [found] = await tx.execute<{ open: number; done: number; valid: number; check_id: string | null; jobs: ReviewJobs }>(sql`select ${jobsSql(row.id)} as jobs, count(*)::int as open,
        (select count(txn_id)::int from payroll_txn_submission_line where submission_id = ${row.id}::uuid) as done, count(*) filter (where c.line_id is not null and c.problem is null)::int as valid,
        (select k.job_id from payroll_txn_submission_check k where k.submission_id = ${row.id}::uuid and k.submission_version = ${row.version} and k.finished_at is not null) as check_id
      from payroll_txn_submission_line l left join payroll_txn_submission_check_line c on c.line_id = l.id
        and c.job_id = (select k.job_id from payroll_txn_submission_check k where k.submission_id = ${row.id}::uuid and k.submission_version = ${row.version} and k.finished_at is not null)
      where l.submission_id = ${row.id}::uuid and l.txn_id is null and l.closed_at is null`);
    if (row.transfer_job_id && found?.jobs?.transfer_running) return { jobId: row.transfer_job_id, existing: true };
    if (p.expectedVersion !== undefined && Number(p.expectedVersion) !== row.version) throw new SubmissionError('stale');
    const missed = await recordMissedOutcomeTx(tx, s, row, found);
    if (missed) return { jobId: missed.jobId, existing: true };
    // No cycle on the submission means the regular payroll, unless none was chosen yet: then nothing is sent.
    if (row.cycle_pending) throw new SubmissionError('cycleRequired');
    assertPeriodOpen(row.period, row.payroll_cycle_id);
    if (found?.jobs?.check_running) throw new SubmissionError('checkRunning');
    const open = Number(found?.open ?? 0), valid = Number(found?.valid ?? 0);
    if (!open) throw new SubmissionError('noLines');
    if (!found?.check_id) throw new SubmissionError('checkFirst');
    if (found.check_id !== p.checkId) throw new SubmissionError('checkChanged');
    if (!valid) throw new SubmissionError('checkNoneValid');
    if (valid < open && p.validOnly !== true) throw new SubmissionError('checkInvalid');
    const job = await admitJobTx(tx, s, row, PAYROLL_TXN_SUBMISSION_TRANSFER_JOB, `payroll-txn-submission-transfer:${row.id}:${row.version}`);
    await tx.execute(sql`update payroll_txn_submission_check set transfer_job_id = ${job.id}::uuid where submission_id = ${row.id}::uuid`);
    await bumpTx(tx, row, sql`status = status, transfer_job_id = ${job.id}::uuid`);
    await logTx(tx, s, row, 'transfer_started', { round: row.round, counts: { rows: valid, ...(valid < open ? { leftOut: open - valid } : {}) } });
    return { jobId: job.id, existing: job.existing };
  });
}

/** Close the rows of a partly transferred submission that will not be transferred, with a reason. It ends the submission:
 *  a closed row is never transferred and nothing on it changes again. What was transferred stays in Individual Transaction. */
export async function closeRemainingLines(s: SessionContext, p: { id: unknown; expectedVersion: unknown; reason: unknown }): Promise<{ version: number; closed: number }> {
  const reason = cleanText(p.reason, SUBMISSION_REASON_MAX);
  if (!reason) throw new SubmissionError('reasonRequired');
  return withTenant(s, async (tx) => {
    let row = await lockTx(tx, s, p.id, p.expectedVersion, 'reviewer');
    if (!isTransferable(row.status) || row.rest_closed_at) throw new SubmissionError('notEditable');
    const [n] = await tx.execute<{ done: number; open: number; jobs: ReviewJobs }>(sql`select count(*) filter (where txn_id is not null)::int as done, count(*) filter (where txn_id is null and closed_at is null)::int as open,
        ${jobsSql(row.id)} as jobs from payroll_txn_submission_line where submission_id = ${row.id}::uuid`);
    if (n?.jobs?.transfer_running) throw new SubmissionError('transferRunning');
    const missed = await recordMissedOutcomeTx(tx, s, row, n);
    if (missed) return { version: missed.version, closed: 0 };
    // Nothing transferred: the submission is returned or transferred again, not closed.
    if (!Number(n?.done ?? 0)) throw new SubmissionError('notEditable');
    if (!Number(n?.open ?? 0)) throw new SubmissionError('noLines');
    // A transfer that stopped before it could record its outcome left the earlier status.
    if (row.status !== 'partly_transferred') row = { ...row, version: await bumpTx(tx, row, sql`status = 'partly_transferred'`), status: 'partly_transferred' };
    await tx.execute(sql`update payroll_txn_submission_line set closed_reason = ${reason}, closed_by = ${userOf(s)}::uuid, closed_at = now(), updated_at = now()
      where submission_id = ${row.id}::uuid and txn_id is null and closed_at is null`);
    const version = await bumpTx(tx, row, sql`rest_closed_at = now()`);
    await logTx(tx, s, row, 'rest_closed', { round: row.round, reason, counts: { rows: Number(n.open) } });
    return { version, closed: Number(n.open) };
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
    const [row] = await tx.execute<Locked & { granted: boolean }>(sql`select x.id, x.tenant_id, x.company_id, x.pay_period, x.cycle_pending, x.payroll_cycle_id, x.reference, x.status, x.version,
        x.round, x.submitted_by, x.transfer_job_id, x.import_job_id, ${submissionFactsSql(true, false)}
        x.company_id = any ((select app.payroll_txn_submit_company_ids())::uuid[]) as granted
      from payroll_txn_submission x where x.id = ${job.submissionId}::uuid and x.tenant_id = ${s.tenantId}::uuid`);
    const config = ownConfig((row?.configs ?? []).map(submitConfigOf), row?.config_id);
    if (!row || !config || row.submitted_by !== me || row.granted !== true || !isEditableBySubmitter(row.status) || row.import_job_id !== job.id) return { refused: 'notEditable' };
    const { accepted, errors } = await validateImportTx(tx, s, { ...row, config }, parsed.rows);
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
 *  again (the configuration's Pay Items and employees in the month, not the submitter, not already in the submission) and the accepted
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
  if (!isEditableBySubmitter(row.status) || row.import_job_id !== job.id || !row.config) return { added: 0, refused: chunk.lines.length };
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
