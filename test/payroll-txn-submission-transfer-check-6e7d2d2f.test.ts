/** Board 6e7d2d2f, plan revision 2, stage 2 — check before transfer, transferring only the valid rows, returning a confirmed
 * submission, closing the rows left over and Transfer Failed (core/payroll-txn-submission.ts,
 * core/payroll-txn-submission-transfer.ts, core/payroll-individual-txn.ts checkIndividualTxnRowsTx, migration 10490), against
 * the real database and under each person's own session. Fictional people, companies and amounts only.
 *
 *  - THE CHECK SAYS WHAT INDIVIDUAL TRANSACTION WOULD: every way a row can stop being valid after it was sent is refused by
 *    the writer itself and by the check with the same reason; the check writes no payroll row;
 *  - A TRANSFER NEEDS A CHECK of the submission as it stands, and leaves rows behind only when HR chose that;
 *  - NEITHER AMOUNT WINS BY ITSELF: a typed amount that is not the calculated one, a price that changed since the check, or a
 *    Pay Item linked to Pay Formula Builder is refused by the check and by the transfer (expected amounts written by hand);
 *  - NEVER TWICE, and nothing is lost: a transfer that stopped part-way, returning after confirming, closing the rest;
 *  - ONLY HR reads a check: the submitter never learns what a Pay Item prices. */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import type postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { requestBulkJobCancel } from '../core/bulk-job';
import { runBulkJobTick } from '../core/bulk-job-worker';
import {
  addSubmissionLine, closeRemainingLines, createIndividualTxnsBulk, createSubmission, decideSubmission, getSubmission, listSubmissions,
  payrollTxnSubmissionTransferJobHandler, saveSubmissionConfig, startSubmissionCheck, startSubmissionTransfer, submissionsOfTxns, submitSubmission, updateSubmissionLine,
} from '../packs/payroll/service';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { PERIOD, TODAY, accessInput, check, checkIdOf, codeOf, giveSubmissionAccess, lineOf, runTransfer, sqlStateOf, statusOf, submissionWorld, transfer, versionOf, type SubmissionLogin, type SubmissionWorld } from './helpers/payroll-submission-config';

let w: SubmissionWorld;
let comm: string, configId: string;
let clerk: SubmissionLogin, hr: SubmissionLogin;
type Employee = { id: string; code: string; name: string };
let worker: Employee, leaver: Employee;
const direct = (s: SessionContext, statement: ReturnType<typeof sql>) => withTenant(s, (tx) => tx.execute(statement));
const day = (n: number) => ({ txnDate: `${PERIOD}-${String(n).padStart(2, '0')}` });
const leaves = (id: string, on: string | null) => owner.db.update(schema.employment).set({ terminatedOn: on }).where(eq(schema.employment.id, id));
const act = async (by: SessionContext, id: string, decision: 'start' | 'return' | 'reject' | 'confirm', reason?: string) => decideSubmission(by, { id, expectedVersion: await versionOf(id), decision, reason });
const start = async (by: SessionContext, id: string, validOnly?: boolean) => startSubmissionTransfer(by, { id, expectedVersion: await versionOf(id), checkId: await checkIdOf(id), ...(validOnly === undefined ? {} : { validOnly }) });
const closeRest = async (by: SessionContext, id: string, reason: string) => closeRemainingLines(by, { id, expectedVersion: await versionOf(id), reason });
const detail = async (id: string, by: SessionContext = hr) => (await getSubmission(by, id))!;
const page = { size: 25 as const, limit: 25, last: false, exactCount: false };
const money = async () => (await owner.client<{ n: number }[]>`select count(*)::int as n from payroll_individual_txn where tenant_id = ${w.base.tenantId}::uuid`)[0].n;
/** A fixture write the application's own guards refuse, as the owner with triggers off. */
const asFixture = (write: (tx: postgres.TransactionSql) => Promise<unknown>) => owner.client.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  await write(tx);
});
/** A closed payroll opened again (what reopening leaves behind; the reopening itself is not what these tests exercise). */
const reopen = (run: string) => asFixture((tx) => tx`update payroll_batch set status = 'processed', closed_at = null where id = ${run}::uuid`);
/** Paid by the day, at this rate, all year. */
const daily = (employmentId: string, rate: string) => owner.db.insert(schema.compensation).values({ tenantId: w.base.tenantId, employmentId, basicSalary: '3120.00', payMode: 'daily', rateAmount: rate, validFrom: '2024-01-01' });
const perHour = (item: string, rate: number) => owner.db.update(schema.payComponent).set({ rule: { kind: 'per_hour', rate } }).where(eq(schema.payComponent.id, item));
const typed = (amount: string | null, unit: 'days' | 'hours', quantity: string, n = 10) => lineOf(worker.id, comm, amount, { unit, quantity, ...day(n) });
/** Each row as HR reads it: what the check says, or what the transfer stamped. */
const checks = async (id: string) => (await detail(id)).lines.map((l) => l.check && [l.check.problem, l.check.amount]);
const outcomes = async (id: string) => (await detail(id)).lines.map((l) => (l.txnId ? 'transferred' : l.transferError));
const paid = async () => (await w.txns(worker.id)).map((t) => t.amount);
/** Confirmed: 1,000.00 for someone employed all month and 500.00 dated after the leaver's last day. */
async function oneGoodOneBad(): Promise<string> {
  const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '1000.00'), lineOf(leaver.id, comm, '500.00', day(25))] });
  await w.confirm(hr, id);
  await leaves(leaver.id, `${PERIOD}-15`);
  return id;
}

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  w = await submissionWorld();
  comm = await w.payItem('TC_COMM');
  clerk = await w.login('Fictional Clerk');
  hr = await w.login('Fictional Payroll Administrator', 'hr_admin');
  worker = await w.employee('Fictional Worker One');
  leaver = await w.employee('Fictional Worker Two');
  configId = (await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Fictional sites' })).id;
});

/** The clerk's one configuration saved again with something changed. A submission belongs to one configuration (aa66fa72), so
 *  the Pay Items of one submission are all in it. */
