/** Board 6e7d2d2f stage 1 — Payroll › Transaction Submission (migration 10180, core/payroll-txn-submission.ts and
 * core/payroll-txn-submission-transfer.ts), against the real database. Fictional people and amounts only.
 *
 * It proves, with independent expected values:
 *  - access: only a payroll administrator of the company gives access, through a configuration (with exactly the Pay
 *    Items offered), and chooses who is notified; a submitter sees only the companies ticked for them, an outsider sees
 *    nothing, and another tenant's administrator cannot read a submission;
 *  - data minimisation: the submitter's employee lookup returns employment id, Employee ID, name and whether the
 *    employment covers the month, only for a granted company;
 *  - the states: draft -> submitted -> in review -> returned (reason required) -> resubmitted -> in review ->
 *    confirmed -> transferred; withdraw before review; reject with a reason; each round's rows kept as a version;
 *  - locked rows: once submitted, neither the service nor a direct database update by the submitter changes a row;
 *  - separation: nobody takes any review action on their own submission; a person on the notice list who does not
 *    administer payroll neither reads nor reviews (owner, 22 Dec 2026: every payroll administrator reviews, and the
 *    list only decides who is notified);
 *  - transfer: one Individual Transaction per row through Individual Transaction's own writer (source 'submission',
 *    source_ref the row id), retry-safe (a second press returns the same job; a row already written is not written
 *    twice); a refused row leaves the submission Partly transferred with its reason, and transferring again finishes;
 *  - import: valid rows are added, the others come back with their spreadsheet row and reasons;
 *  - attachments: the declared type must match the file's first bytes;
 *  - events and history carry counts, never an amount;
 *  - notices (plan point 7): the company's chosen administrators hear of a submission and a resubmission, the submitter of the
 *    outcome, each exactly once; reviewers of another company and other logins hear nothing; a transfer retry that
 *    moves nothing new is silent; no notice carries an amount. */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { BULK_JOB_HANDLERS } from '../core/bulk-job-handlers';
import { bulkJobLaneOf } from '../core/bulk-job-lanes';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { BULK_JOB_NOTICES } from '../lib/bulk-job';
import { dispatchNotifications } from '../core/notifications';
import {
  SubmissionError, addSubmissionAttachment, addSubmissionLine, addSubmissionReviewer, createSubmission, decideSubmission, getSubmission,
  importSubmissionLines, payrollTxnSubmissionTransferJobHandler, removeSubmissionLines, searchSubmitterEmployees, setSubmissionConfigActive,
  payrollTxnSubmissionCheckJobHandler, startSubmissionCheck, startSubmissionTransfer, submissionAccess, submissionConfigChoices, submitSubmission, submitterPayItems, withdrawSubmission,
} from '../packs/payroll/service';
import { checkIdOf, giveSubmissionAccess } from './helpers/payroll-submission-config';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

const PERIOD = '2026-11';
const TODAY = '2026-11-20';
type Login = SessionContext & { personId: string; employmentId: string; code: string };

let base: Base;
let admin: SessionContext;
let seq = 0;
let allowanceId: string, deductionId: string, contributionId: string, otherAllowanceId: string;

