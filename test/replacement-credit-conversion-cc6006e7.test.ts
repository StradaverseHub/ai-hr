/**
 * Board cc6006e7 (stage 1): MIGRATION 10570 ON A COMPANY GROUP THAT IS ALREADY IN USE, forwards and back.
 *
 * The populated state is built through the real services: a company that uses Replacement Credit with every setting away
 * from its default, one that switched it off and kept its settings, one that is off with none ever saved, and a company
 * without a row at all; a credit already held, a request still waiting, and employees on both sides of the older choice.
 * Then, in ONE transaction that is never committed:
 *
 *   as it was before 10570  ->  the migration file, statement by statement  ->  as it was before 10570, again
 *
 * and after each step the settings, the held credits, the requests, the change history and EVERY employee's answer to "may I
 * ask?" are compared with the first. The transaction holds the tables the migration changes, so everything inside it is read
 * on its own connection.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant, type Tx } from '../db/client';
import * as schema from '../db/schema';
import type { ReplacementRequestEligibility } from '../db/schema';
import { checkIn, checkOut } from '../core/attendance';
import { setCompensation } from '../core/comp';
import { hireEmployee } from '../core/org';
import { setRestDay } from '../core/roster';
import { isReplacementRequestEligibleTx, mayAskForReplacementCreditTx, type ReplacementRequestChoice } from '../core/replacement-eligibility';
import { submitReplacementLeaveRequest } from '../core/replacement-request';
import { grantLeaveCreditRows, setToilPolicy } from '../core/toil';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';

const FILE = 'db/migrations/10570_replacement_request_selection.sql';
const TODAY = '2026-07-20';
const HELD = '2026-07-04';
const WAITING = '2026-07-11';

/** The rollback the migration's header states, in its order. The conversion tables of the later migration 10610 refer to the key 10570
 *  added, so that reference goes first. */
const BACK = [
  'alter table public.toil_conversion_version drop constraint if exists toil_conversion_version_policy_fk',
  'drop table public.toil_request_member',
  'drop index public.toil_policy_id_tenant_uq',
  'alter table public.toil_policy drop constraint toil_policy_request_selection_check',
  'alter table public.toil_policy drop column request_selection_mode, drop column request_criteria',
];
const forward = () => {
  const statements = readFileSync(resolve(__dirname, '..', FILE), 'utf8').split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean);
  expect(statements.length, 'the migration was read').toBeGreaterThan(10);
  return statements;
};

