/**
 * Board 59c30760: the Auto Email Address Generator against a real database (core/work-email-generator.ts, core/employee-draft.ts,
 * core/org.ts, migration 11050).
 *
 * What would hurt if it broke, and is therefore asked here and not only read in the source:
 *   · off, or without an active template for the company, every save is what it was;
 *   · an address is free in the whole tenant, and an administrator of one company learns that it is taken and nothing more;
 *   · a refused save writes nothing and takes no Employee ID, and the next free address comes back as a value;
 *   · people who share an address today keep it, and the rest of their record is still saved;
 *   · an administrator of one company cannot write for another, nor for all, however the post is forged;
 *   · no login is created, linked or changed.
 * Two saves at the same moment are in test/work-email-generator-race-59c30760.test.ts. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import {
  completeEmployeeDraft, createEmployeeDraftWithReservedCode, discardEmployeeDraft, draftActivationValidation, getEmployeeDraft, saveEmployeeDraft,
} from '../core/employee-draft';
import { createConfig } from '../core/employee-id-config';
import { hireEmployee, updatePerson } from '../core/org';
import {
  createWorkEmailTemplate, deleteWorkEmailTemplate, readWorkEmailSettings, setWorkEmailGeneratorEnabled, setWorkEmailTemplateActive, suggestWorkEmail,
  updateWorkEmailTemplate, workEmailCompanies, workEmailCompanyIds, WorkEmailTakenError, WorkEmailTemplateError,
  type WorkEmailSuggestion, type WorkEmailTemplateInput,
} from '../core/work-email-generator';
import { pgSqlState } from '../lib/db-error';
import type { EmployeeDraftData } from '../lib/employee-draft-schema';
import { parseKeysetPageQuery } from '../lib/pagination';
import type { WorkEmailRandom } from '../lib/work-email-rule';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { observeStatements } from './helpers/statement-observer';

const DOMAIN = 'example.com';
const HIRED_ON = '2026-03-01';
let b: Base, group: SessionContext, adminA: SessionContext, adminB: SessionContext, employee: SessionContext;
let A: string, B: string, deptB: string;
const page = parseKeysetPageQuery({});

/** An administrator of the named companies only. */
async function scopedAdmin(...companyIds: string[]): Promise<SessionContext> {
  const userId = await createAppUser(b.tenantId, null, 'hr_admin');
  await owner.db.update(schema.roleAssignment).set({ companyId: companyIds[0] }).where(eq(schema.roleAssignment.appUserId, userId));
  for (const companyId of companyIds.slice(1)) await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: userId, companyId, role: 'hr_admin' });
  return { ...adminCtx(b), userId, grants: companyIds.map((companyId) => ({ role: 'hr_admin', companyId })) };
}
const company = async (legalName: string) => (await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName }).returning({ id: schema.company.id }))[0].id;

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  group = { ...adminCtx(b), grants: [{ role: 'hr_admin', companyId: null }] };
  A = b.companyId;
  B = await company('Fictional Other Sdn Bhd');
  [{ id: deptB }] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: B, name: 'Fictional Other Department' }).returning({ id: schema.department.id });
  await createConfig(group, { companyId: A, prefix: 'WEA', startNumber: 1, numberLength: 5, increment: 1, allowManualOverride: true });
  await createConfig(group, { companyId: B, prefix: 'WEB', startNumber: 1, numberLength: 5, increment: 1, allowManualOverride: true });
  adminA = await scopedAdmin(A);
  adminB = await scopedAdmin(B);
  const worker = await hireEmployee(group, { companyId: A, departmentId: b.deptA, employmentType: 'full_time', hiredOn: HIRED_ON, person: { fullName: 'Fictional Worker', primaryEmail: 'worker@fixture.invalid' } });
  employee = { ...adminCtx(b), userId: await createAppUser(b.tenantId, worker.personId, 'employee'), personId: worker.personId, roles: ['employee'], grants: [{ role: 'employee', companyId: null }] };
}, 180_000);
beforeEach(async () => {
  await owner.db.delete(schema.employeeDraft).where(eq(schema.employeeDraft.tenantId, b.tenantId));
  await owner.db.delete(schema.workEmailTemplate).where(eq(schema.workEmailTemplate.tenantId, b.tenantId));
  await setWorkEmailGeneratorEnabled(group, { enabled: true });
});
afterAll(closeAll);

/** A word nobody else in this file has, so every test has addresses of its own. */
const word = () => 'z' + randomUUID().replace(/-/g, '').slice(0, 12).replace(/\d/g, (d) => 'ghijklmnop'[Number(d)]);
const at = (username: string | number, domain = DOMAIN) => `${username}@${domain}`;
/** First name only, so that the address is the word itself. */
const input = (over: Partial<WorkEmailTemplateInput> = {}): WorkEmailTemplateInput => ({ name: 'Fictional template', allCompanies: false, companyIds: [A], rule: 'first', whenTaken: 'number', domain: DOMAIN, active: true, ...over });
const template = async (over: Partial<WorkEmailTemplateInput> = {}, ctx = group) => (await createWorkEmailTemplate(ctx, input(over))).id;
/** Somebody who has an address, without an employment. */
const holder = async (primaryEmail: string, fullName = 'Fictional Holder') => (await owner.db.insert(schema.person).values({ tenantId: b.tenantId, fullName, primaryEmail }).returning({ id: schema.person.id }))[0].id;
const hire = (fullName: string, primaryEmail: string, companyId = A) =>
  hireEmployee(group, { companyId, departmentId: companyId === A ? b.deptA : deptB, employmentType: 'full_time', hiredOn: HIRED_ON, person: { fullName, primaryEmail } });
