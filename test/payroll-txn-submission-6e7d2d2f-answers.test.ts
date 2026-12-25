/** Board 6e7d2d2f — the owner's answers of 19 December 2026 (migration 10210, core/payroll-txn-submission.ts,
 * core/payroll-txn-submission-transfer.ts (its import job), core/payroll-txn-submission-retention.ts), against the real database.
 * Fictional people and amounts only. With independent expected values it proves:
 *  A. cut-off (Q3): only a payroll administrator saves the company's optional cut-off day; a submission sent after it
 *     for that payroll month is accepted and marked Late (on the submission and in the review queue), one sent on the
 *     day is not, and the mark cannot be changed by a reviewer's direct update;
 *  B. cross-submission duplicates (Q5): a row matching another sent submission's row (same employee, Pay Item, month
 *     and amount) or an Individual Transaction row of the month is marked Possible duplicate with a link to it, never
 *     refused; a different amount, or a match only with a draft, is not marked;
 *  C. self rows (Q8): a row naming the submitter's own person is refused as 'self', typed or imported, whichever of
 *     their employments it names;
 *  D. retention (Q7): the nightly sweep (owner connection) removes the rows, versions and attachments of a submission
 *     older than seven years, blanks its free text and keeps the header and its history; a recent one is untouched; the
 *     application session cannot make that change itself;
 *  E. a file of more than 2,000 rows is queued as the payroll_txn_submission_import bulk job (default lane, notice,
 *     bounded kind row), the draft cannot be submitted while it loads, and the job lands the valid rows in the draft,
 *     keeps the refused ones with their row numbers and marks possible duplicates;
 *  F. the transfer's notice names the company. */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { BULK_JOB_HANDLERS } from '../core/bulk-job-handlers';
import { bulkJobLaneOf } from '../core/bulk-job-lanes';
import { runBulkJobTick } from '../core/bulk-job-worker';
import { BULK_JOB_NOTICES } from '../lib/bulk-job';
import { dispatchNotifications } from '../core/notifications';
import { sweepPayrollTxnSubmissionRetention, submissionRetentionCutoff } from '../core/payroll-txn-submission-retention';
import {
  SubmissionError, addSubmissionAttachment, addSubmissionLine, addSubmissionReviewer, createSubmission, decideSubmission, getSubmission, importSubmissionLines,
  listSubmissions, payrollTxnSubmissionCheckJobHandler, payrollTxnSubmissionImportJobHandler, payrollTxnSubmissionTransferJobHandler, saveSubmissionConfig, startSubmissionCheck,
  startSubmissionTransfer,
  submissionConfig, submitSubmission, withdrawSubmission,
} from '../packs/payroll/service';
import { accessInput, giveSubmissionAccess } from './helpers/payroll-submission-config';
import { closeAll, entitledCtx, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, setModule, setSetting, type Base } from './harness';

const PERIOD = '2026-11';
const TODAY = '2026-11-20';
type Login = SessionContext & { personId: string; employmentId: string; code: string };

let base: Base;
let admin: SessionContext;
let seq = 0;
let allowanceId: string;
let access: { id: string; version: number };
let submitter: Login, reviewer: Login;

async function login(name: string, role: 'employee' | 'hr_admin' = 'employee'): Promise<Login> {
  const [p] = await owner.db.insert(schema.person).values({ tenantId: base.tenantId, fullName: name, primaryEmail: `${randomUUID()}@fixture.test` }).returning({ id: schema.person.id });
  const code = `TA-FX-${++seq}`;
  const [e] = await owner.db.insert(schema.employment).values({ tenantId: base.tenantId, companyId: base.companyId, personId: p.id, hiredOn: '2024-01-01', employeeCode: code })
    .returning({ id: schema.employment.id });
  const [u] = await owner.db.insert(schema.appUser).values({ tenantId: base.tenantId, workosUserId: `user_${randomUUID()}`, personId: p.id }).returning({ id: schema.appUser.id });
  await owner.db.insert(schema.roleAssignment).values({ tenantId: base.tenantId, appUserId: u.id, companyId: null, role });
  const ctx = await entitledCtx(base, [role]);
  return { ...ctx, userId: u.id, roles: [role], grants: [{ role, companyId: null }], personId: p.id, employmentId: e.id, code };
}
async function employee(name: string, personId?: string) {
  const pid = personId ?? (await owner.db.insert(schema.person).values({ tenantId: base.tenantId, fullName: name, primaryEmail: `${randomUUID()}@fixture.test` })
    .returning({ id: schema.person.id }))[0].id;
  const code = `TA-EM-${++seq}`;
  const [e] = await owner.db.insert(schema.employment).values({ tenantId: base.tenantId, companyId: base.companyId, personId: pid, hiredOn: '2024-01-01', employeeCode: code })
    .returning({ id: schema.employment.id });
  return { id: e.id, code, name };
}
const codeOf = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof SubmissionError ? e.code : `other:${(e as Error).message}`));
const problemsOf = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => (e instanceof SubmissionError ? (e.detail as { problems?: string[] } | undefined)?.problems ?? e.code : String(e)));
const line = (employmentId: string, amount: string, over: Record<string, unknown> = {}) =>
  ({ employmentId, componentId: allowanceId, txnDate: `${PERIOD}-10`, unit: null, quantity: null, amount, remarks: null, ...over });