let b: Base;
const companies = { using: '', stopped: '', never: '', noRow: '' };
const employees: { id: string; companyId: string; label: string }[] = [];
let eligibility: ReplacementRequestEligibility;

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  const ctx = await entitledCtx(b);
  companies.using = b.companyId;
  const departments: Record<string, { a: string; b: string }> = { [b.companyId]: { a: b.deptA, b: b.deptB } };
  for (const key of ['stopped', 'never', 'noRow'] as const) {
    const [c] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: `Fictional ${key}` }).returning({ id: schema.company.id });
    companies[key] = c.id;
    const [x, y] = await owner.db.insert(schema.department).values(['A', 'B'].map((name) => ({ tenantId: b.tenantId, companyId: c.id, name }))).returning({ id: schema.department.id });
    departments[c.id] = { a: x.id, b: y.id };
  }
  for (const companyId of Object.values(companies))
    for (const [label, departmentId, division] of [['inside', departments[companyId].a, 'North'], ['no division', departments[companyId].a, null], ['other department', departments[companyId].b, 'North'], ['named', departments[companyId].b, null]] as const) {
      const e = await hireEmployee(ctx, {
        person: { fullName: `Fictional ${label}`, primaryEmail: `${companyId.slice(0, 8)}-${label.replace(' ', '-')}@example.test` },
        companyId, departmentId, employmentType: 'full_time', hiredOn: '2024-01-01', grantLeaveTypes: [],
      });
      await setCompensation(ctx, { employmentId: e.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
      if (division) await owner.db.execute(sql`update employment set org_division = ${division} where id = ${e.employmentId}::uuid`);
      employees.push({ id: e.employmentId, companyId, label });
    }
  const of = (companyId: string, label: string) => employees.find((e) => e.companyId === companyId && e.label === label)!.id;
  eligibility = { departmentIds: [b.deptA], divisions: ['North'], employmentIds: [of(b.companyId, 'named')] };
  const everySetting = {
    accrualBasis: 'premium_equivalent' as const, expiryDays: 45, expiryMonths: 7, expiryUnit: 'months' as const, expiryBasis: 'applied_date' as const, onExpiry: 'lapse' as const,
    allowFirstScheduleEligible: true, autoAccrueOnApproval: true, carryForwardAtYearEnd: true, employeeRequestEnabled: true, replacementLeaveFrom: 'working_hours' as const,
    extendedHoursEnabled: true, extendedHalfDayMinutes: 200, extendedFullDayMinutes: 420, extendedBreakMinutes: 30, extendedGraceMinutes: 10,
  };
  await setToilPolicy(ctx, { companyId: companies.using, enabled: true, ...everySetting, requestEligibility: eligibility });
  // Stopped later: everything it chose is still stored, and it still holds a credit.
  await setToilPolicy(ctx, { companyId: companies.stopped, enabled: true, ...everySetting, requestEligibility: { departmentIds: [departments[companies.stopped].a] } });
  for (const companyId of [companies.using, companies.stopped]) {
    const employmentId = of(companyId, 'inside');
    await setRestDay(ctx, { employmentId, shiftDate: HELD });
    await grantLeaveCreditRows(ctx, { employmentId, rows: [{ workedDate: HELD, dayType: 'rest_day', claimStart: '08:00', claimEnd: '17:00' }], reason: 'Stock take', today: TODAY, approvedOn: new Date('2026-07-20T03:00:00.000Z') });
  }
  const asker = of(companies.using, 'inside');
  await setRestDay(ctx, { employmentId: asker, shiftDate: WAITING });
  await checkIn(ctx, { employmentId: asker, date: WAITING, time: '08:00:00' });
  await checkOut(ctx, { employmentId: asker, date: WAITING, time: '17:00:00' });
  await submitReplacementLeaveRequest(ctx, { employmentId: asker, unit: 'day', lines: [{ workedDate: WAITING, days: 1 }], today: TODAY });
  await setToilPolicy(ctx, { companyId: companies.stopped, enabled: false, ...everySetting });
  await setToilPolicy(ctx, { companyId: companies.never, enabled: false, accrualBasis: 'hours_worked', expiryDays: 90, onExpiry: 'convert_to_pay', allowFirstScheduleEligible: false, carryForwardAtYearEnd: false });
}, 240_000);
afterAll(closeAll);

const whole = async (tx: Tx, table: string) =>
  Array.from(await tx.execute<{ row: Record<string, unknown> }>(sql.raw(`select to_jsonb(t) as row from public.${table} t order by t.id`))).map((r) => r.row);
/** Everything a company would notice, as stored. */
async function state(tx: Tx) {
  const out: Record<string, Record<string, unknown>[]> = {};
  for (const table of ['toil_policy', 'toil_accrual', 'leave_ledger', 'replacement_leave_request', 'replacement_leave_request_date', 'domain_event', 'leave_type']) out[table] = await whole(tx, table);
  return out;
}
const policyOf = (rows: Record<string, unknown>[], companyId: string) => rows.find((r) => r.company_id === companyId);
const without = (rows: Record<string, unknown>[], keys: string[]) => rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !keys.includes(k))));

/** Each employee's answer with the rule as it was, from the row as it was: the company uses it, employees may ask, and the
 *  older choice lets this employee. */
