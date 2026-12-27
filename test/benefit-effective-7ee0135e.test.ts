/**
 * 7ee0135e (Stage 1) — the read-only "Benefit Effective" card on the administrator's Profile > Leave tab.
 *
 * What is pinned, against a real database:
 *   • Rows are Job Grade periods from Employment History: a grade change opens a row and closes the previous one the
 *     day before; a salary-only change does not; a demotion back opens a third row. Expected dates are written out
 *     literally here (independent of the code under test), newest first.
 *   • Where Employment History cannot tell which grade applied, the grade is "Not recorded" — never today's grade.
 *   • The current row's tables equal Leave Configuration > Employee Assignment's answer for the same employee,
 *     including a rule-matched type, a default-table type and a "No table" type. Past rows are "Not recorded".
 *   • It writes nothing; a non-administrator, an administrator of another company and another tenant read nothing.
 * Stage 2 (owner decision D1) is covered by test/benefit-period-snapshot-7ee0135e.test.ts. These fixtures have no entitlement
 * table when their movements are recorded, so nothing is recorded for their past periods and those say "Not recorded".
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { createMovementEvent } from '../core/movement';
import { createEligibilityRule, createEntitlementTemplate, setLeaveTypeDefaultTemplate } from '../core/entitlement-template';
import { employeeAssignmentOverviewFor } from '../core/read';
import { benefitEffectivePeriodsFor, buildBenefitEffectivePeriods } from '../core/benefit-effective';
import { todayInKualaLumpur } from '../lib/hr-date';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const ROOT = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8');
const HIRED = '2024-01-01';
const BANDS = [{ fromYears: 0, toYears: null, days: 14 }];

let b: Base;
let company2: string;
let dept2: string;
beforeAll(migrateTestDb);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  const [c] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Beta Sdn Bhd', country: 'MY' }).returning({ id: schema.company.id });
  company2 = c.id;
  const [d] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: company2, name: 'Fictional Beta Ops' }).returning({ id: schema.department.id });
  dept2 = d.id;
});
afterAll(closeAll);

async function grade(code: string) {
  const [row] = await owner.db.insert(schema.jobGrade).values({ tenantId: b.tenantId, code, name: code }).returning({ id: schema.jobGrade.id });
  return row.id;
}
async function hire(code: string, gradeId: string | null, companyId = b.companyId, departmentId = b.deptA) {
  const ctx = adminCtx(b);
  const { employmentId } = await hireEmployee(ctx, {
    person: { fullName: 'Fictional Benefit ' + code, primaryEmail: `${randomUUID()}@fixture.test` },
    companyId, departmentId, employmentType: 'full_time', hiredOn: HIRED, employeeCode: code, gradeId,
  });
  await setCompensation(ctx, { employmentId, basicSalary: 3000, effectiveFrom: HIRED });
  return employmentId;
}
const visible = (rows: Awaited<ReturnType<typeof benefitEffectivePeriodsFor>>) =>
  (rows ?? []).map((r) => ({ start: r.startDate, end: r.endDate, grade: r.gradeKnown ? r.gradeName : 'NOT RECORDED' }));

describe('7ee0135e · pure period building', () => {
  const place = (date: string, gradeId: string | null, gradeKnown = true) => ({ date, gradeId, gradeKnown });
  it('splits only where the placed grade changes, closes the day before, and leaves the last period open', () => {
    const rows = [
      { effectiveDate: '2024-01-01', status: 'applied' },
      { effectiveDate: '2025-12-31', status: 'applied' },
      { effectiveDate: '2026-03-01', status: 'applied' }, // salary only: same grade
      { effectiveDate: '2026-04-01', status: 'reversed' }, // reversed rows never open a period
      { effectiveDate: '2026-06-01', status: 'applied' },
      { effectiveDate: '2027-01-01', status: 'pending' }, // scheduled, not yet in force
    ];
    const placements = [
      place('2024-01-01', 'JG1'), place('2025-12-31', 'JG2'), place('2026-03-01', 'JG2'),
      place('2026-04-01', 'JG3'), place('2026-06-01', 'JG1'), place('2027-01-01', 'JG3'),
    ];
    expect(buildBenefitEffectivePeriods('2024-01-01', rows, placements)).toEqual([
      { startDate: '2024-01-01', endDate: '2025-12-30', gradeId: 'JG1', gradeKnown: true },
      { startDate: '2025-12-31', endDate: '2026-05-31', gradeId: 'JG2', gradeKnown: true },
      { startDate: '2026-06-01', endDate: null, gradeId: 'JG1', gradeKnown: true },
    ]);
  });
  it('crosses month and leap-year ends through the HR calendar helper', () => {
    const out = buildBenefitEffectivePeriods('2023-06-15', [{ effectiveDate: '2024-03-01', status: 'applied' }, { effectiveDate: '2025-01-01', status: 'applied' }],
      [place('2023-06-15', 'A'), place('2024-03-01', 'B'), place('2025-01-01', 'C')]);
    expect(out.map((p) => p.endDate)).toEqual(['2024-02-29', '2024-12-31', null]);
  });
  it('an unknown placement is never replaced by a guessed grade', () => {
    const out = buildBenefitEffectivePeriods('2024-01-01', [{ effectiveDate: '2025-01-01', status: 'applied' }], [place('2024-01-01', null, false), place('2025-01-01', 'JG2', false)]);
    expect(out).toEqual([{ startDate: '2024-01-01', endDate: null, gradeId: null, gradeKnown: false }]);
  });
});

describe('7ee0135e · Benefit Effective reads Employment History and Employee Assignment', () => {
  it('builds the grade periods newest first: promotion, salary-only increment, demotion back', async () => {
    const ctx = adminCtx(b);
    const jg1 = await grade('JG1'), jg2 = await grade('JG2');
    const id = await hire('BE-ONE', jg1);
    await createMovementEvent(ctx, { employmentId: id, kind: 'promotion', effectiveDate: '2025-12-31', gradeId: jg2, remarks: 'Fictional promotion' });
    await createMovementEvent(ctx, { employmentId: id, kind: 'increment', effectiveDate: '2026-03-01', basicSalary: 3300, remarks: 'Fictional increment' });
    await createMovementEvent(ctx, { employmentId: id, kind: 'demotion', effectiveDate: '2026-06-01', gradeId: jg1, remarks: 'Fictional demotion' });
    const rows = await benefitEffectivePeriodsFor(ctx, id, todayInKualaLumpur());
    expect(visible(rows)).toEqual([
      { start: '2026-06-01', end: null, grade: 'JG1' },
      { start: '2025-12-31', end: '2026-05-31', grade: 'JG2' },
      { start: '2024-01-01', end: '2025-12-30', grade: 'JG1' },
    ]);
    // No leave type had tables when these movements were recorded, so the past rows have nothing recorded.
    expect(rows!.slice(1).map((r) => r.tables)).toEqual([null, null]);
    expect(rows![0].tables).not.toBeNull();
  });

  it('an employee whose grade never changed has one open row from the hire date', async () => {
    const jg1 = await grade('JG1');
    const id = await hire('BE-FLAT', jg1);
    expect(visible(await benefitEffectivePeriodsFor(adminCtx(b), id, todayInKualaLumpur()))).toEqual([{ start: HIRED, end: null, grade: 'JG1' }]);
  });

  it('unknown grade evidence shows Not recorded, never today\'s grade', async () => {
    const jg1 = await grade('JG1'), jg2 = await grade('JG2');
    const id = await hire('BE-LEGACY', jg1);
    // A legacy direct write: an untagged grade change with no movement row. Employment History cannot date it.
    await owner.client`insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,subject_employment_id,payload)
      values(${b.tenantId}::uuid,'employment',${id}::uuid,'employment.grade.changed','system',${id}::uuid,${JSON.stringify({ before: jg1, after: jg2 })}::jsonb)`;
    await owner.client`update employment set grade_id=${jg2}::uuid where id=${id}::uuid`;
    const rows = await benefitEffectivePeriodsFor(adminCtx(b), id, todayInKualaLumpur());
    expect(rows!.length).toBeGreaterThan(0);
    for (const row of rows!) {
      expect(row.gradeKnown).toBe(false);
      expect(row.gradeId).toBeNull();
      expect(row.gradeName).toBeNull();
    }
    expect(rows!.map((r) => r.gradeName)).not.toContain('JG2');
  });

  it('the current row lists the same tables Employee Assignment shows: rule, default table and No table', async () => {
    const ctx = adminCtx(b);
    const today = todayInKualaLumpur();
    const jg1 = await grade('JG1');
    const id = await hire('BE-TABLES', jg1);
    const newType = async (code: string, name: string) =>
      (await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code, name, paid: true }).returning({ id: schema.leaveType.id }))[0].id;
    // Annual Leave: picked up by a Job Grade rule.
    const annual = await createEntitlementTemplate(ctx, { leaveTypeId: b.annualLeaveTypeId, name: 'Fictional JG1 Standard', serviceBands: BANDS, validFrom: '2020-01-01' });
    await createEligibilityRule(ctx, { name: 'Fictional JG1 rule', templateLineageId: annual.lineageId, criteria: { gradeIds: [jg1] }, validFrom: '2020-01-01' });
    // A type answered by its default table (its only rule reaches another company).
    const defType = await newType('FDEF', 'Fictional Default Leave');
    const narrowDef = await createEntitlementTemplate(ctx, { leaveTypeId: defType, name: 'Fictional Beta Only', serviceBands: BANDS, validFrom: '2020-01-01' });
    await createEligibilityRule(ctx, { name: 'Fictional Beta rule', templateLineageId: narrowDef.lineageId, criteria: { companyIds: [company2] }, validFrom: '2020-01-01' });
    const fallback = await createEntitlementTemplate(ctx, { leaveTypeId: defType, name: 'Fictional Fallback', serviceBands: BANDS, validFrom: '2020-01-01' });
    await setLeaveTypeDefaultTemplate(ctx, { leaveTypeId: defType, templateLineageId: fallback.lineageId });
    // A type with tables, none of which reaches this employee, and no default: "No table".
    const gapType = await newType('FGAP', 'Fictional Gap Leave');
    const narrowGap = await createEntitlementTemplate(ctx, { leaveTypeId: gapType, name: 'Fictional Gap Beta', serviceBands: BANDS, validFrom: '2020-01-01' });
    await createEligibilityRule(ctx, { name: 'Fictional Gap rule', templateLineageId: narrowGap.lineageId, criteria: { companyIds: [company2] }, validFrom: '2020-01-01' });

    const rows = (await benefitEffectivePeriodsFor(ctx, id, today))!;
    const tables = rows[0].tables!;
    // Independent expected values.
    expect(tables.find((t) => t.leaveTypeId === b.annualLeaveTypeId)).toMatchObject({ tableName: 'Fictional JG1 Standard', viaDefault: false });
    expect(tables.find((t) => t.leaveTypeId === defType)).toMatchObject({ leaveTypeName: 'Fictional Default Leave', tableName: 'Fictional Fallback', viaDefault: true });
    expect(tables.find((t) => t.leaveTypeId === gapType)).toMatchObject({ leaveTypeName: 'Fictional Gap Leave', tableName: null, viaDefault: false });
    // And the same answer as Leave Configuration > Employee Assignment, type for type.
    const overview = (await employeeAssignmentOverviewFor(ctx, { employmentId: id, asOf: today }))!.filter((r) => r.hasTables);
    expect(overview.length).toBeGreaterThanOrEqual(3);
    expect(tables).toEqual(overview.map((r) => ({ leaveTypeId: r.leaveTypeId, leaveTypeName: r.leaveTypeName, tableName: r.tableName, viaDefault: r.via === 'default' })));
  });

  it('writes nothing: events, entitlement audit and the leave ledger are unchanged', async () => {
    const ctx = adminCtx(b);
    const jg1 = await grade('JG1'), jg2 = await grade('JG2');
    const id = await hire('BE-NOWRITE', jg1);
    await createMovementEvent(ctx, { employmentId: id, kind: 'promotion', effectiveDate: '2025-12-31', gradeId: jg2, remarks: 'Fictional promotion' });
    const snapshot = async () => ({
      events: await owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.tenantId, b.tenantId)),
      ledger: await owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.tenantId, b.tenantId)),
      audit: await owner.db.select().from(schema.leaveEntitlementRecalcAudit).where(eq(schema.leaveEntitlementRecalcAudit.tenantId, b.tenantId)),
      employment: await owner.db.select().from(schema.employment).where(eq(schema.employment.id, id)),
    });
    const before = await snapshot();
    const rows = await benefitEffectivePeriodsFor(ctx, id, todayInKualaLumpur());
    expect(rows!.length).toBe(2);
    expect(await snapshot()).toEqual(before);
  });

  it('refuses a non-administrator, an administrator of another company and another tenant', async () => {
    const jg1 = await grade('JG1');
    const id = await hire('BE-SCOPE', jg1);
    const beta = await hire('BE-BETA', jg1, company2, dept2);
    const today = todayInKualaLumpur();
    const employee: SessionContext = { ...adminCtx(b), roles: ['employee'], grants: [{ role: 'employee', companyId: null }] };
    expect(await benefitEffectivePeriodsFor(employee, id, today)).toBeNull();
    const betaAdmin: SessionContext = { ...adminCtx(b), roles: ['hr_admin'], grants: [{ role: 'hr_admin', companyId: company2 }] };
    expect(await benefitEffectivePeriodsFor(betaAdmin, id, today)).toBeNull();
    // Non-vacuity: the same scoped administrator does read their own company's employee.
    expect(visible(await benefitEffectivePeriodsFor(betaAdmin, beta, today))).toEqual([{ start: HIRED, end: null, grade: 'JG1' }]);
    const other = await seedBase();
    expect(await benefitEffectivePeriodsFor(adminCtx(other), id, today)).toBeNull();
  });
});

describe('7ee0135e · the card on Profile > Leave', () => {
  const page = read('app/admin/personnel/[employmentId]/page.tsx');
  const card = page.slice(page.indexOf('const benefitEffectiveCard'), page.indexOf('// Basic Salary card'));
  // Revision 3: one card holds the Job Grade, the date and the tick box; the table of periods is behind View history.
  it('is the one card of the Leave tab, for administrators, and leaves the periods out of the first page load', () => {
    expect(card.length).toBeGreaterThan(200);
    const leave = page.slice(page.indexOf('    leave: ('), page.indexOf('    documents: documentsPanel'));
    expect(leave).toContain('{benefitEffectiveCard}');
    expect(page).not.toContain('gradeCard ');
    expect(page).toContain('const readProfileCards = admin && !movementPage');
    expect(card).toMatch(/const benefitEffectiveCard = readProfileCards \?/);
    expect(page).toContain('readProfileCards ? leaveBenefitDateInUse(s, employmentId) : null');
    expect(page).not.toContain('benefitEffectivePeriodsFor(');
  });
  it('links to the two owners: Movement, and this employee on the Entitlement Table page', () => {
    expect(card).toContain("movementHref={movementPageHref(emp.employmentId, 'new')}");
    // ef42c78b — Employee Assignment is part of Entitlement Table: the link opens this employee there.
    expect(card).toContain('tablesHref={employeeEntitlementHref(emp.employmentId)}');
    expect(page).not.toContain('/admin/leave-config/assignment');
  });
  it('View history shows the four columns the table had, and takes no entry', () => {
    const history = read('app/admin/personnel/[employmentId]/leave-benefit-date-history.tsx');
    expect(history).toContain("heads={[t('colStart'), t('colEnd'), t('colGrade'), t('colTable')]}");
    expect(history).toContain('formatDmy(period.startDate)');
    expect(history).not.toMatch(/<form|<input|<select|<textarea/);
  });
  it('the reader stays outside the leave pack boundary and opens one read-only transaction', () => {
    const src = read('core/benefit-effective.ts');
    expect(src).not.toMatch(/from '\.\/(leave|leave-[a-z-]+|entitlement-template|benefit-scheme)'/);
    expect(src).toContain('{ readOnlySnapshot: true }');
    expect(src).not.toMatch(/\.insert\(|\.update\(|\.delete\(/);
  });
  it('every locale carries the card\'s words', () => {
    const keys = ['title', 'intro', 'colStart', 'colEnd', 'colGrade', 'colTable', 'notRecorded', 'noTable', 'defaultTable', 'noTablesConfigured', 'tableLine', 'changeTables', 'empty'];
    for (const locale of ['en', 'ms', 'ta', 'th', 'vi', 'zh']) {
      const messages = JSON.parse(read(`messages/${locale}.json`));
      for (const key of keys) expect(messages.people.detail.benefitEffective[key], `${locale}.${key}`).toBeTruthy();
      expect(messages.people.detail.benefitEffective.tableLine).toContain('{leaveType}');
      expect(messages.people.detail.benefitEffective.tableLine).toContain('{table}');
    }
  });
});
