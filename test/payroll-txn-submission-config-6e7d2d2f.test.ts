/** Boards 6e7d2d2f (plan revision 2) and aa66fa72 — configurations and who may do what (core/payroll-txn-submission-config.ts,
 * core/payroll-txn-submission.ts, migrations 10480 and 10690), against the real database and under each person's own session.
 * Which employees and until when: test/payroll-txn-submission-one-config-aa66fa72.test.ts. Fictional people, companies and
 * amounts only.
 *
 * Every rule is asked twice: through the service, and directly in the database under the person's session, so removing
 * either check fails here:
 *  - PAIRS: a configuration permitting COMM for company A and another permitting BONUS for company B never give BONUS for
 *    company A: offered, typed, imported, written straight into the table, or sent by a direct status change;
 *  - COMPANIES: only the chosen companies count. Being employed by a company gives nothing there; any other company gives
 *    no employee, cycle, payroll state or Pay Item;
 *  - ADMINISTRATORS: a payroll administrator of company A cannot add company B, cannot open, change or list a
 *    configuration of B alone, and sees one holding both read-only with a count, never B's name;
 *  - MASTER PERSONS (watch only, 10480) ended with aa66fa72: a stored one reads nothing and can do nothing;
 *  - DEPARTMENTS: with no eligibility field, a submitter finds the employees of every department of the company, and of no other;
 *  - LIFECYCLE: a configuration switched off, a Pay Item removed or a person removed stops drafts and returned submissions
 *    from being sent, and leaves what was sent with HR; a used configuration can be switched off, never deleted. */
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import {
  addSubmissionAttachment, addSubmissionLine, addSubmissionReviewer, createSubmission, decideSubmission, deleteSubmissionConfig, getSubmission, importSubmissionLines,
  listSubmissions, readSubmissionAttachment, saveSubmissionConfig, saveSubmissionHeader,
  searchSubmissionPeople, searchSubmitterEmployees, setSubmissionConfigActive, startSubmissionTransfer, submissionAccess, submissionCompanySettings, submissionConfig,
  submissionConfigChoices, submissionConfigs, submissionPeriodChoices, submitSubmission, submitterPayItems, updateSubmissionLine, withdrawSubmission, type SubmissionConfigInput,
} from '../packs/payroll/service';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { PERIOD, TODAY, accessInput, codeOf, giveSubmissionAccess, lineOf, sqlStateOf, statusOf, submissionWorld, transfer, versionOf, type SubmissionLogin, type SubmissionWorld } from './helpers/payroll-submission-config';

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
    const alpha = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Commission for Alpha' });
    const beta = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [companyB], componentIds: [bonus], name: 'Bonus for Beta' });
    // Each configuration keeps its own companies and Pay Items.
    expect((await submissionAccess(clerk)).submitCompanies.map((c) => c.id).sort()).toEqual([w.companyA, companyB].sort());
    const offered = async (configId: string, companyId: string) => (await submitterPayItems(clerk, { configId, companyId })).map((i) => i.code);
    expect([await offered(alpha.id, w.companyA), await offered(beta.id, companyB)]).toEqual([['TC_COMM'], ['TC_BONUS']]);
    expect([await offered(alpha.id, companyB), await offered(beta.id, w.companyA)]).toEqual([[], []]);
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
    const one = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Sites one' });
    const two = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [bonus], name: 'Sites two' });
    const worker = await w.employee('Fictional Worker Alpha');
    const uses = (id: string) => owner.client`select round, config_name, masters, jsonb_path_query_array(pay_items, '$[*].code') as codes from payroll_txn_submission_config_use where submission_id = ${id}::uuid order by round, config_name`;
    const { id } = await createSubmission(clerk, { configId: one.id, companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
    await addSubmissionLine(clerk, { id, expectedVersion: await versionOf(id), line: lineOf(worker.id, comm, '10.00') });
    // Asked for by hand it writes nothing, so nobody can mark a configuration as used without sending.
    const [byHand] = await direct<{ n: number }>(clerk, sql`select app.payroll_txn_submission_record_use(${id}::uuid, ${one.id}::uuid) as n`);
    expect(byHand.n).toBe(0);
    expect(await uses(id)).toHaveLength(0);
    // A round is never skipped or repeated.
    for (const round of [0, 2]) {
      expect(await sqlStateOf(direct(clerk, sql`update payroll_txn_submission set status = 'submitted', round = ${round}::int, version = version + 1 where id = ${id}::uuid`))).toBe('42501');
    }
    expect(await submitSubmission(clerk, { id, expectedVersion: await versionOf(id), today: TODAY })).toMatchObject({ status: 'submitted' });
    // Its own configuration, once.
    expect(await uses(id)).toMatchObject([{ round: 1, config_name: 'Sites one', masters: [], codes: ['TC_COMM'] }]);
    // Sent by changing the status directly: recorded all the same.
    const second = await createSubmission(clerk, { configId: two.id, companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
    await addSubmissionLine(clerk, { id: second.id, expectedVersion: await versionOf(second.id), line: lineOf(worker.id, bonus, '12.00') });
    await direct(clerk, sql`update payroll_txn_submission set status = 'submitted', round = 1, version = version + 1 where id = ${second.id}::uuid`);
    expect(await uses(second.id)).toMatchObject([{ round: 1, config_name: 'Sites two', codes: ['TC_BONUS'] }]);
  });
});