const saveConfig = async (over: Partial<Parameters<typeof accessInput>[0]>) => {
  const [{ version }] = await owner.client<{ version: number }[]>`select version from payroll_txn_submission_config where id = ${configId}::uuid`;
  await saveSubmissionConfig(w.admin, { ...accessInput({ appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Fictional sites', ...over }), id: configId, expectedVersion: version });
};
const permit = (...items: string[]) => saveConfig({ componentIds: [comm, ...items] });

describe('6e7d2d2f stage 2: the check says what Individual Transaction would', () => {
  it('gives, for every way a row stops being valid, the reason the writer itself gives, and writes nothing', async () => {
    const companyB = await w.company('Fictional Beta Sdn Bhd');
    const archived = await w.payItem('TC_ARCH'), limited = await w.payItem('TC_LIMIT'), priced = await w.payItem('TC_HOURLY');
    const moved = await w.employee('Fictional Worker Moved'), excluded = await w.employee('Fictional Worker Excluded'), outside = await w.employee('Fictional Worker Outside');
    await permit(archived, limited, priced);
    const rows = [
      { name: 'valid', employee: worker.id, item: comm, reason: null },
      { name: 'left', employee: leaver.id, item: comm, reason: 'afterLastDay' },
      { name: 'moved', employee: moved.id, item: comm, reason: 'otherCompany' },
      { name: 'excluded', employee: excluded.id, item: comm, reason: 'excluded' },
      { name: 'outside', employee: outside.id, item: comm, reason: 'notInRun' },
      { name: 'archived', employee: worker.id, item: archived, reason: 'payItem' },
      { name: 'limited', employee: worker.id, item: limited, reason: 'payItem' },
      { name: 'priced', employee: worker.id, item: priced, reason: 'quantity' },
    ] as const;
    const { id } = await w.send(clerk, { lines: rows.map((r, i) => lineOf(r.employee, r.item, `${10 + i}.00`)) });
    await w.confirm(hr, id);
    const byRow = async (of: (l: Awaited<ReturnType<typeof detail>>['lines'][number]) => unknown) => Object.fromEntries((await detail(id)).lines.map((l, i) => [rows[i].name, of(l)]));
    // Everything is still valid, and the check wrote no payroll row and left the submission as it was.
    const version = await versionOf(id);
    expect(await check(hr, id)).toMatchObject({ state: 'completed' });
    expect(await byRow((l) => l.check)).toEqual(Object.fromEntries(rows.map((r, i) => [r.name, { problem: null, amount: `${10 + i}.00`, sameTxnId: null }])));
    // Only the choice of the payroll itself was saved with the first check (c464e05a).
    expect([await money(), await versionOf(id), await statusOf(id)]).toEqual([0, version + 1, 'confirmed']);

    // The transfer is admitted, and then each row but one stops being valid in its own way before the writer reaches it.
    const { jobId } = await start(hr, id);
    await leaves(leaver.id, `${PERIOD}-05`);
    await owner.db.update(schema.employment).set({ companyId: companyB }).where(eq(schema.employment.id, moved.id));
    await owner.db.insert(schema.payrollExclusion).values({ tenantId: w.base.tenantId, companyId: w.companyA, employmentId: excluded.id, effectiveFrom: `${PERIOD}-01`, reason: 'Fictional exclusion' });
    await owner.db.update(schema.payComponent).set({ archivedAt: new Date() }).where(eq(schema.payComponent.id, archived));
    await asFixture((tx) => tx`update pay_component set applied_company_ids = array[${companyB}::uuid] where id = ${limited}::uuid`);
    await owner.db.update(schema.payComponent).set({ rule: { kind: 'per_hour', rate: 10 } }).where(eq(schema.payComponent.id, priced));
    // A processed run (a draft one collects the row later, whoever it covers) that covers everyone but one.
    const run = await w.run({ status: 'draft' });
    await owner.client`update payroll_batch set scope = ${JSON.stringify({ employmentIds: [worker.id, leaver.id, moved.id, excluded.id] })}::text::jsonb where id = ${run}::uuid`;
    await w.setRun(run, 'processed');
    expect(await runTransfer(jobId)).toMatchObject({ state: 'completed' });
    const expected = Object.fromEntries(rows.map((r) => [r.name, r.reason]));
    // THE WRITER'S answers, row by row…
    expect(await byRow((l) => l.transferError)).toEqual(expected);
    expect(await money()).toBe(1);
    // …and the check's, for the rows left: the same.
    expect(await check(hr, id)).toMatchObject({ state: 'completed' });
    expect(await byRow((l) => (l.check ? l.check.problem : l.txnId ? null : 'unchecked'))).toEqual(expected);
    expect(await money()).toBe(1);
    expect((await detail(id)).check).toMatchObject({ finished: true, rows: 7, valid: { rows: 0, employees: 0, total: '0.00' }, invalid: { rows: 7 } });
    expect(await codeOf(start(hr, id, true))).toBe('checkNoneValid');
  }, 90_000);

  it('shows the price of a row its Pay Item prices, to HR and never to the submitter', async () => {
    const hourly = await w.payItem('TC_HOURLY');
    await owner.db.update(schema.payComponent).set({ rule: { kind: 'per_hour', rate: 10 } }).where(eq(schema.payComponent.id, hourly));
    await permit(hourly);
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, hourly, null, { unit: 'hours', quantity: '3' })] });
    await w.confirm(hr, id);
    await check(hr, id);
    const [mine] = (await detail(id)).lines;
    expect([mine.amount, mine.check]).toEqual([null, { problem: null, amount: '30.00', sameTxnId: null }]);
    const theirs = await detail(id, clerk);
    expect(theirs).toMatchObject({ check: null, checkRunning: false, transferRunning: false, sentUnder: [] });
    expect(theirs.lines[0]).toMatchObject({ amount: null, check: null });
    expect(JSON.stringify(theirs)).not.toContain('30.00');
    for (const table of ['payroll_txn_submission_check', 'payroll_txn_submission_check_line']) {
      expect(await direct(clerk, sql`select 1 from ${sql.identifier(table)}`), table).toHaveLength(0);
      expect(await direct(hr, sql`select 1 from ${sql.identifier(table)}`), table).toHaveLength(1);
    }
    expect(await direct(clerk, sql`select * from app.payroll_txn_submission_jobs(${id}::uuid)`)).toHaveLength(0);
    await transfer(hr, id);
    expect((await w.txns(worker.id)).map((t) => t.amount)).toEqual(['30.00']);
  });

  it('points out a row HR keyed in Individual Transaction meanwhile, without refusing it', async () => {
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00', day(1)), lineOf(worker.id, comm, '20.00', day(2))] });
    await w.confirm(hr, id);
    const { ids: [keyed] } = await createIndividualTxnsBulk(hr, { companyId: w.companyA, payPeriod: PERIOD, employmentIds: [worker.id],
      rows: [{ kind: 'earning', txnDate: `${PERIOD}-03`, amount: 20, componentId: comm, notes: null }] } as never);
    await check(hr, id);
    const x = await detail(id);
    expect(x.check).toMatchObject({ same: 1, valid: { rows: 2 }, invalid: { rows: 0 } });
    expect(x.lines.map((l) => l.check!.sameTxnId)).toEqual([null, keyed]);
  });

  it('is one background job however often it is pressed, seen as running by every payroll administrator', async () => {
    const second = await w.login('Fictional Second Administrator', 'hr_admin');
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00')] });
    expect(await codeOf(check(hr, id))).toBe('notEditable');
    await w.confirm(hr, id);
    const first = await startSubmissionCheck(hr, { id, expectedVersion: await versionOf(id) });
    expect(await startSubmissionCheck(second, { id, expectedVersion: await versionOf(id) })).toEqual({ jobId: first.jobId, existing: true });
    expect(await detail(id, second)).toMatchObject({ checkRunning: true, transferRunning: false });
    expect(await codeOf(start(second, id))).toBe('checkRunning');
    expect(await runTransfer(first.jobId)).toMatchObject({ state: 'completed' });
    expect(await detail(id, second)).toMatchObject({ checkRunning: false, check: { finished: true, checkedBy: hr.name } });
    // A later press checks again.
    expect((await startSubmissionCheck(second, { id, expectedVersion: await versionOf(id) })).jobId).not.toBe(first.jobId);
  });
});

