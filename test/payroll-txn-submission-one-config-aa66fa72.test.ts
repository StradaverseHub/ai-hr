/** Board aa66fa72, stage 1 — a submission belongs to one configuration, and that one alone says which employees, which Pay
 * Items and until when (core/payroll-txn-submission.ts, migration 10690), against the real database and under the person's own
 * session. Fictional people, companies and amounts only; every day is fixed, never today.
 *
 *  - FORGED: another person's configuration, one of another company, a switched-off one, an employee or a Pay Item outside the
 *    one the submission belongs to is refused when a row is typed, changed, imported and sent, and by the database itself;
 *  - NEVER COMBINED: with A (Pay Item A, Department X) and B (Pay Item B, Department Y), Pay Item A for an employee of Y is
 *    refused under both, and moving the draft from A to B does not let A's rows through;
 *  - AN EMPLOYEE WHO LEAVES THE CONFIGURATION after a row was saved stops the submission, is named with the row, and the rest
 *    can be sent once that row is removed;
 *  - THE CUT-OFF DAY: on the day in time; the day after refused, or accepted and marked Late, as the configuration says; one
 *    HR returned is accepted again and marked Late (D2); day 31 is the last day of a shorter month. */
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import {
  SubmissionError, addSubmissionLine, createSubmission, decideSubmission, getSubmission, importSubmissionLines, removeSubmissionLines, saveSubmissionConfig, saveSubmissionHeader,
  setSubmissionConfigActive, submissionAccess, submitSubmission, updateSubmissionLine,
} from '../packs/payroll/service';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { PERIOD, TODAY, accessInput, codeOf, giveSubmissionAccess, lineOf, sqlStateOf, statusOf, submissionWorld, versionOf, type SubmissionLogin, type SubmissionWorld } from './helpers/payroll-submission-config';

let w: SubmissionWorld;
let companyB: string, itemA: string, itemB: string, x: string, y: string;
let hr: SubmissionLogin, clerk: SubmissionLogin, other: SubmissionLogin;
let inX: { id: string; code: string; name: string }, inY: typeof inX;
let A: { id: string; version: number }, B: { id: string; version: number };
const direct = <T extends Record<string, unknown>>(s: SessionContext, statement: ReturnType<typeof sql>) => withTenant(s, (tx) => tx.execute<T>(statement));
const place = (employmentId: string, departmentId: string) => owner.db.insert(schema.assignment)
  .values({ tenantId: w.base.tenantId, employmentId, departmentId, employmentType: 'full_time', validFrom: '2024-01-01' });
const move = (employmentId: string, departmentId: string) => owner.db.update(schema.assignment).set({ departmentId }).where(eq(schema.assignment.employmentId, employmentId));

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  w = await submissionWorld();
  companyB = await w.company('Fictional One Config B Sdn Bhd');
  [itemA, itemB] = [await w.payItem('OC_A'), await w.payItem('OC_B')];
  [x, y] = [w.base.deptA, w.base.deptB];
  hr = await w.login('Fictional Payroll Reviewer', 'hr_admin');
  clerk = await w.login('Fictional Clerk');
  other = await w.login('Fictional Other Clerk');
  [inX, inY] = [await w.employee('Fictional Worker X'), await w.employee('Fictional Worker Y')];
  await place(inX.id, x); await place(inY.id, y);
  A = await giveSubmissionAccess(w.admin, { name: 'Fictional A', appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [itemA], criteria: { departmentIds: [x] } });
  B = await giveSubmissionAccess(w.admin, { name: 'Fictional B', appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [itemB], criteria: { departmentIds: [y] } });
});

const start = (configId: string | undefined, over: Record<string, unknown> = {}) => createSubmission(clerk, { configId, companyId: w.companyA, payPeriod: PERIOD, today: TODAY, ...over });
const add = async (id: string, employmentId: string, componentId: string, amount = '10.00') => addSubmissionLine(clerk, { id, expectedVersion: await versionOf(id), line: lineOf(employmentId, componentId, amount) });
const send = async (id: string, today = TODAY) => submitSubmission(clerk, { id, expectedVersion: await versionOf(id), today });
/** What a refusal says: 'ok', its code, or for refused rows their problems (with the rows named, when it names them). */
const refusal = (p: Promise<unknown>): Promise<unknown> => p.then(() => 'ok', (e: unknown) => {
  if (!(e instanceof SubmissionError)) throw e;
  return e.detail?.rows ? e.detail.rows.map((r) => [r.lineNo, r.employeeCode, r.employeeName, r.problems]) : e.detail?.problems ?? e.code;
});
/** A row written straight into the table under the submitter's session, past every check of the service. */
const writeRow = (id: string, employee: typeof inX, componentId: string, lineNo = 90) => direct(clerk, sql`insert into payroll_txn_submission_line
  (tenant_id, submission_id, company_id, submitter_user_id, line_no, employment_id, employee_code, employee_name, component_id, txn_date, amount)
  values (${w.base.tenantId}::uuid, ${id}::uuid, ${w.companyA}::uuid, ${clerk.userId}::uuid, ${lineNo}, ${employee.id}::uuid, ${employee.code}, ${employee.name}, ${componentId}::uuid, ${`${PERIOD}-08`}::date, 7)`);