describe('6e7d2d2f: only the chosen companies', () => {
  it('lets someone employed by one company submit for another, and gives nothing for their own', async () => {
    // Employed by company A, in a configuration of company B only.
    const { id: configId } = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [companyB], componentIds: [bonus] });
    const inA = await w.employee('Fictional Worker Alpha'), inB = await w.employee('Fictional Worker Beta', companyB);
    await w.cycle('Fictional Monthly', 'regular', w.companyA);
    const run = await w.run({ status: 'closed', companyId: w.companyA });
    expect(run).toEqual(expect.any(String));
    expect((await submissionAccess(clerk)).submitCompanies.map((c) => c.id)).toEqual([companyB]);
    expect((await searchSubmitterEmployees(clerk, { configId, companyId: companyB, payPeriod: PERIOD, term: 'Fictional' })).map((e) => e.employmentId)).toContain(inB.id);
    const sent = await w.send(clerk, { companyId: companyB, lines: [lineOf(inB.id, bonus, '20.00')] });
    expect(await statusOf(sent.id)).toBe('submitted');
    // Company A: no employee, no cycle, no payroll state, no Pay Item and no submission.
    expect(await searchSubmitterEmployees(clerk, { configId, companyId: w.companyA, payPeriod: PERIOD, term: 'Fictional' })).toEqual([]);
    expect(await submissionPeriodChoices(clerk, { companyId: w.companyA, payPeriod: PERIOD })).toBeNull();
    expect(await direct(clerk, sql`select * from app.payroll_txn_submission_cycles(${w.companyA}::uuid, ${PERIOD})`)).toHaveLength(0);
    expect(await submitterPayItems(clerk, { configId, companyId: w.companyA })).toEqual([]);
    expect(await codeOf(createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY }))).toBe('forbidden');
    expect(await sqlStateOf(direct(clerk, sql`insert into payroll_txn_submission (tenant_id, company_id, pay_period, ref_year, ref_seq, reference, submitted_by)
      values (${w.base.tenantId}::uuid, ${w.companyA}::uuid, ${PERIOD}, 2026, 999, 'TS-2026-00999', ${clerk.userId}::uuid)`))).toBe('42501');
    // A row for an employee of the other company does not fit a submission of this one.
    const draft = await createSubmission(clerk, { companyId: companyB, payPeriod: PERIOD, today: TODAY });
    expect(await codeOf(addSubmissionLine(clerk, { id: draft.id, expectedVersion: await versionOf(draft.id), line: lineOf(inA.id, bonus, '5.00') }))).toBe('lines');
  });
});

describe('6e7d2d2f: every department of the company while no eligibility field is set (owner, 22 Dec 2026)', () => {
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
    const { id: configId } = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm] });
    const found = await searchSubmitterEmployees(clerk, { configId, companyId: w.companyA, payPeriod: PERIOD, term: 'Fictional Zeta' });
    expect(found.map((e) => e.name).sort()).toEqual(['Fictional Zeta Finance', 'Fictional Zeta Operations', 'Fictional Zeta Unplaced']);
    expect(await searchSubmitterEmployees(clerk, { configId, companyId: w.companyA, payPeriod: PERIOD, term: beta.code })).toEqual([]);
    expect(await searchSubmitterEmployees(clerk, { configId, companyId: companyB, payPeriod: PERIOD, term: 'Fictional Zeta' })).toEqual([]);
    // Typed and imported rows follow the same rule.
    const { id } = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
    await addSubmissionLine(clerk, { id, expectedVersion: await versionOf(id), line: lineOf(operations.id, comm, '10.00') });
    const csv = ['Employee ID,Pay Item,Effective Date,Amount', `${none.code},TC_COMM,${PERIOD}-05,11.00`, `${beta.code},TC_COMM,${PERIOD}-05,12.00`].join('\n');
    expect(await importSubmissionLines(clerk, { id, expectedVersion: await versionOf(id), csvText: csv })).toMatchObject({ added: 1, errors: [{ rowNumber: 3, problems: ['employee'] }] });
  });
});