describe('6e7d2d2f stage 2: transferring', () => {
  it('leaves the rows with a problem behind only when HR chooses that, and says how many and how much', async () => {
    const id = await oneGoodOneBad();
    // Its payroll is chosen with the check (c464e05a).
    expect([await codeOf(start(hr, id)), await codeOf(start(hr, id, true))]).toEqual(['cycleRequired', 'cycleRequired']);
    // One sent when its submitter still chose the payroll, and never checked.
    await asFixture((tx) => tx`update payroll_txn_submission set cycle_pending = false where id = ${id}::uuid`);
    expect([await codeOf(start(hr, id)), await codeOf(start(hr, id, true))]).toEqual(['checkFirst', 'checkFirst']);
    await check(hr, id);
    expect((await detail(id)).check).toEqual({ id: await checkIdOf(id), finished: true, checkedBy: hr.name, checkedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/), rows: 2, employees: 2, total: '1500.00',
      valid: { rows: 1, employees: 1, total: '1000.00' }, invalid: { rows: 1, total: '500.00' }, problems: [{ problem: 'afterLastDay', rows: 1 }], same: 0 });
    for (const validOnly of [undefined, false]) expect(await codeOf(start(hr, id, validOnly))).toBe('checkInvalid');
    expect([await money(), await statusOf(id)]).toEqual([0, 'confirmed']);
    const { jobId } = await start(hr, id, true);
    expect(await runTransfer(jobId)).toMatchObject({ state: 'completed' });
    expect((await w.txns(worker.id)).map((t) => t.amount)).toEqual(['1000.00']);
    expect(await w.txns(leaver.id)).toEqual([]);
    const x = await detail(id);
    expect(x).toMatchObject({ status: 'partly_transferred', transferredRows: 1, openRows: 1, check: null });
    expect(x.lines.map((l) => [l.txnId != null, l.transferError])).toEqual([[true, null], [false, 'afterLastDay']]);
    expect(x.history.find((h) => h.action === 'transfer_started')?.counts).toEqual({ rows: 1, leftOut: 1 });
    expect(x.history.find((h) => h.action === 'checked')?.counts).toEqual({ rows: 2, invalid: 1, same: 0 });
  });

  it('takes one of two buttons pressed at the same moment: one check, one transfer, and never a transfer beside a return', async () => {
    const other = await w.login('Fictional Second Administrator', 'hr_admin');
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00')] });
    await w.confirm(hr, id);
    // The payroll is chosen already; two who choose at the same moment are in the c464e05a test.
    await check(hr, id);
    const expectedVersion = await versionOf(id);
    const checks = await Promise.all([hr, other].map((who) => startSubmissionCheck(who, { id, expectedVersion })));
    expect(new Set(checks.map((c) => c.jobId)).size).toBe(1);
    expect(await runTransfer(checks[0].jobId)).toMatchObject({ state: 'completed' });
    const [sent, returned] = await Promise.allSettled([startSubmissionTransfer(hr, { id, expectedVersion, checkId: checks[0].jobId }), decideSubmission(other, { id, expectedVersion, decision: 'return', reason: 'Fictional' })]);
    expect([sent.status, returned.status].sort()).toEqual(['fulfilled', 'rejected']);
    if (sent.status === 'fulfilled') await runTransfer(sent.value.jobId);
    expect([await statusOf(id), await money()]).toEqual(sent.status === 'fulfilled' ? ['transferred', 1] : ['returned', 0]);
  });

  it('needs a check of the submission as it stands: one from before it was returned does not count', async () => {
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00')] });
    await w.confirm(hr, id);
    await check(hr, id);
    await act(hr, id, 'return', 'Fictional: wrong amount');
    const [line] = (await detail(id, clerk)).lines;
    await updateSubmissionLine(clerk, { id, expectedVersion: await versionOf(id), lineId: line.id, line: lineOf(worker.id, comm, '99.00') });
    await submitSubmission(clerk, { id, expectedVersion: await versionOf(id), today: TODAY });
    await w.confirm(hr, id);
    expect((await detail(id)).check).toBeNull();
    expect(await codeOf(start(hr, id))).toBe('checkFirst');
    await transfer(hr, id);
    expect((await w.txns(worker.id)).map((t) => t.amount)).toEqual(['99.00']);
  });

  it('is refused once the payroll closes after the check, and reads Transfer Failed when no row went through', async () => {
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00')] });
    await w.confirm(hr, id);
    await check(hr, id);
    const { jobId } = await start(hr, id);
    const run = await w.run({ status: 'closed' });
    expect(await runTransfer(jobId)).toMatchObject({ state: 'completed' });
    expect(await detail(id)).toMatchObject({ status: 'transfer_failed', transferredRows: 0, openRows: 1, lines: [{ transferError: 'runClosed' }] });
    expect((await detail(id)).history[0]).toMatchObject({ action: 'transfer_failed', counts: { rows: 1, transferred: 0, failed: 1 } });
    // It waits in the review list, and is neither checked nor transferred while the payroll is closed.
    const queue = await listSubmissions(hr, { scope: 'review', openOnly: true, page });
    expect(queue.rows.map((r) => [r.id, r.status])).toEqual([[id, 'transfer_failed']]);
    expect(await codeOf(check(hr, id))).toBe('periodClosed');
    expect(await codeOf(start(hr, id))).toBe('periodClosed');
    // Reopened, it goes through once.
    await reopen(run);
    await transfer(hr, id);
    expect([await statusOf(id), (await w.txns(worker.id)).map((t) => t.amount)]).toEqual(['transferred', ['10.00']]);
  });

  it('records what went through when the transfer is stopped part-way, and never writes those rows again', async () => {
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00', day(1)), lineOf(worker.id, comm, '20.00', day(2))] });
    await w.confirm(hr, id);
    await check(hr, id);
    const { jobId } = await start(hr, id);
    // The first row is written, then the job is stopped.
    const [job] = await owner.client`select * from bulk_job where id = ${jobId}::uuid`;
    const [first] = (await detail(id)).lines;
    await withTenant(hr, (tx) => payrollTxnSubmissionTransferJobHandler.applyStepTx!(tx, hr, job as never, { payload: { lineId: first.id } } as never, new Map()));
    expect((await w.txns(worker.id)).map((t) => t.amount)).toEqual(['10.00']);
    await requestBulkJobCancel(hr, jobId);
    for (let i = 0; i < 40 && await statusOf(id) === 'confirmed'; i++) await runBulkJobTick(owner.client, { handlers: [payrollTxnSubmissionTransferJobHandler] });
    expect(await detail(id)).toMatchObject({ status: 'partly_transferred', transferRunning: false, transferredRows: 1, openRows: 1 });
    // Its end is recorded once, however often the worker repeats it.
    const outcomes = async () => (await detail(id)).history.filter((h) => h.action === 'partly_transferred').length;
    expect(await outcomes()).toBe(1);
    await payrollTxnSubmissionTransferJobHandler.settle!(hr, { ...job, state: 'cancelled' } as never, { fenceTx: async () => {} } as never);
    expect(await outcomes()).toBe(1);
    await transfer(hr, id);
    expect([await statusOf(id), (await w.txns(worker.id)).map((t) => t.amount)]).toEqual(['transferred', ['10.00', '20.00']]);
  });

  it('names the submission of a transferred row, to those who may open it', async () => {
    const { id, reference } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00')] });
    await w.confirm(hr, id);
    await transfer(hr, id);
    const [{ id: txnId }] = await w.txns(worker.id);
    const { ids: [keyed] } = await createIndividualTxnsBulk(hr, { companyId: w.companyA, payPeriod: PERIOD, employmentIds: [worker.id],
      rows: [{ kind: 'earning', txnDate: `${PERIOD}-03`, amount: 5, componentId: comm, notes: null }] } as never);
    expect(await submissionsOfTxns(hr, [txnId, keyed, randomUUID(), 'not-an-id'])).toEqual({ [txnId]: { id, reference } });
    const other = await w.company('Fictional Beta Sdn Bhd');
    expect(await submissionsOfTxns(await w.login('Fictional Beta Administrator', 'hr_admin', { companyId: other, scope: other }), [txnId])).toEqual({});
    expect(await submissionsOfTxns(await w.login('Fictional Colleague'), [txnId])).toEqual({});
  });
});

