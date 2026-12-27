/** Board 6e7d2d2f, plan revision 2, stage 1 — the payroll month and cycle, separation of duties and the transfer
 * (core/payroll-txn-submission.ts, core/payroll-txn-submission-transfer.ts, lib/payroll-collecting-run.ts, migration 10480),
 * against the real database and under each person's own session. Fictional people, companies and amounts only.
 *
 *  - CYCLE: the cycle chosen on the submission reaches the payroll writer. Before revision 2 it was dropped and the money
 *    landed in the regular run; here a row for a bonus cycle lands in that cycle's run and in no other;
 *  - CLOSED AND PROCESSING: refused at create, header change, submit, confirm and transfer, and row by row when the run
 *    closes after the transfer was admitted; a processed run takes the row and is marked for recalculation. The submission
 *    service and the Individual Transaction writer give the same answer because they call the same rule;
 *  - DUTIES: nobody takes any review action on their own submission or on one with their own pay, matched by person, by the
 *    service or by a direct status change;
 *  - NEVER TWICE: a second press, a step run again, a row already written, a deleted Individual Transaction row and a retry
 *    after a partial transfer all leave one transaction per row. */
import { and, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import {
  addSubmissionLine, addSubmissionReviewer, createIndividualTxnsBulk, createSubmission, decideSubmission, deleteIndividualTxn, getSubmission, importSubmissionLines,
  payrollTxnSubmissionTransferJobHandler, removeSubmissionReviewer, saveSubmissionHeader, startSubmissionTransfer, submissionCompanySettings, submissionPeriodChoices,
  submitSubmission, updateSubmissionLine,
} from '../packs/payroll/service';
import { dispatchNotifications } from '../core/notifications';
import { REGULAR_PAYROLL } from '../lib/payroll-txn-submission-model';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, setModule } from './harness';
import { PERIOD, TODAY, check, codeOf, giveSubmissionAccess, lineOf, runTransfer, sqlStateOf, statusOf, submissionWorld, transfer, versionOf, type SubmissionLogin, type SubmissionWorld } from './helpers/payroll-submission-config';

let w: SubmissionWorld;
let comm: string;
let clerk: SubmissionLogin, hr: SubmissionLogin;
let worker: { id: string; code: string; name: string };
const direct = (s: SessionContext, statement: ReturnType<typeof sql>) => withTenant(s, (tx) => tx.execute(statement));
const day = (n: number) => ({ txnDate: `${PERIOD}-${String(n).padStart(2, '0')}` });

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  w = await submissionWorld();
  comm = await w.payItem('TC_COMM');
  clerk = await w.login('Fictional Clerk');
  hr = await w.login('Fictional Payroll Administrator', 'hr_admin');
  worker = await w.employee('Fictional Worker One');
  await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm] });
});