const versionOf = async (id: string) => (await owner.db.select({ v: schema.payrollTxnSubmission.version }).from(schema.payrollTxnSubmission)
  .where(eq(schema.payrollTxnSubmission.id, id)))[0].v;
async function sent(id: string, today = TODAY) {
  return submitSubmission(submitter, { id, expectedVersion: await versionOf(id), today });
}
async function draftWith(rows: { employmentId: string; amount: string; over?: Record<string, unknown> }[]) {
  const { id, reference } = await createSubmission(submitter, { companyId: base.companyId, payPeriod: PERIOD, today: TODAY });
  for (const r of rows) await addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: line(r.employmentId, r.amount, r.over) });
  return { id, reference };
}
const jobRow = async (id: string) => (await owner.client<{ state: string; steps_total: number; steps_done: number; counters: Record<string, number>; error: string | null }[]>`
  select state, steps_total, steps_done, counters, error from bulk_job where id = ${id}::uuid`)[0];
async function runJob(id: string, handlers: Parameters<typeof runBulkJobTick>[1]['handlers'], max = 400) {
  for (let i = 0; i < max; i++) {
    const row = await jobRow(id);
    if (['completed', 'failed', 'cancelled'].includes(row.state)) return row;
    if (!await runBulkJobTick(owner.client, { handlers })) await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error('the job did not finish');
}

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  base = await seedBase();
  await setModule(base.tenantId, 'payroll', 'active');
  await setSetting(base.tenantId, 'payroll.individual_txn_pay_enabled', true);
  admin = { ...(await entitledCtx(base)), grants: [{ role: 'hr_admin', companyId: null }] };
  const [c] = await owner.db.execute<{ id: string }>(sql`insert into pay_component (tenant_id, code, name, kind)
    values (${base.tenantId}::uuid, 'TA_ALLOW', 'Fictional site allowance', 'allowance'::pay_component_kind) returning id`);
  allowanceId = c.id;
  submitter = await login('Fictional Site Clerk');
  reviewer = await login('Fictional Payroll Reviewer', 'hr_admin');
  access = await giveSubmissionAccess(admin, { companyIds: [base.companyId], appUserId: submitter.userId, componentIds: [allowanceId] });
  await addSubmissionReviewer(admin, { companyId: base.companyId, appUserId: reviewer.userId });
});