describe('6e7d2d2f stage 2: the amount that is written', () => {
  it('refuses a typed amount that is not the daily rate times the days, and takes one that is', async () => {
    await daily(worker.id, '120.00');
    // 3 days at RM120.00 are RM360.00.
    const { id } = await w.send(clerk, { lines: [typed('300.00', 'days', '3', 3), typed('360.00', 'days', '3', 10)] });
    await w.confirm(hr, id);
    await check(hr, id);
    expect(await checks(id)).toEqual([['amountDiffers', '360.00'], [null, '360.00']]);
    expect((await detail(id)).check).toMatchObject({ total: '660.00', valid: { rows: 1, total: '360.00' }, invalid: { rows: 1, total: '300.00' }, problems: [{ problem: 'amountDiffers', rows: 1 }] });
    expect(await codeOf(start(hr, id))).toBe('checkInvalid');
    expect(await runTransfer((await start(hr, id, true)).jobId)).toMatchObject({ state: 'completed' });
    expect(await outcomes(id)).toEqual(['amountDiffers', 'transferred']);
    expect(await paid()).toEqual(['360.00']);
  });

  it('refuses it in the transfer as well, when the employee became daily paid after the check', async () => {
    const { id } = await w.send(clerk, { lines: [typed('300.00', 'days', '3')] });
    await w.confirm(hr, id);
    await check(hr, id);
    expect(await checks(id)).toEqual([[null, '300.00']]);
    const { jobId } = await start(hr, id);
    await daily(worker.id, '120.00');
    expect(await runTransfer(jobId)).toMatchObject({ state: 'completed' });
    expect([await statusOf(id), await outcomes(id), await paid()]).toEqual(['transfer_failed', ['amountDiffers'], []]);
  });

  it('refuses a typed amount its Pay Item prices differently since a rule was added, in the check and in the transfer', async () => {
    // 3 hours at RM10.00 are RM30.00.
    const { id } = await w.send(clerk, { lines: [typed('25.00', 'hours', '3', 3), typed('30.00', 'hours', '3', 10)] });
    await w.confirm(hr, id);
    await check(hr, id);
    expect(await checks(id)).toEqual([[null, '25.00'], [null, '30.00']]);
    const { jobId } = await start(hr, id);
    await perHour(comm, 10);
    expect(await runTransfer(jobId)).toMatchObject({ state: 'completed' });
    expect([await outcomes(id), await paid()]).toEqual([['amountDiffers', 'transferred'], ['30.00']]);
    await check(hr, id);
    expect(await checks(id)).toEqual([['amountDiffers', '30.00'], null]);
    expect(await codeOf(start(hr, id, true))).toBe('checkNoneValid');
  });

  it('never tells the submitter the calculated amount, only why the row was refused, even one who administers payroll', async () => {
    await daily(worker.id, '120.00');
    const { id } = await w.send(clerk, { lines: [typed('300.00', 'days', '3'), lineOf(leaver.id, comm, '10.00')] });
    await w.confirm(hr, id);
    await check(hr, id);
    await runTransfer((await start(hr, id, true)).jobId);
    await check(hr, id);
    expect(JSON.stringify(await detail(id))).toContain('360.00');
    const both = await w.secondLogin(clerk, 'hr_admin');
    for (const who of [clerk, both]) {
      const theirs = await detail(id, who);
      expect(theirs.check).toBeNull();
      expect(theirs.lines.map((l) => [l.amount, l.transferError, l.check])).toEqual([['300.00', 'amountDiffers', null], ['10.00', null, null]]);
      expect(JSON.stringify(theirs)).not.toContain('360.00');
    }
  });

  it('refuses a Pay Item linked to Pay Formula Builder after sending, in the transfer and in the check', async () => {
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '50.00')] });
    await w.confirm(hr, id);
    await check(hr, id);
    expect(await checks(id)).toEqual([[null, '50.00']]);
    const { jobId } = await start(hr, id);
    await asFixture((tx) => tx`update pay_component set rule = ${JSON.stringify({ kind: 'formula_builder', formulaId: 'FICTIONAL_LINK', dependencies: [] })}::text::jsonb where id = ${comm}::uuid`);
    expect(await runTransfer(jobId)).toMatchObject({ state: 'completed' });
    expect([await statusOf(id), await outcomes(id), await paid()]).toEqual(['transfer_failed', ['payItem'], []]);
    await check(hr, id);
    expect(await checks(id)).toEqual([['payItem', '50.00']]);
    expect(await codeOf(start(hr, id, true))).toBe('checkNoneValid');
  });

  it('asks for a new check when a price changed after the check HR read', async () => {
    await perHour(comm, 10);
    const { id } = await w.send(clerk, { lines: [typed(null, 'hours', '3')] });
    await w.confirm(hr, id);
    await check(hr, id);
    expect(await checks(id)).toEqual([[null, '30.00']]);
    const { jobId } = await start(hr, id);
    await perHour(comm, 12);
    expect(await runTransfer(jobId)).toMatchObject({ state: 'completed' });
    expect([await statusOf(id), await outcomes(id), await paid()]).toEqual(['transfer_failed', ['priceChanged'], []]);
    // 3 hours at RM12.00 are RM36.00: once that was shown, it is what is written.
    await check(hr, id);
    expect(await checks(id)).toEqual([[null, '36.00']]);
    await runTransfer((await start(hr, id)).jobId);
    expect([await statusOf(id), await paid()]).toEqual(['transferred', ['36.00']]);
  });

  it('does not transfer from a page that shows an earlier check', async () => {
    await perHour(comm, 10);
    const { id } = await w.send(clerk, { lines: [typed(null, 'hours', '3')] });
    await w.confirm(hr, id);
    const { jobId: earlier } = await check(hr, id);
    expect((await detail(id)).check).toMatchObject({ id: earlier, total: '30.00' });
    await perHour(comm, 12);
    const { jobId: current } = await check(await w.login('Fictional Second Administrator', 'hr_admin'), id);
    const from = async (checkId: string | undefined) => startSubmissionTransfer(hr, { id, expectedVersion: await versionOf(id), checkId });
    for (const checkId of [earlier, undefined, 'not-an-id']) expect(await codeOf(from(checkId)), String(checkId)).toBe('checkChanged');
    expect([await statusOf(id), await money()]).toEqual(['confirmed', 0]);
    await runTransfer((await from(current)).jobId);
    expect(await paid()).toEqual(['36.00']);
  });

  it('refuses a row priced above what can be written, and still answers for the others', async () => {
    const hourly = await w.payItem('TC_HOURLY');
    await perHour(hourly, 10);
    await permit(hourly);
    // 2,000,000,000 hours at RM10.00 are RM20,000,000,000.00, above 9,999,999,999.99.
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, hourly, null, { unit: 'hours', quantity: '2000000000' }), lineOf(worker.id, comm, '10.00')] });
    await w.confirm(hr, id);
    expect(await check(hr, id)).toMatchObject({ state: 'completed' });
    expect(await checks(id)).toEqual([['amountTooLarge', null], [null, '10.00']]);
    await runTransfer((await start(hr, id, true)).jobId);
    expect([await outcomes(id), await paid()]).toEqual([['amountTooLarge', 'transferred'], ['10.00']]);
  });

  it('looks for a transaction keyed meanwhile by the amount the row would be written with', async () => {
    await perHour(comm, 10);
    const { id } = await w.send(clerk, { lines: [typed(null, 'hours', '3')] });
    await w.confirm(hr, id);
    const key = async (n: number, quantity: number, amount: number) => (await createIndividualTxnsBulk(hr, { companyId: w.companyA, payPeriod: PERIOD, employmentIds: [worker.id],
      rows: [{ kind: 'earning', txnDate: `${PERIOD}-0${n}`, amount, quantity, unit: 'hours', componentId: comm, notes: null }] } as never)).ids[0];
    const same = async () => { await check(hr, id); return (await detail(id)).lines[0].check!.sameTxnId; };
    // The row is RM30.00: the same 3 hours keyed at another price are not that, RM30.00 for other hours are.
    await key(1, 3, 45);
    expect(await same()).toBeNull();
    const keyed = await key(2, 2, 30);
    expect(await same()).toBe(keyed);
  });

  it('also by the amount the same quantity was saved with before the Rounding of its Pay Item was applied once (80728604)', async () => {
    // 3 hours x 55.5555 is 166.6665: RM166.66 on Exact now, saved as 166.67 before. 166.66 and 166.67 typed are two amounts.
    await perHour(comm, 55.5555);
    const plain = await w.payItem('TC_TYPED');
    await permit(plain);
    const { id } = await w.send(clerk, { lines: [typed(null, 'hours', '3'), lineOf(worker.id, plain, '166.66')] });
    await w.confirm(hr, id);
    const key = async (componentId: string, n: number, quantity: number | null) => (await createIndividualTxnsBulk(hr, { companyId: w.companyA, payPeriod: PERIOD, employmentIds: [worker.id],
      rows: [{ kind: 'earning', txnDate: `${PERIOD}-0${n}`, amount: 166.67, ...(quantity === null ? {} : { quantity, unit: 'hours' }), componentId, notes: null }] } as never)).ids[0];
    const same = async () => { await check(hr, id); return (await detail(id)).lines.map((l) => [l.check!.amount, l.check!.sameTxnId]); };
    await key(plain, 1, null);
    // RM166.67 for other hours is somebody's own figure, and not this row.
    await key(comm, 2, 2);
    expect(await same()).toEqual([['166.66', null], ['166.66', null]]);
    const before = await key(comm, 3, 3);
    expect(await same()).toEqual([['166.66', before], ['166.66', null]]);
    // An entry at exactly today's amount is named first, though it was made later.
    const today = await key(comm, 4, 3);
    await owner.db.update(schema.payrollIndividualTxn).set({ amount: '166.66' }).where(eq(schema.payrollIndividualTxn.id, today));
    expect(await same()).toEqual([['166.66', today], ['166.66', null]]);
  });

  it('checks and transfers a deduction for the payroll cycle HR chose', async () => {
    const deduction = await w.payItem('TC_DEDUCT', 'deduction'), bonus = await w.cycle('Fictional Bonus', 'bonus');
    await permit(deduction);
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, deduction, '40.00')] });
    await w.confirm(hr, id);
    await check(hr, id, bonus);
    expect(await checks(id)).toEqual([[null, '40.00']]);
    await runTransfer((await start(hr, id)).jobId);
    expect(await statusOf(id)).toBe('transferred');
    expect([...await owner.client`select kind::text as kind, amount::text as amount, component_id, intended_cycle_id, source from payroll_individual_txn where employment_id = ${worker.id}::uuid`])
      .toEqual([{ kind: 'deduction', amount: '40.00', component_id: deduction, intended_cycle_id: bonus, source: 'submission' }]);
  });
});