describe('6e7d2d2f: the payroll cycle chosen on the submission', () => {
  it('is required when the company has cycles, and puts the money in that cycle\'s run', async () => {
    const monthly = await w.cycle('Fictional Monthly', 'regular'), bonusCycle = await w.cycle('Fictional Commission', 'bonus', w.companyA, 'COM');
    const regularRun = await w.run({ status: 'processed', cycleId: monthly });
    const bonusRun = await w.run({ status: 'processed', runType: 'bonus', cycleId: bonusCycle });
    expect(await submissionPeriodChoices(clerk, { companyId: w.companyA, payPeriod: PERIOD })).toEqual({ regular: 'processed', offersRegular: false,
      cycles: expect.arrayContaining([{ id: monthly, name: 'Fictional Monthly', state: 'processed' }, { id: bonusCycle, name: 'Fictional Commission', state: 'processed' }]) });
    expect(await codeOf(createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY }))).toBe('cycleRequired');
    // A cycle of another company is not one of this company's.
    const elsewhere = await w.cycle('Fictional Elsewhere', 'regular', await w.company('Fictional Gamma Sdn Bhd'));
    expect(await codeOf(createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, payrollCycleId: elsewhere, today: TODAY }))).toBe('cycle');

    const { id } = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, payrollCycleId: bonusCycle, today: TODAY });
    // In the file a different cycle is refused with its row number; the cycle's name, its code or a blank is this one.
    const csv = ['Employee ID,Pay Cycle,Pay Item,Effective Date,Amount', `${worker.code},Fictional Monthly,TC_COMM,${PERIOD}-01,1.00`, `${worker.code},fictional commission,TC_COMM,${PERIOD}-02,2.00`,
      `${worker.code},COM,TC_COMM,${PERIOD}-03,3.00`, `${worker.code},,TC_COMM,${PERIOD}-04,4.00`].join('\n');
    expect(await importSubmissionLines(clerk, { id, expectedVersion: await versionOf(id), csvText: csv })).toMatchObject({ added: 3, errors: [{ rowNumber: 2, problems: ['cycle'] }] });
    await submitSubmission(clerk, { id, expectedVersion: await versionOf(id), today: TODAY });
    expect((await getSubmission(hr, id))!).toMatchObject({ cycle: 'Fictional Commission', periodState: 'processed' });
    await w.confirm(hr, id);
    expect(await transfer(hr, id)).toMatchObject({ state: 'completed' });
    expect(await statusOf(id)).toBe('transferred');
    const written = await w.txns(worker.id);
    expect(written.map((t) => t.amount).sort()).toEqual(['2.00', '3.00', '4.00']);
    // Every row is in the commission run, none in the regular one, and only the commission run asks to be calculated again.
    expect([...new Set(written.map((t) => t.batch_id))]).toEqual([bonusRun]);
    expect([...new Set(written.map((t) => t.intended_cycle_id))]).toEqual([bonusCycle]);
    const marks = await owner.client<{ id: string; marked: boolean }[]>`select id, needs_recalc_at is not null as marked from payroll_batch where id = any (${[regularRun, bonusRun]}::uuid[])`;
    expect(Object.fromEntries(marks.map((m) => [m.id, m.marked]))).toEqual({ [regularRun]: false, [bonusRun]: true });
  });

  it('offers the regular payroll to a company whose cycles are all for something else', async () => {
    const commission = await w.cycle('Fictional Commission', 'bonus');
    const regularRun = await w.run({ status: 'processed' });
    await w.run({ status: 'closed', runType: 'bonus', cycleId: commission });
    expect(await submissionPeriodChoices(clerk, { companyId: w.companyA, payPeriod: PERIOD })).toEqual({ regular: 'processed', offersRegular: true,
      cycles: [{ id: commission, name: 'Fictional Commission', state: 'closed' }] });
    // It is chosen, never assumed.
    expect(await codeOf(createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY }))).toBe('cycleRequired');
    expect(await codeOf(createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, payrollCycleId: commission, today: TODAY }))).toBe('periodClosed');
    const { id } = await w.send(clerk, { payrollCycleId: REGULAR_PAYROLL, lines: [lineOf(worker.id, comm, '10.00')] });
    expect((await getSubmission(hr, id))!).toMatchObject({ cycleId: null, cycle: null, periodState: 'processed' });
    await w.confirm(hr, id);
    expect(await transfer(hr, id)).toMatchObject({ state: 'completed' });
    expect((await w.txns(worker.id)).map((t) => [t.amount, t.batch_id, t.intended_cycle_id])).toEqual([['10.00', regularRun, null]]);
    // A draft can be moved to it as well.
    const draft = await createSubmission(clerk, { companyId: w.companyA, payPeriod: '2026-12', payrollCycleId: commission, today: TODAY });
    await saveSubmissionHeader(clerk, { id: draft.id, expectedVersion: await versionOf(draft.id), payPeriod: '2026-12', payrollCycleId: REGULAR_PAYROLL });
    expect((await getSubmission(clerk, draft.id))!).toMatchObject({ cycleId: null, choices: { offersRegular: true } });
    // Once the company has a regular cycle, that is the choice, for a draft kept without one too.
    await addSubmissionLine(clerk, { id: draft.id, expectedVersion: await versionOf(draft.id), line: lineOf(worker.id, comm, '11.00', { txnDate: '2026-12-01' }) });
    await w.cycle('Fictional Monthly', 'regular');
    expect(await codeOf(createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, payrollCycleId: REGULAR_PAYROLL, today: TODAY }))).toBe('cycleRequired');
    expect(await codeOf(submitSubmission(clerk, { id: draft.id, expectedVersion: await versionOf(draft.id), today: TODAY }))).toBe('cycleRequired');
  });

  it('can be changed with the month while the submission is a draft or returned, and not after', async () => {
    const monthly = await w.cycle('Fictional Monthly', 'regular'), bonusCycle = await w.cycle('Fictional Commission', 'bonus');
    const { id } = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, payrollCycleId: monthly, today: TODAY });
    await addSubmissionLine(clerk, { id, expectedVersion: await versionOf(id), line: lineOf(worker.id, comm, '10.00') });
    const [line] = (await getSubmission(clerk, id))!.lines;
    // A row is changed in place: the same row, not a new one.
    await updateSubmissionLine(clerk, { id, expectedVersion: await versionOf(id), lineId: line.id, line: lineOf(worker.id, comm, '15.50', day(12)) });
    expect((await getSubmission(clerk, id))!.lines.map((l) => [l.id, l.lineNo, l.amount, l.txnDate])).toEqual([[line.id, line.lineNo, '15.50', `${PERIOD}-12`]]);
    expect(await codeOf(updateSubmissionLine(clerk, { id, expectedVersion: 1, lineId: line.id, line: lineOf(worker.id, comm, '1.00') }))).toBe('stale');
    expect(await codeOf(saveSubmissionHeader(clerk, { id, expectedVersion: await versionOf(id), payPeriod: PERIOD, payrollCycleId: null }))).toBe('cycleRequired');
    await saveSubmissionHeader(clerk, { id, expectedVersion: await versionOf(id), payPeriod: '2026-12', payrollCycleId: bonusCycle, description: 'Fictional' });
    expect((await getSubmission(clerk, id))!).toMatchObject({ payPeriod: '2026-12', cycleId: bonusCycle, cycle: 'Fictional Commission', description: 'Fictional' });
    await submitSubmission(clerk, { id, expectedVersion: await versionOf(id), today: TODAY });
    expect(await codeOf(saveSubmissionHeader(clerk, { id, expectedVersion: await versionOf(id), payPeriod: PERIOD, payrollCycleId: monthly }))).toBe('notEditable');
    // Neither the submitter nor HR can move a sent submission to another month or cycle directly.
    for (const who of [clerk, hr]) expect(await sqlStateOf(direct(who, sql`update payroll_txn_submission set payroll_cycle_id = ${monthly}::uuid, version = version + 1 where id = ${id}::uuid`))).toBe('42501');
  });
});

