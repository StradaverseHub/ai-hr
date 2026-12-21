/**
 * 7ee0135e Stage 2 (owner decision D1, 21 Dec 2026) — the entitlement tables a Job Grade period had, recorded as it ends.
 *
 * Pinned against a real database:
 *   • A BACKDATED promotion records the OUTGOING grade's tables (read while the old grade is still in place), dated to the
 *     outgoing period, and the card's past row names them; the current row keeps today's answer.
 *   • Rolling the promotion back marks its record replaced, and the card returns to the earlier single row.
 *   • The recompute and the leave ledger are byte-identical with and without the record being written: nothing that
 *     decides entitlement reads it.
 *   • The new table: another tenant, a non-administrator and an administrator of another company read nothing, and a
 *     non-administrator cannot insert.
 * Expected values are written out literally here, independent of the code under test.
 */
import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const toggle = vi.hoisted(() => ({ off: false }));
vi.mock('../core/benefit-period-snapshot', async (importOriginal) => {
  const real = await importOriginal<typeof import('../core/benefit-period-snapshot')>();
  return {
    ...real,
    recordBenefitPeriodSnapshotTx: (...args: Parameters<typeof real.recordBenefitPeriodSnapshotTx>) =>
      toggle.off ? Promise.resolve(0) : real.recordBenefitPeriodSnapshotTx(...args),
  };
});

import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { createMovementEvent, movementHistory, reverseMovementEvent } from '../core/movement';
import { createEligibilityRule, createEntitlementTemplate } from '../core/entitlement-template';
import { reprojectEntitlementForEmployment } from '../core/leave';
import { benefitEffectivePeriodsFor } from '../core/benefit-effective';
import { employeeAssignmentOverviewFor } from '../core/read';
import { todayInKualaLumpur } from '../lib/hr-date';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const HIRED = '2024-01-01';
const PROMOTED = '2025-12-31';
const BANDS = [{ fromYears: 0, toYears: null, days: 14 }];
const BANDS_JG2 = [{ fromYears: 0, toYears: null, days: 18 }];

let b: Base;
let company2: string;
let dept2: string;
let jg1: string;
let jg2: string;
beforeAll(migrateTestDb);
beforeEach(async () => {
  toggle.off = false;
  await resetDb();
  b = await seedBase();
  const [c] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Beta Sdn Bhd', country: 'MY' }).returning({ id: schema.company.id });
  company2 = c.id;
  const [d] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: company2, name: 'Fictional Beta Ops' }).returning({ id: schema.department.id });
  dept2 = d.id;
  const grade = async (code: string) => (await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code, name: code }).returning({ id: schema.jobGrade.id }))[0].id;
  jg1 = await grade('JG1');
  jg2 = await grade('JG2');
  const ctx = adminCtx(b);
  const t1 = await createEntitlementTemplate(ctx, { leaveTypeId: b.annualLeaveTypeId, name: 'Fictional JG1 Standard', serviceBands: BANDS, validFrom: '2020-01-01' });
  await createEligibilityRule(ctx, { name: 'Fictional JG1 rule', templateLineageId: t1.lineageId, criteria: { gradeIds: [jg1] }, validFrom: '2020-01-01' });
  const t2 = await createEntitlementTemplate(ctx, { leaveTypeId: b.annualLeaveTypeId, name: 'Fictional JG2 Standard', serviceBands: BANDS_JG2, validFrom: '2020-01-01' });
  await createEligibilityRule(ctx, { name: 'Fictional JG2 rule', templateLineageId: t2.lineageId, criteria: { gradeIds: [jg2] }, validFrom: '2020-01-01' });
});
afterAll(closeAll);

async function hire(code: string, companyId = b.companyId, departmentId = b.deptA) {
  const ctx = adminCtx(b);
  const { employmentId } = await hireEmployee(ctx, {
    person: { fullName: 'Fictional Snapshot ' + code, primaryEmail: `${randomUUID()}@fixture.test` },
    companyId, departmentId, employmentType: 'full_time', hiredOn: HIRED, employeeCode: code, gradeId: jg1,
  });
  await setCompensation(ctx, { employmentId, basicSalary: 3000, effectiveFrom: HIRED });
  return employmentId;
}
const promote = (employmentId: string) =>
  createMovementEvent(adminCtx(b), { employmentId, kind: 'promotion', effectiveDate: PROMOTED, gradeId: jg2, remarks: 'Fictional backdated promotion' });
const snapshots = (employmentId: string) =>
  owner.db.select().from(schema.benefitPeriodSnapshot).where(and(eq(schema.benefitPeriodSnapshot.tenantId, b.tenantId), eq(schema.benefitPeriodSnapshot.employmentId, employmentId)));
const annualOf = (tables: { leaveTypeId: string; tableName: string | null }[] | null) => tables?.find((t) => t.leaveTypeId === b.annualLeaveTypeId)?.tableName;

