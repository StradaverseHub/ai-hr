/** Board c464e05a — Payroll > Transaction Submission: HR chooses the payroll cycle when the rows are checked, and the submitter
 * neither sets nor sees one (core/payroll-txn-submission.ts, core/payroll-txn-submission-transfer.ts, migration 10760), against
 * the real database and under each person's own session. Fictional people, companies and amounts only.
 *
 *  - NOT CHOSEN YET NEVER BECOMES THE REGULAR PAYROLL: no cycle on a submission has always meant the regular payroll, so an
 *    undecided one is kept out of Individual Transaction by the service, by the transfer's own steps, and by the database for a
 *    raw update as the web version before this one makes it;
 *  - WHAT IS CHOSEN is where every row goes; another choice makes the earlier check useless; rows still open after a part
 *    transfer may go into another cycle; what HR chose survives a return;
 *  - WHO: a payroll administrator who may review the submission. Not its submitter, not another company's administrator, not a
 *    cycle of another company, not two at once, and never an AI agent run;
 *  - THE SUBMITTER can send while any payroll of the month takes transactions, and finds no cycle in anything they are given. */
import { eq, sql } from 'drizzle-orm';
import type postgres from 'postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { REGULAR_PAYROLL } from '../lib/payroll-txn-submission-model';
import {
  addSubmissionLine, createSubmission, decideSubmission, getSubmission, listSubmissions, payrollTxnSubmissionTransferJobHandler, saveSubmissionHeader, startSubmissionCheck,
  startSubmissionTransfer, submissionEntry, submissionMonthOpen, submitSubmission,
} from '../packs/payroll/service';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { PERIOD, TODAY, check, checkIdOf, codeOf, giveSubmissionAccess, lineOf, runTransfer, sqlStateOf, statusOf, submissionWorld, transfer, versionOf, type SubmissionLogin, type SubmissionWorld } from './helpers/payroll-submission-config';

let w: SubmissionWorld;
let comm: string, configId: string, monthly: string, bonus: string;
let clerk: SubmissionLogin, hr: SubmissionLogin;
let worker: { id: string; code: string; name: string }, leaver: typeof worker;
const direct = (s: SessionContext, statement: ReturnType<typeof sql>) => withTenant(s, (tx) => tx.execute(statement));
const day = (n: number) => ({ txnDate: `${PERIOD}-${String(n).padStart(2, '0')}` });
const detail = async (id: string, by: SessionContext = hr) => (await getSubmission(by, id))!;
const page = { size: 25 as const, limit: 25, last: false, exactCount: false };
/** What is stored: the cycle, and whether it is still to be chosen. */
const stored = async (id: string) => { const [x] = await owner.client`select payroll_cycle_id as cycle, cycle_pending as pending from payroll_txn_submission where id = ${id}::uuid`; return [x.cycle, x.pending]; };
const written = async () => (await owner.client<{ amount: string; cycle: string | null }[]>`select amount::text as amount, intended_cycle_id as cycle from payroll_individual_txn where tenant_id = ${w.base.tenantId}::uuid order by payroll_individual_txn.amount`)
  .map((t) => [t.amount, t.cycle]);
const chosen = async (id: string) => (await detail(id)).history.filter((h) => h.action === 'cycle_chosen').map((h) => [h.cycleName, h.actor]);
/** A fixture write the application's own guards refuse, as the owner with triggers off. */
const asFixture = (write: (tx: postgres.TransactionSql) => Promise<unknown>) => owner.client.begin(async (tx) => { await tx`set local session_replication_role = replica`; await write(tx); });
const confirmed = async (...lines: ReturnType<typeof lineOf>[]) => { const { id } = await w.send(clerk, { lines: lines.length ? lines : [lineOf(worker.id, comm, '10.00')] }); await w.confirm(hr, id); return id; };
const start = async (by: SessionContext, id: string, checkId?: string, validOnly = false) => startSubmissionTransfer(by, { id, expectedVersion: await versionOf(id), checkId: checkId ?? await checkIdOf(id), validOnly });

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  w = await submissionWorld();
  comm = await w.payItem('CY_COMM');
  clerk = await w.login('Fictional Clerk');
  hr = await w.login('Fictional Payroll Administrator', 'hr_admin');
  [worker, leaver] = [await w.employee('Fictional Worker One'), await w.employee('Fictional Worker Two')];
  ({ id: configId } = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Fictional sites' }));
  [monthly, bonus] = [await w.cycle('Fictional Monthly', 'regular'), await w.cycle('Fictional Bonus', 'bonus')];
});