describe('6e7d2d2f: a closed or processing payroll', () => {
  it('is refused when a submission is created, moved to it, sent, confirmed and transferred', async () => {
    const make = async (n: number) => {
      const { id } = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
      await addSubmissionLine(clerk, { id, expectedVersion: await versionOf(id), line: lineOf(worker.id, comm, `${n}.00`, day(n)) });
      return id;
    };
    const send = async (id: string) => submitSubmission(clerk, { id, expectedVersion: await versionOf(id), today: TODAY });
    const draft = await make(1), sent = await make(2), reviewing = await make(3), confirmed = await make(4);
    const later = await createSubmission(clerk, { companyId: w.companyA, payPeriod: '2026-12', today: TODAY });
    for (const id of [sent, reviewing, confirmed]) await send(id);
    await decideSubmission(hr, { id: reviewing, expectedVersion: await versionOf(reviewing), decision: 'start' });
    await w.confirm(hr, confirmed);
    const run = await w.run({ status: 'processing' });
    for (const status of ['processing', 'closed'] as const) {
      await w.setRun(run, status);
      expect((await submissionPeriodChoices(clerk, { companyId: w.companyA, payPeriod: PERIOD }))!.regular, status).toBe(status);
      expect(await codeOf(createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY })), status).toBe('periodClosed');
      expect(await codeOf(saveSubmissionHeader(clerk, { id: later.id, expectedVersion: await versionOf(later.id), payPeriod: PERIOD })), status).toBe('periodClosed');
      expect(await codeOf(send(draft)), status).toBe('periodClosed');
      expect(await codeOf(decideSubmission(hr, { id: reviewing, expectedVersion: await versionOf(reviewing), decision: 'confirm' })), status).toBe('periodClosed');
      expect(await codeOf(startSubmissionTransfer(hr, { id: confirmed, expectedVersion: await versionOf(confirmed) })), status).toBe('periodClosed');
      expect((await getSubmission(hr, confirmed))!.periodState, status).toBe(status);
    }
    expect(await w.txns(worker.id)).toEqual([]);
    // Another month of the company is not affected, and HR can still return what can no longer be confirmed.
    expect((await submissionPeriodChoices(clerk, { companyId: w.companyA, payPeriod: '2026-12' }))!.regular).toBe('open');
    await decideSubmission(hr, { id: reviewing, expectedVersion: await versionOf(reviewing), decision: 'return', reason: 'Fictional: use December' });
    expect(await statusOf(reviewing)).toBe('returned');
    // The Individual Transaction screen's own save refuses the same month: one rule, not two.
    await expect(createIndividualTxnsBulk(hr, { companyId: w.companyA, payPeriod: PERIOD, employmentIds: [worker.id],
      rows: [{ kind: 'earning', txnDate: `${PERIOD}-10`, amount: 5, componentId: comm, notes: null }] } as never)).rejects.toThrow();
  });

  it('refuses the rows when the payroll closes between the start of the transfer and the write', async () => {
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00')] });
    await w.confirm(hr, id);
    const { jobId: checkId } = await check(hr, id);
    const { jobId } = await startSubmissionTransfer(hr, { id, expectedVersion: await versionOf(id), checkId });
    await w.run({ status: 'closed' });
    expect(await runTransfer(jobId)).toMatchObject({ state: 'completed' });
    expect(await w.txns(worker.id)).toEqual([]);
    // No row went through: Transfer Failed (stage 2), not silently Confirmed.
    expect((await getSubmission(hr, id))!).toMatchObject({ status: 'transfer_failed', lines: [{ txnId: null, transferError: 'runClosed' }] });
  });

  it('accepts a processed payroll that is still open and marks it for recalculation', async () => {
    const run = await w.run({ status: 'processed' });
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00')] });
    await w.confirm(hr, id);
    await transfer(hr, id);
    expect(await statusOf(id)).toBe('transferred');
    expect((await w.txns(worker.id)).map((t) => [t.amount, t.batch_id])).toEqual([['10.00', run]]);
    const [marked] = await owner.client<{ marked: boolean; people: string[] }[]>`select needs_recalc_at is not null as marked, recalc_employment_ids as people from payroll_batch where id = ${run}::uuid`;
    expect(marked).toEqual({ marked: true, people: [worker.id] });
  });
});

