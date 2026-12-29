/**
 * Board 59c30760: two saves of one work email at the same moment (core/work-email-generator.ts claimWorkEmailTx).
 *
 * A save takes the lock app.create_login_person (0676) takes for that address and asks again in the same transaction. Each case
 * here holds one side open on its own connection, sees the other side WAIT in pg_locks, and only then lets go, so that nothing
 * depends on luck: two new employees, a draft and a new employee, a record, a new login person and a hire of an import.
 * All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import * as schema from '../db/schema';
import { createEmployeeDraftWithReservedCode, saveEmployeeDraft } from '../core/employee-draft';
import { createConfig } from '../core/employee-id-config';
import { hireEmployee, updatePerson } from '../core/org';
import { createWorkEmailTemplate, setWorkEmailGeneratorEnabled, WorkEmailTakenError } from '../core/work-email-generator';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base, group: SessionContext;
beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  group = { ...adminCtx(b), grants: [{ role: 'hr_admin', companyId: null }] };
  await createConfig(group, { companyId: b.companyId, prefix: 'WER', startNumber: 1, numberLength: 5, increment: 1, allowManualOverride: true });
  await createWorkEmailTemplate(group, { name: 'Fictional template', allCompanies: false, companyIds: [b.companyId], rule: 'first', whenTaken: 'number', domain: 'example.com', active: true });
  await setWorkEmailGeneratorEnabled(group, { enabled: true });
}, 180_000);
beforeEach(async () => { await owner.db.delete(schema.employeeDraft).where(eq(schema.employeeDraft.tenantId, b.tenantId)); });
afterAll(closeAll);

const word = () => 'z' + randomUUID().replace(/-/g, '').slice(0, 12).replace(/\d/g, (d) => 'ghijklmnop'[Number(d)]);
const create = (fullName: string, primaryEmail: string) => createEmployeeDraftWithReservedCode(group, { companyId: b.companyId, fullName, primaryEmail, workEmailGenerated: true });
const refusal = (e: unknown) => (e instanceof WorkEmailTakenError ? { email: e.email, suggestion: e.suggestion } : String(e));
/** The outcome as a value at once, so that a refusal is never an unhandled rejection while the test waits for something else. */
const settled = <T>(work: Promise<T>) => work.then((value) => ({ value, refused: null as ReturnType<typeof refusal> | null }), (e) => ({ value: null as T | null, refused: refusal(e) as ReturnType<typeof refusal> | null }));

