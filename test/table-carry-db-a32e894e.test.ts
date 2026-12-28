/** Board a32e894e Stages 2 and 3 against a real database (all names invented):
 *  - the 10370 seed statement and the TypeScript seed rule give each table the same carry;
 *  - a table created without a carry starts with its leave type's; a successor inherits it; a posted one is kept;
 *  - the year opening: unswitched, and switched with tables equal to the type, post the SAME carry rows; a switched
 *    type with a different table carry follows the table only from the switch year; confirming never rewrites a
 *    posted row; the switch is refused for any year but the next unopened one, and cannot be taken back once opened;
 *  - payroll: naming an unpaid-leave pay item leaves net pay and every statutory figure identical (only the label and
 *    the stamp's parts differ); only non-archived, non-statutory deduction items of this tenant can be named. */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { and, asc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { openLeaveYear, requestLeave, decideLeave } from '../core/leave';
import { createEntitlementTemplate, listEntitlementTemplates, updateEntitlementTemplate } from '../core/entitlement-template';
import { tableCarryColumns, tableCarryFromRules, type TableCarry } from '../core/leave-table-carry';
import type { LeaveTypeRules } from '../core/leave-compute';
import { cancelTableCarry, compareTableCarry, confirmTableCarry, TableCarrySwitchError } from '../core/table-carry';
import { LeavePayItemError, leaveTypePayItems, setLeaveTypeUnpaidPayItem } from '../core/leave-unpaid-pay-item';
import { setCompensation } from '../core/comp';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { createBatch, generatePayslips } from '../core/payroll';
import { todayInKualaLumpur } from '../lib/hr-date';
import { isPartMonth } from '../core/payroll-learning/history';
import { adminCtx, closeAll, ledgerBalance, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';

let b: Base;
let hr: SessionContext;

beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  hr = adminCtx(b);
});
afterAll(closeAll);