describe('6e7d2d2f stage 2: a transfer that ended before its outcome was recorded', () => {
  /** Its only row is in Individual Transaction, and the administrator who started the transfer lost their access before the end. */
  async function unrecorded(n: number): Promise<{ id: string; jobId: string; gone: SubmissionLogin }> {
    const gone = await w.login(`Fictional Administrator Leaving ${n}`, 'hr_admin');
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, `${10 + n}.00`, day(n))] });
    await w.confirm(gone, id);
    await check(gone, id);
    const { jobId } = await start(gone, id);
    const [job] = await owner.client`select * from bulk_job where id = ${jobId}::uuid`;
    const [line] = (await detail(id)).lines;
    await withTenant(gone, (tx) => payrollTxnSubmissionTransferJobHandler.applyStepTx!(tx, gone, job as never, { payload: { lineId: line.id } } as never, new Map()));
    await owner.db.delete(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId, gone.userId));
    expect(await runTransfer(jobId)).toMatchObject({ state: 'failed' });
    expect(await detail(id)).toMatchObject({ status: 'confirmed', transferRunning: false, transferredRows: 1, openRows: 0 });
    return { id, jobId, gone };
  }
  const said = async (id: string) => owner.client<{ payload: { counts: unknown; notify: boolean; jobId: string } }[]>`select payload from domain_event where aggregate_id = ${id}::uuid and event_type = 'payroll.txn-submission.transferred'`;

  it('is recorded as Transferred, once, by whatever another payroll administrator presses next', async () => {
    const presses: [string, (id: string, jobId: string) => Promise<unknown>][] = [
      ['check', async (id, jobId) => expect(await startSubmissionCheck(hr, { id, expectedVersion: await versionOf(id) })).toEqual({ jobId, existing: true })],
      ['transfer', async (id, jobId) => expect(await start(hr, id)).toEqual({ jobId, existing: true })],
      ['return', async (id) => expect(await act(hr, id, 'return', 'Fictional')).toMatchObject({ status: 'transferred' })],
      ['close the rest', async (id) => expect(await closeRest(hr, id, 'Fictional')).toMatchObject({ closed: 0 })],
    ];
    for (const [i, [name, press]] of presses.entries()) {
      const { id, jobId, gone } = await unrecorded(i + 1);
      // Not for someone who does not administer payroll, nor with an outdated page.
      expect(await codeOf(act(clerk, id, 'return', 'Forged')), name).toBe('forbidden');
      expect(await codeOf(startSubmissionCheck(hr, { id, expectedVersion: 1 })), name).toBe('stale');
      expect(await statusOf(id), name).toBe('confirmed');
      await press(id, jobId);
      const x = await detail(id);
      expect(x, name).toMatchObject({ status: 'transferred', transferredRows: 1, openRows: 0, transferredAt: expect.any(String), decisionReason: null });
      expect(x.history.filter((h) => h.action === 'transferred'), name).toEqual([expect.objectContaining({ actor: hr.name, counts: { rows: 1, transferred: 1, failed: 0 } })]);
      expect((await said(id)).map((e) => e.payload), name).toEqual([expect.objectContaining({ jobId, notify: true, counts: { rows: 1, transferred: 1, failed: 0 } })]);
      expect((await owner.client`select transferred_by from payroll_txn_submission where id = ${id}::uuid`)[0].transferred_by, name).toBe(gone.userId);
      // Once: the next press finds it finished, and nothing is paid twice.
      expect(await codeOf(startSubmissionCheck(hr, { id, expectedVersion: x.version })), name).toBe('notEditable');
      expect(await said(id), name).toHaveLength(1);
      expect(await paid(), name).toHaveLength(i + 1);
    }
  }, 120_000);

  it('stays refused to an administrator who sent it or whose own pay is in it', async () => {
    const { id } = await unrecorded(1);
    const own = await w.secondLogin(clerk, 'hr_admin');
    for (const press of [() => check(own, id), () => start(own, id), () => act(own, id, 'return', 'Fictional'), () => closeRest(own, id, 'Fictional')]) expect(await codeOf(press())).toBe('ownSubmission');
    expect([await statusOf(id), await said(id)]).toEqual(['confirmed', []]);
    // Nor can their other login write a check record directly, which any other payroll administrator may.
    const next = await w.send(clerk, { lines: [lineOf(worker.id, comm, '99.00', day(20))] });
    await w.confirm(hr, next.id);
    const write = (who: SubmissionLogin) => sqlStateOf(direct(who, sql`insert into payroll_txn_submission_check (submission_id, tenant_id, company_id, submitter_user_id, submission_version, job_id, checked_by)
      values (${next.id}::uuid, ${w.base.tenantId}::uuid, ${w.companyA}::uuid, ${clerk.userId}::uuid, 1, gen_random_uuid(), ${who.userId}::uuid)`));
    expect([await write(own), await write(hr)]).toEqual(['42501', 'ok']);
  });
});