const markSent = (id: string) => sqlStateOf(direct(clerk, sql`update payroll_txn_submission set status = 'submitted', round = round + 1, version = version + 1 where id = ${id}::uuid`));

describe('aa66fa72: forged choices', () => {
  it('starts a submission only under one of the submitter\'s own configurations for that company', async () => {
    const theirs = await giveSubmissionAccess(w.admin, { appUserId: other.userId, companyIds: [w.companyA], componentIds: [itemA] });
    const elsewhere = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [companyB], componentIds: [itemA] });
    expect(await refusal(start(theirs.id))).toBe('forbidden');
    expect(await refusal(start(elsewhere.id))).toBe('forbidden');
    expect(await refusal(start('not-an-id'))).toBe('invalid');
    // More than one gives the company: the submitter says which, the server never picks.
    expect(await refusal(start(undefined))).toBe('configRequired');
    await setSubmissionConfigActive(w.admin, { id: B.id, expectedVersion: B.version, active: false });
    expect(await refusal(start(B.id))).toBe('forbidden');
    // Only one is left, so it needs no choice.
    const { id } = await start(undefined);
    expect((await getSubmission(clerk, id))!.config).toMatchObject({ id: A.id, name: 'Fictional A' });
    // The same, asked of the database directly, for a new submission and for a saved one.
    const insert = (configId: string) => sqlStateOf(direct(clerk, sql`insert into payroll_txn_submission (tenant_id, company_id, config_id, pay_period, ref_year, ref_seq, reference, submitted_by)
      values (${w.base.tenantId}::uuid, ${w.companyA}::uuid, ${configId}::uuid, ${PERIOD}, 2026, 990, 'TS-2026-00990', ${clerk.userId}::uuid)`));
    const point = (configId: string) => sqlStateOf(direct(clerk, sql`update payroll_txn_submission set config_id = ${configId}::uuid, version = version + 1 where id = ${id}::uuid`));
    for (const forged of [theirs.id, elsewhere.id, B.id]) expect([forged, await insert(forged), await point(forged)]).toEqual([forged, '42501', '42501']);
    expect(await refusal(saveSubmissionHeader(clerk, { id, expectedVersion: await versionOf(id), configId: theirs.id, payPeriod: PERIOD }))).toBe('forbidden');
  });

  it('refuses an employee or a Pay Item outside the configuration when typed, changed, imported and sent', async () => {
    const { id } = await start(A.id);
    const inB = await w.employee('Fictional Worker Company B', companyB);
    expect(await refusal(add(id, inY.id, itemA))).toEqual(['notEligible']);
    expect(await refusal(add(id, inB.id, itemA))).toEqual(['notEligible']);
    expect(await refusal(add(id, inX.id, itemB))).toEqual(['payItem']);
    expect(await refusal(add(id, '00000000-0000-4000-8000-000000000000', itemA))).toEqual(['notEligible']);
    await add(id, inX.id, itemA);
    const [line] = (await getSubmission(clerk, id))!.lines;
    const change = async (employmentId: string, componentId: string) => refusal(updateSubmissionLine(clerk, { id, expectedVersion: await versionOf(id), lineId: line.id, line: lineOf(employmentId, componentId, '9.00') }));
    expect([await change(inY.id, itemA), await change(inX.id, itemB)]).toEqual([['notEligible'], ['payItem']]);
    const csv = ['Employee ID,Pay Item,Effective Date,Amount', `${inY.code},OC_A,${PERIOD}-05,1.00`, `${inX.code},OC_B,${PERIOD}-05,2.00`, `${inB.code},OC_A,${PERIOD}-05,3.00`, `${inX.code},OC_A,${PERIOD}-05,4.00`].join('\n');
    expect(await importSubmissionLines(clerk, { id, expectedVersion: await versionOf(id), csvText: csv })).toMatchObject({ added: 1,
      errors: [{ rowNumber: 2, problems: ['notEligible'] }, { rowNumber: 3, problems: ['payItem'] }, { rowNumber: 4, problems: ['notEligible'] }] });
    // Rows written past the service cannot be sent, by the service or by changing the status directly.
    await writeRow(id, inY, itemA);
    expect(await refusal(send(id))).toEqual([[90, inY.code, inY.name, ['notEligible']]]);
    expect(await markSent(id)).toBe('42501');
    await direct(clerk, sql`delete from payroll_txn_submission_line where submission_id = ${id}::uuid and line_no = 90`);
    await writeRow(id, inX, itemB, 91);
    expect(await refusal(send(id))).toEqual([[91, inX.code, inX.name, ['payItem']]]);
    expect(await markSent(id)).toBe('42501');
    expect(await statusOf(id)).toBe('draft');
    await direct(clerk, sql`delete from payroll_txn_submission_line where submission_id = ${id}::uuid and line_no = 91`);
    expect(await send(id)).toMatchObject({ status: 'submitted', late: false });
  });

  it('refuses a row for the submitter themself, also when the configuration covers them', async () => {
    await place(clerk.employmentId, x);
    const { id } = await start(A.id);
    expect(await refusal(add(id, clerk.employmentId, itemA))).toEqual(['self']);
  });
});