const hire = (hiredOn: string) =>
  hireEmployee(hr, {
    person: { fullName: 'Fictional Carry', primaryEmail: `carry_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn,
    grantLeaveTypes: [{ id: b.annualLeaveTypeId, code: 'ANNUAL' }],
  });
const setRules = (patch: Partial<typeof schema.leaveType.$inferInsert>, id = b.annualLeaveTypeId) =>
  owner.db.update(schema.leaveType).set(patch).where(eq(schema.leaveType.id, id));
const templateCarry = async (leaveTypeId: string) =>
  (await listEntitlementTemplates(hr, { leaveTypeId })).map((t) => t.carry);
const ledgerRows = async (employmentId: string) =>
  (
    await owner.db
      .select({
        entryType: schema.leaveLedger.entryType,
        days: schema.leaveLedger.days,
        effectiveOn: schema.leaveLedger.effectiveOn,
        reason: schema.leaveLedger.reason,
      })
      .from(schema.leaveLedger)
      .where(and(eq(schema.leaveLedger.employmentId, employmentId), eq(schema.leaveLedger.leaveTypeId, b.annualLeaveTypeId)))
      .orderBy(asc(schema.leaveLedger.effectiveOn), asc(schema.leaveLedger.entryType), asc(schema.leaveLedger.days))
  ).map((r) => ({ ...r, days: Number(r.days) }));
const fullLedger = () =>
  owner.client.unsafe(`select to_jsonb(l)::text as row from public.leave_ledger l where tenant_id = $1 order by id`, [b.tenantId]);

/** The 10370 seed statement, exactly as the migration file holds it. */
const SEED_SQL = (() => {
  const text = readFileSync('db/migrations/10370_entitlement_table_carry_and_unpaid_pay_item.sql', 'utf8');
  const start = text.indexOf('DO $seed$');
  const end = text.indexOf('END $seed$;') + 'END $seed$;'.length;
  if (start < 0 || end < start) throw new Error('the 10370 seed statement was not found');
  return text.slice(start, end);
})();

describe('a32e894e Stage 2 · the seed', () => {
  const SHAPES: Array<[string, Partial<typeof schema.leaveType.$inferInsert>]> = [
    ['no rule of its own', {}],
    ['carry off', { carryForwardEnabled: false, carryForwardMax: '5' }],
    ['fixed 5', { carryForwardEnabled: true, carryForwardMax: '5' }],
    ['50% capped at 4', { carryForwardPercent: '50', carryForwardMax: '4' }],
    ['3 months', { carryForwardMax: '6', carryForwardExpiryMode: 'months', carryForwardExpiryMonths: 3 }],
    ['31 March', { carryForwardMax: '6', carryForwardExpiryMonth: 3, carryForwardExpiryDay: 31 }],
    ['an impossible stored date', { carryForwardMax: '6', carryForwardExpiryMonth: 2, carryForwardExpiryDay: 31 }],
  ];

  it.each(SHAPES)('%s — the migration statement and the TypeScript rule give the table the same carry', async (_label, rules) => {
    const [lt] = await owner.db
      .insert(schema.leaveType)
      .values({ tenantId: b.tenantId, code: `C${randomUUID().slice(0, 6).toUpperCase()}`, name: `Fictional ${randomUUID().slice(0, 4)}`, paid: true, counting: 'calendar_days', ...rules })
      .returning();
    const tpl = await createEntitlementTemplate(hr, { leaveTypeId: lt.id, name: 'Fictional table', serviceBands: [{ fromYears: 0, toYears: null, days: 12 }], validFrom: '2025-01-01' });
    const [typeRow] = await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, lt.id));
    const rulesOf = typeRow as unknown as LeaveTypeRules;
    const expected = tableCarryColumns(tableCarryFromRules(rulesOf));
    // What the writer seeded…
    expect(tpl.carry).toEqual(tableCarryFromRules(rulesOf));
    // …and what the migration's own statement seeds on a row that predates it.
    await owner.db.update(schema.entitlementTemplate).set(tableCarryColumns(null)).where(eq(schema.entitlementTemplate.lineageId, tpl.lineageId));
    await owner.client.unsafe(SEED_SQL);
    const [row] = await owner.db.select().from(schema.entitlementTemplate).where(eq(schema.entitlementTemplate.lineageId, tpl.lineageId));
    expect({
      carryMethod: row.carryMethod, carryDays: row.carryDays, carryPercent: row.carryPercent, carryExpiryMode: row.carryExpiryMode,
      carryExpiryMonths: row.carryExpiryMonths, carryExpiryMonth: row.carryExpiryMonth, carryExpiryDay: row.carryExpiryDay,
    }).toEqual(expected);
  });

  it('a successor inherits the carry; a posted carry replaces it; a seeded row is not seeded again', async () => {
    await setRules({ carryForwardMax: '5', carryForwardEnabled: true });
    const tpl = await createEntitlementTemplate(hr, { leaveTypeId: b.annualLeaveTypeId, name: 'Fictional inherit', serviceBands: [{ fromYears: 0, toYears: null, days: 12 }], validFrom: '2025-01-01' });
    const posted: TableCarry = { method: 'percent', days: 3, percent: 40, expiryMode: 'months', expiryMonths: 2, expiryMonth: null, expiryDay: null };
    await updateEntitlementTemplate(hr, { lineageId: tpl.lineageId, serviceBands: [{ fromYears: 0, toYears: null, days: 14 }], validFrom: '2026-01-01', today: '2025-06-01' });
    expect(new Set((await templateCarry(b.annualLeaveTypeId)).map((c) => JSON.stringify(c)))).toEqual(new Set([JSON.stringify(tpl.carry)]));
    await updateEntitlementTemplate(hr, { lineageId: tpl.lineageId, carry: posted, validFrom: '2026-01-01', today: '2025-06-01' });
    expect((await templateCarry(b.annualLeaveTypeId)).some((c) => JSON.stringify(c) === JSON.stringify(posted))).toBe(true);
    await owner.client.unsafe(SEED_SQL);
    expect((await templateCarry(b.annualLeaveTypeId)).some((c) => JSON.stringify(c) === JSON.stringify(posted))).toBe(true);
  });
});

describe('a32e894e Stage 2 · the year opening reads the switch', () => {
  /** Annual: 12 days a year, carry up to 5 by the leave type; the table's carry as given (default: the seed). */
  async function scenario(opts: { switchFrom?: number; tableCarry?: TableCarry }) {
    await setRules({ carryForwardMax: '5', carryForwardEnabled: true });
    const tpl = await seedEntitlement(hr, { leaveTypeId: b.annualLeaveTypeId, annualDays: 12, validFrom: '2025-01-01' });
    if (opts.tableCarry) {
      await owner.db.update(schema.entitlementTemplate).set(tableCarryColumns(opts.tableCarry)).where(eq(schema.entitlementTemplate.lineageId, tpl.lineageId));
    }
    if (opts.switchFrom != null) await setRules({ carryByTableFromYear: opts.switchFrom });
    const emp = await hire('2025-01-01');
    await openLeaveYear(hr, { year: 2026 });
    return { emp, rows: await ledgerRows(emp.employmentId), balance: await ledgerBalance(emp.employmentId, b.annualLeaveTypeId) };
  }

  it('unswitched, and switched with tables equal to the type, post the same rows', async () => {
    const plain = await scenario({});
    expect(plain.balance).toBe(17);
    await resetDb();
    b = await seedBase();
    hr = adminCtx(b);
    const switched = await scenario({ switchFrom: 2026 });
    expect(switched.rows).toEqual(plain.rows);
    expect(switched.balance).toBe(17);
  });

  it('a switched type with a different table carry follows the table, only from the switch year', async () => {
    const two: TableCarry = { method: 'fixed', days: 2, percent: null, expiryMode: 'date', expiryMonths: null, expiryMonth: null, expiryDay: null };
    const before = await scenario({ switchFrom: 2027, tableCarry: two });
    expect(before.balance, '2026 opens before the switch year: the type carries 5').toBe(17);
    await openLeaveYear(hr, { year: 2027 });
    expect(await ledgerBalance(before.emp.employmentId, b.annualLeaveTypeId), '2027: the table carries 2').toBe(14);
  });

  it('confirming rewrites no posted row; the next opening reads the table', async () => {
    const two: TableCarry = { method: 'fixed', days: 2, percent: null, expiryMode: 'date', expiryMonths: null, expiryMonth: null, expiryDay: null };
    const { emp } = await scenario({ tableCarry: two });
    const posted = await fullLedger();
    await expect(confirmTableCarry(hr, { leaveTypeId: b.annualLeaveTypeId, fromYear: 2026, today: '2026-06-01' })).rejects.toBeInstanceOf(TableCarrySwitchError);
    await expect(confirmTableCarry(hr, { leaveTypeId: b.annualLeaveTypeId, fromYear: 2028, today: '2026-06-01' })).rejects.toBeInstanceOf(TableCarrySwitchError);
    expect(await confirmTableCarry(hr, { leaveTypeId: b.annualLeaveTypeId, fromYear: 2027, today: '2026-06-01' })).toEqual({ fromYear: 2027 });
    expect(await fullLedger(), 'no posted carry forward is rewritten').toEqual(posted);
    const [event] = await owner.db.select().from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.tenantId, b.tenantId), eq(schema.domainEvent.eventType, 'leave-type.table-carry-confirmed')));
    expect(event.payload).toMatchObject({ fromYear: 2027 });
    expect(JSON.stringify(event.payload)).not.toContain(emp.employmentId);
    await expect(confirmTableCarry(hr, { leaveTypeId: b.annualLeaveTypeId, fromYear: 2027, today: '2026-06-01' })).rejects.toBeInstanceOf(TableCarrySwitchError);
    await openLeaveYear(hr, { year: 2027 });
    expect(await ledgerBalance(emp.employmentId, b.annualLeaveTypeId)).toBe(14);
    // 2027 has opened: the switch can no longer be taken back.
    await expect(cancelTableCarry(hr, { leaveTypeId: b.annualLeaveTypeId, today: '2026-12-01' })).rejects.toBeInstanceOf(TableCarrySwitchError);
  });

  it('the switch can be taken back while its year has not opened', async () => {
    await scenario({});
    await confirmTableCarry(hr, { leaveTypeId: b.annualLeaveTypeId, fromYear: 2027, today: '2026-06-01' });
    await cancelTableCarry(hr, { leaveTypeId: b.annualLeaveTypeId, today: '2026-06-02' });
    const [row] = await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    expect(row.carryByTableFromYear).toBeNull();
    expect(row.carryByTableConfirmedBy).toBeNull();
  });

  it('the comparison counts per table and names nobody', async () => {
    const two: TableCarry = { method: 'fixed', days: 2, percent: null, expiryMode: 'date', expiryMonths: null, expiryMonth: null, expiryDay: null };
    const { emp } = await scenario({ tableCarry: two });
    const c = await compareTableCarry(hr, { leaveTypeId: b.annualLeaveTypeId, asOf: '2026-06-01' });
    const row = c.tables.find((t) => t.employees > 0)!;
    expect(row.less).toBeGreaterThanOrEqual(1);
    expect(row.tableCarryDays).toBeLessThan(row.typeCarryDays);
    expect(row.examples.length).toBeLessThanOrEqual(3);
    expect(JSON.stringify(c)).not.toContain(emp.employmentId);
    expect(JSON.stringify(c)).not.toContain('Fictional Carry');
  });
});

describe('a32e894e Stage 3 · the unpaid-leave pay item is a label', () => {
  const today = todayInKualaLumpur();
  const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
  const lastMonth = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
  const monday = (() => { let d = `${lastMonth}-01`; while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 1) d = addDays(d, 1); return d; })();

  async function payItem(code: string, kind: 'deduction' | 'allowance', tenantId = b.tenantId) {
    const [row] = await owner.db.insert(schema.payComponent).values({ tenantId, code, name: `Fictional ${code}`, kind } as typeof schema.payComponent.$inferInsert).returning();
    return row.id;
  }

  it('only this tenant\'s non-archived, non-statutory deduction items can be named, and the choice is audited', async () => {
    const [upl] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'FUPL', name: 'Fictional unpaid', paid: false, counting: 'working_days' }).returning();
    const ded = await payItem('DUPL1', 'deduction');
    const earn = await payItem('EUPL1', 'allowance');
    const archived = await payItem('DUPL2', 'deduction');
    await owner.db.update(schema.payComponent).set({ archivedAt: new Date() }).where(eq(schema.payComponent.id, archived));
    const other = await seedBase();
    const foreign = await payItem('DUPL3', 'deduction', other.tenantId);
    const choices = (await leaveTypePayItems(hr, upl.id)).deductions.map((c) => c.id);
    expect(choices).toContain(ded);
    for (const id of [earn, archived, foreign]) expect(choices).not.toContain(id);
    for (const id of [earn, archived, foreign, 'not-a-uuid']) {
      await expect(setLeaveTypeUnpaidPayItem(hr, { leaveTypeId: upl.id, payItemId: id })).rejects.toBeInstanceOf(LeavePayItemError);
    }
    await expect(setLeaveTypeUnpaidPayItem(adminCtx(other), { leaveTypeId: upl.id, payItemId: foreign })).rejects.toThrow('Leave type not found.');
    expect(await setLeaveTypeUnpaidPayItem(hr, { leaveTypeId: upl.id, payItemId: ded })).toEqual({ changed: true });
    expect(await setLeaveTypeUnpaidPayItem(hr, { leaveTypeId: upl.id, payItemId: ded })).toEqual({ changed: false });
    const events = await owner.db.select().from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.aggregateId, upl.id), eq(schema.domainEvent.eventType, 'leave-type.unpaid-pay-item-set')));
    expect(events).toHaveLength(1);
    expect(events[0].payload).toMatchObject({ before: { unpaidPayItemId: null }, after: { unpaidPayItemId: ded, code: 'DUPL1' } });
  });

  it('net pay and every statutory figure are identical with and without the item; only the label differs', async () => {
    const subject = await hireEmployee(hr, {
      person: { fullName: 'Fictional Payroll', primaryEmail: `${randomUUID()}@upl.test` }, companyId: b.companyId,
      departmentId: b.deptA, employmentType: 'full_time', hiredOn: addDays(today, -800),
    });
    await setCompensation(hr, { employmentId: subject.employmentId, basicSalary: 4000, monthlyAllowance: 0, effectiveFrom: addDays(today, -800) });
    await setStatutoryProfileMY(hr, { personId: subject.personId, icNumber: '900101015201' });
    const [upl] = await owner.db.insert(schema.leaveType).values({
      tenantId: b.tenantId, code: 'FUPL', name: 'Fictional unpaid', paid: false, counting: 'working_days', allowNegativeBalance: true, maxNegativeBalance: '30',
    }).returning();
    const req = await requestLeave(hr, { employmentId: subject.employmentId, leaveTypeId: upl.id, startDate: monday, endDate: addDays(monday, 2), today: addDays(monday, -30) });
    await decideLeave(hr, { leaveRequestId: req.leaveRequestId, decision: 'approved' });
    const { batchId } = await createBatch(hr, { companyId: b.companyId, payPeriod: lastMonth, scope: { employmentIds: [subject.employmentId] } });
    await generatePayslips(hr, { batchId });
    const slip = async () => (await owner.db.select().from(schema.payslip).where(and(eq(schema.payslip.batchId, batchId), eq(schema.payslip.employmentId, subject.employmentId))))[0] as Record<string, unknown>;
    const reprocess = (reason: string) => generatePayslips(hr, { batchId, reprocessSubset: { employmentIds: [subject.employmentId], reason } });
    const without = await slip();
    await reprocess('Fictional rerun without the item');
    const without2 = await slip();
    const ded = await payItem('DUPL', 'deduction');
    await setLeaveTypeUnpaidPayItem(hr, { leaveTypeId: upl.id, payItemId: ded });
    await reprocess('Fictional rerun with the item');
    const withItem = await slip();

    // Fields that move on any rerun (ids, times, revision counters) are found by rerunning without a change.
    const volatile = new Set(Object.keys(without).filter((k) => JSON.stringify(without[k]) !== JSON.stringify(without2[k])));
    volatile.add('statutory');
    const stable = (s: Record<string, unknown>) => Object.fromEntries(Object.entries(s).filter(([k]) => !volatile.has(k)));
    expect(stable(withItem)).toEqual(stable(without));
    expect(Number(withItem.netPay)).toBeGreaterThan(0);
    const st = (s: Record<string, unknown>) => (s.statutory ?? {}) as Record<string, unknown>;
    const stVolatile = new Set(Object.keys(st(without)).filter((k) => JSON.stringify(st(without)[k]) !== JSON.stringify(st(without2)[k])));
    const stStable = (s: Record<string, unknown>) => Object.fromEntries(Object.entries(st(s)).filter(([k]) => !stVolatile.has(k) && k !== 'unpaidLeave'));
    expect(stStable(withItem), 'EPF, SOCSO, EIS and PCB unchanged').toEqual(stStable(without));
    // No item: no parts, as today. With the item: the same amount under its code and name.
    expect((st(without).unpaidLeave as { parts?: unknown } | undefined)?.parts).toBeUndefined();
    const named = st(withItem).unpaidLeave as { days: number; amount: number; parts: { code: string; name: string; amount: number }[] };
    expect(named.parts.map((p) => p.code)).toEqual(['DUPL']);
    expect(named.parts.reduce((a, p) => a + p.amount, 0)).toBeCloseTo(named.amount, 10);
    expect(Number(withItem.otherDeductions ?? 0)).toBe(Number(without.otherDeductions ?? 0));
    // Payroll learning classifies the slip exactly as without the item (the owner: treatment unchanged). The default
    // tenant keeps the absence switch off, so without the item the slip carries no stamp; with it, the stamp is
    // label-only and the part-month test skips it.
    expect(st(without).unpaidLeave, 'absence switch off: no stamp without the item').toBeUndefined();
    expect(named).toMatchObject({ labelOnly: true });
    expect(isPartMonth(withItem.statutory, withItem.otherDeductions), 'part-month the same with the item').toBe(isPartMonth(without.statutory, without.otherDeductions));
    const [{ n }] = await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from leave_type where unpaid_pay_item_id = ${ded}::uuid`);
    expect(n).toBe(1);
  });
});
