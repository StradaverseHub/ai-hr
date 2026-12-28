/**
 * Board 4ba2e127 — moving the Emergency Leave split into one read-only helper changed nothing that is submitted.
 *
 * Emergency Leave without a balance source is filed as Medical, Annual and Unpaid Leave applications. The calculation moved
 * out of requestEmergencyLeave so that the leave form can ask it too. Every expected list below is written out by hand, and
 * this file uses only what existed before the move: it was run unchanged on the commit before the change (PR 768, which had
 * already put the arithmetic into core/leave-emergency-split.ts) and on the change. The pull request names both runs.
 *
 * Each case also prints one `EMERGENCY_SPLIT {json}` line with everything that was stored: every column of the applications,
 * every step, every event with its payload, and the answer to the caller, with ids and times replaced by labels. The lines of
 * the two runs are compared character for character, so a field nobody thought of cannot have changed either.
 *
 * All names are invented.
 */
import { asc, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { setAttendancePolicy } from '../core/attendance';
import { LeaveDurationNotAllowedError, requestLeave, UnpaidConsentRequiredError } from '../core/leave';
import { assignApprovalTemplate, createApprovalTemplate } from '../core/leave-approval-template';
import { leaveOverrideConsentToken } from '../core/leave-override';
import { hireEmployee, setReportingLine } from '../core/org';
import { adminCtx, closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

// Judged on a fixed day, so no date here depends on the real one: Monday 6 to Friday 10 July 2026, and the Monday after.
const TODAY = '2026-06-15';
const MON = '2026-07-06', TUE = '2026-07-07', WED = '2026-07-08', FRI = '2026-07-10', SAT = '2026-07-11', SUN = '2026-07-12', NEXT_MON = '2026-07-13';

let b: Base;
let applicant: { employmentId: string; ctx: SessionContext };
let types: { ANNUAL: string; SICK: string; UNPAID: string; EMERGENCY: string };

const hire = (name: string) => hireEmployee(adminCtx(b), {
  person: { fullName: name, primaryEmail: `split_${randomUUID().slice(0, 8)}@fixture.test` },
  companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
});
const addType = async (code: string, paid: boolean, counting: 'calendar_days' | 'working_days', over: Partial<typeof schema.leaveType.$inferInsert> = {}) =>
  (await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code, name: `Fictional ${code}`, paid, counting, allowNegativeBalance: true, ...over })
    .returning({ id: schema.leaveType.id }))[0]!.id;
const grant = async (leaveTypeId: string, days: number) => {
  if (days) await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: applicant.employmentId, leaveTypeId, entryType: 'accrual', days: days.toFixed(2), effectiveOn: '2026-01-01' });
};
const workflow = async (kinds: string[], leaveTypeId: string) => {
  const { id } = await createApprovalTemplate(adminCtx(b), { name: `Fictional ${kinds.join(' then ')}`, description: null, levels: kinds.map((kind) => ({ kind, employmentId: null, alternates: [] })) });
  await assignApprovalTemplate(adminCtx(b), { templateId: id, companyIds: [b.companyId], leaveTypeIds: [leaveTypeId] });
};

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  const who = await hire('Aina Split'), superior = await hire('Bakri Split');
  await setReportingLine(adminCtx(b), { subordinateEmploymentId: who.employmentId, managerEmploymentId: superior.employmentId, lineType: 'administrative', validFrom: '2024-01-01' });
  applicant = { employmentId: who.employmentId, ctx: { tenantId: b.tenantId, personId: who.personId, roles: ['employee'],
    userId: await createAppUser(b.tenantId, who.personId, 'employee'), entitlements: harnessSnapshot(b.tenantId) } };
  await owner.db.update(schema.leaveType).set({ counting: 'working_days' }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
  types = { ANNUAL: b.annualLeaveTypeId, SICK: await addType('SICK', true, 'calendar_days'), UNPAID: await addType('UNPAID', false, 'calendar_days'),
    EMERGENCY: await addType('EMERGENCY', true, 'calendar_days') };
  // A different workflow for each leave type, so that a part filed as another type shows in its steps.
  await workflow(['direct_manager', 'hr_admin'], types.ANNUAL);
  await workflow(['hr_admin'], types.SICK);
  await workflow(['hr_admin', 'direct_manager'], types.UNPAID);
});