const create = (ctx: SessionContext, over: Partial<Parameters<typeof createEmployeeDraftWithReservedCode>[1]> = {}) =>
  createEmployeeDraftWithReservedCode(ctx, { companyId: A, fullName: 'Fictional New Hire', primaryEmail: at(word()), ...over });
const suggested = async (ctx: SessionContext, subject: Parameters<typeof suggestWorkEmail>[1], random?: WorkEmailRandom): Promise<string> => {
  const found = await suggestWorkEmail(ctx, subject, random);
  return found.ok ? found.email : found.reason;
};
const reason = (found: WorkEmailSuggestion) => (found.ok ? 'nothing was refused' : found.reason);
async function failure(work: Promise<unknown>): Promise<unknown> {
  try { await work; } catch (e) { return e; }
  return new Error('nothing was refused');
}
const problemOf = async (work: Promise<unknown>) => { const e = await failure(work); return e instanceof WorkEmailTemplateError ? e.problem : (pgSqlState(e) ?? String(e)); };
/** What a save that was refused for its address says, or that it was not. */
const refusal = async (work: Promise<unknown>) => { const e = await failure(work); return e instanceof WorkEmailTakenError ? { email: e.email, suggestion: e.suggestion } : String(e); };
const draftRow = async (id: string) => (await owner.db.select().from(schema.employeeDraft).where(eq(schema.employeeDraft.id, id)))[0];
const drafts = () => owner.db.$count(schema.employeeDraft, eq(schema.employeeDraft.tenantId, b.tenantId));
const personRow = async (id: string) => (await owner.db.select().from(schema.person).where(eq(schema.person.id, id)))[0];
/** The last number issued by company A's Employee ID setup. */
const counter = async () => (await owner.db.execute<{ n: number }>(sql`select current_running_number::int as n from employee_id_config where tenant_id = ${b.tenantId}::uuid and company_id = ${A}::uuid`))[0].n;
const events = async (id: string) => Array.from(await owner.db.execute<{ type: string; payload: Record<string, unknown> }>(sql`select event_type as type, payload from domain_event
  where tenant_id = ${b.tenantId}::uuid and aggregate_id = ${id}::uuid order by occurred_at, id`));
/** Enough for Activate. */
const complete = (data: EmployeeDraftData): EmployeeDraftData => ({
  ...data, employment: { ...data.employment, departmentId: b.deptA, employmentType: 'full_time', hiredOn: HIRED_ON }, payroll: { basicSalary: '4000', paymentMethod: 'cash' },
});

describe('without the generator, everything is what it was', () => {
  it('no switch, switched off, no template, an inactive one and one for another company: the same drafts, events, employees and records', async () => {
    const run = async () => {
      const shared = at(word()), second = at(word()), third = at(word()), changed = at(word());
      for (const email of [shared, second, third, changed]) await holder(email);
      const draft = await create(adminA, { fullName: 'Fictional Plain Hire', primaryEmail: shared, workEmailGenerated: true });
      const first = (await draftRow(draft.id)).data as EmployeeDraftData;
      expect(first.profile?.primaryEmail).toBe(shared);
      const data = complete({ ...first, profile: { ...first.profile, primaryEmail: second } });
      await saveEmployeeDraft(adminA, { id: draft.id, data, currentStep: 2, workEmailGenerated: true });
      const saved = (await draftRow(draft.id)).data as EmployeeDraftData;
      expect(saved.profile?.primaryEmail).toBe(second);
      const written = (await events(draft.id)).filter((e) => e.type.startsWith('employee-draft.'));
      const { employmentId } = await completeEmployeeDraft(group, draft.id);
      const [{ personId }] = await owner.db.select({ personId: schema.employment.personId }).from(schema.employment).where(eq(schema.employment.id, employmentId));
      expect((await personRow(personId)).primaryEmail).toBe(second);
      await updatePerson(adminA, { personId, fullName: 'Fictional Plain Hire', primaryEmail: changed, workEmail: { employmentId, generated: true } });
      expect((await personRow(personId)).primaryEmail).toBe(changed);
      const [update] = (await events(personId)).filter((e) => e.type === 'person.updated');
      // The addresses and the Employee ID differ from run to run; everything else has to be the same.
      const text = (value: unknown) => [shared, second, third, changed, draft.employeeCode].reduce((out, v, i) => out.replaceAll(v, `<${i}>`), JSON.stringify(value));
      return {
        first: text(first), saved: text(saved), written: text(written), update: text(update.payload),
        suggestion: reason(await suggestWorkEmail(adminA, { companyId: A, fullName: 'Fictional Plain Hire' })), offered: workEmailCompanyIds(await workEmailCompanies(adminA), [A]),
      };
    };
    await owner.db.delete(schema.workEmailSetting).where(eq(schema.workEmailSetting.tenantId, b.tenantId));
    await template({ name: 'Fictional own' });
    await template({ name: 'Fictional for all', allCompanies: true, companyIds: [] });
    expect((await readWorkEmailSettings(group, { page })).enabled).toBe(false);
    const before = await run();
    expect(before).toMatchObject({ suggestion: 'none', offered: null });
    expect(before.written).not.toContain('workEmail');
    expect(before.update).not.toContain('workEmail');

    await setWorkEmailGeneratorEnabled(group, { enabled: true });
    await setWorkEmailGeneratorEnabled(group, { enabled: false });
    expect(await run(), 'switched off').toEqual(before);
    await owner.db.delete(schema.workEmailTemplate).where(eq(schema.workEmailTemplate.tenantId, b.tenantId));
    await setWorkEmailGeneratorEnabled(group, { enabled: true });
    expect(await run(), 'on, without a template').toEqual(before);
    await template({ active: false });
    expect(await run(), 'on, with an inactive template').toEqual(before);
    await template({ companyIds: [B] });
    expect(await run(), 'on, with a template for another company').toEqual(before);
    // The control: the same steps are judged as soon as a template covers the company.
    await template({ allCompanies: true, companyIds: [] });
    expect(String(await failure(run()))).toContain('already uses this work email');
  }, 180_000);

  it('the switch is for a group administrator, and says so once in the audit trail', async () => {
    const switched = async () => (await events(b.tenantId)).filter((e) => e.type.startsWith('work-email-setting.')).map((e) => e.type);
    const before = await switched();
    await setWorkEmailGeneratorEnabled(group, { enabled: true });
    expect(await switched(), 'nothing changed, nothing recorded').toEqual(before);
    for (const [ctx, problem] of [[adminA, 'group_admin_required'], [employee, 'admin_required']] as const) for (const enabled of [true, false])
      expect(await problemOf(setWorkEmailGeneratorEnabled(ctx, { enabled }))).toBe(problem);
    await setWorkEmailGeneratorEnabled(group, { enabled: false });
    expect((await switched()).slice(before.length)).toEqual(['work-email-setting.switched-off']);
    expect((await readWorkEmailSettings(adminA, { page })).enabled).toBe(false);
  });
});