describe('c464e05a: a submission without a chosen payroll cycle', () => {
  it('is not transferred by the service, nor by a raw update as the web version before this one makes it', async () => {
    const id = await confirmed();
    expect(await stored(id)).toEqual([null, true]);
    expect(await codeOf(start(hr, id))).toBe('cycleRequired');
    // That version reads no cycle, takes it for the regular payroll, and starts its transfer with these two statements.
    const old = (more: ReturnType<typeof sql>) => sqlStateOf(direct(hr, sql`update payroll_txn_submission set status = status, transfer_job_id = gen_random_uuid(), version = version + 1, updated_at = now()${more} where id = ${id}::uuid`));
    expect(await old(sql``)).toBe('42501');
    // Neither by calling it chosen in the same breath: the company has a cycle for its regular payroll, so none is not a choice.
    expect(await old(sql`, cycle_pending = false`)).toBe('42501');
    expect([await stored(id), await written(), await statusOf(id)]).toEqual([[null, true], [], 'confirmed']);
    // The control: the same statement passes once a cycle was chosen.
    await check(hr, id, bonus);
    expect(await old(sql``)).toBe('ok');
  });

  it('is left alone by a transfer that is running already', async () => {
    const id = await confirmed(lineOf(worker.id, comm, '10.00', day(1)), lineOf(worker.id, comm, '20.00', day(2)));
    await check(hr, id, monthly);
    const { jobId } = await start(hr, id);
    await asFixture((tx) => tx`update payroll_txn_submission set payroll_cycle_id = null, cycle_pending = true where id = ${id}::uuid`);
    const [job] = await owner.client`select * from bulk_job where id = ${jobId}::uuid`;
    const [line] = (await detail(id)).lines;
    const step = await withTenant(hr, (tx) => payrollTxnSubmissionTransferJobHandler.applyStepTx!(tx, hr, job as never, { payload: { lineId: line.id } } as never, new Map()));
    expect(step).toMatchObject({ result: { o: 'skipped' } });
    expect(await written()).toEqual([]);
  });

  it('is what every new submission is, whatever cycles the company has', async () => {
    const companies = { none: await w.company('Fictional None Sdn Bhd'), one: await w.company('Fictional One Sdn Bhd'), other: await w.company('Fictional Other Sdn Bhd') };
    const only = await w.cycle('Fictional Only', 'regular', companies.one), commission = await w.cycle('Fictional Commission', 'bonus', companies.other);
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: Object.values(companies), componentIds: [comm] });
    const of = async (companyId: string, amount: string) => {
      const e = await w.employee('Fictional Worker Elsewhere', companyId);
      const { id } = await w.send(clerk, { companyId, lines: [lineOf(e.id, comm, amount)] });
      expect(await stored(id)).toEqual([null, true]);
      await w.confirm(hr, id);
      return id;
    };
    // No cycles: there is only the regular payroll, stored as before.
    const none = await of(companies.none, '1.00');
    expect((await detail(none)).choices).toEqual({ regular: 'open', offersRegular: true, cycles: [] });
    await transfer(hr, none);
    expect([await stored(none), await chosen(none)]).toEqual([[null, false], [[null, hr.name]]]);
    // One: it is named by the page, and never assumed by the service.
    const one = await of(companies.one, '2.00');
    expect(await codeOf(check(hr, one))).toBe('cycleRequired');
    expect(await codeOf(check(hr, one, REGULAR_PAYROLL))).toBe('cycleRequired');
    await transfer(hr, one, only);
    // Several without a regular one: the regular payroll stands beside them.
    const other = await of(companies.other, '3.00');
    expect(await codeOf(check(hr, other))).toBe('cycleRequired');
    await transfer(hr, other, REGULAR_PAYROLL);
    const second = await of(companies.other, '4.00');
    await transfer(hr, second, commission);
    expect(await written()).toEqual([['1.00', null], ['2.00', only], ['3.00', null], ['4.00', commission]]);
  });
});

