/**
 * 7ee0135e revision 3 — the approved plan's own example, against a real database. Fictional people only.
 *
 * Aina joined on 01-Jan-2025 on Job Grade JG1 (14 days of Annual Leave a year) and moved to JG2 (18 days) on 01-Jul-2026.
 * The 2026 leave year was opened on JG1 and the promotion's own recalculation brought it to 18.00, as the screens do.
 * "Today" is FIXTURE_TODAY for every file that uses this: each one replaces `todayInKualaLumpur` in lib/hr-date.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';
import type { SessionContext } from '../../db/client';
import * as schema from '../../db/schema';
import { createMovementEvent } from '../../core/movement';
import { createEligibilityRule, createEntitlementTemplate } from '../../core/entitlement-template';
import { openLeaveYear, reprojectEntitlementForEmployment } from '../../core/leave';
import { previewLeaveBenefitDate, setLeaveBenefitDate } from '../../core/leave-benefit-date';
import { hireEmployee } from '../../core/org';
import type { OrgCriteria } from '../../core/org-criteria';
import { adminCtx, owner, seedBase, type Base } from '../harness';

export const FIXTURE_TODAY = '2026-12-01';
export const JOINED = '2025-01-01';
export const PROMOTED = '2026-07-01';
/** The plan's date. */
export const BENEFIT_ON = '2026-10-01';
export const REASON = 'Fictional: the letter says October';

export type World = {
  b: Base;
  ctx: SessionContext;
  company2: string;
  dept2: string;
  jg1: string;
  jg2: string;
  sick: string;
};

export async function seedWorld(): Promise<World> {
  const b = await seedBase();
  const ctx = adminCtx(b);
  const [{ id: company2 }] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Fictional Beta Sdn Bhd', country: 'MY' }).returning({ id: schema.company.id });
  const [{ id: dept2 }] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: company2, name: 'Fictional Beta Sales' }).returning({ id: schema.department.id });
  const [{ id: sick }] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'SICK', name: 'Medical Leave', paid: true }).returning({ id: schema.leaveType.id });
  const w: World = { b, ctx, company2, dept2, jg1: '', jg2: '', sick };
  w.jg1 = await grade(w, 'JG1');
  w.jg2 = await grade(w, 'JG2');
  await table(w, 'Fictional JG1 Standard', b.annualLeaveTypeId, 14, { gradeIds: [w.jg1] });
  await table(w, 'Fictional JG2 Standard', b.annualLeaveTypeId, 18, { gradeIds: [w.jg2] });
  return w;
}

export async function grade(w: Pick<World, 'b'>, code: string): Promise<string> {
  return (await owner.db.insert(schema.jobGrade).values({ tenantId: w.b.tenantId, code, name: code }).returning({ id: schema.jobGrade.id }))[0].id;
}

/** An entitlement table giving `days` a year, for whoever the criteria name. */
export async function table(w: Pick<World, 'ctx'>, name: string, leaveTypeId: string, days: number, criteria: OrgCriteria) {
  const template = await createEntitlementTemplate(w.ctx, { leaveTypeId, name, serviceBands: [{ fromYears: 0, toYears: null, days }], validFrom: '2020-01-01' });
  await createEligibilityRule(w.ctx, { name: `${name} rule`, templateLineageId: template.lineageId, criteria, validFrom: '2020-01-01' });
  return template;
}

export async function hire(w: World, code: string, p: { gradeId?: string | null; hiredOn?: string; companyId?: string } = {}): Promise<string> {
  const companyId = p.companyId ?? w.b.companyId;
  const { employmentId } = await hireEmployee(w.ctx, {
    person: { fullName: `Fictional ${code}`, primaryEmail: `${randomUUID()}@fixture.test` },
    companyId, departmentId: companyId === w.b.companyId ? w.b.deptA : w.dept2, employmentType: 'full_time', hiredOn: p.hiredOn ?? JOINED,
    employeeCode: code, gradeId: p.gradeId === undefined ? w.jg1 : (p.gradeId ?? undefined),
  });
  return employmentId;
}

export const promote = (w: World, employmentId: string, p: { on?: string; gradeId?: string; kind?: 'promotion' | 'demotion' } = {}) =>
  createMovementEvent(w.ctx, { employmentId, kind: p.kind ?? 'promotion', effectiveDate: p.on ?? PROMOTED, gradeId: p.gradeId ?? w.jg2, remarks: 'Fictional move' });