async function login(name: string, role: 'employee' | 'hr_admin' = 'employee', b: Base = base, companyId = b.companyId): Promise<Login> {
  const [p] = await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName: name, primaryEmail: `${randomUUID()}@fixture.test` }).returning({ id: schema.person.id });
  const code = `TS-FX-${++seq}`;
  const [e] = await owner.db.insert(schema.employment).values({ tenantId: b.tenantId, companyId, personId: p.id, hiredOn: '2024-01-01', employeeCode: code })
    .returning({ id: schema.employment.id });
  const [u] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${randomUUID()}`, personId: p.id }).returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: u.id, companyId: null, role });
  const ctx = await entitledCtx(b, [role]);
  return { ...ctx, userId: u.id, roles: [role], grants: [{ role, companyId: null }], personId: p.id, employmentId: e.id, code };
}
async function employee(name: string, opts: { terminatedOn?: string; companyId?: string } = {}) {
  const [p] = await owner.db.insert(schema.person).values({ tenantId: base.tenantId, fullName: name, primaryEmail: `${randomUUID()}@fixture.test` }).returning({ id: schema.person.id });
  const code = `TS-EM-${++seq}`;
  const [e] = await owner.db.insert(schema.employment).values({ tenantId: base.tenantId, companyId: opts.companyId ?? base.companyId, personId: p.id,
    hiredOn: '2024-01-01', employeeCode: code, ...(opts.terminatedOn ? { terminatedOn: opts.terminatedOn } : {}) }).returning({ id: schema.employment.id });
  return { id: e.id, code, name };
}
async function payItem(code: string, kind: 'allowance' | 'deduction' | 'contribution') {
  const [c] = await owner.db.execute<{ id: string }>(sql`insert into pay_component (tenant_id, code, name, kind)
    values (${base.tenantId}::uuid, ${code}, ${`Fictional ${code}`}, ${kind}::pay_component_kind) returning id`);
  return c.id;
}
const codeOf = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof SubmissionError ? e.code : `other:${(e as Error).message}`));
const line = (employmentId: string, componentId: string, amount: string | null, over: Record<string, unknown> = {}) =>
  ({ employmentId, componentId, txnDate: `${PERIOD}-10`, unit: null, quantity: null, amount, remarks: null, ...over });
const versionOf = async (id: string) => (await owner.db.select({ v: schema.payrollTxnSubmission.version }).from(schema.payrollTxnSubmission)
  .where(eq(schema.payrollTxnSubmission.id, id)))[0].v;
const statusOf = async (id: string) => (await owner.db.select({ s: schema.payrollTxnSubmission.status }).from(schema.payrollTxnSubmission)
  .where(eq(schema.payrollTxnSubmission.id, id)))[0].s;
const txnsOf = (employmentId: string) => owner.db.select({ amount: schema.payrollIndividualTxn.amount, source: schema.payrollIndividualTxn.source,
  sourceRef: schema.payrollIndividualTxn.sourceRef, componentId: schema.payrollIndividualTxn.componentId, txnDate: schema.payrollIndividualTxn.txnDate })
  .from(schema.payrollIndividualTxn).where(eq(schema.payrollIndividualTxn.employmentId, employmentId));
const jobRow = async (id: string) => (await owner.client<{ state: string; steps_done: number; error: string | null }[]>`
  select state, steps_done, error from bulk_job where id = ${id}::uuid`)[0];
async function runJob(id: string, max = 400) {
  for (let i = 0; i < max; i++) {
    const row = await jobRow(id);
    if (['completed', 'failed', 'cancelled'].includes(row.state)) return row;
    if (!await runBulkJobTick(owner.client, { handlers: [payrollTxnSubmissionCheckJobHandler, payrollTxnSubmissionTransferJobHandler] })) await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error('the transfer did not finish');
}
const runCheck = async (id: string) => runJob((await startSubmissionCheck(reviewer, { id, expectedVersion: await versionOf(id) })).jobId);

let submitter: Login, reviewer: Login, plainReviewer: Login, outsider: Login;
let access: { id: string; version: number };

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  base = await seedBase();
  await setModule(base.tenantId, 'payroll', 'active');
  await setSetting(base.tenantId, 'payroll.individual_txn_pay_enabled', true);
  admin = { ...(await entitledCtx(base)), grants: [{ role: 'hr_admin', companyId: null }] };
  allowanceId = await payItem('TS_ALLOW', 'allowance');
  deductionId = await payItem('TS_DEDUCT', 'deduction');
  otherAllowanceId = await payItem('TS_OTHER', 'allowance');
  contributionId = await payItem('TS_CONTRIB', 'contribution');
  submitter = await login('Fictional Site Clerk');
  reviewer = await login('Fictional Payroll Reviewer', 'hr_admin');
  plainReviewer = await login('Fictional Line Manager Reviewer');
  outsider = await login('Fictional Outsider');
  access = await giveSubmissionAccess(admin, { companyIds: [base.companyId], appUserId: submitter.userId, componentIds: [allowanceId, deductionId] });
  await addSubmissionReviewer(admin, { companyId: base.companyId, appUserId: reviewer.userId });
  // A reviewer row from before revision 2, for someone who does not administer payroll: kept, and gives nothing.
  await owner.db.insert(schema.payrollTxnSubmissionReviewer).values({ tenantId: base.tenantId, appUserId: plainReviewer.userId!, companyId: base.companyId });
});

describe('6e7d2d2f: registration on the bulk-job kernel', () => {
  it('registers the transfer kind in the default lane with a completion notice and a bounded kind row', async () => {
    expect(BULK_JOB_HANDLERS.filter((h) => h.kind === 'payroll_txn_submission_transfer')).toHaveLength(1);
    expect(bulkJobLaneOf('payroll_txn_submission_transfer')).toBe('default');
    expect(BULK_JOB_NOTICES.payroll_txn_submission_transfer).toEqual({ messages: 'payrollTxnSubmissionTransfer', linkPath: '/payroll/transaction-submission' });
    const [kind] = await owner.client<{ exclusive: string; input_max_bytes: number; finalize_owner: boolean }[]>`
      select exclusive, input_max_bytes, finalize_owner from bulk_job_kind where kind = 'payroll_txn_submission_transfer'`;
    expect(kind).toEqual({ exclusive: 'none', input_max_bytes: 1024, finalize_owner: false });
  });
});

describe('6e7d2d2f: who may submit and review', () => {
  it('lets only a payroll administrator give access, with Pay Items that can be offered, and choose who is notified', async () => {
    expect(await codeOf(giveSubmissionAccess(submitter, { companyIds: [base.companyId], appUserId: outsider.userId, componentIds: [allowanceId] }))).toBe('forbidden');
    expect(await codeOf(addSubmissionReviewer(plainReviewer, { companyId: base.companyId, appUserId: reviewer.userId }))).toBe('forbidden');
    // Only a payroll administrator of the company can be chosen: nobody else could open what the notice is about.
    expect(await codeOf(addSubmissionReviewer(admin, { companyId: base.companyId, appUserId: outsider.userId }))).toBe('recipient');
    expect(await codeOf(giveSubmissionAccess(admin, { companyIds: [base.companyId], appUserId: outsider.userId, componentIds: [contributionId] }))).toBe('payItemNotOffered');
    const offered = (await submissionConfigChoices(admin)).payItems.map((i) => i.id);
    expect(offered).toEqual(expect.arrayContaining([allowanceId, deductionId, otherAllowanceId]));
    expect(offered).not.toContain(contributionId);
  });

  it('shows a submitter only their granted company and Pay Items, and an outsider nothing', async () => {
    const pair = { configId: access.id, companyId: base.companyId };
    expect(await submissionAccess(submitter)).toEqual({ submitCompanies: [{ id: base.companyId, name: expect.any(String), currency: 'MYR' }], reviewCompanyIds: [], myPage: true,
      configs: [{ id: access.id, name: expect.any(String), cutoffDay: null, afterCutoff: 'late', limited: false, companyIds: [base.companyId] }] });
    expect((await submitterPayItems(submitter, pair)).map((i) => i.id).sort()).toEqual([allowanceId, deductionId].sort());
    expect(await submissionAccess(reviewer)).toEqual({ submitCompanies: [], configs: [], reviewCompanyIds: [base.companyId], myPage: false });
    const nothing = { submitCompanies: [], configs: [], reviewCompanyIds: [], myPage: false };
    expect(await submissionAccess(outsider)).toEqual(nothing);
    expect(await submissionAccess(plainReviewer)).toEqual(nothing);
    expect(await submitterPayItems(outsider, pair)).toEqual([]);
    expect(await codeOf(createSubmission(outsider, { companyId: base.companyId, payPeriod: PERIOD, today: TODAY }))).toBe('forbidden');
    // A configuration switched off removes the access at once.
    await setSubmissionConfigActive(admin, { id: access.id, expectedVersion: access.version, active: false });
    expect(await submissionAccess(submitter)).toEqual(nothing);
    expect(await submitterPayItems(submitter, pair)).toEqual([]);
  });

  it('looks up employees with identification only, and only for a granted company', async () => {
    const worker = await employee('Fictional Worker Aminah');
    const found = await searchSubmitterEmployees(submitter, { configId: access.id, companyId: base.companyId, payPeriod: PERIOD, term: 'Aminah' });
    expect(found).toEqual([{ employmentId: worker.id, employeeCode: worker.code, name: worker.name, employedInPeriod: true, self: false, rows: 0 }]);
    expect(Object.keys(found[0]).sort()).toEqual(['employedInPeriod', 'employeeCode', 'employmentId', 'name', 'rows', 'self']);
    expect(await searchSubmitterEmployees(outsider, { configId: access.id, companyId: base.companyId, payPeriod: PERIOD, term: 'Aminah' })).toEqual([]);
  });
});

describe('6e7d2d2f: the submission states', () => {
  it('drafts, submits, locks the rows, returns with a reason, keeps both versions, confirms and transfers', async () => {
    const worker = await employee('Fictional Worker Bala');
    const { id, reference } = await createSubmission(submitter, { companyId: base.companyId, payPeriod: PERIOD, description: 'November site claims', today: TODAY });
    expect(reference).toBe('TS-2026-00001');
    expect(await codeOf(addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: line(worker.id, otherAllowanceId, '50.00') }))).toBe('lines');
    await addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: line(worker.id, allowanceId, '120.50') });
    await addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: line(worker.id, deductionId, '30.00', { txnDate: `${PERIOD}-12` }) });
    // The same row twice is refused as a duplicate.
    expect(await codeOf(addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: line(worker.id, allowanceId, '120.50') }))).toBe('lines');
    // A stale version is refused.
    expect(await codeOf(addSubmissionLine(submitter, { id, expectedVersion: 0, line: line(worker.id, allowanceId, '1.00') }))).toBe('stale');
    // Reviewers cannot act on a draft, and outsiders cannot even read it.
    expect(await getSubmission(outsider, id)).toBeNull();
    expect(await codeOf(decideSubmission(reviewer, { id, expectedVersion: await versionOf(id), decision: 'start' }))).toBe('notEditable');

    expect(await submitSubmission(submitter, { id, expectedVersion: await versionOf(id), today: TODAY })).toMatchObject({ status: 'submitted' });
    expect(await codeOf(addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: line(worker.id, allowanceId, '9.00', { txnDate: `${PERIOD}-15` }) }))).toBe('notEditable');
    // Locked in the database too: the submitter's own direct update of a submitted row is refused by the guard.
    const lineId = (await owner.db.select({ id: schema.payrollTxnSubmissionLine.id }).from(schema.payrollTxnSubmissionLine)
      .where(eq(schema.payrollTxnSubmissionLine.submissionId, id)))[0].id;
    await expect(withTenant(submitter, (tx) => tx.execute(sql`update payroll_txn_submission_line set amount = 999 where id = ${lineId}::uuid`))).rejects.toThrow();

    await decideSubmission(reviewer, { id, expectedVersion: await versionOf(id), decision: 'start' });
    expect(await codeOf(decideSubmission(reviewer, { id, expectedVersion: await versionOf(id), decision: 'return' }))).toBe('reasonRequired');
    await decideSubmission(reviewer, { id, expectedVersion: await versionOf(id), decision: 'return', reason: 'Deduction belongs to December' });
    expect(await statusOf(id)).toBe('returned');
    // Returned: the submitter edits again and resubmits; both rounds are kept.
    const detail = await getSubmission(submitter, id);
    const deductionLine = detail!.lines.find((l) => l.componentId === deductionId)!;
    await removeSubmissionLines(submitter, { id, expectedVersion: await versionOf(id), lineIds: [deductionLine.id] });
    expect(await submitSubmission(submitter, { id, expectedVersion: await versionOf(id), today: TODAY })).toMatchObject({ status: 'resubmitted' });
    const again = await getSubmission(reviewer, id);
    // Newest round first: round 2 has the one row kept, round 1 the two rows first submitted.
    expect(again!.versions.map((v) => [v.round, v.rows])).toEqual([[2, 1], [1, 2]]);
    expect(again!.decisionReason).toBeNull();
    expect(again!.history.map((h) => h.action)).toEqual(expect.arrayContaining(['created', 'submitted', 'review_started', 'returned', 'resubmitted']));

    await decideSubmission(reviewer, { id, expectedVersion: await versionOf(id), decision: 'start' });
    await decideSubmission(reviewer, { id, expectedVersion: await versionOf(id), decision: 'confirm' });
    expect(await statusOf(id)).toBe('confirmed');
    // Someone who does not administer payroll cannot transfer, nor read it, whatever the notice list says.
    expect(await codeOf(startSubmissionTransfer(plainReviewer, { id, expectedVersion: await versionOf(id) }))).toBe('notFound');
    expect(await getSubmission(plainReviewer, id)).toBeNull();
    // Stage 2: a transfer starts from a finished check of the submission, which chooses the payroll first (c464e05a).
    expect(await codeOf(startSubmissionTransfer(reviewer, { id, expectedVersion: await versionOf(id) }))).toBe('cycleRequired');
    await runCheck(id);
    const first = await startSubmissionTransfer(reviewer, { id, expectedVersion: await versionOf(id), checkId: await checkIdOf(id) });
    const second = await startSubmissionTransfer(reviewer, { id, expectedVersion: await versionOf(id), checkId: await checkIdOf(id) });
    expect(second).toEqual({ jobId: first.jobId, existing: true });
    expect(await runJob(first.jobId)).toMatchObject({ state: 'completed' });
    expect(await statusOf(id)).toBe('transferred');
    const written = await txnsOf(worker.id);
    const [kept] = (await getSubmission(reviewer, id))!.lines;
    expect(written).toEqual([{ amount: '120.50', source: 'submission', sourceRef: kept.id, componentId: allowanceId, txnDate: `${PERIOD}-10` }]);
    expect(kept.txnId).toEqual(expect.any(String));
    expect(await codeOf(startSubmissionTransfer(reviewer, { id, expectedVersion: await versionOf(id), checkId: await checkIdOf(id) }))).toBe('notEditable');

    // Events and history: counts only, never an amount.
    const events = await owner.db.select({ type: schema.domainEvent.eventType, payload: schema.domainEvent.payload }).from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.tenantId, base.tenantId), eq(schema.domainEvent.aggregateId, id)));
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(['payroll.txn-submission.submitted', 'payroll.txn-submission.transferred']));
    const text = JSON.stringify(events.map((e) => e.payload));
    expect(text).not.toMatch(/amount|120\.5|"30(\.0+)?"/i);
  });

  it('refuses every review action on one\'s own submission, lets the submitter withdraw before review, and lets another reviewer reject with a reason', async () => {
    const worker = await employee('Fictional Worker Chen');
    await giveSubmissionAccess(admin, { companyIds: [base.companyId], appUserId: reviewer.userId, componentIds: [allowanceId] });
    const second = await login('Fictional Second Payroll Reviewer', 'hr_admin');
    const own = await createSubmission(reviewer, { companyId: base.companyId, payPeriod: PERIOD, today: TODAY });
    await addSubmissionLine(reviewer, { id: own.id, expectedVersion: await versionOf(own.id), line: line(worker.id, allowanceId, '10.00') });
    await submitSubmission(reviewer, { id: own.id, expectedVersion: await versionOf(own.id), today: TODAY });
    // Owner, 22 Dec 2026: before revision 2 only the confirmation was refused.
    expect(await codeOf(decideSubmission(reviewer, { id: own.id, expectedVersion: await versionOf(own.id), decision: 'start' }))).toBe('ownSubmission');
    await decideSubmission(second, { id: own.id, expectedVersion: await versionOf(own.id), decision: 'start' });
    for (const decision of ['confirm', 'return', 'reject'] as const) {
      expect(await codeOf(decideSubmission(reviewer, { id: own.id, expectedVersion: await versionOf(own.id), decision, reason: 'Fictional reason' })), decision).toBe('ownSubmission');
    }
    expect(await codeOf(decideSubmission(second, { id: own.id, expectedVersion: await versionOf(own.id), decision: 'reject' }))).toBe('reasonRequired');
    await decideSubmission(second, { id: own.id, expectedVersion: await versionOf(own.id), decision: 'reject', reason: 'Duplicate of last month' });
    expect(await statusOf(own.id)).toBe('rejected');

    const draft = await createSubmission(submitter, { companyId: base.companyId, payPeriod: PERIOD, today: TODAY });
    expect(await codeOf(submitSubmission(submitter, { id: draft.id, expectedVersion: await versionOf(draft.id), today: TODAY }))).toBe('noLines');
    await addSubmissionLine(submitter, { id: draft.id, expectedVersion: await versionOf(draft.id), line: line(worker.id, allowanceId, '15.00') });
    await submitSubmission(submitter, { id: draft.id, expectedVersion: await versionOf(draft.id), today: TODAY });
    await withdrawSubmission(submitter, { id: draft.id, expectedVersion: await versionOf(draft.id) });
    expect(await statusOf(draft.id)).toBe('withdrawn');
    expect(await codeOf(decideSubmission(reviewer, { id: draft.id, expectedVersion: await versionOf(draft.id), decision: 'start' }))).toBe('notEditable');
  });

  it('leaves a refused row Partly transferred with its reason, and finishes on the next transfer without writing a row twice', async () => {
    const stays = await employee('Fictional Worker Devi');
    const leaves = await employee('Fictional Worker Eng');
    const { id } = await createSubmission(submitter, { companyId: base.companyId, payPeriod: PERIOD, today: TODAY });
    await addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: line(stays.id, allowanceId, '40.00') });
    await addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: line(leaves.id, allowanceId, '60.00', { txnDate: `${PERIOD}-25` }) });
    await submitSubmission(submitter, { id, expectedVersion: await versionOf(id), today: TODAY });
    await decideSubmission(reviewer, { id, expectedVersion: await versionOf(id), decision: 'start' });
    await decideSubmission(reviewer, { id, expectedVersion: await versionOf(id), decision: 'confirm' });
    // After confirmation the second employee leaves before the row's date: Individual Transaction refuses that row.
    await owner.db.update(schema.employment).set({ terminatedOn: `${PERIOD}-15` }).where(eq(schema.employment.id, leaves.id));
    await runCheck(id);
    expect(await codeOf(startSubmissionTransfer(reviewer, { id, expectedVersion: await versionOf(id), checkId: await checkIdOf(id) }))).toBe('checkInvalid');
    const job1 = await startSubmissionTransfer(reviewer, { id, expectedVersion: await versionOf(id), checkId: await checkIdOf(id), validOnly: true });
    expect(await runJob(job1.jobId)).toMatchObject({ state: 'completed' });
    expect(await statusOf(id)).toBe('partly_transferred');
    const after1 = (await getSubmission(reviewer, id))!.lines;
    expect(after1.map((l) => [l.employmentId, l.txnId != null, l.transferError])).toEqual([[stays.id, true, null], [leaves.id, false, expect.stringMatching(/^(afterLastDay|notEmployed)$/)]]);
    expect((await txnsOf(stays.id)).map((t) => t.amount)).toEqual(['40.00']);
    expect(await txnsOf(leaves.id)).toEqual([]);
    // The leaving date is corrected; transferring again writes only the missing row.
    await owner.db.update(schema.employment).set({ terminatedOn: null }).where(eq(schema.employment.id, leaves.id));
    await runCheck(id);
    const job2 = await startSubmissionTransfer(reviewer, { id, expectedVersion: await versionOf(id), checkId: await checkIdOf(id) });
    expect(job2.jobId).not.toBe(job1.jobId);
    expect(await runJob(job2.jobId)).toMatchObject({ state: 'completed' });
    expect(await statusOf(id)).toBe('transferred');
    expect((await txnsOf(stays.id)).map((t) => t.amount)).toEqual(['40.00']);
    expect((await txnsOf(leaves.id)).map((t) => t.amount)).toEqual(['60.00']);
  });
});

describe('6e7d2d2f: import and attachments', () => {
  it('adds the valid template rows and returns the others with their row number and reasons', async () => {
    const worker = await employee('Fictional Worker Farah');
    const { id } = await createSubmission(submitter, { companyId: base.companyId, payPeriod: PERIOD, today: TODAY });
    const csv = [
      'Employee ID,Employee Name (Optional),Month with Year,Pay Cycle,Pay Item,Effective Date,Input Type,Quantity,Amount,Remark',
      `${worker.code},,${PERIOD},,TS_ALLOW,${PERIOD}-05,,,25.00,Site visit`,
      `${worker.code},,${PERIOD},,TS_OTHER,${PERIOD}-05,,,25.00,`,
      `NO-SUCH-ID,,${PERIOD},,TS_ALLOW,${PERIOD}-05,,,25.00,`,
      `${worker.code},,2026-10,,TS_DEDUCT,${PERIOD}-06,,,5.00,`,
    ].join('\n');
    const r = await importSubmissionLines(submitter, { id, expectedVersion: await versionOf(id), csvText: csv });
    expect(r.added).toBe(1);
    expect(r.errors.map((e) => [e.rowNumber, e.problems])).toEqual([[3, ['payItem']], [4, ['employee']], [5, ['month']]]);
    const rows = (await getSubmission(submitter, id))!.lines;
    expect(rows.map((l) => [l.employmentId, l.amount, l.source, l.importRow, l.remarks])).toEqual([[worker.id, '25.00', 'import', 2, 'Site visit']]);
    expect(await codeOf(importSubmissionLines(submitter, { id, expectedVersion: await versionOf(id), csvText: 'Name,Amount\nx,1' }))).toBe('import');
  });

  it('accepts a file whose first bytes match its type and refuses one that does not', async () => {
    const { id } = await createSubmission(submitter, { companyId: base.companyId, payPeriod: PERIOD, today: TODAY });
    const pdf = new TextEncoder().encode('%PDF-1.4\n% fictional\n');
    expect(await addSubmissionAttachment(submitter, { id, fileName: 'timesheet.pdf', bytes: pdf })).toEqual({ id: expect.any(String) });
    expect(await codeOf(addSubmissionAttachment(submitter, { id, fileName: 'timesheet.pdf', bytes: new TextEncoder().encode('MZ fake program') }))).toBe('attachment');
    expect(await codeOf(addSubmissionAttachment(outsider, { id, fileName: 'timesheet.pdf', bytes: pdf }))).not.toBe('ok');
    expect((await getSubmission(submitter, id))!.attachments.map((a) => a.fileName)).toEqual(['timesheet.pdf']);
  });
});

describe('6e7d2d2f: tenant isolation', () => {
  it('never shows one tenant\'s submission to another tenant\'s administrator', async () => {
    const worker = await employee('Fictional Worker Gopal');
    const { id } = await createSubmission(submitter, { companyId: base.companyId, payPeriod: PERIOD, today: TODAY });
    await addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: line(worker.id, allowanceId, '12.00') });
    const otherBase = await seedBase();
    const otherAdmin = { ...(await entitledCtx(otherBase)), grants: [{ role: 'hr_admin', companyId: null }] } as SessionContext;
    expect(await getSubmission(otherAdmin, id)).toBeNull();
    expect(await codeOf(decideSubmission(otherAdmin, { id, expectedVersion: await versionOf(id), decision: 'start' }))).not.toBe('ok');
  });
});

describe('6e7d2d2f: notices (plan point 7)', () => {
  type Notice = { kind: string; title: string; body: string; link_path: string; recipient_employment_id: string };
  const notices = () => owner.client<Notice[]>`select kind, title, body, link_path, recipient_employment_id from notification
    where tenant_id = ${base.tenantId}::uuid and kind like 'payroll.txn-submission.%' order by created_at, kind, recipient_employment_id`;
  const dispatch = async () => { const ctx = await entitledCtx(base); await dispatchNotifications(ctx, {}); await dispatchNotifications(ctx, {}); };
  const sent = async (kind: string) => (await notices()).filter((n) => n.kind === kind).map((n) => n.recipient_employment_id).sort();

  it('tells the chosen administrators of a submission and the submitter of each outcome, exactly once each', async () => {
    await setModule(base.tenantId, 'notifications', 'active');
    // A reviewer of another company in the same tenant, and another submitter of this company.
    const [other] = await owner.db.insert(schema.company).values({ tenantId: base.tenantId, legalName: 'Fictional Other Sdn Bhd' }).returning({ id: schema.company.id });
    const otherReviewer = await login('Fictional Other Company Reviewer', 'employee', base, other.id);
    await owner.db.insert(schema.payrollTxnSubmissionReviewer).values({ tenantId: base.tenantId, appUserId: otherReviewer.userId!, companyId: other.id });
    const otherSubmitter = await login('Fictional Other Clerk');
    await giveSubmissionAccess(admin, { companyIds: [base.companyId], appUserId: otherSubmitter.userId, componentIds: [allowanceId] });
    // The list also names someone who does not administer payroll: they could not open it, so they are not told.
    const reviewers = [reviewer.employmentId];
    const stays = await employee('Fictional Worker Fadzil');
    const leaves = await employee('Fictional Worker Gopal');

    const { id, reference } = await createSubmission(submitter, { companyId: base.companyId, payPeriod: PERIOD, today: TODAY });
    await addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: line(stays.id, allowanceId, '41.00') });
    await addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: line(leaves.id, allowanceId, '62.00', { txnDate: `${PERIOD}-25` }) });
    await dispatch();
    expect(await notices()).toEqual([]);
    await submitSubmission(submitter, { id, expectedVersion: await versionOf(id), today: TODAY });
    await dispatch();
    expect(await sent('payroll.txn-submission.submitted')).toEqual(reviewers);
    const [first] = await notices();
    // 19 Dec 2026 (owner, F): the notice names the company too.
    const [company] = await owner.client<{ legal_name: string }[]>`select legal_name from company where id = ${base.companyId}::uuid`;
    expect(company.legal_name.length).toBeGreaterThan(0);
    expect(first).toMatchObject({ title: 'payroll.transactionSubmission.notification.submitted.title', body: `${reference} · ${PERIOD} · ${company.legal_name}`,
      link_path: `/payroll/transaction-submission/${id}` });

    await decideSubmission(reviewer, { id, expectedVersion: await versionOf(id), decision: 'start' });
    await decideSubmission(reviewer, { id, expectedVersion: await versionOf(id), decision: 'return', reason: 'Fictional reason' });
    await submitSubmission(submitter, { id, expectedVersion: await versionOf(id), today: TODAY });
    await decideSubmission(reviewer, { id, expectedVersion: await versionOf(id), decision: 'start' });
    await decideSubmission(reviewer, { id, expectedVersion: await versionOf(id), decision: 'confirm' });
    await dispatch();
    expect(await sent('payroll.txn-submission.returned')).toEqual([submitter.employmentId]);
    expect(await sent('payroll.txn-submission.resubmitted')).toEqual(reviewers);

    // Partly transferred, then a retry that moves nothing new (silent), then the finishing transfer.
    await owner.db.update(schema.employment).set({ terminatedOn: `${PERIOD}-15` }).where(eq(schema.employment.id, leaves.id));
    await runCheck(id);
    const job1 = await startSubmissionTransfer(reviewer, { id, expectedVersion: await versionOf(id), checkId: await checkIdOf(id), validOnly: true });
    await runJob(job1.jobId);
    expect(await statusOf(id)).toBe('partly_transferred');
    // The row passes the check and stops being valid before the transfer reaches it: refused again, nothing moves.
    await owner.db.update(schema.employment).set({ terminatedOn: null }).where(eq(schema.employment.id, leaves.id));
    await runCheck(id);
    await owner.db.update(schema.employment).set({ terminatedOn: `${PERIOD}-15` }).where(eq(schema.employment.id, leaves.id));
    const job2 = await startSubmissionTransfer(reviewer, { id, expectedVersion: await versionOf(id), checkId: await checkIdOf(id) });
    await runJob(job2.jobId);
    expect(await statusOf(id)).toBe('partly_transferred');
    await dispatch();
    expect(await sent('payroll.txn-submission.partly-transferred')).toEqual([submitter.employmentId]);
    await owner.db.update(schema.employment).set({ terminatedOn: null }).where(eq(schema.employment.id, leaves.id));
    await runCheck(id);
    const job3 = await startSubmissionTransfer(reviewer, { id, expectedVersion: await versionOf(id), checkId: await checkIdOf(id) });
    await runJob(job3.jobId);
    expect(await statusOf(id)).toBe('transferred');
    await dispatch();
    expect(await sent('payroll.txn-submission.transferred')).toEqual([submitter.employmentId]);

    // A rejected submission: the submitter hears once.
    const second = await createSubmission(submitter, { companyId: base.companyId, payPeriod: PERIOD, today: TODAY });
    await addSubmissionLine(submitter, { id: second.id, expectedVersion: await versionOf(second.id), line: line(stays.id, allowanceId, '5.00', { txnDate: `${PERIOD}-05` }) });
    await submitSubmission(submitter, { id: second.id, expectedVersion: await versionOf(second.id), today: TODAY });
    await decideSubmission(reviewer, { id: second.id, expectedVersion: await versionOf(second.id), decision: 'start' });
    await decideSubmission(reviewer, { id: second.id, expectedVersion: await versionOf(second.id), decision: 'reject', reason: 'Fictional duplicate' });
    await dispatch();
    expect(await sent('payroll.txn-submission.rejected')).toEqual([submitter.employmentId]);

    const all = await notices();
    // Each submit reaches the chosen administrator (the first submission and the rejected one), the resubmit too; the four
    // outcomes (returned, partly transferred, transferred, rejected) reach the submitter once each, on their own page.
    expect(await sent('payroll.txn-submission.submitted')).toEqual([...reviewers, ...reviewers].sort());
    expect(all).toHaveLength(2 + 1 + 4);
    expect([...new Set(all.map((n) => `${n.kind.split('.').pop()} ${n.link_path.split('/')[2]}`))].sort()).toEqual([
      'partly-transferred my-transaction-submission', 'rejected my-transaction-submission', 'resubmitted transaction-submission',
      'returned my-transaction-submission', 'submitted transaction-submission', 'transferred my-transaction-submission']);
    const recipients = new Set(all.map((n) => n.recipient_employment_id));
    expect(recipients.has(plainReviewer.employmentId)).toBe(false);
    expect(recipients.has(otherReviewer.employmentId)).toBe(false);
    expect(recipients.has(otherSubmitter.employmentId)).toBe(false);
    expect(recipients.has(outsider.employmentId)).toBe(false);
    expect(JSON.stringify(all)).not.toMatch(/41\.00|62\.00|5\.00|amount|Fictional reason|Fictional duplicate|Fadzil|Gopal/i);
  });
});