type Submission = { from: string; to: string; reasonCategory?: 'illness' | 'personal'; annual: number; sick: number };
const submit = (p: Submission, over: Partial<Parameters<typeof requestLeave>[1]> = {}) => requestLeave(applicant.ctx, {
  employmentId: applicant.employmentId, leaveTypeId: types.EMERGENCY, startDate: p.from, endDate: p.to, reason: 'Fictional reason', today: TODAY,
  ...(p.reasonCategory ? { reasonCategory: p.reasonCategory } : {}), unpaidConsent: true, ...over });
const codeOf = (id: string) => Object.entries(types).find(([, typeId]) => typeId === id)?.[0];
const applications = () => owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, applicant.employmentId)).orderBy(asc(schema.leaveRequest.startDate));

/** Everything the submission stored, ids and times as labels in the order they are met. */
async function stored(answer: unknown) {
  const rows = await applications();
  const steps = await owner.db.select().from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.subjectEmploymentId, applicant.employmentId)).orderBy(asc(schema.leaveApprovalStep.stepIndex));
  const events = await owner.db.execute(sql`select event_type,aggregate_type,aggregate_id,actor_type,actor_id,subject_employment_id,payload from domain_event where tenant_id=${b.tenantId}::uuid and event_type like 'leave-request%' order by sequence`);
  const order = new Map(rows.map((row, i) => [row.id, i]));
  steps.sort((x, y) => order.get(x.leaveRequestId)! - order.get(y.leaveRequestId)! || x.stepIndex - y.stepIndex);
  const labels = new Map<string, string>([...Object.entries(types).map(([code, id]) => [id, code] as const), [applicant.employmentId, 'APPLICANT']]);
  return JSON.stringify({ answer, rows, steps, events: [...events] })
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => labels.get(id) ?? (labels.set(id, `#${labels.size}`), labels.get(id)!))
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}[^"]*/g, 'TIME');
}

const ANNUAL_STEPS = ['direct_manager', 'hr_admin'], SICK_STEPS = ['hr_admin'], UNPAID_STEPS = ['hr_admin', 'direct_manager'];
type Part = [code: string, from: string, to: string, days: string, steps: string[]];
const cases: [string, Submission, days: number, Part[]][] = [
  ['personal reasons, enough Annual Leave: one application', { from: MON, to: WED, reasonCategory: 'personal', annual: 10, sick: 0 }, 3,
    [['ANNUAL', MON, WED, '3.00', ANNUAL_STEPS]]],
  ['personal reasons, one day of Annual Leave: the rest is unpaid', { from: MON, to: WED, reasonCategory: 'personal', annual: 1, sick: 5 }, 3,
    [['ANNUAL', MON, MON, '1.00', ANNUAL_STEPS], ['UNPAID', TUE, WED, '2.00', UNPAID_STEPS]]],
  ['personal reasons, no Annual Leave: all unpaid', { from: MON, to: WED, reasonCategory: 'personal', annual: 0, sick: 5 }, 3,
    [['UNPAID', MON, WED, '3.00', UNPAID_STEPS]]],
  ['personal reasons over a weekend: Annual Leave counts the working days', { from: FRI, to: NEXT_MON, reasonCategory: 'personal', annual: 2, sick: 0 }, 2,
    [['ANNUAL', FRI, NEXT_MON, '2.00', ANNUAL_STEPS]]],
  ['personal reasons over a weekend, one day left: Unpaid Leave counts every day', { from: FRI, to: NEXT_MON, reasonCategory: 'personal', annual: 1, sick: 0 }, 2,
    [['ANNUAL', FRI, FRI, '1.00', ANNUAL_STEPS], ['UNPAID', '2026-07-11', NEXT_MON, '3.00', UNPAID_STEPS]]],
  ['a part of a day left over covers no date', { from: MON, to: WED, reasonCategory: 'personal', annual: 1.5, sick: 0 }, 3,
    [['ANNUAL', MON, MON, '1.00', ANNUAL_STEPS], ['UNPAID', TUE, WED, '2.00', UNPAID_STEPS]]],
  ['illness: Medical Leave first, then Annual, then unpaid', { from: MON, to: FRI, reasonCategory: 'illness', annual: 1, sick: 1 }, 5,
    [['SICK', MON, MON, '1.00', SICK_STEPS], ['ANNUAL', TUE, TUE, '1.00', ANNUAL_STEPS], ['UNPAID', WED, FRI, '3.00', UNPAID_STEPS]]],
  ['illness, enough Medical Leave: one application', { from: MON, to: WED, reasonCategory: 'illness', annual: 5, sick: 5 }, 3,
    [['SICK', MON, WED, '3.00', SICK_STEPS]]],
  ['illness without Medical Leave: Annual, then unpaid', { from: MON, to: WED, reasonCategory: 'illness', annual: 2, sick: 0 }, 3,
    [['ANNUAL', MON, TUE, '2.00', ANNUAL_STEPS], ['UNPAID', WED, WED, '1.00', UNPAID_STEPS]]],
  ['no reason category: as personal reasons', { from: MON, to: WED, annual: 1, sick: 5 }, 3,
    [['ANNUAL', MON, MON, '1.00', ANNUAL_STEPS], ['UNPAID', TUE, WED, '2.00', UNPAID_STEPS]]],
];