describe('6e7d2d2f answers A: the cut-off day, on the configuration since aa66fa72', () => {
  /** Save the configuration again with this cut-off day, accepting what is sent after it. */
  const saveCutoff = async (by: SessionContext, cutoffDay: number | null) => {
    access = await saveSubmissionConfig(by, { ...accessInput({ companyIds: [base.companyId], appUserId: submitter.userId, componentIds: [allowanceId], cutoffDay, afterCutoff: 'late' }), id: access.id, expectedVersion: access.version });
  };
  it('lets only a payroll administrator save it and marks a later send Late without refusing it', async () => {
    const worker = await employee('Fictional Worker Ah Kow');
    expect(await codeOf(saveCutoff(submitter, 15))).toBe('forbidden');
    for (const day of [0, 32, 1.5]) expect(await codeOf(saveCutoff(admin, day)), String(day)).toBe('configCutoff');
    await saveCutoff(admin, 15);
    expect(await submissionConfig(admin, access.id)).toMatchObject({ cutoffDay: 15, afterCutoff: 'late' });

    // On the cut-off day: not late.
    const onTime = await draftWith([{ employmentId: worker.id, amount: '10.00' }]);
    expect(await sent(onTime.id, '2026-11-15')).toMatchObject({ status: 'submitted', late: false });
    // The day after: accepted, marked late, with the cut-off it missed.
    const late = await draftWith([{ employmentId: worker.id, amount: '11.00' }]);
    expect(await sent(late.id, '2026-11-16')).toMatchObject({ status: 'submitted', late: true });
    const detail = await getSubmission(reviewer, late.id);
    expect([detail!.late, detail!.cutoffOn]).toEqual([true, '2026-11-15']);
    expect((await getSubmission(reviewer, onTime.id))!.late).toBe(false);
    const queue = await listSubmissions(reviewer, { scope: 'review', page: { limit: 25, last: false, exactCount: false, size: 25 as const } });
    expect(Object.fromEntries(queue.rows.map((r) => [r.reference, [r.late, r.cutoffOn]]))).toEqual({
      [onTime.reference]: [false, '2026-11-15'], [late.reference]: [true, '2026-11-15'] });
    // A reviewer cannot clear the mark directly.
    await expect(withTenant(reviewer, (tx) => tx.execute(sql`update payroll_txn_submission set late = false where id = ${late.id}::uuid`))).rejects.toThrow();
    const [row] = await owner.client<{ late: boolean }[]>`select late from payroll_txn_submission where id = ${late.id}::uuid`;
    expect(row.late).toBe(true);

    // Returned and resubmitted after the cut-off with no cut-off any more: no longer late.
    await decideSubmission(reviewer, { id: late.id, expectedVersion: await versionOf(late.id), decision: 'start' });
    await decideSubmission(reviewer, { id: late.id, expectedVersion: await versionOf(late.id), decision: 'return', reason: 'Fictional reason' });
    await saveCutoff(admin, null);
    expect(await sent(late.id, '2026-11-28')).toMatchObject({ status: 'resubmitted', late: false });
    // A day past the month's end clamps to its last day.
    await saveCutoff(admin, 31);
    const monthEnd = await draftWith([{ employmentId: worker.id, amount: '12.00' }]);
    expect(await sent(monthEnd.id, '2026-12-01')).toMatchObject({ late: true });
    expect((await getSubmission(submitter, monthEnd.id))!.cutoffOn).toBe('2026-11-30');
  });
});

describe('6e7d2d2f answers B: possible duplicates across submissions', () => {
  it('marks a row matching a sent submission or an Individual Transaction row, with a link, and never refuses it', async () => {
    const a = await employee('Fictional Worker Bee Lin');
    const b = await employee('Fictional Worker Chandran');
    const first = await draftWith([{ employmentId: a.id, amount: '50.00' }]);
    // A matching draft elsewhere is not a duplicate until it is sent.
    const second = await draftWith([]);
    expect(await addSubmissionLine(submitter, { id: second.id, expectedVersion: await versionOf(second.id), line: line(a.id, '50.00', { txnDate: `${PERIOD}-12` }) }))
      .toMatchObject({ duplicates: 0 });
    await sent(first.id);
    // Now sent: the same employee, Pay Item, month and amount (another day) is marked; another amount is not.
    expect(await addSubmissionLine(submitter, { id: second.id, expectedVersion: await versionOf(second.id), line: line(a.id, '50.00', { txnDate: `${PERIOD}-14` }) }))
      .toMatchObject({ duplicates: 2 });
    await addSubmissionLine(submitter, { id: second.id, expectedVersion: await versionOf(second.id), line: line(a.id, '51.00') });
    // An Individual Transaction row of the month (not yet on a run) for b.
    const [txn] = await owner.client<{ id: string }[]>`insert into payroll_individual_txn (tenant_id, company_id, pay_period, employment_id, kind, component_id, txn_date, amount)
      values (${base.tenantId}::uuid, ${base.companyId}::uuid, ${PERIOD}, ${b.id}::uuid, 'earning', ${allowanceId}::uuid, ${`${PERIOD}-03`}::date, 80) returning id`;
    await addSubmissionLine(submitter, { id: second.id, expectedVersion: await versionOf(second.id), line: line(b.id, '80.00') });
    const detail = await getSubmission(submitter, second.id);
    const marks = detail!.lines.map((l) => [l.employmentId, l.amount, l.duplicateOf]);
    expect(marks).toEqual([
      [a.id, '50.00', { submissionId: first.id, reference: first.reference }],
      [a.id, '50.00', { submissionId: first.id, reference: first.reference }],
      [a.id, '51.00', null],
      [b.id, '80.00', { txnId: txn.id }],
    ]);
    expect(detail!.duplicates).toBe(3);
    // Sent with its marks: the reviewer sees them in the queue; the submission is accepted.
    expect(await sent(second.id)).toMatchObject({ status: 'submitted' });
    const queue = await listSubmissions(reviewer, { scope: 'review', page: { limit: 25, last: false, exactCount: false, size: 25 as const } });
    expect(Object.fromEntries(queue.rows.map((r) => [r.reference, r.duplicates]))).toEqual({ [first.reference]: 0, [second.reference]: 3 });
    // The function answers only for the caller's own submission.
    expect(await withTenant(reviewer, async (tx) => (await tx.execute<{ n: number }>(sql`select count(*)::int as n
      from app.payroll_txn_submission_duplicates(${second.id}::uuid)`))[0].n)).toBe(0);
  });
});

