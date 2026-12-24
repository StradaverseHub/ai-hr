/**
 * 07fa93d7, stage 2, migration 10560 — AN EMPLOYEE'S OWN TP3 NAMES THE FORM OF ITS ASSESSMENT YEAR.
 *
 * app.my_tp3_save_draft accepted one marker, 'tp3-2026'. 10560 restates it with one changed condition. These cases run as
 * the real restricted application role (`withTenant`, ai_hr_app under row security), not as the owner.
 *
 * WHY THE DATABASE'S OWN DAY IS PINNED. app.my_tp3_eligible lets a person save only in the calendar year they joined, and
 * takes that year from the server clock. So that the 2027 cases run on every day of every year, `beforeAll` restates that
 * one helper with a fixed "today" and `afterAll` puts the installed definition back. Nothing else is touched, and the
 * function under test is the installed one.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import { myTp3History, saveMyTp3Draft, submitMyTp3, type MyTp3WriteInput } from '../packs/payroll/service';
import { requirePackFor } from '../localization/registry';
import { pgErrorChain, pgSqlState } from '../lib/db-error';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const migration = (tag: string) => readFileSync(join(__dirname, '..', 'db/migrations', `${tag}.sql`), 'utf8');
const SIGNATURE = 'app.my_tp3_save_draft(uuid,integer,integer,smallint,jsonb,jsonb,boolean)';
const restated = (source: string) => {
  const at = source.indexOf('CREATE OR REPLACE FUNCTION app.my_tp3_save_draft(');
  expect(at, 'the migration restates the function').toBeGreaterThanOrEqual(0);
  const end = source.indexOf('END $$;', at);
  expect(end).toBeGreaterThan(at);
  return source.slice(at, end + 'END $$;'.length);
};
const OLD_CONDITION = `wanted_payload->>'form' IS DISTINCT FROM 'tp3-2026'`;
const NEW_CONDITION = `(CASE WHEN wanted_payload->>'form' ~ '^tp3-[0-9]{4}$' THEN substr(wanted_payload->>'form',5)::integer NOT BETWEEN 2026 AND y ELSE true END)`;

let base: Base;
let installedEligible = '';
const TODAY_IN_SQL = `today date:=(now() AT TIME ZONE 'Asia/Kuala_Lumpur')::date`;
async function databaseDay(day: string) {
  expect(installedEligible.split(TODAY_IN_SQL), 'the helper still takes its day in one place').toHaveLength(2);
  await owner.client.unsafe(installedEligible.replace(TODAY_IN_SQL, `today date:=date '${day}'`));
}

beforeAll(async () => {
  await migrateTestDb();
  const [row] = await owner.client<{ body: string }[]>`select pg_get_functiondef('app.my_tp3_eligible(uuid)'::regprocedure) as body`;
  installedEligible = row.body;
});
afterEach(async () => { if (installedEligible) await owner.client.unsafe(installedEligible); });
afterAll(closeAll);
beforeEach(async () => { await resetDb(); base = await seedBase(); });

let serial = 0;
async function joiner(hiredOn: string) {
  const hired = await hireEmployee(adminCtx(base), {
    person: { fullName: 'Fictional own TP3 employee', primaryEmail: `${randomUUID()}@example.invalid` },
    companyId: base.companyId, departmentId: base.deptA, employmentType: 'full_time', hiredOn,
  });
  const userId = await createAppUser(base.tenantId, hired.personId, 'employee');
  const ctx: SessionContext = { ...adminCtx(base), userId, personId: hired.personId, roles: ['employee'], grants: [{ role: 'employee', companyId: base.companyId }] };
  await requirePackFor('MY').statutory.set(adminCtx(base), { personId: hired.personId, icNumber: `90010110${String(++serial).padStart(4, '0')}`, taxCategory: 3, numChildren: 2 });
  const input: MyTp3WriteInput = {
    employmentId: hired.employmentId, assessmentYear: Number(hiredOn.slice(0, 4)), expectedRevision: 0, deductionMonth: 1,
    previousEmployers: [{ name: 'Fictional former employer', tin: 'F000001' }],
    sectionC: { c1: { amount: 10_000 }, c3: { amount: 1_000 }, c5: { amount: 500 } }, sectionD: { c7: { amount: 1_000 } }, declarationAccepted: false,
  };
  return { ...hired, ctx, input };
}
const rawSave = (e: { ctx: SessionContext; employmentId: string }, year: number, payload: unknown, revision = 0) => withTenant(e.ctx, (tx) =>
  tx.execute(sql`select app.my_tp3_save_draft(${e.employmentId}::uuid,${year},${revision},null::smallint,'[]'::jsonb,${JSON.stringify(payload)}::jsonb,false)`));
const payloadOn = (form: unknown) => ({ form, sectionC: {}, sectionD: {} });
async function refused(work: () => Promise<unknown>, message: string) {
  let failure: unknown;
  try { await work(); } catch (error) { failure = error; }
  expect(failure, 'the application role must be refused').toBeDefined();
  expect(pgSqlState(failure)).toBe('P0001');
  expect(pgErrorChain(failure).map((error) => error.message).join('\n')).toContain(message);
}
const drafts = () => owner.db.select().from(schema.employeeTp3Draft).where(eq(schema.employeeTp3Draft.tenantId, base.tenantId));
const saves = async () => (await owner.db.select({ payload: schema.domainEvent.payload }).from(schema.domainEvent)
  .where(eq(schema.domainEvent.eventType, 'employee.tp3draft.saved')).orderBy(schema.domainEvent.occurredAt)).map((event) => event.payload as Record<string, unknown>);

describe('10560 changes one condition and nothing else', () => {
  it('the body is 5004’s, apart from the form condition', () => {
    const before = restated(migration('5004_access_reader_writer_payroll_inputs')), after = restated(migration('10560_my_tp3_form_by_year'));
    expect(before.split(OLD_CONDITION), '5004 has the old condition once').toHaveLength(2);
    expect(after.split(NEW_CONDITION), '10560 has the new one once').toHaveLength(2);
    expect(after.replace(NEW_CONDITION, OLD_CONDITION)).toBe(before);
    // One statement: no table, policy, grant, trigger or data change comes with it.
    const statements = migration('10560_my_tp3_form_by_year').replace(/^--.*$/gm, '').replace(after, '').trim();
    expect(statements).toBe('');
  });

  it('is installed, runs with the owner’s rights on a fixed search path, and only the application role may call it', async () => {
    const [live] = await owner.client<{ body: string; definer: boolean; config: string[]; same_owner: boolean; app: boolean; everyone: boolean }[]>`
      select p.prosrc as body,p.prosecdef as definer,p.proconfig as config,
       p.proowner=(select o.proowner from pg_proc o where o.oid='app.my_tp3_insert(uuid,integer,smallint,jsonb,jsonb)'::regprocedure) as same_owner,
       has_function_privilege('ai_hr_app',p.oid,'EXECUTE') as app,
       exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0) as everyone
      from pg_proc p where p.oid=${SIGNATURE}::regprocedure`;
    expect(restated(migration('10560_my_tp3_form_by_year'))).toContain(live.body);
    expect(live.body).toContain(NEW_CONDITION);
    expect(live).toMatchObject({ definer: true, config: ['search_path=pg_catalog, public, pg_temp'], same_owner: true, app: true, everyone: false });
  });
});

describe('as the application role', () => {
  it('a 2027 form is saved as a draft, changed, submitted, and reaches the payroll figures', async () => {
    await databaseDay('2027-01-15');
    const e = await joiner('2027-01-05');
    expect(await saveMyTp3Draft(e.ctx, { ...e.input, form: 'tp3-2027' })).toMatchObject({ revision: 1 });
    // RM3,000 of childcare: D7 of the 2027 form, above what 2026's D7 (breastfeeding equipment, RM1,000) would allow.
    const result = await submitMyTp3(e.ctx, { ...e.input, form: 'tp3-2027', sectionD: { c7: { amount: 3_000 } }, expectedRevision: 1, declarationAccepted: true });
    expect(result).toMatchObject({ revision: 3, seed: { applied: true } });
    const history = await myTp3History(e.ctx);
    expect(history.records).toHaveLength(1);
    expect(history.records[0]).toMatchObject({ assessmentYear: 2027, payload: { form: 'tp3-2027', sectionD: { c7: { amount: 3_000 } } } });
    expect(history.drafts[0]).toMatchObject({ payload: { form: 'tp3-2027' }, projectionOutcome: { applied: true } });
    const [statutory] = await owner.db.select().from(schema.employeeStatutoryMy).where(eq(schema.employeeStatutoryMy.personId, e.personId));
    expect(statutory).toMatchObject({ tp3Year: 2027, tp3NetRemuneration: '9000.00', tp3PcbPaid: '500.00', tp3Lp: '3000.00' });
  });

  it('a 2026 form still works', async () => {
    await databaseDay('2026-12-20');
    const e = await joiner('2026-12-01');
    await saveMyTp3Draft(e.ctx, { ...e.input, form: 'tp3-2026' });
    await submitMyTp3(e.ctx, { ...e.input, form: 'tp3-2026', expectedRevision: 1, declarationAccepted: true });
    expect((await myTp3History(e.ctx)).records[0]).toMatchObject({ assessmentYear: 2026, payload: { form: 'tp3-2026', sectionD: { c7: { amount: 1_000 } } } });
    // The limit is the year's own: RM1,000 for D7 in 2026.
    const other = await joiner('2026-12-02');
    await expect(saveMyTp3Draft(other.ctx, { ...other.input, sectionD: { c7: { amount: 3_000 } } })).rejects.toThrow(/annual limit of RM 1000\.00/);
  });

  it('the earlier marker is accepted on a 2027 draft, because the previous version writes it while a release is installed', async () => {
    await databaseDay('2027-01-02');
    const e = await joiner('2027-01-01');
    await rawSave(e, 2027, payloadOn('tp3-2026'));
    expect((await drafts()).map((draft) => [draft.assessmentYear, (draft.payload as { form: string }).form])).toEqual([[2027, 'tp3-2026']]);
  });

  it.each([
    ['a later form', 'tp3-2028'], ['a form before 2026', 'tp3-2025'], ['no year', 'tp3-'], ['letters for a year', 'tp3-20x7'], ['a short year', 'tp3-27'], ['a year too large to cast', 'tp3-99999999999999999999'],
    ['text before', 'xtp3-2027'], ['text after', 'tp3-2027 '], ['a second line', 'tp3-2027\ntp3-2026'], ['another form', 'tp1-2027'], ['an empty marker', ''], ['null', null], ['a number', 2027], ['an object', { form: 'tp3-2027' }],
  ])('refuses %s with the function’s own message, never a cast error', async (_what, marker) => {
    await databaseDay('2027-01-15');
    const e = await joiner('2027-01-05');
    await refused(() => rawSave(e, 2027, payloadOn(marker)), 'Invalid TP3 draft');
    expect(await drafts()).toEqual([]);
  });

  it('refuses a payload with no marker, a 2027 form for 2026, another year and another person’s employment', async () => {
    await databaseDay('2026-12-20');
    const e = await joiner('2026-12-01'), other = await joiner('2026-12-01');
    await refused(() => rawSave(e, 2026, { sectionC: {}, sectionD: {} }), 'Invalid TP3 draft');
    await refused(() => rawSave(e, 2026, payloadOn('tp3-2027')), 'Invalid TP3 draft');
    await refused(() => rawSave(e, 2027, payloadOn('tp3-2027')), 'Invalid TP3 draft');
    await refused(() => rawSave({ ctx: e.ctx, employmentId: other.employmentId }, 2026, payloadOn('tp3-2026')), 'TP3 own employment required');
    expect(await drafts()).toEqual([]);
  });

  it('a page of another year’s form is refused before anything is written', async () => {
    await databaseDay('2027-01-15');
    const e = await joiner('2027-01-05');
    await expect(saveMyTp3Draft(e.ctx, { ...e.input, form: 'tp3-2026' })).rejects.toMatchObject({ reason: 'otherForm' });
    await expect(saveMyTp3Draft(e.ctx, { ...e.input, form: 'tp3-2028' })).rejects.toMatchObject({ reason: 'otherForm' });
    expect([await drafts(), await saves()]).toEqual([[], []]);
  });
});

describe('a 2027 draft the previous version saved on the 2026 form', () => {
  const OLD = { form: 'tp3-2026', sectionC: { c1: { amount: 10_000 } }, sectionD: { c7: { amount: 950 } } };

  it('is not readable as a 2027 form, is replaced only on the person’s word, and stays on the save’s event', async () => {
    await databaseDay('2027-01-02');
    const e = await joiner('2027-01-01');
    await rawSave(e, 2027, OLD);
    const change: MyTp3WriteInput = { ...e.input, form: 'tp3-2027', sectionD: { c4: { subItems: { e: 950 } } }, expectedRevision: 1 };
    await expect(saveMyTp3Draft(e.ctx, change)).rejects.toMatchObject({ reason: 'replacesOtherForm', detail: { year: '2027', form: '2026', current: '2027' } });
    await expect(submitMyTp3(e.ctx, { ...change, declarationAccepted: true })).rejects.toMatchObject({ reason: 'replacesOtherForm' });
    expect((await myTp3History(e.ctx)).drafts[0]).toMatchObject({ revision: 1, payload: OLD });

    await saveMyTp3Draft(e.ctx, { ...change, replacesOtherForm: true });
    expect((await myTp3History(e.ctx)).drafts[0]).toMatchObject({ revision: 2, payload: { form: 'tp3-2027', sectionD: { c4: { amount: 950, subItems: { e: 950 } }, c7: { amount: 0 } } } });
    expect((await saves()).at(-1)).toMatchObject({ assessmentYear: 2027, revision: 2, replacedForm: OLD });
    // From then on it is an ordinary 2027 draft: no confirmation, and no second copy on the event.
    await saveMyTp3Draft(e.ctx, { ...change, expectedRevision: 2 });
    expect((await saves()).at(-1)).not.toHaveProperty('replacedForm');
  });

  it('needs no confirmation when its Section D holds no money', async () => {
    await databaseDay('2027-01-02');
    const e = await joiner('2027-01-01');
    await rawSave(e, 2027, { ...OLD, sectionD: { c7: { amount: 0 } } });
    await saveMyTp3Draft(e.ctx, { ...e.input, form: 'tp3-2027', expectedRevision: 1 });
    expect((await myTp3History(e.ctx)).drafts[0]).toMatchObject({ revision: 2, payload: { form: 'tp3-2027' } });
  });
});

describe('the day the helper really uses', () => {
  it('is the server’s own day again after these cases', async () => {
    const [row] = await owner.client<{ body: string }[]>`select pg_get_functiondef('app.my_tp3_eligible(uuid)'::regprocedure) as body`;
    expect(row.body).toBe(installedEligible);
    expect(row.body).toContain(TODAY_IN_SQL);
  });
});