describe('c464e05a: what HR chooses', () => {
  it('is where every row goes; another choice makes the earlier check useless, and the same one changes nothing', async () => {
    const id = await confirmed(lineOf(worker.id, comm, '10.00', day(1)), lineOf(leaver.id, comm, '20.00', day(2)));
    const before = await versionOf(id);
    const first = await check(hr, id, monthly);
    expect([await stored(id), await versionOf(id), (await detail(id)).check?.id]).toEqual([[monthly, false], before + 1, first.jobId]);
    // The same again, named or not: checked again, nothing to record.
    const again = await check(hr, id, monthly), unnamed = await check(hr, id);
    expect([await versionOf(id), await chosen(id)]).toEqual([before + 1, [['Fictional Monthly', hr.name]]]);
    expect(new Set([first.jobId, again.jobId, unnamed.jobId]).size).toBe(3);
    // Another one: the check that HR sees is no longer about it.
    const { jobId } = await startSubmissionCheck(hr, { id, expectedVersion: await versionOf(id), payrollCycleId: bonus });
    expect([await stored(id), await versionOf(id)]).toEqual([[bonus, false], before + 2]);
    expect(await codeOf(startSubmissionCheck(hr, { id, expectedVersion: before + 2, payrollCycleId: monthly }))).toBe('checkRunning');
    expect(await codeOf(start(hr, id, unnamed.jobId))).toBe('checkRunning');
    await runTransfer(jobId);
    expect(await codeOf(start(hr, id, unnamed.jobId))).toBe('checkChanged');
    expect(await written()).toEqual([]);
    await runTransfer((await start(hr, id, jobId)).jobId);
    expect([await statusOf(id), await written()]).toEqual(['transferred', [['10.00', bonus], ['20.00', bonus]]]);
    expect(await chosen(id)).toEqual([['Fictional Bonus', hr.name], ['Fictional Monthly', hr.name]]);
  });

  it('can be another cycle for the rows that are still open after a part transfer', async () => {
    const id = await confirmed(lineOf(worker.id, comm, '1000.00', day(1)), lineOf(leaver.id, comm, '500.00', day(25)));
    const leaves = (on: string | null) => owner.db.update(schema.employment).set({ terminatedOn: on }).where(eq(schema.employment.id, leaver.id));
    await leaves(`${PERIOD}-15`);
    await check(hr, id, monthly);
    await runTransfer((await start(hr, id, undefined, true)).jobId);
    expect([await statusOf(id), await written()]).toEqual(['partly_transferred', [['1000.00', monthly]]]);
    await leaves(null);
    await check(hr, id, bonus);
    await runTransfer((await start(hr, id)).jobId);
    expect([await statusOf(id), await written()]).toEqual(['transferred', [['500.00', bonus], ['1000.00', monthly]]]);
    // Nothing is left to choose for.
    expect(await codeOf(check(hr, id, monthly))).toBe('notEditable');
    expect(await sqlStateOf(direct(hr, sql`update payroll_txn_submission set payroll_cycle_id = ${monthly}::uuid, version = version + 1 where id = ${id}::uuid`))).toBe('42501');
  });

  it('is kept when the submission is returned and sent again', async () => {
    const id = await confirmed();
    await check(hr, id, bonus);
    await decideSubmission(hr, { id, expectedVersion: await versionOf(id), decision: 'return', reason: 'Fictional: another amount' });
    await saveSubmissionHeader(clerk, { id, expectedVersion: await versionOf(id), payPeriod: PERIOD, description: 'Fictional: corrected' });
    await submitSubmission(clerk, { id, expectedVersion: await versionOf(id), today: TODAY });
    expect(await detail(id)).toMatchObject({ status: 'resubmitted', cyclePending: false, cycleId: bonus, cycle: 'Fictional Bonus' });
    await w.confirm(hr, id);
    await transfer(hr, id);
    expect(await written()).toEqual([['10.00', bonus]]);
  });

  it('is chosen again when its cycle is no longer in use', async () => {
    const id = await confirmed();
    await check(hr, id, bonus);
    await owner.db.update(schema.payrollCycle).set({ archivedAt: new Date() }).where(eq(schema.payrollCycle.id, bonus));
    expect(await detail(id)).toMatchObject({ periodState: 'cycleEnded', cycle: 'Fictional Bonus', choices: { cycles: [{ id: monthly }] } });
    expect([await codeOf(start(hr, id)), await codeOf(check(hr, id)), await codeOf(check(hr, id, bonus))]).toEqual(['cycle', 'cycle', 'cycle']);
    await transfer(hr, id, monthly);
    expect(await written()).toEqual([['10.00', monthly]]);
  });

  it('is asked for beside the open payrolls only', async () => {
    const id = await confirmed();
    await w.run({ status: 'closed', runType: 'bonus', cycleId: bonus });
    expect((await detail(id)).choices?.cycles).toEqual(expect.arrayContaining([{ id: bonus, name: 'Fictional Bonus', state: 'closed' }, { id: monthly, name: 'Fictional Monthly', state: 'open' }]));
    expect(await codeOf(check(hr, id, bonus))).toBe('periodClosed');
    expect(await stored(id)).toEqual([null, true]);
    await transfer(hr, id, monthly);
    expect(await written()).toEqual([['10.00', monthly]]);
  });

  it('is found in HR\'s list by its name, and before it is made', async () => {
    const undecided = await confirmed(), decided = await confirmed(lineOf(worker.id, comm, '11.00'));
    await check(hr, decided, bonus);
    const list = async (filter: object) => (await listSubmissions(hr, { scope: 'review', page, ...filter })).rows.map((r) => [r.id, r.cyclePending, r.cycle]);
    expect(await list({})).toEqual([[decided, false, 'Fictional Bonus'], [undecided, true, null]]);
    expect(await list({ cyclePending: true })).toEqual([[undecided, true, null]]);
    expect(await list({ cycleName: 'Fictional Bonus' })).toEqual([[decided, false, 'Fictional Bonus']]);
  });
});

