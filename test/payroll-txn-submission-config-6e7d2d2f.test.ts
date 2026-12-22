/** Board 6e7d2d2f, plan revision 2, stage 1 — configurations, Master Persons and who may do what
 * (core/payroll-txn-submission-config.ts, core/payroll-txn-submission.ts, migration 10480), against the real database and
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
 *  - DEPARTMENTS: a submitter finds the employees of every department of a ticked company, and of no other company;
 *  - LIFECYCLE: a configuration switched off, a Pay Item removed or a person removed stops drafts and returned submissions
 *    from being sent, and leaves what was sent with HR; a used configuration can be switched off, never deleted. */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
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

describe('6e7d2d2f: only the ticked companies', () => {
  it('lets someone employed by one company submit for another, and gives nothing where nothing is ticked', async () => {
    // Employed by company A, ticked for company B only.
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [companyB], componentIds: [bonus] });
    const inA = await w.employee('Fictional Worker Alpha'), inB = await w.employee('Fictional Worker Beta', companyB);
    await w.cycle('Fictional Monthly', 'regular', w.companyA);
    const run = await w.run({ status: 'closed', companyId: w.companyA });
    expect(run).toEqual(expect.any(String));
    expect((await submissionAccess(clerk)).submitCompanies.map((c) => c.id)).toEqual([companyB]);
    expect((await searchSubmitterEmployees(clerk, { companyId: companyB, payPeriod: PERIOD, term: 'Fictional' })).map((e) => e.employmentId)).toContain(inB.id);
    const sent = await w.send(clerk, { companyId: companyB, lines: [lineOf(inB.id, bonus, '20.00')] });
    expect(await statusOf(sent.id)).toBe('submitted');
    // Company A: no employee, no cycle, no payroll state, no Pay Item and no submission.
    expect(await searchSubmitterEmployees(clerk, { companyId: w.companyA, payPeriod: PERIOD, term: 'Fictional' })).toEqual([]);
    expect(await submissionPeriodChoices(clerk, { companyId: w.companyA, payPeriod: PERIOD })).toBeNull();
    expect(await direct(clerk, sql`select * from app.payroll_txn_submission_cycles(${w.companyA}::uuid, ${PERIOD})`)).toHaveLength(0);
    expect(await submitterPayItems(clerk, w.companyA)).toEqual([]);
    expect(await codeOf(createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY }))).toBe('forbidden');
    expect(await sqlStateOf(direct(clerk, sql`insert into payroll_txn_submission (tenant_id, company_id, pay_period, ref_year, ref_seq, reference, submitted_by)
      values (${w.base.tenantId}::uuid, ${w.companyA}::uuid, ${PERIOD}, 2026, 999, 'TS-2026-00999', ${clerk.userId}::uuid)`))).toBe('42501');
    // A row for an employee of the other company does not fit a submission of this one.
    const draft = await createSubmission(clerk, { companyId: companyB, payPeriod: PERIOD, today: TODAY });
    expect(await codeOf(addSubmissionLine(clerk, { id: draft.id, expectedVersion: await versionOf(draft.id), line: lineOf(inA.id, bonus, '5.00') }))).toBe('lines');
  });
});