describe('6e7d2d2f: separation of duties', () => {
  const ALL = ['start', 'return', 'reject', 'confirm'] as const;
  /** Put a submission in the review state each decision starts from, as another administrator. */
  const other = () => w.login('Fictional Other Administrator', 'hr_admin');

  it('refuses every review action on one\'s own submission, by the service and in the database', async () => {
    await giveSubmissionAccess(w.admin, { appUserId: hr.userId, companyIds: [w.companyA], componentIds: [comm] });
    const second = await other();
    const { id } = await w.send(hr, { lines: [lineOf(worker.id, comm, '10.00')] });
    for (const decision of ALL) expect(await codeOf(decideSubmission(hr, { id, expectedVersion: await versionOf(id), decision, reason: 'Fictional' })), decision).toBe('ownSubmission');
    expect(await sqlStateOf(direct(hr, sql`update payroll_txn_submission set status = 'in_review', version = version + 1 where id = ${id}::uuid`))).toBe('42501');
    await decideSubmission(second, { id, expectedVersion: await versionOf(id), decision: 'start' });
    for (const next of ['returned', 'rejected', 'confirmed']) {
      expect(await sqlStateOf(direct(hr, sql`update payroll_txn_submission set status = ${next}, version = version + 1 where id = ${id}::uuid`)), next).toBe('42501');
    }
    await decideSubmission(second, { id, expectedVersion: await versionOf(id), decision: 'confirm' });
    expect(await codeOf(startSubmissionTransfer(hr, { id, expectedVersion: await versionOf(id) }))).toBe('ownSubmission');
    // Stamping their own row as transferred is refused too.
    expect(await sqlStateOf(direct(hr, sql`update payroll_txn_submission_line set txn_id = gen_random_uuid(), transferred_at = now() where submission_id = ${id}::uuid`))).toBe('42501');
    expect(await transfer(second, id)).toMatchObject({ state: 'completed' });
    expect(await statusOf(id)).toBe('transferred');
  });

  it('refuses every review action to someone whose own pay is in the submission, whichever employment the row names', async () => {
    // The reviewer's second employment: another company, another Employee ID, the same person.
    const beta = await w.company('Fictional Beta Sdn Bhd');
    const [second] = await owner.db.insert(schema.employment).values({ tenantId: w.base.tenantId, companyId: beta, personId: hr.personId, hiredOn: '2025-01-01', employeeCode: 'TC-SECOND' })
      .returning({ id: schema.employment.id });
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [beta], componentIds: [comm] });
    const colleague = await other();
    const sent = await w.send(clerk, { companyId: beta, lines: [lineOf(second.id, comm, '10.00')] });
    expect((await getSubmission(hr, sent.id))!).toMatchObject({ ownPay: true, canReview: false });
    for (const decision of ALL) expect(await codeOf(decideSubmission(hr, { id: sent.id, expectedVersion: await versionOf(sent.id), decision, reason: 'Fictional' })), decision).toBe('ownPay');
    expect(await sqlStateOf(direct(hr, sql`update payroll_txn_submission set status = 'in_review', version = version + 1 where id = ${sent.id}::uuid`))).toBe('42501');
    await w.confirm(colleague, sent.id);
    expect(await codeOf(startSubmissionTransfer(hr, { id: sent.id, expectedVersion: await versionOf(sent.id) }))).toBe('ownPay');
    expect(await sqlStateOf(direct(hr, sql`update payroll_txn_submission set status = 'transferred', version = version + 1 where id = ${sent.id}::uuid`))).toBe('42501');
    expect(await transfer(colleague, sent.id)).toMatchObject({ state: 'completed' });
    // A submission without their pay is theirs to review.
    const clean = await w.send(clerk, { lines: [lineOf(worker.id, comm, '11.00')] });
    await w.confirm(hr, clean.id);
    expect(await statusOf(clean.id)).toBe('confirmed');
  });

  it('takes someone with two logins for the one person they are', async () => {
    // The clerk's other login administers payroll.
    const clerkAsAdmin = await w.secondLogin(clerk, 'hr_admin');
    const colleague = await other(), otherClerk = await w.login('Fictional Other Clerk');
    const own = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00', day(1))] });
    expect((await getSubmission(clerkAsAdmin, own.id))!).toMatchObject({ mine: false, ownSubmission: true, canReview: false });
    expect((await getSubmission(colleague, own.id))!).toMatchObject({ mine: false, ownSubmission: false, canReview: true });
    for (const decision of ALL) expect(await codeOf(decideSubmission(clerkAsAdmin, { id: own.id, expectedVersion: await versionOf(own.id), decision, reason: 'Fictional' })), decision).toBe('ownSubmission');
    expect(await sqlStateOf(direct(clerkAsAdmin, sql`update payroll_txn_submission set status = 'in_review', version = version + 1 where id = ${own.id}::uuid`))).toBe('42501');
    await w.confirm(colleague, own.id);
    expect(await codeOf(startSubmissionTransfer(clerkAsAdmin, { id: own.id, expectedVersion: await versionOf(own.id) }))).toBe('ownSubmission');
    expect(await sqlStateOf(direct(clerkAsAdmin, sql`update payroll_txn_submission set status = 'transferred', version = version + 1 where id = ${own.id}::uuid`))).toBe('42501');
    expect(await sqlStateOf(direct(clerkAsAdmin, sql`update payroll_txn_submission_line set txn_id = gen_random_uuid(), transferred_at = now() where submission_id = ${own.id}::uuid`))).toBe('42501');
    expect([await statusOf(own.id), await w.txns(worker.id)]).toEqual(['confirmed', []]);
    // Their own pay in someone else's submission is theirs under either login.
    await giveSubmissionAccess(w.admin, { appUserId: otherClerk.userId, companyIds: [w.companyA], componentIds: [comm] });
    const paid = await w.send(otherClerk, { lines: [lineOf(clerk.employmentId, comm, '20.00', day(2))] });
    expect((await getSubmission(clerkAsAdmin, paid.id))!).toMatchObject({ ownSubmission: false, ownPay: true, canReview: false });
    for (const decision of ALL) expect(await codeOf(decideSubmission(clerkAsAdmin, { id: paid.id, expectedVersion: await versionOf(paid.id), decision, reason: 'Fictional' })), decision).toBe('ownPay');
    expect(await sqlStateOf(direct(clerkAsAdmin, sql`update payroll_txn_submission set status = 'in_review', version = version + 1 where id = ${paid.id}::uuid`))).toBe('42501');
    // Two logins without a person are not taken for one another.
    const clean = await w.send(otherClerk, { lines: [lineOf(worker.id, comm, '30.00', day(3))] });
    await owner.db.update(schema.appUser).set({ personId: null }).where(inArray(schema.appUser.id, [otherClerk.userId, clerkAsAdmin.userId]));
    await decideSubmission(clerkAsAdmin, { id: clean.id, expectedVersion: await versionOf(clean.id), decision: 'start' });
    expect(await statusOf(clean.id)).toBe('in_review');
  });

  it('refuses a row for the submitter themself', async () => {
    const { id } = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
    expect(await codeOf(addSubmissionLine(clerk, { id, expectedVersion: await versionOf(id), line: lineOf(clerk.employmentId, comm, '10.00') }))).toBe('lines');
    const csv = ['Employee ID,Pay Item,Effective Date,Amount', `${clerk.code},TC_COMM,${PERIOD}-05,10.00`].join('\n');
    expect(await importSubmissionLines(clerk, { id, expectedVersion: await versionOf(id), csvText: csv })).toMatchObject({ added: 0, errors: [{ rowNumber: 2, problems: ['self'] }] });
  });
});