describe('aa66fa72: two configurations never combine', () => {
  it('gives neither configuration\'s Pay Item to the other one\'s employees, and keeps to one after the draft is moved', async () => {
    expect((await submissionAccess(clerk)).configs.map((c) => [c.name, c.limited])).toEqual([['Fictional A', true], ['Fictional B', true]]);
    const underA = (await start(A.id)).id, underB = (await start(B.id)).id;
    expect(await refusal(add(underA, inY.id, itemA))).toEqual(['notEligible']);
    expect(await refusal(add(underB, inY.id, itemA))).toEqual(['payItem']);
    expect(await refusal(add(underB, inX.id, itemB))).toEqual(['notEligible']);
    expect(await refusal(add(underB, inX.id, itemA))).toEqual(['notEligible', 'payItem']);
    await add(underA, inX.id, itemA);
    await add(underB, inY.id, itemB);
    // Moved to B, A's row is neither B's employee nor B's Pay Item: it is named, and the submission is not sent.
    await saveSubmissionHeader(clerk, { id: underA, expectedVersion: await versionOf(underA), configId: B.id, payPeriod: PERIOD });
    expect(await getSubmission(clerk, underA)).toMatchObject({ config: { id: B.id }, blockedPayItems: [expect.stringContaining('OC_A')], blockedEmployees: [{ employeeCode: inX.code, name: inX.name }] });
    expect(await refusal(send(underA))).toEqual([[1, inX.code, inX.name, ['notEligible', 'payItem']]]);
    expect(await markSent(underA)).toBe('42501');
    // Moved back, it is sent under A alone, and the record says so.
    await saveSubmissionHeader(clerk, { id: underA, expectedVersion: await versionOf(underA), configId: A.id, payPeriod: PERIOD });
    await send(underA);
    await send(underB);
    const used = await owner.client`select s.reference, u.config_name from payroll_txn_submission_config_use u join payroll_txn_submission s on s.id = u.submission_id
      where s.id = any (${`{${underA},${underB}}`}::uuid[]) order by u.config_name`;
    expect(used.map((u) => u.config_name)).toEqual(['Fictional A', 'Fictional B']);
    // Once sent, the configuration is part of the record.
    expect(await refusal(saveSubmissionHeader(clerk, { id: underA, expectedVersion: await versionOf(underA), configId: B.id, payPeriod: PERIOD }))).toBe('notEditable');
    expect(await sqlStateOf(direct(clerk, sql`update payroll_txn_submission set config_id = ${B.id}::uuid, version = version + 1 where id = ${underA}::uuid`))).toBe('42501');
  });
});