describe('which template a company has', () => {
  it('its own active one, then the one for all companies, and never one that is inactive', async () => {
    const w = word(), name = `${w} Fictional`;
    const C = await company(`Fictional Third ${w}`);
    const both = await template({ name: 'Fictional for two', companyIds: [A, B], domain: 'two.example.com' });
    const all = await template({ name: 'Fictional for all', allCompanies: true, companyIds: [], domain: 'all.example.com' });
    const of = () => Promise.all([A, B, C].map((companyId) => suggested(group, { companyId, fullName: name })));
    expect(await of()).toEqual([at(w, 'two.example.com'), at(w, 'two.example.com'), at(w, 'all.example.com')]);
    expect(await workEmailCompanies(adminA)).toMatchObject({ all: true });
    await setWorkEmailTemplateActive(group, { id: both, active: false });
    expect(await of()).toEqual([at(w, 'all.example.com'), at(w, 'all.example.com'), at(w, 'all.example.com')]);
    await setWorkEmailTemplateActive(group, { id: all, active: false });
    expect(await of()).toEqual(['none', 'none', 'none']);
    await setWorkEmailTemplateActive(group, { id: both, active: true });
    const covered = await workEmailCompanies(adminA);
    expect(covered?.all).toBe(false);
    expect(workEmailCompanyIds(covered, [C, A]), 'only companies of the form, in its order').toEqual([A]);
    // An existing employee: the company, and the name when none is given, come from the record.
    const { employmentId } = await hire(name, at(word()));
    expect(await suggested(adminA, { employmentId })).toBe(at(w, 'two.example.com'));
    expect(await suggested(adminA, { employmentId, fullName: 'Kestrel Changed' })).toBe('kestrel@two.example.com');
  }, 60_000);

  it('a company has one active template, and the refusal names it', async () => {
    const first = await template({ name: 'Fictional first', companyIds: [A, B] });
    const refused = await failure(template({ name: 'Fictional second', companyIds: [B] }));
    expect(refused).toMatchObject({ problem: 'company_has_template', conflict: { company: 'Fictional Other Sdn Bhd', template: 'Fictional first' } });
    const second = await template({ name: 'Fictional second', companyIds: [B], active: false });
    expect(await problemOf(setWorkEmailTemplateActive(group, { id: second, active: true }))).toBe('company_has_template');
    expect(await problemOf(updateWorkEmailTemplate(group, { id: second, version: 1, ...input({ name: 'Fictional second', companyIds: [B] }) }))).toBe('company_has_template');
    // Two active ones for all companies are refused as well; one beside a company's own is not.
    await template({ name: 'Fictional everybody', allCompanies: true, companyIds: [] });
    expect(await failure(template({ name: 'Fictional everybody too', allCompanies: true, companyIds: [] }))).toMatchObject({ problem: 'all_companies_has_template', conflict: { company: null, template: 'Fictional everybody' } });
    // The company leaves the first template, and the second may then have it.
    await updateWorkEmailTemplate(group, { id: first, version: 1, ...input({ name: 'Fictional first', companyIds: [A] }) });
    await setWorkEmailTemplateActive(group, { id: second, active: true });
    expect(await owner.db.$count(schema.workEmailTemplate, eq(schema.workEmailTemplate.tenantId, b.tenantId))).toBe(3);
  }, 60_000);

  it('and the database holds that rule when two administrators save at the same moment', async () => {
    for (const over of [{ companyIds: [A] }, { allCompanies: true, companyIds: [] }]) {
      const results = await Promise.allSettled([template({ name: 'Fictional left', ...over }), template({ name: 'Fictional right', ...over })]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect(lost.reason).toMatchObject({ problem: over.companyIds.length ? 'company_has_template' : 'all_companies_has_template' });
    }
  }, 60_000);
});

describe('who has an address', () => {
  it('number: the first gap, and capital letters and spaces make no difference', async () => {
    await template();
    const w = word();
    expect(await suggested(adminA, { companyId: A, fullName: w })).toBe(at(w));
    await holder(`  ${w.toUpperCase()}@Example.COM `);
    expect(await suggestWorkEmail(adminA, { companyId: A, fullName: w })).toEqual({ ok: true, email: at(`${w}1`), template: 'Fictional template', taken: at(w) });
    await holder(at(`${w}1`));
    await holder(at(`${w}3`));
    expect(await suggested(adminA, { companyId: A, fullName: w })).toBe(at(`${w}2`));
    await holder(at(`${w}2`));
    expect(await suggested(adminA, { companyId: A, fullName: w })).toBe(at(`${w}4`));
  });

  it('random number and random username, until one is free', async () => {
    const zero: WorkEmailRandom = () => 0;
    const w = word();
    const id = await template({ whenTaken: 'random_number' });
    expect(await suggested(adminA, { companyId: A, fullName: w }, zero)).toBe(at(w));
    await holder(at(w));
    await holder(at(`${w}100`));
    expect(await suggested(adminA, { companyId: A, fullName: w }, zero)).toBe(at(`${w}101`));
    await updateWorkEmailTemplate(group, { id, version: 1, ...input({ whenTaken: 'random_username' }) });
    const random = await suggested(adminA, { companyId: A, fullName: w });
    expect(random).toMatch(/^[a-z][a-z2-9]{7}@example\.com$/);
    expect(random).not.toContain(w);
  });

  it('one question to the database, a second when the first sixty are taken, and an answer when all are', async () => {
    await template();
    const w = word();
    const asked = async () => {
      const seen = await observeStatements(() => suggestWorkEmail(adminA, { companyId: A, fullName: w }));
      return { answer: seen.result.ok ? seen.result.email : seen.result.reason, questions: seen.statements.filter((s) => s.sql.includes('app.work_emails_taken')).length };
    };
    await holder(at(w));
    expect(await asked()).toEqual({ answer: at(`${w}1`), questions: 1 });
    const fill = (from: number, to: number) => owner.db.execute(sql`insert into person (tenant_id, full_name, primary_email) select ${b.tenantId}::uuid, 'Fictional Holder', ${w}::text || i || '@example.com' from generate_series(${from}::int, ${to}::int) i`);
    await fill(1, 61);
    expect(await asked()).toEqual({ answer: at(`${w}62`), questions: 2 });
    await fill(62, 999);
    expect(await asked()).toEqual({ answer: 'no_free', questions: 2 });
  }, 60_000);

  it('people who left and open drafts have theirs; a voided import, a discarded draft and another tenant do not', async () => {
    await template();
    const taken = async (w: string) => (await suggested(adminA, { companyId: A, fullName: w })) !== at(w);
    const left = word(), voided = word(), open = word(), elsewhere = word();
    const leaver = await hire('Fictional Leaver', at(left));
    await owner.db.update(schema.employment).set({ terminatedOn: '2026-04-30' }).where(eq(schema.employment.id, leaver.employmentId));
    expect(await taken(left), 'somebody who left').toBe(true);
    const imported = await holder(at(voided));
    expect(await taken(voided)).toBe(true);
    await owner.db.update(schema.person).set({ voidedAt: new Date() }).where(eq(schema.person.id, imported));
    expect(await taken(voided), 'a voided import').toBe(false);
    const draft = await create(adminA, { primaryEmail: at(open) });
    expect(await taken(open), 'an open draft').toBe(true);
    expect(await suggested(adminA, { companyId: A, fullName: open, draftId: draft.id }), 'the draft itself').toBe(at(open));
    await discardEmployeeDraft(adminA, draft.id);
    expect(await taken(open), 'a discarded draft').toBe(false);
    const other = await seedBase();
    await owner.db.insert(schema.person).values({ tenantId: other.tenantId, fullName: 'Fictional Stranger', primaryEmail: at(elsewhere) });
    expect(await taken(elsewhere), 'another tenant').toBe(false);
  }, 60_000);

  it('somebody in a company the administrator does not have: taken, and nothing about who or where', async () => {
    await template();
    const w = word(), secret = 'Fictional Secret Colleague';
    await hire(secret, at(w), B);
    const found = await suggestWorkEmail(adminA, { companyId: A, fullName: w });
    expect(found).toEqual({ ok: true, email: at(`${w}1`), template: 'Fictional template', taken: at(w) });
    for (const generated of [true, false]) {
      const e = await failure(create(adminA, { fullName: w, primaryEmail: at(w), workEmailGenerated: generated }));
      expect(e).toBeInstanceOf(WorkEmailTakenError);
      expect(`${String(e)} ${JSON.stringify(e)} ${JSON.stringify(Object.getOwnPropertyNames(e))}`).not.toMatch(/Secret|Other Sdn/);
    }
    // The function itself: the addresses that were asked for, and only the taken ones.
    const rows = await withTenant(adminA, (tx) => tx.execute(sql`select * from app.work_emails_taken(array[${at(w).toUpperCase()}, ${at(word())}, '  ']::text[], null, null)`));
    expect(Array.from(rows, (row) => ({ ...row }))).toEqual([{ work_emails_taken: at(w) }]);
  }, 60_000);

  it('only an administrator who may edit work emails can ask, and not for more than 1,000 at once', async () => {
    const ask = (ctx: SessionContext, n = 1) => withTenant(ctx, (tx) => tx.execute(sql`select * from app.work_emails_taken((select array_agg(i || '@example.com') from generate_series(1, ${n}::int) i), null, null)`));
    expect(pgSqlState(await failure(ask(employee)))).toBe('42501');
    expect(pgSqlState(await failure(ask(adminA, 1001)))).toBe('54000');
    expect(await failure(ask(adminA, 1000))).toMatchObject({ message: 'nothing was refused' });
    // A session whose role was taken away, and one that claims a role it never had.
    const gone = await scopedAdmin(A);
    await owner.db.delete(schema.roleAssignment).where(eq(schema.roleAssignment.appUserId, gone.userId!));
    expect(pgSqlState(await failure(ask(gone)))).toBe('42501');
    expect(pgSqlState(await failure(ask({ ...employee, roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: null }] })))).toBe('42501');
    const [acl] = await owner.db.execute<Record<string, unknown>>(sql`select p.prosecdef as definer, p.proconfig as config, has_function_privilege('ai_hr_app', p.oid, 'execute') as app,
      not exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0) as "notPublic" from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'app' and p.proname = 'work_emails_taken'`);
    expect(acl).toEqual({ definer: true, config: ['search_path=pg_catalog, public, pg_temp'], app: true, notPublic: true });
  });

  it('a name the rule cannot use comes back as a reason', async () => {
    await template({ rule: 'first_last' });
    for (const [fullName, why] of [['', 'name_missing'], ['陈美玲', 'no_letters'], ['Kestrel', 'needs_two_names']] as const)
      expect(await suggestWorkEmail(adminA, { companyId: A, fullName })).toEqual({ ok: false, reason: why });
  });
});