describe('6e7d2d2f: a row is never transferred twice', () => {
  const linesOf = async (id: string) => (await getSubmission(hr, id))!.lines;

  it('writes one transaction when the button is pressed twice and when a step runs again', async () => {
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00', day(1)), lineOf(worker.id, comm, '20.00', day(2))] });
    await w.confirm(hr, id);
    expect(await codeOf(decideSubmission(hr, { id, expectedVersion: await versionOf(id), decision: 'confirm' }))).toBe('notEditable');
    const { jobId: checkId } = await check(hr, id);
    const version = await versionOf(id);
    const pressed = await Promise.all([1, 2].map(() => startSubmissionTransfer(hr, { id, expectedVersion: version, checkId })));
    expect(new Set(pressed.map((p) => p.jobId)).size).toBe(1);
    expect(await runTransfer(pressed[0].jobId)).toMatchObject({ state: 'completed' });
    const before = await w.txns(worker.id);
    expect(before.map((t) => t.amount)).toEqual(['10.00', '20.00']);
    // The same step again (the job's worker lost its answer and repeats it): nothing is written.
    const [job] = await owner.client`select * from bulk_job where id = ${pressed[0].jobId}::uuid`;
    for (const line of await linesOf(id)) {
      const outcome = await withTenant(hr, (tx) => payrollTxnSubmissionTransferJobHandler.applyStepTx!(tx, hr, job as never, { payload: { lineId: line.id } } as never, new Map()));
      expect(outcome).toMatchObject({ result: { o: 'skipped' } });
    }
    expect(await w.txns(worker.id)).toEqual(before);
    expect(await codeOf(startSubmissionTransfer(hr, { id, expectedVersion: await versionOf(id) }))).toBe('notEditable');
  });

  it('finds the transaction an interrupted attempt already wrote, instead of writing it again', async () => {
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00')] });
    await w.confirm(hr, id);
    const [line] = await linesOf(id);
    // The transaction exists with this row as its source, while the row itself was never stamped.
    const { ids: [written] } = await createIndividualTxnsBulk(hr, { companyId: w.companyA, payPeriod: PERIOD, employmentIds: [worker.id],
      rows: [{ kind: 'earning', txnDate: `${PERIOD}-10`, amount: 10, componentId: comm, notes: null, source: 'submission', sourceRef: line.id }] } as never);
    expect(await transfer(hr, id)).toMatchObject({ state: 'completed' });
    expect((await w.txns(worker.id)).map((t) => t.id)).toEqual([written]);
    expect((await linesOf(id))[0].txnId).toBe(written);
    expect(await statusOf(id)).toBe('transferred');
  });

  it('does not write a row again after HR deletes its transaction, nor when the rest is transferred later', async () => {
    const leaver = await w.employee('Fictional Worker Two');
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00', day(1)), lineOf(leaver.id, comm, '20.00', day(25))] });
    await w.confirm(hr, id);
    await owner.db.update(schema.employment).set({ terminatedOn: `${PERIOD}-15` }).where(eq(schema.employment.id, leaver.id));
    await transfer(hr, id);
    expect(await statusOf(id)).toBe('partly_transferred');
    const [first] = await w.txns(worker.id);
    const shown = async (who: SessionContext) => (await getSubmission(who, id))!.lines.map((l) => [l.txnId != null, l.txnRemoved]);
    expect(await shown(hr)).toEqual([[true, false], [false, false]]);
    await deleteIndividualTxn(hr, { id: first.id });
    expect(await w.txns(worker.id)).toEqual([]);
    // Both pages say it was removed, instead of going on calling it transferred.
    for (const who of [hr, clerk]) expect(await shown(who)).toEqual([[true, true], [false, false]]);
    // Nobody else learns it, even with the rows' ids: not a colleague, not another company's payroll administrator.
    const [gone, open] = (await linesOf(id)).map((l) => l.id);
    const removed = async (who: SessionContext) => (await direct(who, sql`select app.payroll_txn_submission_removed(${id}::uuid, array[${gone}::uuid, ${open}::uuid]) as id`)).map((r) => r.id);
    const companyB = await w.company('Fictional Other Employer');
    const others = [await w.login('Fictional Colleague'), await w.login('Fictional Other Administrator', 'hr_admin', { companyId: companyB, scope: companyB })];
    for (const who of [hr, clerk]) expect(await removed(who)).toEqual([gone]);
    for (const who of others) expect(await removed(who)).toEqual([]);
    // The stamp stays and cannot be taken off, so the row does not come back.
    expect(await sqlStateOf(direct(hr, sql`update payroll_txn_submission_line set txn_id = null, transferred_at = null where submission_id = ${id}::uuid and txn_id is not null`))).toBe('42501');
    await owner.db.update(schema.employment).set({ terminatedOn: null }).where(eq(schema.employment.id, leaver.id));
    await transfer(hr, id);
    expect(await statusOf(id)).toBe('transferred');
    expect(await w.txns(worker.id)).toEqual([]);
    expect((await w.txns(leaver.id)).map((t) => t.amount)).toEqual(['20.00']);
  });

  it('keeps a row in its own submission: moving it to a draft to send it again is refused', async () => {
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00')] });
    const draft = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
    expect(await sqlStateOf(direct(clerk, sql`update payroll_txn_submission_line set submission_id = ${draft.id}::uuid where submission_id = ${id}::uuid`))).toBe('42501');
  });
});

