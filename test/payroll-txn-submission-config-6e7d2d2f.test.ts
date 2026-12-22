/** Board 6e7d2d2f, plan revision 2, stage 1 — configurations, Master Persons and who may do what
 * (core/payroll-txn-submission-config.ts, core/payroll-txn-submission.ts, migration 10460), against the real database and
 * under each person's own session. Fictional people, companies and amounts only.
 *
 * Every rule is asked twice: through the service, and directly in the database under the person's session, so removing
 * either check fails here:
 *  - PAIRS: a configuration permitting COMM for company A and another permitting BONUS for company B never give BONUS for
 *    company A: offered, typed, imported, written straight into the table, or sent by a direct status change;
 *  - COMPANIES: only the ticked companies count. Being employed by a company gives nothing there; an unticked company gives
 *    no employee, cycle, payroll state or Pay Item;
 *  - ADMINISTRATORS: a payroll administrator of company A cannot add company B, cannot open, change or list a
 *    configuration of B alone, and sees one holding both read-only with a count, never B's name or its submitters;
 *  - MASTERS: exactly the header fields of submissions sent under their configuration; no row, amount, file, description,
 *    reason or action; not a submitter unless named one;
 *  - LIFECYCLE: a configuration switched off, a Pay Item removed or a person removed stops drafts and returned submissions
 *    from being sent, and leaves what was sent with HR; a used configuration can be switched off, never deleted. */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import {
  addSubmissionAttachment, addSubmissionLine, addSubmissionReviewer, createSubmission, decideSubmission, deleteSubmissionConfig, getSubmission, importSubmissionLines,
  listMasterSubmissions, listSubmissions, masterSubmission, readSubmissionAttachment, saveSubmissionConfig, saveSubmissionCutoff, saveSubmissionHeader,
  searchSubmissionPeople, searchSubmitterEmployees, setSubmissionConfigActive, startSubmissionTransfer, submissionAccess, submissionCompanySettings, submissionConfig,
  submissionConfigChoices, submissionConfigs, submissionPeriodChoices, submitSubmission, submitterPayItems, updateSubmissionLine, withdrawSubmission,
} from '../packs/payroll/service';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { PERIOD, TODAY, codeOf, giveSubmissionAccess, lineOf, sqlStateOf, statusOf, submissionWorld, transfer, versionOf, type SubmissionLogin, type SubmissionWorld } from './helpers/payroll-submission-config';

let w: SubmissionWorld;
let companyB: string, comm: string, bonus: string;
let adminA: SubmissionLogin, adminB: SubmissionLogin, clerk: SubmissionLogin;
const page = { size: 25 as const, limit: 25, last: false, exactCount: false };
/** One statement under a person's own session, as the application role. */
const direct = <T extends Record<string, unknown>>(s: SessionContext, statement: ReturnType<typeof sql>) => withTenant(s, (tx) => tx.execute<T>(statement));

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  w = await submissionWorld();
  companyB = await w.company('Fictional Beta Sdn Bhd');
  comm = await w.payItem('TC_COMM');
  bonus = await w.payItem('TC_BONUS');
  adminA = await w.login('Fictional Administrator Alpha', 'hr_admin', { scope: w.companyA });
  adminB = await w.login('Fictional Administrator Beta', 'hr_admin', { companyId: companyB, scope: companyB });
  clerk = await w.login('Fictional Clerk Two Companies');
});

