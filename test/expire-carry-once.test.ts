/**
 * The carry-forward expiry takes each expired day once, however often it runs and whatever changed in between (2 January 2027).
 *
 * It used to recognise its own earlier row by the amount: a second run after leave was taken or cancelled worked out another amount,
 * did not see the first row, and took the whole new amount again, out of the current year's days. The same happened at the first run
 * after a missed year: the next opening had cut the expired days already. Fictional employees, 12 days a year, 5 carried, 31 March.
 */
import { and, asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { CARRY_FORFEIT_REASON_EXPIRY, expireCarriedLeave, openLeaveYear } from '../core/leave';
import { hireEmployee } from '../core/org';
import { adminCtx, closeAll, ledgerBalance, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';

let b: Base;
beforeAll(migrateTestDb);
beforeEach(async () => { await resetDb(); b = await seedBase(); });
afterAll(closeAll);

const rules = (patch: Partial<typeof schema.leaveType.$inferInsert>) => owner.db.update(schema.leaveType).set(patch).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
const entry = (employmentId: string, entryType: 'debit' | 'adjustment', days: number, effectiveOn: string, reason: string | null = null) =>
  owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId, leaveTypeId: b.annualLeaveTypeId, entryType, days: days.toFixed(2), effectiveOn, reason });
const balance = (id: string) => ledgerBalance(id, b.annualLeaveTypeId);
const run = (today: string) => expireCarriedLeave(adminCtx(b), { today });
const open = (year: number) => openLeaveYear(adminCtx(b), { year });
const expired = async (employmentId: string) => (await owner.db.select({ on: schema.leaveLedger.effectiveOn, days: schema.leaveLedger.days, kind: schema.leaveLedger.entryType })
  .from(schema.leaveLedger).where(and(eq(schema.leaveLedger.employmentId, employmentId), eq(schema.leaveLedger.reason, CARRY_FORFEIT_REASON_EXPIRY)))
  .orderBy(asc(schema.leaveLedger.effectiveOn), asc(schema.leaveLedger.days))).map((r) => [r.on, Number(r.days), r.kind]);

/** Joined 1 January 2025 with 12 days; the rules are in force from then. */
async function employee(carry: Partial<typeof schema.leaveType.$inferInsert> = {}) {
  await seedEntitlement(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, annualDays: 12, validFrom: '2025-01-01' });
  await rules({ carryForwardMax: '5', carryForwardExpiryMonth: 3, carryForwardExpiryDay: 31, ...carry });
  const { employmentId } = await hireEmployee(adminCtx(b), {
    person: { fullName: 'Fictional Carry', primaryEmail: `carry_${randomUUID().slice(0, 8)}@t.local` }, companyId: b.companyId, departmentId: b.deptA,
    employmentType: 'full_time', hiredOn: '2025-01-01', gradeId: null, grantLeaveTypes: [{ id: b.annualLeaveTypeId, code: 'ANNUAL' }],
  });
  return employmentId;
}

describe('a second run after the balance changed', () => {
  it('leave taken after the expiry: nothing more is taken', async () => {
    const id = await employee();
    await open(2026); // 5 carried + 12
    await entry(id, 'debit', -3, '2026-02-10');
    expect(await run('2026-04-01')).toEqual({ swept: 1, forfeited: 2 });
    await entry(id, 'debit', -11, '2026-05-04');
    expect(await balance(id)).toBe(1);
    expect(await run('2026-05-10')).toEqual({ swept: 0, forfeited: 0 });
    expect(await balance(id)).toBe(1);
    expect(await expired(id)).toEqual([['2026-03-31', -2, 'adjustment']]);
  });

  it('leave before the expiry cancelled after it: only the days that came back expire', async () => {
    const id = await employee();
    await open(2026);
    await entry(id, 'debit', -2, '2026-02-10');
    expect(await run('2026-04-01')).toEqual({ swept: 1, forfeited: 3 });
    await entry(id, 'debit', 2, '2026-02-10');
    expect(await run('2026-04-02')).toEqual({ swept: 1, forfeited: 2 });
    expect(await balance(id)).toBe(12);
    expect(await expired(id)).toEqual([['2026-03-31', -3, 'adjustment'], ['2026-03-31', -2, 'adjustment']]);
  });

  it('every day for a week, with leave taken, cancelled and added late in between', async () => {
    const id = await employee();
    await open(2026);
    await run('2026-04-01'); // all 5
    const between = [[-10, '2026-04-20'], [4, '2026-04-20'], [-1, '2026-02-02'], [1, '2026-02-02'], [-6, '2026-06-01']] as const;
    for (const [i, [days, on]] of between.entries()) {
      await entry(id, 'debit', days, on);
      expect(await run(`2026-04-0${i + 2}`), `run ${i + 2}`).toEqual({ swept: 0, forfeited: 0 });
    }
    expect(await balance(id)).toBe(0);
    expect(await expired(id)).toEqual([['2026-03-31', -5, 'adjustment']]);
  });

  it('leave before the expiry added late: no day is given back, and none is taken', async () => {
    const id = await employee();
    await open(2026);
    await run('2026-04-01');
    await entry(id, 'debit', -2, '2026-03-10');
    expect(await run('2026-04-02')).toEqual({ swept: 0, forfeited: 0 });
    expect(await balance(id)).toBe(10);
  });

  it('a balance below zero, then above it again', async () => {
    const id = await employee();
    await open(2026);
    await run('2026-04-01');
    await entry(id, 'debit', -13, '2026-05-04');
    expect(await run('2026-05-05')).toEqual({ swept: 0, forfeited: 0 });
    await entry(id, 'adjustment', 3, '2026-05-06', 'Fictional grant');
    expect(await run('2026-05-07')).toEqual({ swept: 0, forfeited: 0 });
    expect(await balance(id)).toBe(2);
  });

  it('the expiry date moved after the days expired: they do not expire again', async () => {
    const id = await employee({ carryForwardExpiryMonth: 4, carryForwardExpiryDay: 30 });
    await open(2026);
    await run('2026-05-01');
    await rules({ carryForwardExpiryMonth: 3, carryForwardExpiryDay: 31 });
    expect(await run('2026-05-02')).toEqual({ swept: 0, forfeited: 0 });
    expect(await balance(id)).toBe(12);
  });

  it('carried by a percentage', async () => {
    const id = await employee({ carryForwardMax: null, carryForwardPercent: '50', carryForwardEnabled: true });
    await open(2026); // half of 12 carried
    expect(await balance(id)).toBe(18);
    expect(await run('2026-04-01')).toEqual({ swept: 1, forfeited: 6 });
    await entry(id, 'debit', -8, '2026-05-04');
    expect(await run('2026-05-05')).toEqual({ swept: 0, forfeited: 0 });
    expect(await balance(id)).toBe(4);
  });
});