describe('what an Emergency Leave submission stores', () => {
  it.each(cases)('%s', async (name, p, days, parts) => {
    await grant(types.ANNUAL, p.annual);
    await grant(types.SICK, p.sick);
    const answer = await submit(p);
    const rows = await applications();
    const written = await Promise.all(rows.map(async (row): Promise<Part> => [codeOf(row.leaveTypeId)!, row.startDate, row.endDate, row.days,
      (await owner.db.select({ kind: schema.leaveApprovalStep.approverKind }).from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, row.id))
        .orderBy(asc(schema.leaveApprovalStep.stepIndex))).map((step) => step.kind!)]));
    expect(written).toEqual(parts);
    expect(answer.days).toBe(days);
    expect(answer.children).toEqual(rows.map((row) => ({ id: row.id, code: codeOf(row.leaveTypeId), days: Number(row.days) })));
    expect(answer.leaveRequestId).toBe(rows[0]!.id);
    expect(rows.every((row) => row.parentGroupId === answer.parentGroupId && row.status === 'pending')).toBe(true);
    // Consent is on the unpaid application and on no other.
    expect(rows.map((row) => row.unpaidConsentAt !== null && row.unpaidConsentBy === applicant.ctx.userId)).toEqual(parts.map(([code]) => code === 'UNPAID'));
    console.info(`EMERGENCY_SPLIT ${JSON.stringify({ name })} ${await stored(answer)}`);
  });

  // Friday, a half-day Saturday and Monday (c3d7050f): what the Saturday costs is the choice of the leave type it is taken from.
  it.each([
    ['not ticked: Annual Leave deducts 0.5', [], { from: FRI, to: NEXT_MON, reasonCategory: 'personal', annual: 5, sick: 0 }, 2.5, [['ANNUAL', FRI, NEXT_MON, '2.50', false]]],
    ['ticked on Annual Leave: 1 day', ['ANNUAL'], { from: FRI, to: NEXT_MON, reasonCategory: 'personal', annual: 5, sick: 0 }, 3, [['ANNUAL', FRI, NEXT_MON, '3.00', true]]],
    ['ticked on Annual Leave, 1.5 days left: the Saturday does not fit', ['ANNUAL'], { from: FRI, to: NEXT_MON, reasonCategory: 'personal', annual: 1.5, sick: 0 }, 3,
      [['ANNUAL', FRI, FRI, '1.00', true], ['UNPAID', SAT, NEXT_MON, '3.00', null]]],
    ['illness, ticked on Annual Leave only: Medical Leave takes the Saturday at 0.5', ['ANNUAL'], { from: FRI, to: NEXT_MON, reasonCategory: 'illness', annual: 5, sick: 1.5 }, 2.5,
      [['SICK', FRI, SAT, '1.50', false], ['ANNUAL', SUN, NEXT_MON, '1.00', true]]],
    ['illness, ticked on Medical Leave only', ['SICK'], { from: FRI, to: NEXT_MON, reasonCategory: 'illness', annual: 5, sick: 1.5 }, 2.5,
      [['SICK', FRI, FRI, '1.00', true], ['ANNUAL', SAT, NEXT_MON, '1.50', false]]],
  ] as [string, ('ANNUAL' | 'SICK')[], Submission, number, [string, string, string, string, boolean | null][]][])('a half-day shift, %s', async (name, ticked, p, days, parts) => {
    await setAttendancePolicy(adminCtx(b), { companyId: b.companyId, workStart: '09:00', workEnd: '18:00', breakMinutes: 60, lateAfter: '09:15', halfDayBefore: '13:00',
      workingDays: [1, 2, 3, 4, 5], halfWorkingDays: [6] });
    await owner.db.update(schema.leaveType).set({ counting: 'working_days' }).where(eq(schema.leaveType.id, types.SICK));
    for (const code of ticked) await owner.db.update(schema.leaveType).set({ halfShiftFullDeduction: true }).where(eq(schema.leaveType.id, types[code]));
    await grant(types.ANNUAL, p.annual);
    await grant(types.SICK, p.sick);
    const answer = await submit(p);
    expect((await applications()).map((row) => [codeOf(row.leaveTypeId), row.startDate, row.endDate, row.days, row.halfShiftFullDeduction])).toEqual(parts);
    expect(answer.days).toBe(days);
    console.info(`EMERGENCY_SPLIT ${JSON.stringify({ name: `half-day shift, ${name}` })} ${await stored(answer)}`);
  });

  it('too little notice, filed as Emergency Leave: split the same way, and every record says it was converted', async () => {
    await grant(types.ANNUAL, 1);
    const shortNotice = await addType('FIXTURE', true, 'working_days', { minAdvanceDays: 30, overrideRules: [{ trigger: 'advance_notice_not_met', action: 'convert_to_emergency', enabled: true }] });
    const answer = await submit({ from: MON, to: WED, annual: 1, sick: 0 }, { leaveTypeId: shortNotice, overrideConsent: [leaveOverrideConsentToken('advance_notice_not_met', 'convert_to_emergency')] });
    expect((await applications()).map((row) => [codeOf(row.leaveTypeId), row.startDate, row.endDate, row.days])).toEqual([['ANNUAL', MON, MON, '1.00'], ['UNPAID', TUE, WED, '2.00']]);
    const events = [...await owner.db.execute<{ payload: Record<string, unknown> }>(sql`select payload from domain_event where tenant_id=${b.tenantId}::uuid and event_type like 'leave-request%submitted' order by sequence`)];
    expect(events.map(({ payload }) => [payload.leaveOverrideApplied, payload.convertedFromLeaveTypeId, payload.daysInAdvance, payload.minAdvanceDays])).toEqual(Array(3).fill([true, shortNotice, 21, 30]));
    console.info(`EMERGENCY_SPLIT ${JSON.stringify({ name: 'converted' })} ${await stored(answer)}`);
  });

  it.each([
    ['unpaid days without consent, some of them paid', { from: FRI, to: NEXT_MON, reasonCategory: 'personal', annual: 1, sick: 0 }, 3],
    ['unpaid days without consent, none of them paid', { from: MON, to: WED, reasonCategory: 'illness', annual: 0, sick: 0 }, 3],
  ] as [string, Submission, number][])('refuses %s, says how many, and stores nothing', async (_name, p, unpaidDays) => {
    await grant(types.ANNUAL, p.annual);
    await grant(types.SICK, p.sick);
    const refused = await submit(p, { unpaidConsent: undefined }).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(UnpaidConsentRequiredError);
    expect((refused as UnpaidConsentRequiredError).unpaidDays).toBe(unpaidDays);
    expect(await applications()).toEqual([]);
  });

  it('refuses a part of a day, a half day at the end and a range without a working day, and stores nothing', async () => {
    await grant(types.ANNUAL, 5);
    await expect(submit({ from: MON, to: MON, annual: 5, sick: 0 }, { durationType: 'half_day_am' })).rejects.toBeInstanceOf(LeaveDurationNotAllowedError);
    await expect(submit({ from: MON, to: WED, annual: 5, sick: 0 }, { halfDayEdge: 'last' })).rejects.toBeInstanceOf(LeaveDurationNotAllowedError);
    await expect(submit({ from: '2026-07-11', to: '2026-07-12', annual: 5, sick: 0 })).rejects.toThrow();
    expect(await applications()).toEqual([]);
  });
});