async function answersBefore(tx: Tx) {
  const policies = await whole(tx, 'toil_policy');
  const out: Record<string, boolean> = {};
  for (const e of employees) {
    const p = policyOf(policies, e.companyId);
    out[`${e.companyId} ${e.label}`] = p?.enabled === true && p.employee_request_enabled === true
      && (await isReplacementRequestEligibleTx(tx, { employmentId: e.id, asOf: TODAY, eligibility: p.request_eligibility as ReplacementRequestEligibility | null }));
  }
  return out;
}
/** The same question asked the way both gates ask it now. */
async function answersNow(tx: Tx) {
  const policies = await whole(tx, 'toil_policy');
  const out: Record<string, boolean> = {};
  for (const e of employees) {
    const p = policyOf(policies, e.companyId);
    const choice = p && ({ id: p.id, companyId: p.company_id, requestEligibility: p.request_eligibility, requestSelectionMode: p.request_selection_mode, requestCriteria: p.request_criteria } as ReplacementRequestChoice);
    out[`${e.companyId} ${e.label}`] = p?.enabled === true && p.employee_request_enabled === true && (await mayAskForReplacementCreditTx(tx, { employmentId: e.id, asOf: TODAY, choice: choice! }));
  }
  return out;
}

class NeverCommitted extends Error {}
async function rehearse(run: (tx: Tx) => Promise<void>) {
  await expect(owner.db.transaction(async (tx) => {
    await run(tx as unknown as Tx);
    throw new NeverCommitted('rehearsal only');
  })).rejects.toBeInstanceOf(NeverCommitted);
}
const apply = async (tx: Tx, statements: string[]) => {
  for (const s of statements) await tx.execute(sql.raw(s));
};
const hasNew = async (tx: Tx) => {
  const [r] = Array.from(await tx.execute<{ columns: number; members: string | null }>(sql`select
    (select count(*)::int from information_schema.columns where table_schema = 'public' and table_name = 'toil_policy' and column_name in ('request_selection_mode', 'request_criteria')) as columns,
    to_regclass('public.toil_request_member')::text as members`));
  return { columns: Number(r.columns), members: r.members !== null };
};