describe('6e7d2d2f stage 2: after confirming', () => {
  it('goes back to the submitter while nothing was transferred, and comes back as a new round', async () => {
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00')] });
    await w.confirm(hr, id);
    expect(await codeOf(act(hr, id, 'confirm'))).toBe('notEditable');
    expect(await codeOf(act(hr, id, 'return'))).toBe('reasonRequired');
    await act(hr, id, 'return', 'Fictional: wrong month');
    expect(await detail(id, clerk)).toMatchObject({ status: 'returned', decisionReason: 'Fictional: wrong month', confirmedAt: null });
    await submitSubmission(clerk, { id, expectedVersion: await versionOf(id), today: TODAY });
    expect(await detail(id)).toMatchObject({ status: 'resubmitted', round: 2 });
  });

  it('can be rejected by HR while it is back with its submitter, so one whose submitter left does not stay open', async () => {
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00')] });
    await act(hr, id, 'start');
    await act(hr, id, 'return', 'Fictional: wrong month');
    const colleague = await w.login('Fictional Clerk Who Follows');
    await saveConfig({ appUserId: colleague.userId });
    expect(await codeOf(submitSubmission(clerk, { id, expectedVersion: await versionOf(id), today: TODAY }))).toBe('forbidden');
    for (const decision of ['start', 'confirm', 'return'] as const) expect(await codeOf(act(hr, id, decision, 'Fictional'))).toBe('notEditable');
    expect(await codeOf(act(hr, id, 'reject'))).toBe('reasonRequired');
    expect(await codeOf(act(clerk, id, 'reject', 'Forged'))).toBe('forbidden');
    await act(hr, id, 'reject', 'Fictional: keyed again by a colleague');
    expect(await detail(id, clerk)).toMatchObject({ status: 'rejected', decisionReason: 'Fictional: keyed again by a colleague' });
    for (const s of [hr, clerk]) expect(await sqlStateOf(direct(s, sql`update payroll_txn_submission set status = 'resubmitted', version = version + 1 where id = ${id}::uuid`))).toBe('42501');
  });

  it('cannot go back while a transfer runs, nor once a row was transferred', async () => {
    const id = await oneGoodOneBad();
    await check(hr, id);
    const { jobId } = await start(hr, id, true);
    expect(await detail(id)).toMatchObject({ transferRunning: true });
    expect(await codeOf(act(hr, id, 'return', 'Fictional'))).toBe('transferRunning');
    expect(await codeOf(closeRest(hr, id, 'Fictional'))).toBe('transferRunning');
    expect(await codeOf(check(hr, id))).toBe('transferRunning');
    const back = () => sqlStateOf(direct(hr, sql`update payroll_txn_submission set status = 'returned', version = version + 1 where id = ${id}::uuid`));
    expect(await back()).toBe('42501');
    await runTransfer(jobId);
    expect(await codeOf(act(hr, id, 'return', 'Fictional'))).toBe('alreadyTransferred');
    expect(await back()).toBe('42501');
    expect(await statusOf(id)).toBe('partly_transferred');
  });

  it('lets HR close the rows left over, with a reason, and nothing on it changes again', async () => {
    const id = await oneGoodOneBad();
    // Nothing transferred yet: it is returned, not closed.
    expect(await codeOf(closeRest(hr, id, 'Fictional'))).toBe('notEditable');
    await transfer(hr, id);
    // Closing needs no open payroll: the month may be over.
    const run = await w.run({ status: 'closed' });
    expect(await codeOf(closeRest(hr, id, '  '))).toBe('reasonRequired');
    expect(await codeOf(closeRest(clerk, id, 'Forged'))).not.toBe('ok');
    // Not by a direct update either, unless every row left is closed first, by the person closing it.
    expect(await sqlStateOf(direct(hr, sql`update payroll_txn_submission set rest_closed_at = now(), version = version + 1 where id = ${id}::uuid`))).toBe('42501');
    expect(await sqlStateOf(direct(hr, sql`update payroll_txn_submission_line set closed_reason = 'x', closed_at = now(), closed_by = ${clerk.userId}::uuid where submission_id = ${id}::uuid and txn_id is null`))).toBe('42501');
    expect(await closeRest(hr, id, 'Fictional: paid by cheque')).toMatchObject({ closed: 1 });
    const x = await detail(id);
    expect(x).toMatchObject({ status: 'partly_transferred', restClosedAt: expect.any(String), transferredRows: 1, openRows: 0 });
    expect(x.lines.map((l) => l.closedReason)).toEqual([null, 'Fictional: paid by cheque']);
    expect(x.history[0]).toMatchObject({ action: 'rest_closed', reason: 'Fictional: paid by cheque', actor: hr.name });
    expect(await detail(id, clerk)).toMatchObject({ lines: [{ closedReason: null }, { closedReason: 'Fictional: paid by cheque' }] });

    // The end: no check, transfer, return or second closing, by the service or directly, even with the row valid again.
    await leaves(leaver.id, null);
    await reopen(run);
    for (const again of [() => check(hr, id), () => start(hr, id, true), () => closeRest(hr, id, 'Again'), () => act(hr, id, 'return', 'Again')]) expect(await codeOf(again())).toMatch(/^(notEditable|alreadyTransferred)$/);
    const [, closed] = x.lines;
    expect(await sqlStateOf(direct(hr, sql`update payroll_txn_submission_line set closed_at = null, closed_by = null, closed_reason = null where id = ${closed.id}::uuid`))).toBe('42501');
    expect(await sqlStateOf(direct(hr, sql`update payroll_txn_submission set rest_closed_at = null, version = version + 1 where id = ${id}::uuid`))).toBe('42501');
    expect(await w.txns(leaver.id)).toEqual([]);
    const ids = async (openOnly: boolean) => (await listSubmissions(hr, { scope: 'review', openOnly, page })).rows.map((r) => [r.id, r.restClosed]);
    expect([await ids(true), await ids(false)]).toEqual([[], [[id, true]]]);
    // The closed row sent again in a new submission is not a possible duplicate; the transferred one is.
    const next = await w.send(clerk, { lines: [lineOf(leaver.id, comm, '500.00', day(25)), lineOf(worker.id, comm, '1000.00')] });
    expect((await detail(next.id)).lines.map((l) => l.duplicateOf != null)).toEqual([false, true]);
  });

  it('refuses the new steps on one\'s own submission, on one with one\'s own pay, and to anyone who does not administer payroll', async () => {
    const second = await w.login('Fictional Second Administrator', 'hr_admin');
    await giveSubmissionAccess(w.admin, { appUserId: hr.userId, companyIds: [w.companyA], componentIds: [comm] });
    const own = await w.send(hr, { lines: [lineOf(worker.id, comm, '10.00', day(1))] });
    const paid = await w.send(clerk, { lines: [lineOf(hr.employmentId, comm, '11.00', day(2))] });
    for (const x of [own, paid]) await w.confirm(second, x.id);
    for (const [x, code] of [[own, 'ownSubmission'], [paid, 'ownPay']] as const) {
      for (const step of [() => check(hr, x.id), () => start(hr, x.id, true), () => closeRest(hr, x.id, 'Fictional')]) expect(await codeOf(step()), code).toBe(code);
    }
    for (const step of [() => check(clerk, paid.id), () => start(clerk, paid.id, true), () => closeRest(clerk, paid.id, 'Forged')]) expect(await codeOf(step())).toBe('forbidden');
    const stranger = await w.login('Fictional Stranger');
    for (const step of [() => check(stranger, paid.id), () => start(stranger, paid.id, true), () => closeRest(stranger, paid.id, 'Forged')]) expect(await codeOf(step())).toBe('notFound');
    // A check of one's own submission cannot be written directly either.
    expect(await sqlStateOf(direct(hr, sql`insert into payroll_txn_submission_check (submission_id, tenant_id, company_id, submitter_user_id, submission_version, job_id, checked_by)
      values (${own.id}::uuid, ${w.base.tenantId}::uuid, ${w.companyA}::uuid, ${hr.userId}::uuid, 1, gen_random_uuid(), ${hr.userId}::uuid)`))).toBe('42501');
    expect(await money()).toBe(0);
  });
});