describe('6e7d2d2f answers C: no row for oneself', () => {
  it('refuses a typed or imported row naming any employment of the submitter, by person', async () => {
    const other = await employee('Fictional Worker Devi');
    // A second employment of the submitter's own person (another Employee ID).
    const own = await employee('Fictional Site Clerk', submitter.personId);
    const { id } = await draftWith([]);
    expect(await problemsOf(addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: line(submitter.employmentId, '10.00') }))).toEqual(['self']);
    expect(await problemsOf(addSubmissionLine(submitter, { id, expectedVersion: await versionOf(id), line: line(own.id, '10.00') }))).toEqual(['self']);
    const csv = ['Employee ID,Pay Item,Effective Date,Amount',
      `${other.code},TA_ALLOW,${PERIOD}-05,20.00`, `${submitter.code},TA_ALLOW,${PERIOD}-05,20.00`, `${own.code},TA_ALLOW,${PERIOD}-06,20.00`].join('\n');
    const r = await importSubmissionLines(submitter, { id, expectedVersion: await versionOf(id), csvText: csv });
    expect(r.added).toBe(1);
    expect(r.errors.map((e) => [e.rowNumber, e.problems])).toEqual([[3, ['self']], [4, ['self']]]);
    expect((await getSubmission(submitter, id))!.lines.map((l) => l.employmentId)).toEqual([other.id]);
  });
});

describe('6e7d2d2f answers D: seven-year retention', () => {
  it('removes an old submission\'s rows, versions and files on the nightly owner pass, keeping its header and history', async () => {
    const worker = await employee('Fictional Worker Ekaterina');
    const old = await draftWith([{ employmentId: worker.id, amount: '33.00' }]);
    await addSubmissionAttachment(submitter, { id: old.id, fileName: 'timesheet.pdf', bytes: new TextEncoder().encode('%PDF-1.4\n% fictional\n') });
    await sent(old.id);
    const recent = await draftWith([{ employmentId: worker.id, amount: '34.00' }]);
    await sent(recent.id);
    // Back-date the first one to 2018 (fixture write as the owner, guards off). It had been checked before a transfer (10490).
    await owner.client.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`insert into payroll_txn_submission_check (submission_id, tenant_id, company_id, submitter_user_id, submission_version, job_id, checked_by, checked_by_name, finished_at)
        select x.id, x.tenant_id, x.company_id, x.submitted_by, x.version, gen_random_uuid(), ${reviewer.userId!}::uuid, 'Fictional Reviewer', now() from payroll_txn_submission x where x.id = ${old.id}::uuid`;
      await tx`insert into payroll_txn_submission_check_line (line_id, submission_id, tenant_id, company_id, job_id, amount)
        select l.id, l.submission_id, l.tenant_id, l.company_id, gen_random_uuid(), l.amount from payroll_txn_submission_line l where l.submission_id = ${old.id}::uuid`;
      await tx`update payroll_txn_submission set pay_period = '2018-11', updated_at = '2018-12-01', description = 'Fictional old claims' where id = ${old.id}::uuid`;
    });
    const today = '2026-12-19';
    expect(submissionRetentionCutoff(today)).toEqual({ day: '2019-12-19', period: '2019-12' });
    // The application session cannot purge it itself.
    await expect(withTenant(submitter, (tx) => tx.execute(sql`update payroll_txn_submission set purged_at = now() where id = ${old.id}::uuid`))).rejects.toThrow();
    await expect(withTenant(submitter, (tx) => tx.execute(sql`delete from payroll_txn_submission_line where submission_id = ${old.id}::uuid returning id`)))
      .rejects.toThrow();

    const maintenance: SessionContext = { tenantId: base.tenantId, roles: ['hr_admin'], entitlements: harnessSnapshot(base.tenantId) };
    expect(await sweepPayrollTxnSubmissionRetention(maintenance, owner.withTenant, { today })).toEqual({ purged: 1, lines: 1, attachments: 1 });
    const count = async (table: string, id: string) => (await owner.client.unsafe<{ n: number }[]>(
      `select count(*)::int as n from ${table} where submission_id = $1::uuid`, [id]))[0].n;
    expect([await count('payroll_txn_submission_line', old.id), await count('payroll_txn_submission_line_version', old.id),
      await count('payroll_txn_submission_attachment', old.id), await count('payroll_txn_submission_check', old.id), await count('payroll_txn_submission_check_line', old.id)]).toEqual([0, 0, 0, 0, 0]);
    expect([await count('payroll_txn_submission_line', recent.id), await count('payroll_txn_submission_line_version', recent.id)]).toEqual([1, 1]);
    const [header] = await owner.client<{ reference: string; status: string; description: string | null; submitter_name: string | null; purged: boolean }[]>`
      select reference, status, description, submitter_name, purged_at is not null as purged from payroll_txn_submission where id = ${old.id}::uuid`;
    expect(header).toEqual({ reference: old.reference, status: 'submitted', description: null, submitter_name: null, purged: true });
    expect(await count('payroll_txn_submission_action', old.id)).toBeGreaterThanOrEqual(2);
    expect((await getSubmission(reviewer, old.id))!.purged).toBe(true);
    // A purged header is never changed again, and a second pass finds nothing.
    await expect(withTenant(reviewer, (tx) => tx.execute(sql`update payroll_txn_submission set status = 'in_review' where id = ${old.id}::uuid`))).rejects.toThrow();
    expect(await sweepPayrollTxnSubmissionRetention(maintenance, owner.withTenant, { today })).toEqual({ purged: 0, lines: 0, attachments: 0 });
  });
});