describe('6e7d2d2f: every department of a ticked company (owner, 22 Dec 2026)', () => {
  it('finds the employees of every department of the company, and nobody of another company', async () => {
    const place = (employmentId: string, departmentId: string) => owner.db.insert(schema.assignment).values({ tenantId: w.base.tenantId, employmentId, departmentId, employmentType: 'full_time', validFrom: '2024-01-01' });
    const [deptOfB] = await owner.db.insert(schema.department).values({ tenantId: w.base.tenantId, companyId: companyB, name: 'Fictional Beta Finance' }).returning({ id: schema.department.id });
    // The clerk works in Finance. The others: Finance, Operations, no department at all, and Finance of company B.
    await place(clerk.employmentId, w.base.deptA);
    const finance = await w.employee('Fictional Zeta Finance'), operations = await w.employee('Fictional Zeta Operations'), none = await w.employee('Fictional Zeta Unplaced');
    const beta = await w.employee('Fictional Zeta Beta', companyB);
    await place(finance.id, w.base.deptA);
    await place(operations.id, w.base.deptB);
    await place(beta.id, deptOfB.id);
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm] });
    const found = await searchSubmitterEmployees(clerk, { companyId: w.companyA, payPeriod: PERIOD, term: 'Fictional Zeta' });
    expect(found.map((e) => e.name).sort()).toEqual(['Fictional Zeta Finance', 'Fictional Zeta Operations', 'Fictional Zeta Unplaced']);
    expect(await searchSubmitterEmployees(clerk, { companyId: w.companyA, payPeriod: PERIOD, term: beta.code })).toEqual([]);
    expect(await searchSubmitterEmployees(clerk, { companyId: companyB, payPeriod: PERIOD, term: 'Fictional Zeta' })).toEqual([]);
    // Typed and imported rows follow the same rule.
    const { id } = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
    await addSubmissionLine(clerk, { id, expectedVersion: await versionOf(id), line: lineOf(operations.id, comm, '10.00') });
    const csv = ['Employee ID,Pay Item,Effective Date,Amount', `${none.code},TC_COMM,${PERIOD}-05,11.00`, `${beta.code},TC_COMM,${PERIOD}-05,12.00`].join('\n');
    expect(await importSubmissionLines(clerk, { id, expectedVersion: await versionOf(id), csvText: csv })).toMatchObject({ added: 1, errors: [{ rowNumber: 3, problems: ['employee'] }] });
  });
});