describe('aa66fa72: an employee who leaves the configuration', () => {
  it('stops the submission, is named with the row, and the rest is sent once the row is removed', async () => {
    const stays = await w.employee('Fictional Worker Staying');
    await place(stays.id, x);
    const { id } = await start(A.id);
    await add(id, inX.id, itemA);
    await add(id, stays.id, itemA, '20.00');
    expect((await getSubmission(clerk, id))!.blockedEmployees).toEqual([]);
    await move(inX.id, y);
    expect((await getSubmission(clerk, id))!.blockedEmployees).toEqual([{ employeeCode: inX.code, name: inX.name }]);
    expect(await refusal(send(id))).toEqual([[1, inX.code, inX.name, ['notEligible']]]);
    expect(await markSent(id)).toBe('42501');
    const gone = (await getSubmission(clerk, id))!.lines.find((l) => l.employmentId === inX.id)!;
    await removeSubmissionLines(clerk, { id, expectedVersion: await versionOf(id), lineIds: [gone.id] });
    expect(await send(id)).toMatchObject({ status: 'submitted' });
    // What HR has is not touched by a later move: the check is the submitter's, HR's review stays as it is.
    await move(stays.id, y);
    await decideSubmission(hr, { id, expectedVersion: await versionOf(id), decision: 'start' });
    await decideSubmission(hr, { id, expectedVersion: await versionOf(id), decision: 'confirm' });
    expect(await statusOf(id)).toBe('confirmed');
  });

  it('takes the configuration as it is when the submission is sent, also after the administrator changed it', async () => {
    const { id } = await start(A.id);
    await add(id, inX.id, itemA);
    const change = (expectedVersion?: number) => saveSubmissionConfig(w.admin, { ...accessInput({ name: 'Fictional A', appUserId: clerk.userId, companyIds: [w.companyA],
      componentIds: [itemA], criteria: { departmentIds: [y] } }), id: A.id, expectedVersion });
    // Without the version the screen was opened with, nothing is saved.
    expect(await refusal(change())).toBe('stale');
    await change(A.version);
    expect(await refusal(send(id))).toEqual([[1, inX.code, inX.name, ['notEligible']]]);
  });
});

describe('aa66fa72: the cut-off day of the configuration', () => {
  /** A one-row draft under a new configuration of its own, with this cut-off. */
  const draftWith = async (cutoffDay: number | null, afterCutoff: 'refuse' | 'late', payPeriod = PERIOD) => {
    const config = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [itemA], cutoffDay, afterCutoff });
    const { id } = await start(config.id, { payPeriod });
    await addSubmissionLine(clerk, { id, expectedVersion: await versionOf(id), line: lineOf(inX.id, itemA, '10.00', { txnDate: `${payPeriod}-10` }) });
    return id;
  };
  const stored = async (id: string) => (await owner.client`select late, cutoff_on::text as cutoff_on, status from payroll_txn_submission where id = ${id}::uuid`)[0];

  it('is in time on the day itself, and the day after is refused or marked Late as the configuration says', async () => {
    const [onTheDay, refused, late] = [await draftWith(20, 'refuse'), await draftWith(20, 'refuse'), await draftWith(20, 'late')];
    expect((await getSubmission(clerk, onTheDay))!.submitBy).toBe('2026-11-20');
    expect(await send(onTheDay, '2026-11-20')).toMatchObject({ status: 'submitted', late: false });
    expect(await stored(onTheDay)).toEqual({ late: false, cutoff_on: '2026-11-20', status: 'submitted' });
    const e = await send(refused, '2026-11-21').catch((x: unknown) => x);
    expect(e).toMatchObject({ code: 'cutoffPassed', detail: { cutoffOn: '2026-11-20' } });
    expect(await stored(refused)).toEqual({ late: false, cutoff_on: null, status: 'draft' });
    expect(await send(late, '2026-11-21')).toMatchObject({ status: 'submitted', late: true });
    expect(await stored(late)).toEqual({ late: true, cutoff_on: '2026-11-20', status: 'submitted' });
  });

  it('accepts one HR returned after the cut-off, marked Late, also where a new one is refused', async () => {
    const id = await draftWith(20, 'refuse');
    await send(id, '2026-11-19');
    await decideSubmission(hr, { id, expectedVersion: await versionOf(id), decision: 'start' });
    await decideSubmission(hr, { id, expectedVersion: await versionOf(id), decision: 'return', reason: 'Fictional: check the amount' });
    expect(await send(id, '2026-11-25')).toMatchObject({ status: 'resubmitted', late: true });
    expect(await stored(id)).toEqual({ late: true, cutoff_on: '2026-11-20', status: 'resubmitted' });
  });

  it('uses the last day of a shorter month for day 31, and none at all without a day', async () => {
    const [november, tooLate, february] = [await draftWith(31, 'refuse'), await draftWith(31, 'refuse'), await draftWith(31, 'refuse', '2027-02')];
    expect(await send(november, '2026-11-30')).toMatchObject({ late: false });
    expect(await codeOf(send(tooLate, '2026-12-01'))).toBe('cutoffPassed');
    expect((await getSubmission(clerk, february))!.submitBy).toBe('2027-02-28');
    expect(await codeOf(send(february, '2027-03-01'))).toBe('cutoffPassed');
    expect(await send(february, '2027-02-28')).toMatchObject({ late: false });
    const without = await draftWith(null, 'refuse');
    expect((await getSubmission(clerk, without))!.submitBy).toBeNull();
    expect(await send(without, '2027-06-30')).toMatchObject({ late: false });
    expect(await stored(without)).toMatchObject({ late: false, cutoff_on: null });
  });
});