describe('c464e05a: who chooses it', () => {
  it('is one payroll administrator at a time: the second page is out of date', async () => {
    const second = await w.login('Fictional Second Administrator', 'hr_admin'), id = await confirmed();
    const expectedVersion = await versionOf(id);
    const pressed = await Promise.allSettled([startSubmissionCheck(hr, { id, expectedVersion, payrollCycleId: monthly }), startSubmissionCheck(second, { id, expectedVersion, payrollCycleId: bonus })]);
    expect(pressed.map((p) => (p.status === 'fulfilled' ? 'started' : (p.reason as { code?: string }).code)).sort()).toEqual(['stale', 'started']);
    expect([await stored(id), (await chosen(id)).length]).toEqual([[pressed[0].status === 'fulfilled' ? monthly : bonus, false], 1]);
  });

  it('is nobody who does not administer payroll for the company, and no cycle of another company', async () => {
    const companyB = await w.company('Fictional Beta Sdn Bhd'), foreign = await w.cycle('Fictional Beta Monthly', 'regular', companyB);
    const elsewhere = await w.login('Fictional Beta Administrator', 'hr_admin', { companyId: companyB, scope: companyB }), colleague = await w.login('Fictional Colleague');
    const id = await confirmed(), before = await versionOf(id);
    for (const who of [elsewhere, colleague, clerk]) expect(['notFound', 'forbidden', 'ownSubmission'], who.name).toContain(await codeOf(check(who, id, monthly)));
    for (const raw of [foreign, 'not-an-id', w.companyA]) expect(await codeOf(check(hr, id, raw)), raw).toBe('cycle');
    // Straight at the table: no row for the others, and the guard for those who see it.
    const put = (who: SessionContext, cycle: string | null, pending: boolean) => sqlStateOf(direct(who, sql`update payroll_txn_submission set payroll_cycle_id = ${cycle}::uuid, cycle_pending = ${pending}, version = version + 1 where id = ${id}::uuid`));
    for (const who of [elsewhere, colleague]) await put(who, monthly, false);
    expect(await put(clerk, monthly, false)).toBe('42501');
    expect(await put(hr, foreign, false)).toBe('42501');
    // No cycle is not a choice where one of them is for the regular payroll, and a named one is not "not chosen".
    expect(await put(hr, null, false)).toBe('42501');
    expect(await put(hr, monthly, true)).not.toBe('ok');
    expect([await stored(id), await versionOf(id)]).toEqual([[null, true], before]);
    // The control: what the service writes for HR. While a check of it runs it stays as it is.
    const { jobId } = await startSubmissionCheck(hr, { id, expectedVersion: before, payrollCycleId: monthly });
    expect(await put(hr, bonus, false)).toBe('42501');
    await runTransfer(jobId);
    expect(await put(hr, bonus, false)).toBe('ok');
    expect(await put(hr, null, true)).toBe('42501');
  });

  it('is never someone with their own pay in it, nor its submitter under another login', async () => {
    const paid = await w.login('Fictional Administrator Paid', 'hr_admin'), again = await w.secondLogin(clerk, 'hr_admin');
    const id = await confirmed(lineOf(paid.employmentId, comm, '10.00'));
    expect([await codeOf(check(paid, id, monthly)), await codeOf(check(again, id, monthly))]).toEqual(['ownPay', 'ownSubmission']);
    for (const who of [paid, again]) expect(await sqlStateOf(direct(who, sql`update payroll_txn_submission set payroll_cycle_id = ${monthly}::uuid, cycle_pending = false, version = version + 1 where id = ${id}::uuid`)), who.name).toBe('42501');
    expect(await stored(id)).toEqual([null, true]);
  });

  it('is never an AI agent run, whoever it runs for', async () => {
    const id = await confirmed();
    const attempts: [string, ReturnType<typeof sql>][] = [
      ['choosing it', sql`update payroll_txn_submission set payroll_cycle_id = ${monthly}::uuid, cycle_pending = false, version = version + 1 where id = ${id}::uuid`],
      ['calling it chosen', sql`update payroll_txn_submission set cycle_pending = false where id = ${id}::uuid`],
      ['writing its history', sql`insert into payroll_txn_submission_action (tenant_id, submission_id, company_id, submitter_user_id, action, actor_user_id, actor_name, round, cycle_name)
        values (${w.base.tenantId}::uuid, ${id}::uuid, ${w.companyA}::uuid, ${clerk.userId}::uuid, 'cycle_chosen', ${hr.userId}::uuid, 'Fictional', 1, 'Fictional Monthly')`],
    ];
    const asAgent = (statement: ReturnType<typeof sql>) => sqlStateOf(withTenant(hr, async (tx) => { await tx.execute(sql`select set_config('app.ai_agent_acting', '{"v":1}', true)`); await tx.execute(statement); }));
    for (const [what, statement] of attempts) expect(await asAgent(statement), what).toBe('42501');
    // Chosen by a person, it is not changed by one either.
    await check(hr, id, monthly);
    expect(await asAgent(sql`update payroll_txn_submission set payroll_cycle_id = ${bonus}::uuid, version = version + 1 where id = ${id}::uuid`)).toBe('42501');
    expect([await stored(id), await chosen(id)]).toEqual([[monthly, false], [['Fictional Monthly', hr.name]]]);
    // The control: the same statement by the person passes.
    expect(await sqlStateOf(direct(hr, sql`update payroll_txn_submission set payroll_cycle_id = ${bonus}::uuid, version = version + 1 where id = ${id}::uuid`))).toBe('ok');
  });
});