describe('6e7d2d2f stage 2: what applied when it was sent', () => {
  it('keeps the configuration and Pay Items of each round, whatever is changed later, and who watched an earlier round', async () => {
    const bonus = await w.payItem('TC_BONUS');
    const made = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
    await addSubmissionLine(clerk, { id: made.id, expectedVersion: await versionOf(made.id), line: lineOf(worker.id, comm, '10.00') });
    await submitSubmission(clerk, { id: made.id, expectedVersion: await versionOf(made.id), today: TODAY });
    await w.confirm(hr, made.id);
    await act(hr, made.id, 'return', 'Fictional');
    await saveConfig({ name: 'Fictional sites renamed', componentIds: [comm, bonus] });
    const first = { round: 1, name: 'Fictional sites', masters: [] as string[], payItems: ['TC_COMM'] };
    expect((await detail(made.id)).sentUnder).toEqual([first]);
    await submitSubmission(clerk, { id: made.id, expectedVersion: await versionOf(made.id), today: TODAY });
    expect((await detail(made.id)).sentUnder).toEqual([{ round: 2, name: 'Fictional sites renamed', masters: [], payItems: ['TC_BONUS', 'TC_COMM'] }, first]);
    // Sent before 10690, when a configuration also had Master Persons: their names stay with that round.
    await owner.client`update payroll_txn_submission_config_use set masters = ${JSON.stringify([{ userId: clerk.userId, name: 'Fictional Coordinator' }])}::text::jsonb where submission_id = ${made.id}::uuid and round = 1`;
    expect((await detail(made.id)).sentUnder[1]).toEqual({ ...first, masters: ['Fictional Coordinator'] });
    expect((await detail(made.id, clerk)).sentUnder).toEqual([]);
  });
});