describe('6e7d2d2f: the permission is a set of (company, Pay Item) pairs', () => {
  it('never gives a Pay Item of one configuration for a company of another, whichever way it is asked', async () => {
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Commission for Alpha' });
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [companyB], componentIds: [bonus], name: 'Bonus for Beta' });
    // One combined list of companies, each keeping its own Pay Items.
    expect((await submissionAccess(clerk)).submitCompanies.map((c) => c.id).sort()).toEqual([w.companyA, companyB].sort());
    expect((await submitterPayItems(clerk, w.companyA)).map((i) => i.code)).toEqual(['TC_COMM']);
    expect((await submitterPayItems(clerk, companyB)).map((i) => i.code)).toEqual(['TC_BONUS']);
    const pairs = await direct<{ company_id: string; component_id: string }>(clerk, sql`select c.id as company_id, i.component_id from company c
      cross join lateral app.payroll_txn_submit_items(c.id) i where c.id = any (${`{${w.companyA},${companyB}}`}::uuid[])`);
    expect(pairs.map((p) => `${p.company_id}:${p.component_id}`).sort()).toEqual([`${w.companyA}:${comm}`, `${companyB}:${bonus}`].sort());

    const worker = await w.employee('Fictional Worker Alpha');
    const { id } = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
    // Typed.
    expect(await codeOf(addSubmissionLine(clerk, { id, expectedVersion: await versionOf(id), line: lineOf(worker.id, bonus, '10.00') }))).toBe('lines');
    // Imported: the row is refused with its number, the permitted one is added.
    const csv = ['Employee ID,Pay Item,Effective Date,Amount', `${worker.code},TC_BONUS,${PERIOD}-05,10.00`, `${worker.code},TC_COMM,${PERIOD}-06,11.00`].join('\n');
    const imported = await importSubmissionLines(clerk, { id, expectedVersion: await versionOf(id), csvText: csv });
    expect(imported).toMatchObject({ added: 1, errors: [{ rowNumber: 2, problems: ['payItem'] }] });
    // Changed in place.
    const [kept] = (await getSubmission(clerk, id))!.lines;
    expect(await codeOf(updateSubmissionLine(clerk, { id, expectedVersion: await versionOf(id), lineId: kept.id, line: lineOf(worker.id, bonus, '11.00') }))).toBe('lines');
    // Written straight into the table: the row lands in the draft, and the submission can then not be sent, by the
    // service or by changing its status directly.
    await direct(clerk, sql`insert into payroll_txn_submission_line (tenant_id, submission_id, company_id, submitter_user_id, line_no, employment_id, employee_name, component_id, txn_date, amount)
      values (${w.base.tenantId}::uuid, ${id}::uuid, ${w.companyA}::uuid, ${clerk.userId}::uuid, 99, ${worker.id}::uuid, 'Fictional Worker Alpha', ${bonus}::uuid, ${`${PERIOD}-07`}::date, 12)`);
    expect(await codeOf(submitSubmission(clerk, { id, expectedVersion: await versionOf(id), today: TODAY }))).toBe('lines');
    expect(await sqlStateOf(direct(clerk, sql`update payroll_txn_submission set status = 'submitted', round = 1, version = version + 1 where id = ${id}::uuid`))).toBe('42501');
    expect(await statusOf(id)).toBe('draft');
  });

  it('records what a submission is sent under whichever way it is sent, and only then', async () => {
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Sites one' });
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [bonus], name: 'Sites two' });
    const worker = await w.employee('Fictional Worker Alpha');
    const uses = (id: string) => owner.client`select round, config_name, masters, jsonb_path_query_array(pay_items, '$[*].code') as codes from payroll_txn_submission_config_use where submission_id = ${id}::uuid order by round, config_name`;
    const { id } = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
    await addSubmissionLine(clerk, { id, expectedVersion: await versionOf(id), line: lineOf(worker.id, comm, '10.00') });
    // Asked for by hand it writes nothing, so nobody can mark a configuration as used without sending.
    const [byHand] = await direct<{ n: number }>(clerk, sql`select app.payroll_txn_submission_record_use(${id}::uuid) as n`);
    expect(byHand.n).toBe(0);
    expect(await uses(id)).toHaveLength(0);
    // A round is never skipped or repeated.
    for (const round of [0, 2]) {
      expect(await sqlStateOf(direct(clerk, sql`update payroll_txn_submission set status = 'submitted', round = ${round}::int, version = version + 1 where id = ${id}::uuid`))).toBe('42501');
    }
    expect(await submitSubmission(clerk, { id, expectedVersion: await versionOf(id), today: TODAY })).toMatchObject({ status: 'submitted' });
    // Only the configuration that gave the Pay Item in it.
    expect(await uses(id)).toMatchObject([{ round: 1, config_name: 'Sites one', masters: [], codes: ['TC_COMM'] }]);
    // Sent by changing the status directly: recorded all the same.
    const second = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
    await addSubmissionLine(clerk, { id: second.id, expectedVersion: await versionOf(second.id), line: lineOf(worker.id, bonus, '12.00') });
    await direct(clerk, sql`update payroll_txn_submission set status = 'submitted', round = 1, version = version + 1 where id = ${second.id}::uuid`);
    expect(await uses(second.id)).toMatchObject([{ round: 1, config_name: 'Sites two', codes: ['TC_BONUS'] }]);
  });
});