describe('c464e05a: the submitter', () => {
  it('sets no cycle: a page from before this, or a forged request, is refused and changes nothing', async () => {
    const header = { configId, companyId: w.companyA, payPeriod: PERIOD };
    for (const payrollCycleId of [monthly, REGULAR_PAYROLL, 'anything']) {
      expect(await codeOf(createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY, payrollCycleId } as never))).toBe('stale');
      expect(await codeOf(addSubmissionLine(clerk, { header: { ...header, payrollCycleId }, today: TODAY, line: lineOf(worker.id, comm, '1.00') } as never))).toBe('stale');
    }
    expect(await owner.client`select 1 from payroll_txn_submission`).toHaveLength(0);
    const { id } = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
    expect(await codeOf(saveSubmissionHeader(clerk, { id, expectedVersion: await versionOf(id), payPeriod: PERIOD, payrollCycleId: monthly } as never))).toBe('stale');
    // "Not chosen" cannot be turned into the regular payroll from their side, on a draft or later.
    expect(await sqlStateOf(direct(clerk, sql`update payroll_txn_submission set cycle_pending = false where id = ${id}::uuid`))).toBe('42501');
    expect(await stored(id)).toEqual([null, true]);
  });

  it('is told nothing of what HR chose: not in the pages\' data, the history or the tables behind it', async () => {
    const id = await confirmed();
    await check(hr, id, bonus);
    const mine = await detail(id, clerk);
    expect(mine).toMatchObject({ cyclePending: null, cycleId: null, cycle: null, choices: null, monthOpen: true, periodState: 'open' });
    const [listed] = (await listSubmissions(clerk, { scope: 'mine', page })).rows;
    expect(listed).toMatchObject({ id, cyclePending: null, cycle: null });
    const entry = await submissionEntry(clerk, { configId, companyId: w.companyA, payPeriod: PERIOD });
    for (const given of [mine, listed, entry]) for (const secret of ['Fictional Bonus', 'Fictional Monthly', bonus, monthly, 'cycle_chosen']) expect(JSON.stringify(given)).not.toContain(secret);
    // The history entry is not theirs to read, nor to write.
    const actions = async (who: SessionContext) => (await direct(who, sql`select action from payroll_txn_submission_action where submission_id = ${id}::uuid order by created_at`)).map((r) => r.action);
    expect(await actions(hr)).toContain('cycle_chosen');
    expect(await actions(clerk)).toEqual((await actions(hr)).filter((a) => a !== 'cycle_chosen'));
    const write = (who: SubmissionLogin, action: string, name: string | null) => sqlStateOf(direct(who, sql`insert into payroll_txn_submission_action (tenant_id, submission_id, company_id, submitter_user_id, action, actor_user_id, actor_name, round, cycle_name)
      values (${w.base.tenantId}::uuid, ${id}::uuid, ${w.companyA}::uuid, ${clerk.userId}::uuid, ${action}, ${who.userId}::uuid, 'Fictional', 1, ${name})`));
    expect([await write(clerk, 'cycle_chosen', 'Forged'), await write(clerk, 'saved', null), await write(hr, 'cycle_chosen', 'Fictional Bonus')]).toEqual(['42501', 'ok', 'ok']);
    // A cycle's name belongs to that entry only.
    expect(await write(hr, 'confirmed', 'Fictional Bonus')).toBe('23514');
  });

  it('starts, moves and sends one while any payroll of the month takes transactions, and is refused once all are closed', async () => {
    const { id } = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY }), later = await createSubmission(clerk, { companyId: w.companyA, payPeriod: '2026-12', today: TODAY });
    await addSubmissionLine(clerk, { id, expectedVersion: await versionOf(id), line: lineOf(worker.id, comm, '10.00') });
    const open = () => submissionMonthOpen(clerk, { companyId: w.companyA, payPeriod: PERIOD });
    await w.run({ status: 'closed', cycleId: monthly });
    expect([await open(), (await detail(id, clerk)).monthOpen]).toEqual([true, true]);
    expect(await codeOf(createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY }))).toBe('ok');
    const run = await w.run({ status: 'processing', runType: 'bonus', cycleId: bonus });
    for (const status of ['processing', 'closed'] as const) {
      await w.setRun(run, status);
      expect([await open(), (await detail(id, clerk)).monthOpen], status).toEqual([false, false]);
      expect(await codeOf(createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY })), status).toBe('periodClosed');
      expect(await codeOf(saveSubmissionHeader(clerk, { id: later.id, expectedVersion: await versionOf(later.id), payPeriod: PERIOD })), status).toBe('periodClosed');
      expect(await codeOf(submitSubmission(clerk, { id, expectedVersion: await versionOf(id), today: TODAY })), status).toBe('periodClosed');
    }
    await asFixture((tx) => tx`update payroll_batch set status = 'processed', closed_at = null where id = ${run}::uuid`);
    await submitSubmission(clerk, { id, expectedVersion: await versionOf(id), today: TODAY });
    expect(await statusOf(id)).toBe('submitted');
  });

  it('goes on with a draft from before this: it keeps its cycle, and of several the newest is continued', async () => {
    const make = async (cycle: string | null, hours: number) => {
      const { id } = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
      await asFixture((tx) => tx`update payroll_txn_submission set payroll_cycle_id = ${cycle}::uuid, cycle_pending = false, created_at = now() - make_interval(hours => ${hours}::int) where id = ${id}::uuid`);
      return id;
    };
    const older = await make(monthly, 3), newest = await make(bonus, 1);
    await make(null, 5);
    expect((await submissionEntry(clerk, { configId, companyId: w.companyA, payPeriod: PERIOD }))?.draft?.id).toBe(newest);
    const saved = await addSubmissionLine(clerk, { header: { configId, companyId: w.companyA, payPeriod: PERIOD }, today: TODAY, line: lineOf(worker.id, comm, '10.00') });
    expect(saved).toMatchObject({ started: false, state: { id: newest } });
    await submitSubmission(clerk, { id: newest, expectedVersion: await versionOf(newest), today: TODAY });
    await w.confirm(hr, newest);
    // HR finds the cycle it was sent for already chosen, and may still take another one.
    expect(await detail(newest)).toMatchObject({ cyclePending: false, cycle: 'Fictional Bonus' });
    await transfer(hr, newest);
    expect([await written(), await stored(older)]).toEqual([[['10.00', bonus]], [monthly, false]]);
  });

  it('may still name a cycle through the web version before this one, which does not know the new column', async () => {
    const { id } = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
    const named = (cycle: string) => sqlStateOf(direct(clerk, sql`update payroll_txn_submission set payroll_cycle_id = ${cycle}::uuid, version = version + 1 where id = ${id}::uuid`));
    expect(await named(await w.cycle('Fictional Elsewhere', 'regular', await w.company('Fictional Gamma Sdn Bhd')))).toBe('42501');
    expect(await stored(id)).toEqual([null, true]);
    expect([await named(bonus), await stored(id)]).toEqual(['ok', [bonus, false]]);
  });
});