describe('6e7d2d2f: who may give access', () => {
  it('keeps a payroll administrator inside the companies they administer', async () => {
    const submitters = [{ appUserId: clerk.userId, companyIds: [w.companyA] }];
    const input = (over: Record<string, unknown> = {}) => ({ name: 'Fictional sites', description: null, active: true, masterIds: [], submitters, componentIds: [comm], ...over });
    expect((await submissionConfigChoices(adminA)).companies.map((c) => c.id)).toEqual([w.companyA]);
    // Company B cannot be ticked, alone or beside a company they do administer.
    expect(await codeOf(saveSubmissionConfig(adminA, input({ submitters: [{ appUserId: clerk.userId, companyIds: [companyB] }] })))).toBe('configOtherCompany');
    expect(await codeOf(saveSubmissionConfig(adminA, input({ submitters: [{ appUserId: clerk.userId, companyIds: [w.companyA, companyB] }] })))).toBe('configOtherCompany');
    // Someone employed only in company B is not found by A's administrator, and cannot be added to a configuration of A.
    const betaClerk = await w.login('Fictional Beta Clerk', 'employee', { companyId: companyB });
    expect(await searchSubmissionPeople(adminA, 'Fictional Beta Clerk')).toEqual([]);
    expect((await searchSubmissionPeople(adminB, betaClerk.code)).map((p) => p.appUserId)).toEqual([betaClerk.userId]);
    expect(await codeOf(saveSubmissionConfig(adminA, input({ masterIds: [betaClerk.userId] })))).toBe('configPerson');
    // A company, a name and at least one company per submitter are required.
    expect(await codeOf(saveSubmissionConfig(adminA, input({ name: '  ' })))).toBe('configNameRequired');
    expect(await codeOf(saveSubmissionConfig(adminA, input({ submitters: [{ appUserId: clerk.userId, companyIds: [] }] })))).toBe('configCompanies');

    // A configuration of company B alone does not exist for A's administrator.
    const ofB = await giveSubmissionAccess(adminB, { appUserId: betaClerk.userId, companyIds: [companyB], componentIds: [bonus], name: 'Beta only' });
    expect((await submissionConfigs(adminA)).configs).toEqual([]);
    expect(await submissionConfig(adminA, ofB.id)).toBeNull();
    expect(await codeOf(setSubmissionConfigActive(adminA, { id: ofB.id, expectedVersion: ofB.version, active: false }))).toBe('notFound');
    // The per-company settings are refused too.
    expect(await codeOf(submissionCompanySettings(adminA, companyB))).toBe('forbidden');
    expect(await codeOf(saveSubmissionCutoff(adminA, { companyId: companyB, cutoffDay: 20 }))).toBe('forbidden');
    expect(await codeOf(addSubmissionReviewer(adminA, { companyId: companyB, appUserId: adminB.userId }))).toBe('forbidden');
  });

  it('shows a configuration that also holds another company read-only, with a count and no name, and refuses every change', async () => {
    const betaClerk = await w.login('Fictional Beta Clerk', 'employee', { companyId: companyB });
    const both = await saveSubmissionConfig(w.admin, { name: 'Group sites', description: 'Fictional', active: true, masterIds: [clerk.userId], componentIds: [comm],
      submitters: [{ appUserId: clerk.userId, companyIds: [w.companyA, companyB] }, { appUserId: betaClerk.userId, companyIds: [companyB] }] });
    const [listed] = (await submissionConfigs(adminA)).configs;
    expect(listed).toMatchObject({ id: both.id, manageable: false, outsideCompanies: 1, submitters: 1, companies: 1 });
    const seen = (await submissionConfig(adminA, both.id))!;
    expect(seen).toMatchObject({ manageable: false, outsideCompanies: 1 });
    expect(seen.submitters.map((x) => [x.appUserId, x.companyIds])).toEqual([[clerk.userId, [w.companyA]]]);
    expect(JSON.stringify(seen)).not.toContain('Beta');
    expect(JSON.stringify(seen)).not.toContain(companyB);

    const change = { id: both.id, expectedVersion: both.version, name: 'Taken over', description: null, active: true, masterIds: [adminA.userId], componentIds: [comm, bonus],
      submitters: [{ appUserId: clerk.userId, companyIds: [w.companyA] }] };
    expect(await codeOf(saveSubmissionConfig(adminA, change))).toBe('configOtherCompany');
    expect(await codeOf(setSubmissionConfigActive(adminA, { id: both.id, expectedVersion: both.version, active: false }))).toBe('configOtherCompany');
    expect(await codeOf(deleteSubmissionConfig(adminA, { id: both.id, expectedVersion: both.version }))).toBe('configOtherCompany');
    // The same, straight in the database: nothing is changed, added or removed.
    expect(await direct(adminA, sql`update payroll_txn_submission_config set active = false where id = ${both.id}::uuid returning id`)).toHaveLength(0);
    expect(await direct(adminA, sql`delete from payroll_txn_submission_config where id = ${both.id}::uuid returning id`)).toHaveLength(0);
    expect(await direct(adminA, sql`delete from payroll_txn_submitter_grant where config_id = ${both.id}::uuid returning id`)).toHaveLength(0);
    expect(await direct(adminA, sql`delete from payroll_txn_submission_config_pay_item where config_id = ${both.id}::uuid returning component_id`)).toHaveLength(0);
    for (const statement of [
      sql`insert into payroll_txn_submission_config_pay_item (config_id, tenant_id, component_id) values (${both.id}::uuid, ${w.base.tenantId}::uuid, ${bonus}::uuid)`,
      sql`insert into payroll_txn_submission_config_master (config_id, tenant_id, app_user_id) values (${both.id}::uuid, ${w.base.tenantId}::uuid, ${adminA.userId}::uuid)`,
      sql`insert into payroll_txn_submitter_grant (tenant_id, config_id, app_user_id, company_id) values (${w.base.tenantId}::uuid, ${both.id}::uuid, ${adminA.userId}::uuid, ${w.companyA}::uuid)`,
    ]) expect(await sqlStateOf(direct(adminA, statement))).toBe('42501');
    expect((await submissionConfig(w.admin, both.id))!).toMatchObject({ name: 'Group sites', active: true, manageable: true, outsideCompanies: 0 });
    // Someone who administers no payroll sees no configuration, but their own access rows only.
    expect(await codeOf(saveSubmissionConfig(clerk, { ...change, id: undefined, name: 'Mine' }))).toBe('forbidden');
    expect((await submissionConfigs(clerk)).configs).toEqual([]);
    expect(await direct(clerk, sql`select id from payroll_txn_submission_config`)).toHaveLength(0);
    expect(await sqlStateOf(direct(clerk, sql`insert into payroll_txn_submitter_grant (tenant_id, config_id, app_user_id, company_id)
      values (${w.base.tenantId}::uuid, ${both.id}::uuid, ${clerk.userId}::uuid, ${w.companyA}::uuid)`))).toBe('42501');
  });

  it('saves every part of a configuration together, refuses a screen opened before another save, and keeps one name per group', async () => {
    const helper = await w.login('Fictional Second Clerk');
    const made = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], masterIds: [helper.userId], name: 'Site allowances' });
    const saved = await saveSubmissionConfig(w.admin, { id: made.id, expectedVersion: made.version, name: 'Site allowances', description: 'Fictional sites', active: true, masterIds: [],
      submitters: [{ appUserId: helper.userId, companyIds: [w.companyA, companyB] }], componentIds: [bonus] });
    expect(saved).toEqual({ id: made.id, version: made.version + 1 });
    const now = (await submissionConfig(w.admin, made.id))!;
    expect(now.masters).toEqual([]);
    expect(now.payItems.map((i) => i.code)).toEqual(['TC_BONUS']);
    expect(now.submitters.map((x) => [x.appUserId, x.companyIds.slice().sort()])).toEqual([[helper.userId, [w.companyA, companyB].sort()]]);
    expect((await submissionAccess(clerk)).submitCompanies).toEqual([]);
    expect(await codeOf(saveSubmissionConfig(w.admin, { id: made.id, expectedVersion: made.version, name: 'Older screen', description: null, active: true, masterIds: [], submitters: [], componentIds: [] }))).toBe('stale');
    expect(await codeOf(giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'SITE ALLOWANCES' }))).toBe('configName');
  });
});