describe('a correction by HR on the expiry date', () => {
  it('of the same amount, before the first run, stands for the expiry, as before', async () => {
    const id = await employee();
    await open(2026);
    await entry(id, 'adjustment', -5, '2026-03-31', 'Fictional: carried days expired');
    expect(await run('2026-04-01')).toEqual({ swept: 0, forfeited: 0 });
  });
  it('of another amount is its own, in every run', async () => {
    const id = await employee();
    await open(2026);
    await entry(id, 'adjustment', -1, '2026-03-31', 'Fictional correction');
    expect(await run('2026-04-01')).toEqual({ swept: 1, forfeited: 5 });
    await entry(id, 'debit', -8, '2026-05-04');
    expect(await run('2026-05-05')).toEqual({ swept: 0, forfeited: 0 });
    expect(await balance(id)).toBe(3);
  });
});

describe('several leave years', () => {
  it('a yearly run: last year is not taken again after its balance changed', async () => {
    const id = await employee();
    await open(2026);
    await run('2026-04-01');
    await entry(id, 'debit', -9, '2026-08-03'); // 3 left
    await open(2027); // all 3 carried + 12
    expect(await run('2027-04-01')).toEqual({ swept: 1, forfeited: 3 });
    expect(await balance(id)).toBe(12);
    expect(await expired(id)).toEqual([['2026-03-31', -5, 'adjustment'], ['2027-03-31', -3, 'adjustment']]);
  });

  // What is left at the end must be what a job that never missed a year leaves.
  it.each([
    { taken: 0, name: 'nothing taken' }, { taken: 3, name: 'some left above the limit' }, { taken: 9, name: '8 left: the opening cut 3' },
    { taken: 11, name: '6 left: the opening cut 1' }, { taken: 12, name: '5 left: the opening cut nothing' },
  ])('the first run after a missed year leaves the same balance as a job that ran in time: $name', async ({ taken }) => {
    const late = await employee();
    await open(2026);
    if (taken) await entry(late, 'debit', -taken, '2026-08-03');
    await open(2027);
    await run('2027-04-01');
    const after = await balance(late);
    await resetDb(); b = await seedBase();
    const inTime = await employee();
    await open(2026);
    await run('2026-04-01');
    if (taken) await entry(inTime, 'debit', -taken, '2026-08-03');
    await open(2027);
    await run('2027-04-01');
    expect(after).toBe(await balance(inTime));
    expect(after).toBe(12); // this year's days, whole
  });

  it('after a missed year in which the expired days were used, this year keeps its days', async () => {
    const id = await employee();
    await open(2026);
    await entry(id, 'debit', -15, '2026-08-03'); // 2 left of 17
    await open(2027);
    await run('2027-04-01');
    expect(await balance(id)).toBe(12);
    expect(await run('2027-04-02')).toEqual({ swept: 0, forfeited: 0 });
  });

  it('a missed year found before this year\'s date: what was carried in time stays until then', async () => {
    const id = await employee();
    await open(2026);
    await entry(id, 'debit', -9, '2026-08-03'); // 8 left, of which 5 had expired in March
    await open(2027); // 3 cut, 5 carried: 2 of them should have expired
    expect(await run('2027-01-15')).toEqual({ swept: 1, forfeited: 2 });
    expect(await run('2027-01-16')).toEqual({ swept: 0, forfeited: 0 });
    expect(await balance(id)).toBe(15);
    expect(await run('2027-04-01')).toEqual({ swept: 1, forfeited: 3 });
    expect(await balance(id)).toBe(12);
  });
});