describe('6e7d2d2f: who is told', () => {
  const told = async (kind: string) => (await owner.client<{ e: string }[]>`select recipient_employment_id as e from notification where tenant_id = ${w.base.tenantId}::uuid
    and kind = ${`payroll.txn-submission.${kind}`} order by e`).map((r) => r.e);
  const dispatch = async () => { await dispatchNotifications(await entitledCtx(w.base), {}); };

  it('tells every payroll administrator of the company when nobody is chosen, the chosen one when there is one, and only the submitter of each outcome', async () => {
    await setModule(w.base.tenantId, 'notifications', 'active');
    const second = await w.login('Fictional Second Administrator', 'hr_admin', { scope: w.companyA });
    const elsewhere = await w.company('Fictional Beta Sdn Bhd');
    const otherCompany = await w.login('Fictional Other Company Administrator', 'hr_admin', { companyId: elsewhere, scope: elsewhere });
    const master = await w.login('Fictional Coordinator');
    // Stored as a Master Person before 10690 (aa66fa72): the role ended, so they are told nothing.
    await owner.client`insert into payroll_txn_submission_config_master (config_id, tenant_id, app_user_id) select id, tenant_id, ${master.userId}::uuid from payroll_txn_submission_config`;
    // The seeded administrator has no person of their own, so cannot be told; the two with an employment can.
    const everyone = [hr.employmentId, second.employmentId].sort();
    const candidates = (await submissionCompanySettings(hr, w.companyA)).candidates.map((c) => c.appUserId);
    expect(candidates).toEqual(expect.arrayContaining([hr.userId, second.userId]));
    expect(candidates).not.toContain(otherCompany.userId);
    await w.send(clerk, { lines: [lineOf(worker.id, comm, '1.00', day(1))] });
    await dispatch();
    expect(await told('submitted')).toEqual(everyone);

    await addSubmissionReviewer(hr, { companyId: w.companyA, appUserId: second.userId });
    const { id } = await w.send(clerk, { lines: [lineOf(worker.id, comm, '2.00', day(2))] });
    await dispatch();
    expect(await told('submitted')).toEqual([...everyone, second.employmentId].sort());

    // The chosen administrator loses the role: they are not told, and everyone who administers payroll is again.
    await owner.db.delete(schema.roleAssignment).where(and(eq(schema.roleAssignment.appUserId, second.userId), eq(schema.roleAssignment.role, 'hr_admin')));
    await w.send(clerk, { lines: [lineOf(worker.id, comm, '3.00', day(3))] });
    await dispatch();
    expect(await told('submitted')).toEqual([...everyone, second.employmentId, hr.employmentId].sort());
    const { recipients } = await submissionCompanySettings(hr, w.companyA);
    expect(recipients.map((r) => [r.appUserId, r.active])).toEqual([[second.userId, false]]);
    await removeSubmissionReviewer(hr, { reviewerId: recipients[0].id });

    // Outcomes go to the submitter only.
    await w.confirm(hr, id);
    await transfer(hr, id);
    await dispatch();
    expect(await told('transferred')).toEqual([clerk.employmentId]);
    const links = await owner.client<{ link_path: string }[]>`select distinct link_path from notification where kind = 'payroll.txn-submission.transferred' and tenant_id = ${w.base.tenantId}::uuid`;
    expect(links.map((l) => l.link_path)).toEqual([`/payroll/my-transaction-submission/${id}`]);
  });

  it('tells the others as well when the only one chosen could not review it', async () => {
    await setModule(w.base.tenantId, 'notifications', 'active');
    const second = await w.login('Fictional Second Administrator', 'hr_admin', { scope: w.companyA });
    const clerkAsAdmin = await w.secondLogin(clerk, 'hr_admin');
    const everyone = [hr.employmentId, second.employmentId].sort();
    // The one chosen has their own pay in it.
    await addSubmissionReviewer(second, { companyId: w.companyA, appUserId: hr.userId });
    await w.send(clerk, { lines: [lineOf(hr.employmentId, comm, '1.00', day(1))] });
    await dispatch();
    expect(await told('submitted')).toEqual(everyone);
    // Without it, only the one chosen is told.
    await w.send(clerk, { lines: [lineOf(worker.id, comm, '2.00', day(2))] });
    await dispatch();
    expect(await told('submitted')).toEqual([...everyone, hr.employmentId].sort());
    // The one chosen is the submitter, under their other login: the submitter is not told, the others are.
    await removeSubmissionReviewer(second, { reviewerId: (await submissionCompanySettings(second, w.companyA)).recipients[0].id });
    await addSubmissionReviewer(second, { companyId: w.companyA, appUserId: clerkAsAdmin.userId });
    await w.send(clerk, { lines: [lineOf(worker.id, comm, '3.00', day(3))] });
    await dispatch();
    expect(await told('submitted')).toEqual([...everyone, hr.employmentId, ...everyone].sort());
  });
});