/** Requests on one advisory key that are not granted yet. */
async function waiting(key: string): Promise<number> {
  const [row] = await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from pg_catalog.pg_locks l cross join (select hashtextextended(${key}, 0) as k) target
    where l.locktype = 'advisory' and not l.granted and l.objsubid = 1 and l.classid::bigint = ((target.k >> 32) & 4294967295) and l.objid::bigint = (target.k & 4294967295)`);
  return row.n;
}
async function untilWaiting(key: string, n: number) {
  for (let i = 0; i < 300; i++) { if (await waiting(key) >= n) return; await new Promise((yes) => setTimeout(yes, 10)); }
  throw new Error(`Expected ${n} waiting on ${key}`);
}
const addressKey = (email: string) => `login-person:${b.tenantId}:${email}`;
const accessKey = () => `access-configuration:${b.tenantId}`;
/** Does the work in a transaction of its own and keeps it open until `commit`. */
async function open<T>(work: (tx: Tx) => Promise<T>) {
  let ready!: () => void, release!: () => void, fail!: (e: unknown) => void;
  const started = new Promise<void>((yes, no) => { ready = yes; fail = no; }), finish = new Promise<void>((yes) => { release = yes; });
  const done = withTenant(group, async (tx) => { const value = await work(tx); ready(); await finish; return value; });
  done.catch(fail);
  await started;
  return { commit: () => { release(); return done; } };
}
/** Who has these addresses now, people and drafts. */
const holders = async (w: string) => Array.from(await owner.db.execute<{ email: string }>(sql`select lower(btrim(p.primary_email)) as email from person p where p.tenant_id = ${b.tenantId}::uuid and p.primary_email ilike ${w + '%'}
  union all select lower(btrim(d.data -> 'profile' ->> 'primaryEmail')) from employee_draft d where d.tenant_id = ${b.tenantId}::uuid and d.data -> 'profile' ->> 'primaryEmail' ilike ${w + '%'} order by 1`), (row) => row.email);

describe('two saves of one address at the same moment', () => {
  it('two new employees: the second is told the next free address, and both end with one of their own', async () => {
    const w = word(), email = `${w}@example.com`;
    const gate = await open((tx) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${addressKey(email)}, 0))`));
    const both = [settled(create(w, email)), settled(create(w, email))];
    await untilWaiting(addressKey(email), 2);
    await gate.commit();
    const results = await Promise.all(both);
    expect(results.filter((r) => r.value)).toHaveLength(1);
    expect(results.filter((r) => r.refused).map((r) => r.refused)).toEqual([{ email, suggestion: `${w}1@example.com` }]);
    await create(w, `${w}1@example.com`);
    expect(await holders(w)).toEqual([`${w}1@example.com`, email].sort());
  }, 60_000);

  it('a draft being saved and a new employee', async () => {
    const w = word(), email = `${w}@example.com`;
    const saving = await open((tx) => saveEmployeeDraft(group, { data: { profile: { fullName: w, primaryEmail: email }, employment: { companyId: b.companyId } }, currentStep: 1, workEmailGenerated: true }, tx));
    const second = settled(create(w, email));
    await untilWaiting(addressKey(email), 1);
    await saving.commit();
    expect((await second).refused).toEqual({ email, suggestion: `${w}1@example.com` });
    expect(await holders(w)).toEqual([email]);
  }, 60_000);

  it('a record being saved and a new employee; a save that is rolled back gives the address back', async () => {
    const w = word(), email = `${w}@example.com`;
    const me = await hireEmployee(group, { companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2026-03-01', person: { fullName: `${w} Fictional`, primaryEmail: `old.${w}@example.com` } });
    const record = (tx?: Tx) => updatePerson(group, { personId: me.personId, fullName: `${w} Fictional`, primaryEmail: email, workEmail: { employmentId: me.employmentId, generated: true } }, tx);
    let release!: () => void;
    const finish = new Promise<void>((yes) => { release = yes; });
    let started!: () => void;
    const ready = new Promise<void>((yes) => { started = yes; });
    const undone = withTenant(group, async (tx) => { await record(tx); started(); await finish; throw new Error('Fictional failure'); }).catch((e: Error) => e.message);
    await ready;
    const first = settled(create(w, email));
    await untilWaiting(addressKey(email), 1);
    release();
    expect(await undone).toBe('Fictional failure');
    expect((await first).refused).toBeNull();
    expect((await settled(record())).refused).toEqual({ email, suggestion: `${w}1@example.com` });

    await owner.db.delete(schema.employeeDraft).where(eq(schema.employeeDraft.tenantId, b.tenantId));
    const saving = await open(record);
    const second = settled(create(w, email));
    await untilWaiting(addressKey(email), 1);
    await saving.commit();
    expect((await second).refused).toEqual({ email, suggestion: `${w}1@example.com` });
  }, 60_000);

  it('a login person being created and a new employee, both ways round', async () => {
    const login = (email: string) => (tx: Tx) => tx.execute(sql`select app.create_login_person('Fictional Login', ${email})`);
    const w = word(), email = `${w}@example.com`;
    const creating = await open(login(email));
    const second = settled(create(w, email));
    await untilWaiting(accessKey(), 1);
    await creating.commit();
    expect((await second).refused).toEqual({ email, suggestion: `${w}1@example.com` });

    const v = word(), other = `${v}@example.com`;
    const me = await hireEmployee(group, { companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2026-03-01', person: { fullName: `${v} Fictional`, primaryEmail: `old.${v}@example.com` } });
    const saving = await open((tx) => updatePerson(group, { personId: me.personId, fullName: `${v} Fictional`, primaryEmail: other, workEmail: { employmentId: me.employmentId, generated: true } }, tx));
    const late = withTenant(group, login(other)).then(() => 'created', (e) => String((e as { cause?: unknown }).cause ?? e));
    await untilWaiting(accessKey(), 1);
    await saving.commit();
    expect(await late).toContain('manual_identity_conflict');
    expect(await owner.db.$count(schema.person, and(eq(schema.person.tenantId, b.tenantId), eq(schema.person.primaryEmail, other)))).toBe(1);
  }, 60_000);

  it('an import adding somebody and a new employee', async () => {
    const w = word(), email = `${w}@example.com`;
    // The hire an import row does, in the import's own transaction (core/import.ts).
    const importing = await open((tx) => hireEmployee(group, { companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2026-03-01', person: { fullName: 'Fictional Imported', primaryEmail: email.toUpperCase() } }, tx));
    const second = settled(create(w, email));
    await untilWaiting(accessKey(), 1);
    await importing.commit();
    expect((await second).refused).toEqual({ email, suggestion: `${w}1@example.com` });
  }, 60_000);

  it('another address does not wait, and neither does a save the generator does not cover', async () => {
    const w = word(), email = `${w}@example.com`;
    const gate = await open((tx) => tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${addressKey(email)}, 0))`));
    try {
      const free = word();
      expect(await create(free, `${free}@example.com`)).toMatchObject({ id: expect.any(String) });
      await setWorkEmailGeneratorEnabled(group, { enabled: false });
      expect(await create(w, email)).toMatchObject({ id: expect.any(String) });
    } finally {
      await gate.commit();
      await setWorkEmailGeneratorEnabled(group, { enabled: true });
    }
  }, 60_000);
});