describe('6e7d2d2f answers E: imports above 2,000 rows', () => {
  it('registers the import kind in the default lane with a notice and a bounded kind row', async () => {
    expect(BULK_JOB_HANDLERS.filter((h) => h.kind === 'payroll_txn_submission_import')).toHaveLength(1);
    expect(bulkJobLaneOf('payroll_txn_submission_import')).toBe('default');
    expect(BULK_JOB_NOTICES.payroll_txn_submission_import).toEqual({ messages: 'payrollTxnSubmissionImport', linkPath: '/payroll/my-transaction-submission' });
    const [kind] = await owner.client<{ exclusive: string; input_max_bytes: number; finalize_owner: boolean }[]>`
      select exclusive, input_max_bytes, finalize_owner from bulk_job_kind where kind = 'payroll_txn_submission_import'`;
    expect(kind).toEqual({ exclusive: 'creator', input_max_bytes: 1024, finalize_owner: false });
  });

  it('queues a large file, holds the draft while it loads, and lands the valid rows with the refused ones kept', async () => {
    const worker = await employee('Fictional Worker Faridah');
    const earlier = await draftWith([{ employmentId: worker.id, amount: '1.00' }]);
    await sent(earlier.id);
    const { id } = await draftWith([]);
    const rows = 2100;
    const body = Array.from({ length: rows }, (_, i) => `${worker.code},TA_ALLOW,${PERIOD}-${String(1 + (i % 28)).padStart(2, '0')},${(1 + i / 100).toFixed(2)}`);
    // Row 6 names the submitter (refused 'self'), row 9 an unknown Employee ID (refused 'employee').
    body[4] = `${submitter.code},TA_ALLOW,${PERIOD}-05,9.99`;
    body[7] = `NO-SUCH-ID,TA_ALLOW,${PERIOD}-05,9.99`;
    const csv = ['Employee ID,Pay Item,Effective Date,Amount', ...body].join('\n');
    const queued = await importSubmissionLines(submitter, { id, expectedVersion: await versionOf(id), csvText: csv });
    expect(queued).toMatchObject({ added: 0, errors: [], jobId: expect.any(String) });
    // While it loads: nothing else changes the draft.
    expect(await codeOf(sent(id))).toBe('importRunning');
    expect(await codeOf(withdrawSubmission(submitter, { id, expectedVersion: await versionOf(id) }))).toBe('importRunning');
    expect(await codeOf(importSubmissionLines(submitter, { id, expectedVersion: await versionOf(id), csvText: csv }))).toBe('importRunning');
    expect((await getSubmission(submitter, id))!.importJob).toMatchObject({ id: queued.jobId, running: true });

    const done = await runJob(queued.jobId!, [payrollTxnSubmissionImportJobHandler]);
    expect(done.state).toBe('completed');
    expect(done.steps_total).toBe(Math.ceil((rows - 2) / 500));
    expect(done.counters).toMatchObject({ rows, accepted: rows - 2, refused: 2, added: rows - 2, refusedLater: 0, duplicates: 1 });
    const detail = await getSubmission(submitter, id);
    expect(detail!.lineCount).toBe(rows - 2);
    expect(detail!.lines).toHaveLength(500);
    expect(detail!.nextLineFrom).toBe(501);
    expect(detail!.importJob).toMatchObject({ state: 'completed', running: false, errorsTotal: 2 });
    expect(detail!.importJob!.errors.map((e) => [e.rowNumber, e.problems])).toEqual([[6, ['self']], [9, ['employee']]]);
    // The row matching the sent submission (the first file row: 1.00 on the 1st) is marked.
    expect(detail!.duplicates).toBe(1);
    expect(detail!.lines[0].duplicateOf).toEqual({ submissionId: earlier.id, reference: earlier.reference });
    const page2 = await getSubmission(submitter, id, { lineFrom: detail!.nextLineFrom! });
    expect([page2!.lines[0].lineNo, page2!.prevLineFrom]).toEqual([501, 1]);
    expect(detail!.history.find((h) => h.action === 'imported')?.counts).toEqual({ rows, added: rows - 2, refused: 2 });
    // Loaded: it can be sent now.
    expect(await sent(id)).toMatchObject({ status: 'submitted' });
  });

  it('keeps a file of up to 2,000 rows in the request', async () => {
    const worker = await employee('Fictional Worker Gan');
    const { id } = await draftWith([]);
    const csv = ['Employee ID,Pay Item,Effective Date,Amount',
      ...Array.from({ length: 2000 }, (_, i) => `${worker.code},TA_ALLOW,${PERIOD}-${String(1 + (i % 28)).padStart(2, '0')},${(1 + i / 100).toFixed(2)}`)].join('\n');
    const r = await importSubmissionLines(submitter, { id, expectedVersion: await versionOf(id), csvText: csv });
    expect(r).toMatchObject({ added: 2000, errors: [], duplicates: 0 });
    expect(r.jobId).toBeUndefined();
    expect((await getSubmission(submitter, id))!.lineCount).toBe(2000);
  });
});