/** JG1 from the day they joined, JG2 from 01-Jul-2026, and nothing given yet. */
export async function promoted(w: World, code: string): Promise<string> {
  const id = await hire(w, code);
  await promote(w, id);
  return id;
}

/** The plan's Aina: 18.00 days given for 2026, 6.00 taken, 12.00 left. */
export async function aina(w: World, code = 'AINA', taken = 6, hiredOn = JOINED): Promise<string> {
  const id = await hire(w, code, { hiredOn });
  await openLeaveYear(w.ctx, { year: 2026, employmentIds: [id] });
  await promote(w, id);
  await reprojectEntitlementForEmployment(w.ctx, { employmentId: id, trigger: 'movement_recorded', gradeBefore: { gradeId: w.jg1 }, changeEffectiveOn: PROMOTED });
  if (taken) await take(w, id, taken);
  return id;
}

/** Leave taken: the approved request and its entry on the balance. */
export async function take(w: World, employmentId: string, days: number, leaveTypeId = w.b.annualLeaveTypeId, on = '2026-08-10') {
  const [request] = await owner.db.insert(schema.leaveRequest)
    .values({ tenantId: w.b.tenantId, employmentId, leaveTypeId, startDate: on, endDate: on, days: days.toFixed(2), status: 'approved' })
    .returning({ id: schema.leaveRequest.id });
  await owner.db.insert(schema.leaveLedger).values({ tenantId: w.b.tenantId, employmentId, leaveTypeId, entryType: 'debit', days: (-days).toFixed(2), sourceRequestId: request.id, effectiveOn: on });
}

/** Preview, then save exactly what the preview showed. */
export async function tick(w: World, employmentId: string, benefitOn = BENEFIT_ON, p: { reason?: string; ctx?: SessionContext } = {}) {
  const ctx = p.ctx ?? w.ctx;
  const { set } = await previewLeaveBenefitDate(ctx, { employmentId, benefitOn });
  if (!set) throw new Error('The preview offers no date to save');
  return setLeaveBenefitDate(ctx, { employmentId, benefitOn, reason: p.reason ?? REASON, fingerprint: set.fingerprint, confirmBelowZero: set.belowZero });
}

// ── What the tables hold, read with the owner connection ──────────────────────────────────────────────────────
export const ledger = (employmentId: string) =>
  owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.employmentId, employmentId)).orderBy(asc(schema.leaveLedger.id));
/** Every balance entry of one leave type, in the order it was written: [kind, days, date]. */
export const entries = async (employmentId: string, leaveTypeId: string) =>
  (await owner.db.select().from(schema.leaveLedger)
    .where(and(eq(schema.leaveLedger.employmentId, employmentId), eq(schema.leaveLedger.leaveTypeId, leaveTypeId)))
    .orderBy(asc(schema.leaveLedger.createdAt), asc(schema.leaveLedger.effectiveOn), asc(schema.leaveLedger.days)))
    .map((row) => [row.entryType, Number(row.days), row.effectiveOn] as const);
export const dateRows = (employmentId: string) =>
  owner.db.select().from(schema.employmentLeaveBenefitDate).where(eq(schema.employmentLeaveBenefitDate.employmentId, employmentId)).orderBy(asc(schema.employmentLeaveBenefitDate.setAt), asc(schema.employmentLeaveBenefitDate.id));
/** Each date this employee has had: [benefit date, how it ended or `null` while it is live]. */
export const dates = async (employmentId: string) => (await dateRows(employmentId)).map((row) => [row.benefitOn, row.endedAt === null ? null : row.endedKind] as const);
export const events = (employmentId: string) =>
  owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.aggregateId, employmentId)).orderBy(asc(schema.domainEvent.sequence));
export const recalculations = (employmentId: string) =>
  owner.db.select().from(schema.leaveEntitlementRecalcAudit).where(eq(schema.leaveEntitlementRecalcAudit.employmentId, employmentId)).orderBy(asc(schema.leaveEntitlementRecalcAudit.createdAt), asc(schema.leaveEntitlementRecalcAudit.id));