describe('6e7d2d2f: a Master Person', () => {
  it('reads only the header of what was sent under their configuration, and can do nothing with it', async () => {
    const master = await w.login('Fictional Coordinator');
    const other = await w.login('Fictional Other Clerk');
    await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], masterIds: [master.userId], name: 'Coordinated' });
    await giveSubmissionAccess(w.admin, { appUserId: other.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Not coordinated' });
    const worker = await w.employee('Fictional Worker Secret');
    const made = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, description: 'Fictional private wording', today: TODAY });
    await addSubmissionLine(clerk, { id: made.id, expectedVersion: await versionOf(made.id), line: lineOf(worker.id, comm, '87.65') });
    await addSubmissionAttachment(clerk, { id: made.id, fileName: 'timesheet.pdf', bytes: new TextEncoder().encode('%PDF-1.4\n% fictional\n') });
    // A draft was not sent: nothing to follow yet.
    expect((await listMasterSubmissions(master, { page })).rows).toEqual([]);
    await submitSubmission(clerk, { id: made.id, expectedVersion: await versionOf(made.id), today: TODAY });
    const elsewhere = await w.send(other, { lines: [lineOf(worker.id, comm, '12.34', { txnDate: `${PERIOD}-11` })] });

    const { rows } = await listMasterSubmissions(master, { page });
    const [companyName] = await owner.client<{ legal_name: string }[]>`select legal_name from company where id = ${w.companyA}::uuid`;
    expect(rows).toEqual([{ id: made.id, reference: made.reference, submittedBy: 'Fictional Clerk Two Companies', companyId: w.companyA, company: companyName.legal_name, payPeriod: PERIOD,
      cycle: null, status: 'submitted', submittedAt: expect.any(String), rows: 1 }]);
    expect(await masterSubmission(master, made.id)).toEqual(rows[0]);
    expect(await masterSubmission(master, elsewhere.id)).toBeNull();
    // The columns are the database's own list: no description, reason, amount, employee or file can be read through it.
    const [raw] = await direct<Record<string, unknown>>(master, sql`select * from app.payroll_txn_master_submissions(null, null, null, null, null, null, false, 25)`);
    expect(Object.keys(raw).sort()).toEqual(['company_id', 'company_name', 'created_at', 'cycle_name', 'id', 'matched', 'pay_period', 'reference', 'row_count', 'status', 'submitted_at', 'submitter_name']);
    expect(JSON.stringify([rows, raw])).not.toMatch(/87\.65|private wording|Worker Secret|timesheet/);

    // Nothing else is readable, by the service or by row security.
    expect(await getSubmission(master, made.id)).toBeNull();
    expect((await listSubmissions(master, { scope: 'mine', page })).rows).toEqual([]);
    expect((await listSubmissions(master, { scope: 'review', page })).rows).toEqual([]);
    for (const table of ['payroll_txn_submission', 'payroll_txn_submission_line', 'payroll_txn_submission_attachment', 'payroll_txn_submission_action', 'payroll_txn_submission_line_version',
      'payroll_txn_submission_config', 'payroll_txn_submission_config_use', 'payroll_txn_submitter_grant']) {
      expect(await direct(master, sql`select 1 as x from ${sql.identifier(table)}`), table).toHaveLength(0);
    }
    const [file] = await owner.client<{ id: string }[]>`select id from payroll_txn_submission_attachment where submission_id = ${made.id}::uuid`;
    expect(await readSubmissionAttachment(master, file.id)).toBeNull();
    // Nor is anything theirs to do: no keying, review, transfer or settings.
    const v = await versionOf(made.id), refused = expect.stringMatching(/^(forbidden|notFound)$/);
    expect(await submissionAccess(master)).toEqual({ submitCompanies: [], reviewCompanyIds: [], coordinates: true, myPage: true });
    expect(await codeOf(createSubmission(master, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY }))).toEqual(refused);
    expect(await codeOf(addSubmissionLine(master, { id: made.id, expectedVersion: v, line: lineOf(worker.id, comm, '1.00') }))).toEqual(refused);
    expect(await codeOf(saveSubmissionHeader(master, { id: made.id, expectedVersion: v, payPeriod: PERIOD, description: null }))).toEqual(refused);
    expect(await codeOf(withdrawSubmission(master, { id: made.id, expectedVersion: v }))).toEqual(refused);
    for (const decision of ['start', 'return', 'reject', 'confirm'] as const) {
      expect(await codeOf(decideSubmission(master, { id: made.id, expectedVersion: v, decision, reason: 'Fictional' })), decision).toEqual(refused);
    }
    expect(await codeOf(startSubmissionTransfer(master, { id: made.id, expectedVersion: v }))).toEqual(refused);
    expect(await codeOf(saveSubmissionConfig(master, { name: 'Fictional', active: true, masterIds: [], submitters: [], componentIds: [] }))).toBe('forbidden');
    expect(await versionOf(made.id)).toBe(v);

    // Named a submitter as well, they submit like anyone else; removed as Master Person, the list is empty again.
    const both = await giveSubmissionAccess(w.admin, { appUserId: master.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Also a submitter' });
    expect(both.id).toEqual(expect.any(String));
    expect(await codeOf(createSubmission(master, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY }))).toBe('ok');
    await owner.client`delete from payroll_txn_submission_config_master where app_user_id = ${master.userId}::uuid`;
    expect((await listMasterSubmissions(master, { page })).rows).toEqual([]);
    expect(await masterSubmission(master, made.id)).toBeNull();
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

  it('is really deleted by an administrator of its company who neither created nor changed it, and said to be only then', async () => {
    const made = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], masterIds: [adminB.userId], name: 'Made by someone else' });
    const left = async () => (await owner.client`select (select count(*)::int from payroll_txn_submission_config where id = ${made.id}::uuid) as configs,
      (select count(*)::int from payroll_txn_submitter_grant where config_id = ${made.id}::uuid) as access, (select count(*)::int from payroll_txn_submission_config_pay_item where config_id = ${made.id}::uuid) as items,
      (select count(*)::int from payroll_txn_submission_config_master where config_id = ${made.id}::uuid) as masters,
      (select count(*)::int from domain_event where aggregate_id = ${made.id}::uuid and event_type = 'payroll.txn-submission.config-deleted') as said`)[0];
    // Company B's administrator does not find it, and an administrator with an older screen is refused: nothing goes.
    expect(await codeOf(deleteSubmissionConfig(adminB, { id: made.id, expectedVersion: made.version }))).toBe('notFound');
    expect(await codeOf(deleteSubmissionConfig(adminA, { id: made.id, expectedVersion: made.version + 1 }))).toBe('stale');
    expect(await left()).toEqual({ configs: 1, access: 1, items: 1, masters: 1, said: 0 });
    await deleteSubmissionConfig(adminA, { id: made.id, expectedVersion: made.version });
    expect(await left()).toEqual({ configs: 0, access: 0, items: 0, masters: 0, said: 1 });
    expect((await submissionConfigs(w.admin)).configs).toEqual([]);
  });
});