describe('6e7d2d2f answers F: notices name the company', () => {
  it('names the company on the transfer notice', async () => {
    await setModule(base.tenantId, 'notifications', 'active');
    const worker = await employee('Fictional Worker Hana');
    const { id, reference } = await draftWith([{ employmentId: worker.id, amount: '15.00' }]);
    await sent(id);
    await decideSubmission(reviewer, { id, expectedVersion: await versionOf(id), decision: 'start' });
    await decideSubmission(reviewer, { id, expectedVersion: await versionOf(id), decision: 'confirm' });
    const { jobId: checkJob } = await startSubmissionCheck(reviewer, { id, expectedVersion: await versionOf(id) });
    expect((await runJob(checkJob, [payrollTxnSubmissionCheckJobHandler])).state).toBe('completed');
    const job = await startSubmissionTransfer(reviewer, { id, expectedVersion: await versionOf(id), checkId: checkJob });
    expect((await runJob(job.jobId, [payrollTxnSubmissionTransferJobHandler])).state).toBe('completed');
    const ctx = await entitledCtx(base);
    await dispatchNotifications(ctx, {});
    await dispatchNotifications(ctx, {});
    const [company] = await owner.client<{ legal_name: string }[]>`select legal_name from company where id = ${base.companyId}::uuid`;
    const notices = await owner.client<{ kind: string; body: string }[]>`select kind, body from notification
      where tenant_id = ${base.tenantId}::uuid and kind like 'payroll.txn-submission.%' order by kind, id`;
    // Both notices may be written in one dispatch pass (same created_at), so they are compared in kind order.
    expect(notices.map((n) => [n.kind, n.body])).toEqual([
      ['payroll.txn-submission.submitted', `${reference} · ${PERIOD} · ${company.legal_name}`],
      ['payroll.txn-submission.transferred', `${reference} · ${PERIOD} · ${company.legal_name}`],
    ]);
    expect(JSON.stringify(notices)).not.toMatch(/15\.00|Hana/);
  });
});