describe('6e7d2d2f: who may give access', () => {
  it('keeps a payroll administrator inside the companies they administer', async () => {
    const input = (over: Partial<SubmissionConfigInput> = {}): SubmissionConfigInput => ({ ...accessInput({ appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Fictional sites' }), ...over });
    expect((await submissionConfigChoices(adminA)).companies.map((c) => c.id)).toEqual([w.companyA]);
    // Company B cannot be chosen, alone or beside a company they do administer.
    expect(await codeOf(saveSubmissionConfig(adminA, input({ companyIds: [companyB] })))).toBe('configOtherCompany');
    expect(await codeOf(saveSubmissionConfig(adminA, input({ companyIds: [w.companyA, companyB] })))).toBe('configOtherCompany');
    // Someone employed only in company B is not found by A's administrator, and cannot be added to a configuration of A.
    const betaClerk = await w.login('Fictional Beta Clerk', 'employee', { companyId: companyB });
    expect(await searchSubmissionPeople(adminA, 'Fictional Beta Clerk')).toEqual([]);
    expect((await searchSubmissionPeople(adminB, betaClerk.code)).map((p) => p.appUserId)).toEqual([betaClerk.userId]);
    expect(await codeOf(saveSubmissionConfig(adminA, input({ masterEmployeeIds: [clerk.userId, betaClerk.userId] })))).toBe('configPerson');
    // A name, a company and a person are required.
    expect(await codeOf(saveSubmissionConfig(adminA, input({ name: '  ' })))).toBe('configNameRequired');
    expect(await codeOf(saveSubmissionConfig(adminA, input({ companyIds: [] })))).toBe('configCompanies');
    expect(await codeOf(saveSubmissionConfig(adminA, input({ masterEmployeeIds: [] })))).toBe('configPeople');

    // A configuration of company B alone does not exist for A's administrator.
    const ofB = await giveSubmissionAccess(adminB, { appUserId: betaClerk.userId, companyIds: [companyB], componentIds: [bonus], name: 'Beta only' });
    expect((await submissionConfigs(adminA, TODAY)).configs).toEqual([]);
    expect(await submissionConfig(adminA, ofB.id)).toBeNull();
    expect(await codeOf(setSubmissionConfigActive(adminA, { id: ofB.id, expectedVersion: ofB.version, active: false }))).toBe('notFound');
    // The per-company settings are refused too.
    expect(await codeOf(submissionCompanySettings(adminA, companyB))).toBe('forbidden');
    expect(await codeOf(addSubmissionReviewer(adminA, { companyId: companyB, appUserId: adminB.userId }))).toBe('forbidden');
  });

  it('shows a configuration that also holds another company read-only, with a count and no name, and refuses every change', async () => {
    const betaClerk = await w.login('Fictional Beta Clerk', 'employee', { companyId: companyB });
    const both = await giveSubmissionAccess(w.admin, { name: 'Group sites', appUserIds: [clerk.userId, betaClerk.userId], companyIds: [w.companyA, companyB], componentIds: [comm] });
    await w.employee('Fictional Beta Worker', companyB);
    await w.employee('Fictional Alpha Worker');
    const list = await submissionConfigs(adminA, TODAY);
    // Two Master Employees; the companies and the employees counted are A's alone (its clerk, administrator and worker).
    const [ofA] = await owner.client<{ n: number }[]>`select count(*)::int as n from employment where company_id = ${w.companyA}::uuid and hired_on <= ${TODAY}::date and (terminated_on is null or terminated_on >= ${TODAY}::date)`;
    expect(ofA.n).toBeGreaterThan(2);
    expect(list.configs).toMatchObject([{ id: both.id, manageable: false, outsideCompanies: 1, masterEmployees: 2, companies: 1, eligibleToday: ofA.n }]);
    const seen = (await submissionConfig(adminA, both.id))!;
    expect(seen).toMatchObject({ manageable: false, outsideCompanies: 1, companyIds: [w.companyA] });
    expect(seen.masterEmployees.map((x) => x.appUserId).sort()).toEqual([clerk.userId, betaClerk.userId].sort());
    for (const read of [seen, list]) {
      expect(JSON.stringify(read)).not.toContain('Beta Sdn Bhd');
      expect(JSON.stringify(read)).not.toContain(companyB);
    }

    const change: SubmissionConfigInput = { ...accessInput({ name: 'Taken over', appUserIds: [clerk.userId, adminA.userId], companyIds: [w.companyA], componentIds: [comm, bonus] }), id: both.id, expectedVersion: both.version };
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
    expect((await submissionConfigs(clerk, TODAY)).configs).toEqual([]);
    expect(await direct(clerk, sql`select id from payroll_txn_submission_config`)).toHaveLength(0);
    expect(await sqlStateOf(direct(clerk, sql`insert into payroll_txn_submitter_grant (tenant_id, config_id, app_user_id, company_id)
      values (${w.base.tenantId}::uuid, ${both.id}::uuid, ${clerk.userId}::uuid, ${w.companyA}::uuid)`))).toBe('42501');
  });

  it('saves every part of a configuration together, refuses a screen opened before another save, and keeps one name per group', async () => {
    const helper = await w.login('Fictional Second Clerk');
    const made = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Site allowances' });
    const change = accessInput({ name: 'Site allowances', appUserId: helper.userId, companyIds: [w.companyA, companyB], componentIds: [bonus], criteria: { departmentIds: [w.base.deptA], employmentTypes: ['full_time'], hiredTo: '' },
      cutoffDay: 25, afterCutoff: 'refuse' });
    const saved = await saveSubmissionConfig(w.admin, { ...change, description: 'Fictional sites', id: made.id, expectedVersion: made.version });
    expect(saved).toEqual({ id: made.id, version: made.version + 1 });
    const now = (await submissionConfig(w.admin, made.id))!;
    expect(now).toMatchObject({ description: 'Fictional sites', criteria: { departmentIds: [w.base.deptA], employmentTypes: ['full_time'] }, cutoffDay: 25, afterCutoff: 'refuse', switchedOff: [], review: null });
    expect(Object.keys(now.criteria).sort()).toEqual(['departmentIds', 'employmentTypes']);
    expect(now.payItems.map((i) => i.code)).toEqual(['TC_BONUS']);
    expect([now.masterEmployees.map((x) => x.appUserId), now.companyIds.slice().sort()]).toEqual([[helper.userId], [w.companyA, companyB].sort()]);
    expect((await submissionAccess(clerk)).submitCompanies).toEqual([]);
    expect(await codeOf(saveSubmissionConfig(w.admin, { ...change, name: 'Older screen', id: made.id, expectedVersion: made.version }))).toBe('stale');
    expect(await codeOf(giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'SITE ALLOWANCES' }))).toBe('configName');
  });
});

describe('aa66fa72: someone who was a Master Person', () => {
  it('reads nothing and can do nothing, until they are a Master Employee like anyone else', async () => {
    const master = await w.login('Fictional Coordinator');
    const made = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Watched before' });
    // Stored by 10480 and kept as history: with the configuration, and with what was sent under it.
    await owner.client`insert into payroll_txn_submission_config_master (config_id, tenant_id, app_user_id) values (${made.id}::uuid, ${w.base.tenantId}::uuid, ${master.userId}::uuid)`;
    const worker = await w.employee('Fictional Worker Secret');
    const sent = await w.send(clerk, { lines: [lineOf(worker.id, comm, '87.65')] });
    await owner.client`update payroll_txn_submission_config_use set masters = ${JSON.stringify([{ userId: master.userId, name: 'Fictional Coordinator' }])}::text::jsonb`;
    const draft = await createSubmission(clerk, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY });
    await addSubmissionAttachment(clerk, { id: draft.id, fileName: 'timesheet.pdf', bytes: new TextEncoder().encode('%PDF-1.4\n% fictional\n') });

    expect(await submissionAccess(master)).toEqual({ submitCompanies: [], configs: [], reviewCompanyIds: [], myPage: false });
    // The two reads the watching was made of answer nothing, also to the web version before this one.
    const [raw] = await direct<{ coordinates: boolean; rows: number }>(master, sql`select app.payroll_txn_coordinates() as coordinates,
      (select count(*)::int from app.payroll_txn_master_submissions(null, null, null, null, null, null, false, 25)) as rows`);
    expect(raw).toEqual({ coordinates: false, rows: 0 });
    for (const id of [sent.id, draft.id]) expect(await getSubmission(master, id)).toBeNull();
    for (const scope of ['mine', 'review'] as const) expect((await listSubmissions(master, { scope, page })).rows).toEqual([]);
    for (const table of ['payroll_txn_submission', 'payroll_txn_submission_line', 'payroll_txn_submission_attachment', 'payroll_txn_submission_action', 'payroll_txn_submission_line_version',
      'payroll_txn_submission_config', 'payroll_txn_submission_config_use', 'payroll_txn_submitter_grant']) {
      expect(await direct(master, sql`select 1 as x from ${sql.identifier(table)}`), table).toHaveLength(0);
    }
    const [file] = await owner.client<{ id: string }[]>`select id from payroll_txn_submission_attachment where submission_id = ${draft.id}::uuid`;
    expect(await readSubmissionAttachment(master, file.id)).toBeNull();
    const v = await versionOf(sent.id), refused = expect.stringMatching(/^(forbidden|notFound)$/);
    expect(await codeOf(createSubmission(master, { configId: made.id, companyId: w.companyA, payPeriod: PERIOD, today: TODAY }))).toEqual(refused);
    expect(await codeOf(addSubmissionLine(master, { id: sent.id, expectedVersion: v, line: lineOf(worker.id, comm, '1.00') }))).toEqual(refused);
    expect(await codeOf(saveSubmissionHeader(master, { id: sent.id, expectedVersion: v, payPeriod: PERIOD, description: null }))).toEqual(refused);
    expect(await codeOf(withdrawSubmission(master, { id: sent.id, expectedVersion: v }))).toEqual(refused);
    for (const decision of ['start', 'return', 'reject', 'confirm'] as const) {
      expect(await codeOf(decideSubmission(master, { id: sent.id, expectedVersion: v, decision, reason: 'Fictional' })), decision).toEqual(refused);
    }
    expect(await codeOf(startSubmissionTransfer(master, { id: sent.id, expectedVersion: v }))).toEqual(refused);
    expect(await codeOf(saveSubmissionConfig(master, accessInput({ name: 'Fictional', appUserId: master.userId, companyIds: [w.companyA], componentIds: [] })))).toBe('forbidden');
    expect(await versionOf(sent.id)).toBe(v);

    await giveSubmissionAccess(w.admin, { appUserId: master.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Named by HR' });
    expect(await codeOf(createSubmission(master, { companyId: w.companyA, payPeriod: PERIOD, today: TODAY }))).toBe('ok');
    // …and still sees only their own.
    expect(await getSubmission(master, sent.id)).toBeNull();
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
    const removed = await saveSubmissionConfig(w.admin, { ...accessInput({ name: 'Ending', appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [bonus] }), id: access.id, expectedVersion: access.version });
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

  it('deletes a configuration no submission belongs to, and only switches off a used one', async () => {
    const unused = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [companyB], componentIds: [bonus], name: 'Never used' });
    const used = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Used once' });
    const worker = await w.employee('Fictional Worker Alpha');
    await w.send(clerk, { lines: [lineOf(worker.id, comm, '10.00')] });
    expect((await submissionConfigs(w.admin, TODAY)).configs.map((c) => [c.name, c.used])).toEqual([['Never used', false], ['Used once', true]]);
    expect(await codeOf(deleteSubmissionConfig(w.admin, { id: used.id, expectedVersion: used.version }))).toBe('configUsed');
    // The database keeps it whatever the application checks.
    expect(await sqlStateOf(withTenant(w.admin, async (tx) => {
      await tx.execute(sql`delete from payroll_txn_submitter_grant where config_id = ${used.id}::uuid`);
      await tx.execute(sql`delete from payroll_txn_submission_config where id = ${used.id}::uuid`);
    }))).toBe('23503');
    await deleteSubmissionConfig(w.admin, { id: unused.id, expectedVersion: unused.version });
    expect((await submissionConfigs(w.admin, TODAY)).configs.map((c) => c.name)).toEqual(['Used once']);
    expect((await submissionAccess(clerk)).submitCompanies.map((c) => c.id)).toEqual([w.companyA]);
  });

  it('is really deleted by an administrator of its company who neither created nor changed it, and said to be only then', async () => {
    const made = await giveSubmissionAccess(w.admin, { appUserId: clerk.userId, companyIds: [w.companyA], componentIds: [comm], name: 'Made by someone else' });
    // Its Master Persons of before 10690 go with it.
    await owner.client`insert into payroll_txn_submission_config_master (config_id, tenant_id, app_user_id) values (${made.id}::uuid, ${w.base.tenantId}::uuid, ${adminB.userId}::uuid)`;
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
    expect((await submissionConfigs(w.admin, TODAY)).configs).toEqual([]);
  });
});