describe('saving a new employee', () => {
  it('a generated address is saved, and the event names the template and not the address', async () => {
    const id = await template(), w = word();
    const made = await create(adminA, { fullName: `${w} Fictional`, primaryEmail: at(w), workEmailGenerated: true });
    expect(((await draftRow(made.id)).data as EmployeeDraftData).profile?.primaryEmail).toBe(at(w));
    const [event] = await events(made.id);
    expect(event.payload).toMatchObject({ companyId: A, workEmailTemplateId: id });
    expect(JSON.stringify(event.payload)).not.toContain(w);
  });

  it('"generated" is only believed when the template and the name give that address', async () => {
    await template();
    const w = word();
    for (const [fullName, primaryEmail, generated] of [
      [`${w} Fictional`, at(`${w}.boss`), true], [`${w} Fictional`, at(w, 'example.org'), true], ['Kestrel Fictional', at(w), true], [`${w} Fictional`, at(`${w}7`), false],
    ] as const) {
      const made = await create(adminA, { fullName, primaryEmail, workEmailGenerated: generated });
      expect((await events(made.id))[0].payload, primaryEmail).not.toHaveProperty('workEmailTemplateId');
      await discardEmployeeDraft(adminA, made.id);
    }
    // A forged one that is taken gets no suggestion either: it is a typed address.
    await holder(at(`${w}.boss`));
    expect(await refusal(create(adminA, { fullName: `${w} Fictional`, primaryEmail: at(`${w}.boss`), workEmailGenerated: true }))).toEqual({ email: at(`${w}.boss`), suggestion: null });
  }, 60_000);

  it('a taken address: the next free one for a generated, none for a typed, and nothing is written', async () => {
    await template();
    const w = word();
    await holder(at(w));
    const before = [await counter(), await drafts()];
    expect(await refusal(create(adminA, { fullName: w, primaryEmail: at(w), workEmailGenerated: true }))).toEqual({ email: at(w), suggestion: at(`${w}1`) });
    expect(await refusal(create(adminA, { fullName: w, primaryEmail: ` ${w.toUpperCase()}@EXAMPLE.com` }))).toEqual({ email: at(w), suggestion: null });
    expect([await counter(), await drafts()], 'no Employee ID and no draft').toEqual(before);
    const made = await create(adminA, { fullName: w, primaryEmail: at(`${w}1`), workEmailGenerated: true });
    expect((await events(made.id))[0].payload).toHaveProperty('workEmailTemplateId');
  });

  it('a draft: a new address is judged, an unchanged one is not, and the held company decides', async () => {
    const shared = at(word());
    await holder(shared);
    // Made before the generator was switched on, with an address somebody has.
    const made = await create(adminA, { primaryEmail: shared });
    await template();
    await template({ name: 'Fictional for all', allCompanies: true, companyIds: [], domain: 'all.example.com' });
    const open = async () => (await getEmployeeDraft(adminA, made.id))!.data;
    await saveEmployeeDraft(adminA, { id: made.id, data: { ...(await open()), profile: { ...(await open()).profile, phone: '+60120000001' } }, currentStep: 1 });
    expect((await open()).profile).toMatchObject({ primaryEmail: shared, phone: '+60120000001' });
    const w = word();
    await holder(at(w));
    const save = async (primaryEmail: string, workEmailGenerated: boolean, companyId = A) => {
      const data = await open();
      return saveEmployeeDraft(adminA, { id: made.id, data: { ...data, profile: { ...data.profile, fullName: w, primaryEmail }, employment: { ...data.employment, companyId } }, currentStep: 1, workEmailGenerated });
    };
    expect(await refusal(save(at(w), true))).toEqual({ email: at(w), suggestion: at(`${w}1`) });
    expect(await refusal(save(at(w), false))).toEqual({ email: at(w), suggestion: null });
    expect((await open()).profile, 'nothing of a refused save is kept').toMatchObject({ primaryEmail: shared, fullName: 'Fictional New Hire' });
    // A forged company does not choose another template: the Employee ID holds company A.
    expect(await refusal(save(at(w), true, B))).toEqual({ email: at(w), suggestion: at(`${w}1`) });
    await save(at(`${w}1`), true);
    expect((await open()).profile).toMatchObject({ primaryEmail: at(`${w}1`), fullName: w });
    expect((await events(made.id)).at(-1)).toMatchObject({ type: 'employee-draft.updated', payload: { workEmailTemplateId: expect.any(String) } });
    // Saved again with its own address: it is not taken by itself.
    await save(at(`${w}1`), true);
    // Empty is still "not filled in yet".
    await save('', false);
  }, 60_000);

  it('Activate refuses an address somebody took since, keeps the draft, and creates nobody', async () => {
    await template();
    const w = word();
    const made = await create(adminA, { fullName: w, primaryEmail: at(w), workEmailGenerated: true });
    await saveEmployeeDraft(adminA, { id: made.id, data: complete((await getEmployeeDraft(adminA, made.id))!.data), currentStep: 3 });
    const thief = await holder(at(w), 'Fictional Quick Colleague');
    const people = () => owner.db.$count(schema.person, eq(schema.person.tenantId, b.tenantId));
    const before = await people();
    const problem = draftActivationValidation(await failure(completeEmployeeDraft(group, made.id)));
    expect(problem).toEqual({ code: 'work_email_taken', fields: [{ tab: 'profile', field: 'primaryEmail' }] });
    expect([await people(), (await draftRow(made.id))?.reservedEmployeeCode]).toEqual([before, made.employeeCode]);
    await owner.db.update(schema.person).set({ primaryEmail: at(word()) }).where(eq(schema.person.id, thief));
    const { employmentId } = await completeEmployeeDraft(group, made.id);
    expect((await owner.db.select().from(schema.employment).where(eq(schema.employment.id, employmentId)))[0].employeeCode).toBe(made.employeeCode);
  }, 60_000);
});