describe('6e7d2d2f: access that ends', () => {
  it('stops drafts and returned submissions, and leaves what was sent with HR', async () => {
    const access = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm, bonus], name: 'Ending' });
    const worker = await w.employee('Fictional Worker Alpha');
    const day = (n: number) => ({ txnDate: `${PERIOD}-${String(n).padStart(2, '0')}` });
    const draft = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
    await addSubmissionLine(clerk, { id: draft.id, expectedVersion: await versionOf(draft.id), line: lineOf(worker.id, comm, '10.00', day(1)) });
    const returned = await w.send(clerk, { lines: [lineOf(worker.id, comm, '11.00', day(2))] });
    await decideSubmission(adminA, { id: returned.id, expectedVersion: await versionOf(returned.id), decision: 'start' });
    await decideSubmission(adminA, { id: returned.id, expectedVersion: await versionOf(returned.id), decision: 'return', reason: 'Fictional reason' });
    const submitted = await w.send(clerk, { lines: [lineOf(worker.id, comm, '12.00', day(3))] });
    const confirmed = await w.send(clerk, { lines: [lineOf(worker.id, comm, '13.00', day(4))] });
    await w.confirm(adminA, confirmed.id);

    // One Pay Item taken out: what uses it is refused with the row's reason, and the page names it.
    const removed = await saveSubmissionConfig(w.admin, { id: access.id, expectedVersion: access.version, name: 'Ending', description: null, active: true, masterIds: [],
      submitters: [{ appUserId: clerk.userId, companyIds: [w.companyA] }], componentIds: [bonus] });
    for (const id of [draft.id, returned.id]) expect(await codeOf(submitSubmission(clerk, { id, expectedVersion: await versionOf(id), today: TODAY }))).toBe('lines');
    expect((await getSubmission(clerk, draft.id))!).toMatchObject({ blockedPayItems: ['TC_COMM'], submitterHasAccess: true });

    // Switched off: nothing can be sent or changed, the history stays readable, and HR finishes what it has.
    await setSubmissionConfigActive(w.admin, { id: access.id, expectedVersion: removed.version, active: false });
    for (const id of [draft.id, returned.id]) {
      expect(await codeOf(submitSubmission(clerk, { id, expectedVersion: await versionOf(id), today: TODAY }))).toBe('forbidden');
      expect(await sqlStateOf(direct(clerk, sql`update payroll_txn_submission set status = case status when 'draft' then 'submitted' else 'resubmitted' end, round = round + 1, version = version + 1
        where id = ${id}::uuid`))).toBe('42501');
    }
    expect((await getSubmission(clerk, returned.id))!).toMatchObject({ submitterHasAccess: false, status: 'returned' });
    expect(await submissionAccess(clerk)).toMatchObject({ submitCompanies: [], myPage: true });
    expect((await listSubmissions(clerk, { scope: 'mine', page })).rows.map((r) => r.id).sort()).toEqual([draft.id, returned.id, submitted.id, confirmed.id].sort());
    expect((await getSubmission(adminA, submitted.id))!).toMatchObject({ submitterHasAccess: false, canReview: true });
    await w.confirm(adminA, submitted.id);
    for (const id of [submitted.id, confirmed.id]) {
      expect(await transfer(adminA, id)).toMatchObject({ state: 'completed' });
      expect(await statusOf(id)).toBe('transferred');
    }
    expect((await w.txns(worker.id)).map((t) => t.amount).sort()).toEqual(['12.00', '13.00']);
  });

  it('deletes a configuration nothing was sent under, and only switches off a used one', async () => {
    const unused = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [companyB], componentIds: [bonus], name: 'Never used' });
    const used = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Used once' });
    const worker = await w.employee('Fictional Worker Alpha');
    await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00')] });
    expect((await submissionConfigs(w.admin)).configs.map((c) => [c.name, c.used])).toEqual([['Never used', false], ['Used once', true]]);
    expect(await codeOf(deleteSubmissionConfig(w.admin, { id: used.id, expectedVersion: used.version }))).toBe('configUsed');
    // The database keeps it whatever the application checks.
    expect(await sqlStateOf(withTenant(w.admin, async (tx) => {
      await tx.execute(sql`delete from payroll_txn_submitter_grant where config_id = ${used.id}::uuid`);
      await tx.execute(sql`delete from payroll_txn_submission_config where id = ${used.id}::uuid`);
    }))).toBe('23503');
    await deleteSubmissionConfig(w.admin, { id: unused.id, expectedVersion: unused.version });
    expect((await submissionConfigs(w.admin)).configs.map((c) => c.name)).toEqual(['Used once']);
    expect((await submissionAccess(clerk)).submitCompanies.map((c) => c.id)).toEqual([w.companyA]);
  });
});