describe('migration 10570 changes nobody\'s settings, credits or answer', () => {
  it('forwards and back, for companies that are on, stopped, never on, and without a row', async () => {
    await rehearse(async (tx) => {
      await apply(tx, BACK);
      expect(await hasNew(tx), 'the state before the migration').toEqual({ columns: 0, members: false });
      const before = await state(tx);
      const answers = await answersBefore(tx);
      // The fixture says something: both credits are held, one request waits, and the answers differ.
      expect(before.toil_policy).toHaveLength(3);
      expect(before.toil_accrual.map((r) => r.status)).toEqual(['active', 'active']);
      expect(before.replacement_leave_request.map((r) => r.status)).toEqual(['pending']);
      expect(answers).toEqual({
        [`${companies.using} inside`]: true, [`${companies.using} no division`]: false, [`${companies.using} other department`]: false, [`${companies.using} named`]: true,
        ...Object.fromEntries([companies.stopped, companies.never, companies.noRow].flatMap((c) => ['inside', 'no division', 'other department', 'named'].map((l) => [`${c} ${l}`, false]))),
      });

      await apply(tx, forward());
      expect(await hasNew(tx)).toEqual({ columns: 2, members: true });
      const after = await state(tx);
      expect(after.toil_policy.map((r) => [r.request_selection_mode, r.request_criteria]), 'no company has a new choice').toEqual([[null, null], [null, null], [null, null]]);
      expect({ ...after, toil_policy: without(after.toil_policy, ['request_selection_mode', 'request_criteria']) }, 'every stored value is as it was').toEqual(before);
      expect(await whole(tx, 'toil_request_member')).toEqual([]);
      expect(await answersNow(tx), 'every employee gets the same answer').toEqual(answers);
      expect([policyOf(after.toil_policy, companies.using)!.enabled, policyOf(after.toil_policy, companies.stopped)!.enabled, policyOf(after.toil_policy, companies.never)!.enabled, policyOf(after.toil_policy, companies.noRow)]).toEqual([true, false, false, undefined]);

      await apply(tx, BACK);
      expect(await hasNew(tx)).toEqual({ columns: 0, members: false });
      expect(await state(tx)).toEqual(before);
      expect(await answersBefore(tx)).toEqual(answers);
    });
  }, 120_000);

  it('a company that saved a new choice follows its earlier one again after the rollback', async () => {
    await rehearse(async (tx) => {
      const before = await answersNow(tx);
      const policyId = String(policyOf(await whole(tx, 'toil_policy'), companies.using)!.id);
      const ticked = employees.find((e) => e.companyId === companies.using && e.label === 'other department')!;
      await tx.execute(sql`update toil_policy set request_selection_mode = 'named' where id = ${policyId}::uuid`);
      await tx.execute(sql`insert into toil_request_member (tenant_id, policy_id, employment_id) values (${b.tenantId}::uuid, ${policyId}::uuid, ${ticked.id}::uuid)`);
      const chosen = await answersNow(tx);
      expect([chosen[`${companies.using} other department`], chosen[`${companies.using} inside`], chosen[`${companies.using} named`]]).toEqual([true, false, false]);
      await apply(tx, BACK);
      expect(await answersBefore(tx)).toEqual(before);
    });
  }, 120_000);

  it('the previous web version can still write, and the table refuses a choice that means nothing', async () => {
    await rehearse(async (tx) => {
      // The previous version names neither new column.
      await tx.execute(sql`insert into toil_policy (tenant_id, company_id, enabled, request_eligibility) values (${b.tenantId}::uuid, ${companies.noRow}::uuid, true, ${JSON.stringify({ divisions: ['North'] })}::text::jsonb)`);
      expect(policyOf(await whole(tx, 'toil_policy'), companies.noRow)).toMatchObject({ enabled: true, request_selection_mode: null, request_criteria: null });
      const now = await answersNow(tx);
      expect(now[`${companies.noRow} inside`], 'the switch for employees starts off').toBe(false);
    });
    for (const [mode, criteria] of [['criteria', null], ['criteria', '[]'], ['criteria', '"x"'], ['named', '{}'], [null, '{}'], ['everyone', null]] as const)
      await expect(owner.db.execute(sql`update toil_policy set request_selection_mode = ${mode}::text, request_criteria = ${criteria}::text::jsonb where company_id = ${companies.using}::uuid`), `${mode} with ${criteria}`)
        .rejects.toMatchObject({ cause: { constraint_name: 'toil_policy_request_selection_check' } });
  });

  it('a list holds only employees of the same group, once each, and only an administrator of the company writes it', async () => {
    const [{ id: policyId }] = Array.from(await owner.db.execute<{ id: string }>(sql`select id from toil_policy where company_id = ${companies.using}::uuid`));
    const [insider, outsider] = [employees.find((e) => e.companyId === companies.using)!, employees.find((e) => e.companyId === companies.stopped)!];
    const [otherTenant] = await owner.db.insert(schema.tenant).values({ workosOrgId: `org_${policyId}`, name: 'Another Fictional Group' }).returning({ id: schema.tenant.id });
    // A row that claims another tenant than its policy and its employee.
    await expect(owner.db.execute(sql`insert into toil_request_member (tenant_id, policy_id, employment_id) values (${otherTenant.id}::uuid, ${policyId}::uuid, ${insider.id}::uuid)`)).rejects.toThrow();
    const hr = await entitledCtx(b);
    const insert = (tx: Tx, employmentId: string) => tx.execute(sql`insert into toil_request_member (tenant_id, policy_id, employment_id) values (${b.tenantId}::uuid, ${policyId}::uuid, ${employmentId}::uuid)`);
    await expect(withTenant(hr, async (tx) => { await insert(tx, insider.id); await insert(tx, insider.id); })).rejects.toMatchObject({ cause: { constraint_name: 'toil_request_member_uq' } });
    // An administrator of another company of the same group: row security refuses the write itself.
    const [user] = await owner.db.insert(schema.appUser).values({ tenantId: b.tenantId, workosUserId: `user_${outsider.id}`, personId: null }).returning({ id: schema.appUser.id });
    await owner.db.insert(schema.roleAssignment).values({ tenantId: b.tenantId, appUserId: user.id, companyId: companies.stopped, role: 'hr_admin' });
    const elsewhere = { ...hr, userId: user.id, grants: [{ role: 'hr_admin' as const, companyId: companies.stopped }] };
    await expect(withTenant(elsewhere, (tx) => insert(tx, insider.id))).rejects.toMatchObject({ cause: { code: '42501' } });
    expect(await owner.db.select().from(schema.toilRequestMember)).toEqual([]);
  });
});