describe('the employee record', () => {
  it('a shared address stays, and the rest of the record is still saved', async () => {
    await template();
    const shared = at(word());
    const one = await hire('Fictional Twin One', shared), two = await hire('Fictional Twin Two', ` ${shared.toUpperCase()}`);
    for (const [who, name] of [[one, 'Fictional Twin First'], [two, 'Fictional Twin Second']] as const) {
      const now = (await personRow(who.personId)).primaryEmail;
      await updatePerson(adminA, { personId: who.personId, fullName: name, primaryEmail: now, phone: '+60120000002', workEmail: { employmentId: who.employmentId } });
      expect(await personRow(who.personId)).toMatchObject({ fullName: name, primaryEmail: now.trim(), phone: '+60120000002' });
    }
  }, 60_000);

  it('a changed address must be free; a refused save writes nothing', async () => {
    const id = await template(), w = word();
    await holder(at(w));
    const me = await hire(`${w} Fictional`, at(word()));
    const before = await personRow(me.personId);
    const save = (primaryEmail: string, generated: boolean) => updatePerson(adminA, { personId: me.personId, fullName: `${w} Fictional`, primaryEmail, phone: '+60120000003', workEmail: { employmentId: me.employmentId, generated } });
    expect(await refusal(save(at(w), true))).toEqual({ email: at(w), suggestion: at(`${w}1`) });
    expect(await refusal(save(at(w), false))).toEqual({ email: at(w), suggestion: null });
    expect(await personRow(me.personId)).toEqual(before);
    await save(at(`${w}1`), true);
    const [update] = (await events(me.personId)).filter((e) => e.type === 'person.updated');
    expect(update.payload).toMatchObject({ workEmailTemplateId: id });
    await save(at(`${w}-typed`), false);
    expect((await events(me.personId)).filter((e) => e.type === 'person.updated').at(-1)!.payload).not.toHaveProperty('workEmailTemplateId');
    // The record of somebody else says nothing about the template to use: the person's own employment does.
    const other = await hire('Fictional Elsewhere', at(word()), B);
    expect(await refusal(updatePerson(adminA, { personId: me.personId, fullName: w, primaryEmail: at(w), workEmail: { employmentId: other.employmentId, generated: true } }))).toEqual({ email: at(w), suggestion: at(`${w}1`) });
  }, 60_000);

  it('the same person in a second company may keep the address', async () => {
    await template({ companyIds: [A, B] });
    const w = word();
    const first = await hire(`${w} Fictional`, at(w));
    const second = await hireEmployee(group, { companyId: B, departmentId: deptB, employmentType: 'part_time', hiredOn: HIRED_ON, person: { id: first.personId } });
    expect(await suggestWorkEmail(adminB, { employmentId: second.employmentId })).toEqual({ ok: true, email: at(w), template: 'Fictional template', taken: null });
    await updatePerson(group, { personId: first.personId, fullName: `${w} Fictional`, primaryEmail: at(w).toUpperCase(), workEmail: { employmentId: second.employmentId } });
    expect((await personRow(first.personId)).primaryEmail).toBe(at(w).toUpperCase());
  }, 60_000);

  it('imports and self-service keep their own rule, and are seen by the generator', async () => {
    await template();
    const w = word();
    await holder(at(w));
    const imported = await hire('Fictional Imported', at(w));
    await updatePerson(group, { personId: imported.personId, fullName: 'Fictional Imported', primaryEmail: at(w), via: 'import' });
    const moved = at(`${w}1`);
    await updatePerson(group, { personId: imported.personId, fullName: 'Fictional Imported', primaryEmail: moved });
    expect(await suggested(adminA, { companyId: A, fullName: w })).toBe(at(`${w}2`));
  }, 60_000);

  it('no login is created, linked or changed', async () => {
    await template();
    const w = word();
    const me = await hire(`${w} Fictional`, at(word()));
    const userId = await createAppUser(b.tenantId, me.personId, 'employee');
    const logins = async () => JSON.stringify([await owner.db.select().from(schema.appUser).where(eq(schema.appUser.tenantId, b.tenantId)).orderBy(schema.appUser.id),
      Array.from(await owner.db.execute(sql`select * from app_external_identity where app_user_id = ${userId}::uuid`)), Array.from(await owner.db.execute(sql`select count(*)::int as n from app_invitation where tenant_id = ${b.tenantId}::uuid`))]);
    const before = await logins();
    await updatePerson(adminA, { personId: me.personId, fullName: `${w} Fictional`, primaryEmail: at(w), workEmail: { employmentId: me.employmentId, generated: true } });
    await create(adminA, { fullName: `${w} Second`, primaryEmail: at(`${w}1`), workEmailGenerated: true });
    expect(await logins()).toBe(before);
  }, 60_000);
});