describe('7ee0135e Stage 2 · the outgoing period is recorded inside the movement', () => {
  it('a backdated promotion records the OLD grade\'s table for the outgoing period, and the card names it', async () => {
    const id = await hire('SNAP-ONE');
    await promote(id);
    const rows = await snapshots(id);
    const annual = rows.filter((r) => r.leaveTypeId === b.annualLeaveTypeId);
    expect(annual).toHaveLength(1);
    expect(annual[0]).toMatchObject({ periodStart: '2024-01-01', periodEnd: '2025-12-30', gradeId: jg1, templateName: 'Fictional JG1 Standard', viaDefault: false, replacedAt: null });
    const card = (await benefitEffectivePeriodsFor(adminCtx(b), id, todayInKualaLumpur()))!;
    expect(card.map((p) => [p.startDate, p.endDate, p.gradeName])).toEqual([[PROMOTED, null, 'JG2'], [HIRED, '2025-12-30', 'JG1']]);
    expect(annualOf(card[0].tables)).toBe('Fictional JG2 Standard');
    expect(annualOf(card[1].tables)).toBe('Fictional JG1 Standard');
  });

  it('rolling the promotion back marks the record replaced and the card returns to the earlier single row', async () => {
    const id = await hire('SNAP-UNDO');
    await promote(id);
    const promotion = (await movementHistory(adminCtx(b), id)).find((r) => r.kind === 'promotion')!;
    await reverseMovementEvent(adminCtx(b), { employmentId: id, movementId: promotion.id, reason: 'Fictional rollback' });
    const rows = await snapshots(id);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.replacedAt !== null)).toBe(true);
    const card = (await benefitEffectivePeriodsFor(adminCtx(b), id, todayInKualaLumpur()))!;
    expect(card.map((p) => [p.startDate, p.endDate, p.gradeName])).toEqual([[HIRED, null, 'JG1']]);
    expect(annualOf(card[0].tables)).toBe('Fictional JG1 Standard');
  });

  it('the recompute and the leave ledger are byte-identical with and without the record', async () => {
    const run = async (code: string, off: boolean) => {
      toggle.off = off;
      const id = await hire(code);
      await promote(id);
      await reprojectEntitlementForEmployment(adminCtx(b), { employmentId: id, trigger: 'movement_recorded', gradeBefore: { gradeId: jg1 }, changeEffectiveOn: PROMOTED });
      toggle.off = false;
      const ledger = await owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId, id));
      const audit = await owner.db.select().from(schema.leaveEntitlementRecalcAudit).where(eq(schema.leaveEntitlementRecalcAudit.employmentId, id));
      const strip = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).filter(([k]) => !/^(id|employmentId|ledgerId|createdAt|updatedAt|postedAt|recordedAt|sourceId|requestId)$/.test(k)).sort(([a], [x]) => a.localeCompare(x)));
      const order = (rows: Record<string, unknown>[]) => rows.map(strip).map((r) => JSON.stringify(r)).sort();
      return { id, ledger: order(ledger), audit: order(audit) };
    };
    const withRecord = await run('SNAP-ON', false);
    const without = await run('SNAP-OFF', true);
    expect((await snapshots(withRecord.id)).length).toBeGreaterThan(0);
    expect(await snapshots(without.id)).toEqual([]);
    // Non-vacuity: both employees reached the same entitlement answer after the change, and it is the JG2 table.
    console.log('SNAPSHOT_PARITY_7EE0135E '+JSON.stringify({ledgerRows:withRecord.ledger.length,auditRows:withRecord.audit.length}));
    for (const id of [withRecord.id, without.id]) {
      const overview = (await employeeAssignmentOverviewFor(adminCtx(b), { employmentId: id, asOf: todayInKualaLumpur() }))!;
      expect(overview.find((r) => r.leaveTypeId === b.annualLeaveTypeId)?.tableName).toBe('Fictional JG2 Standard');
    }
    expect(withRecord.ledger).toEqual(without.ledger);
    expect(withRecord.audit).toEqual(without.audit);
  });
});

describe('7ee0135e Stage 2 · the table is administrators-only and tenant-isolated', () => {
  it('another tenant, a non-administrator and another company\'s administrator read nothing; a non-administrator cannot insert', async () => {
    const id = await hire('SNAP-RLS');
    await promote(id);
    const read = (ctx: SessionContext) => withTenant(ctx, (tx) => tx.select().from(schema.benefitPeriodSnapshot).where(eq(schema.benefitPeriodSnapshot.employmentId, id)));
    expect((await read(adminCtx(b))).length).toBeGreaterThan(0);
    const employee: SessionContext = { ...adminCtx(b), roles: ['employee'], grants: [{ role: 'employee', companyId: null }] };
    expect(await read(employee)).toEqual([]);
    const betaAdmin: SessionContext = { ...adminCtx(b), roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: company2 }] };
    expect(await read(betaAdmin)).toEqual([]);
    // Non-vacuity for the scoped administrator: their own company's employee is readable.
    const beta = await hire('SNAP-BETA', company2, dept2);
    await promote(beta);
    expect((await withTenant(betaAdmin, (tx) => tx.select().from(schema.benefitPeriodSnapshot).where(eq(schema.benefitPeriodSnapshot.employmentId, beta)))).length).toBeGreaterThan(0);
    const other = await seedBase();
    expect(await read(adminCtx(other))).toEqual([]);
    await expect(withTenant(employee, (tx) => tx.insert(schema.benefitPeriodSnapshot).values({
      tenantId: b.tenantId, employmentId: id, periodStart: '2024-01-01', periodEnd: '2024-06-30', leaveTypeId: b.annualLeaveTypeId, movementId: randomUUID(),
    }))).rejects.toThrow();
    expect((await snapshots(id)).filter((r) => r.periodEnd === '2024-06-30')).toEqual([]);
  });
});