describe('who may do what', () => {
  it('an administrator of one company writes for that company only', async () => {
    const id = await template({ name: 'Fictional own' }, adminA);
    expect((await events(id))[0]).toMatchObject({ type: 'work-email-template.created', payload: { name: 'Fictional own', allCompanies: false, companyIds: [A], active: true } });
    const foreign = await seedBase();
    for (const companyIds of [[B], [A, B], [randomUUID()], [foreign.companyId], ['x']]) expect(await problemOf(template({ companyIds, active: false }, adminA)), companyIds.join()).toBe('other_company');
    expect(await problemOf(template({ companyIds: [foreign.companyId], active: false }))).toBe('other_company');
    expect(await problemOf(template({ allCompanies: true, companyIds: [] }, adminA))).toBe('group_admin_required');
    expect(await problemOf(template({}, employee))).toBe('admin_required');
    // Their own template cannot be given to another company either, nor to all.
    for (const [over, problem] of [[{ companyIds: [B] }, 'other_company'], [{ companyIds: [A, B] }, 'other_company'], [{ allCompanies: true, companyIds: [] }, 'group_admin_required']] as const)
      expect(await problemOf(updateWorkEmailTemplate(adminA, { id, version: 1, ...input(over as Partial<WorkEmailTemplateInput>) }))).toBe(problem);
    expect((await owner.db.select().from(schema.workEmailTemplate).where(eq(schema.workEmailTemplate.id, id)))[0]).toMatchObject({ name: 'Fictional own', version: 1, allCompanies: false });
  }, 60_000);

  it('a template that also names another company, or all, is read and not changed', async () => {
    const both = await template({ name: 'Fictional both', companyIds: [A, B] });
    const all = await template({ name: 'Fictional everybody', allCompanies: true, companyIds: [] });
    const onlyB = await template({ name: 'Fictional only B', companyIds: [B], active: false });
    const seen = await readWorkEmailSettings(adminA, { page, templateId: both });
    expect(seen.list.rows.map((row) => [row.name, row.editable, row.companyCount])).toEqual([['Fictional both', false, 2], ['Fictional everybody', false, 0]]);
    expect(seen.groupAdmin).toBe(false);
    expect(seen.companies.map((c) => c.id)).toEqual([A]);
    expect(seen.template).toMatchObject({ id: both, editable: false });
    expect((await readWorkEmailSettings(adminA, { page, templateId: onlyB })).template, 'a template of another company').toBeNull();
    for (const [id, problem] of [[both, 'other_company'], [all, 'group_admin_required'], [onlyB, 'not_found'], [randomUUID(), 'not_found'], ['x', 'not_found']] as const) {
      expect(await problemOf(setWorkEmailTemplateActive(adminA, { id, active: false }))).toBe(problem);
      expect(await problemOf(deleteWorkEmailTemplate(adminA, { id }))).toBe(problem);
      expect(await problemOf(updateWorkEmailTemplate(adminA, { id, version: 1, ...input() }))).toBe(problem);
    }
    // An administrator of both companies may.
    const adminBoth = await scopedAdmin(A, B);
    await setWorkEmailTemplateActive(adminBoth, { id: both, active: false });
    await deleteWorkEmailTemplate(adminBoth, { id: both });
  }, 60_000);

  it('an address is made only for a company and an employee the administrator may edit', async () => {
    await template({ companyIds: [A, B] });
    const w = word();
    const theirs = await hire(`${w} Fictional`, at(word()), B);
    for (const subject of [{ companyId: B, fullName: w }, { companyId: randomUUID(), fullName: w }, { companyId: 'x', fullName: w }, { employmentId: theirs.employmentId }, { employmentId: randomUUID() }])
      expect(await suggestWorkEmail(adminA, subject)).toEqual({ ok: false, reason: 'permission' });
    expect(await suggestWorkEmail(employee, { companyId: A, fullName: w })).toEqual({ ok: false, reason: 'permission' });
    expect(await suggested(adminB, { companyId: B, fullName: w })).toBe(at(w));
    expect(await workEmailCompanies(employee)).toBeNull();
    expect(await problemOf(readWorkEmailSettings(employee, { page }))).toBe('admin_required');
  }, 60_000);
});

describe('changing templates', () => {
  it('what was posted is checked again', async () => {
    for (const [over, problem] of [
      [{ name: '  ' }, 'name_required'], [{ name: 'x'.repeat(121) }, 'name_too_long'], [{ companyIds: [] }, 'companies_required'], [{ rule: 'middle' }, 'rule_invalid'], [{ whenTaken: 'give up' }, 'rule_invalid'],
      [{ domain: 'example' }, 'domain_invalid'], [{ domain: 'example.com, example.org' }, 'domain_invalid'], [{ domain: '' }, 'domain_invalid'],
    ] as const) expect(await problemOf(template(over as Partial<WorkEmailTemplateInput>)), JSON.stringify(over)).toBe(problem);
    const id = await template({ name: '  Fictional   spaced  name ', domain: '@Mail.Example.COM', companyIds: [A, A, A.toUpperCase()] });
    expect((await readWorkEmailSettings(group, { page, templateId: id })).template).toMatchObject({ name: 'Fictional spaced name', domain: 'mail.example.com', companyIds: [A] });
  });

  it('an edit records the names of the fields, and an older copy is refused', async () => {
    const id = await template();
    await updateWorkEmailTemplate(group, { id, version: 1, ...input({ name: 'Fictional renamed', companyIds: [B], rule: 'initials' }) });
    expect((await events(id)).at(-1)).toEqual({ type: 'work-email-template.updated', payload: { name: 'Fictional renamed', previousName: 'Fictional template', fields: ['companies', 'name', 'usernameRule'], allCompanies: false, companyIds: [B] } });
    expect(await problemOf(updateWorkEmailTemplate(group, { id, version: 1, ...input({ name: 'Fictional older copy' }) }))).toBe('stale');
    const before = (await events(id)).length;
    await updateWorkEmailTemplate(group, { id, version: 2, ...input({ name: 'Fictional renamed', companyIds: [B], rule: 'initials' }) });
    expect((await events(id)).length, 'nothing changed, nothing recorded').toBe(before);
    await updateWorkEmailTemplate(group, { id, version: 2, ...input({ name: 'Fictional renamed', allCompanies: true, companyIds: [], rule: 'initials' }) });
    expect(await owner.db.$count(schema.workEmailTemplateCompany, eq(schema.workEmailTemplateCompany.templateId, id))).toBe(0);
    // Off, and to other companies, in one save.
    await updateWorkEmailTemplate(group, { id, version: 3, ...input({ companyIds: [A, B], active: false }) });
    expect((await owner.db.select().from(schema.workEmailTemplateCompany).where(eq(schema.workEmailTemplateCompany.templateId, id))).map((row) => row.active)).toEqual([false, false]);
  }, 60_000);

  it('only an inactive template is deleted, and the addresses it made stay', async () => {
    const id = await template(), w = word();
    const me = await hire(`${w} Fictional`, at(word()));
    await updatePerson(adminA, { personId: me.personId, fullName: `${w} Fictional`, primaryEmail: at(w), workEmail: { employmentId: me.employmentId, generated: true } });
    expect(await problemOf(deleteWorkEmailTemplate(adminA, { id }))).toBe('active');
    expect(await setWorkEmailTemplateActive(adminA, { id, active: false })).toEqual({ name: 'Fictional template' });
    await setWorkEmailTemplateActive(adminA, { id, active: false });
    expect(await deleteWorkEmailTemplate(adminA, { id })).toEqual({ name: 'Fictional template' });
    expect((await events(id)).map((e) => e.type)).toEqual(['work-email-template.created', 'work-email-template.deactivated', 'work-email-template.deleted']);
    expect(await problemOf(deleteWorkEmailTemplate(adminA, { id }))).toBe('not_found');
    expect((await personRow(me.personId)).primaryEmail).toBe(at(w));
  }, 60_000);

  it('the list is searched by the name and by a company, and has pages', async () => {
    for (const [name, companyIds] of [['Fictional pear', [A]], ['Fictional apple', [B]], ['Fictional 100% plum', [A, B]]] as const) await template({ name, companyIds: [...companyIds], active: false });
    await template({ name: 'Fictional everybody', allCompanies: true, companyIds: [] });
    const names = async (over: Partial<Parameters<typeof readWorkEmailSettings>[1]> = {}, ctx = group) => (await readWorkEmailSettings(ctx, { page, ...over })).list.rows.map((row) => row.name.replace('Fictional ', ''));
    expect(await names()).toEqual(['100% plum', 'apple', 'everybody', 'pear']);
    expect(await names({ q: 'APPLE' })).toEqual(['apple']);
    expect(await names({ q: 'other sdn' })).toEqual(['100% plum', 'apple']);
    expect(await names({ q: '0%' })).toEqual(['100% plum']);
    expect(await names({ q: '%' })).toEqual(['100% plum']);
    expect(await names({ companyIds: [A] })).toEqual(['100% plum', 'everybody', 'pear']);
    expect(await names({}, adminB)).toEqual(['100% plum', 'apple', 'everybody']);
    const first = await readWorkEmailSettings(group, { page: { ...page, limit: 3 } });
    expect([first.list.rows.length, first.list.hasNext, first.list.total.count]).toEqual([3, true, 4]);
    const next = await readWorkEmailSettings(group, { page: { ...page, limit: 3, after: first.list.rows[2].id } });
    expect([next.list.rows.map((row) => row.name), next.list.hasPrev, next.list.hasNext]).toEqual([['Fictional pear'], true, false]);
    expect((await readWorkEmailSettings(group, { page })).companies.map((c) => c.name).filter((n) => /Acme|Other/.test(n))).toEqual(['Acme Sdn Bhd', 'Fictional Other Sdn Bhd']);
  }, 60_000);
});
