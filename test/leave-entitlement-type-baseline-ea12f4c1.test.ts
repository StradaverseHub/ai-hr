/**
 * Board ea12f4c1 — nothing changes for employees on the day Entitlement Type goes live.
 *
 * The release marks some existing unpaid leave types as No Balance. This file uses only what existed before the change, so it
 * was run unchanged on the commit before it and on the change; the pull request names both runs. On the change, `goLive()`
 * first runs the release's own statement over the leave types made here and checks that Unpaid Leave was marked.
 *
 * Each case prints one `UNPAID_BASELINE {json} {json}` line with everything that was stored or answered: every column of the
 * applications, every step, date and ledger row, every event with its payload, every notification with its words, and the
 * refusals with theirs. Ids and times are replaced by labels. The lines of the two runs are compared character for character.
 *
 * All names are invented.
 */
import { asc, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { ownLeaveOffers } from '../app/leave/own-leave-offers';
import { setCompensation } from '../core/comp';
import {
  adminCancelLeave, cancelOwnLeave, decideLeave, decideLeaveOnBehalf, editLeaveRequest, leaveTypeApplySummaries, leaveTypeApplySummary,
  previewLeaveDeduction, requestLeave, requestLeaveCancellation,
} from '../core/leave';
import { assignApprovalTemplate } from '../core/leave-approval-template';
import { hireEmployee, setReportingLine } from '../core/org';
import { createBatch, generatePayslips } from '../core/payroll';
import { listLeaveTypes } from '../core/read';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { leaveResubmissionForm, resubmitLeave } from '../packs/leave/service';
import { adminCtx, closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { createStoredTemplate } from './helpers/older-approval-sources';

// Judged on a fixed day, so no date here depends on the real one: Monday 6 to Friday 10 July 2026.
const TODAY = '2026-06-15';
const MON = '2026-07-06', TUE = '2026-07-07', WED = '2026-07-08', THU = '2026-07-09', FRI = '2026-07-10';

type Person = { personId: string; employmentId: string; ctx: SessionContext };
type TypeRow = typeof schema.leaveType.$inferInsert;
let b: Base, hr: SessionContext, employee: Person, manager: Person, officer: Person;
let types: { UNPAID: string; ANNUAL: string; EMERGENCY: string };

/** The release's own backfill, on the code that has it. Before the change there is no such file and nothing runs. */
async function goLive(marked: Record<string, 'none' | 'balance'> = { [types.UNPAID]: 'none' }) {
  const file = readdirSync('db/migrations').find((name) => name.startsWith('10910_'));
  if (!file) return;
  const backfill = readFileSync(`db/migrations/${file}`, 'utf8').split('--> statement-breakpoint').filter((statement) => /update\s+public\.leave_type/i.test(statement));
  expect(backfill).toHaveLength(1);
  await owner.db.execute(sql.raw(backfill[0]!));
  for (const [id, expected] of Object.entries(marked)) {
    const [row] = await owner.db.execute<{ entitlement_type: string }>(sql`select entitlement_type from leave_type where id=${id}::uuid`);
    expect(row!.entitlement_type).toBe(expected);
  }
}

async function hire(name: string, role: 'employee' | 'manager' | 'hr_admin'): Promise<Person> {
  const e = await hireEmployee(adminCtx(b), { person: { fullName: name, primaryEmail: `baseline_${randomUUID().slice(0, 8)}@fixture.test` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01' });
  return { ...e, ctx: { tenantId: b.tenantId, personId: e.personId, roles: [role], userId: await createAppUser(b.tenantId, e.personId, role), entitlements: harnessSnapshot(b.tenantId) } };
}
const addType = async (over: Partial<TypeRow> & Pick<TypeRow, 'code' | 'name'>) =>
  (await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, ...over }).returning({ id: schema.leaveType.id }))[0]!.id;
const setType = (id: string, values: Partial<TypeRow>) => owner.db.update(schema.leaveType).set(values).where(eq(schema.leaveType.id, id));
const levels = async (kinds: string[], leaveTypeId: string) => {
  const { id } = await createStoredTemplate(adminCtx(b), { name: `Fictional ${randomUUID().slice(0, 6)}`, description: null, levels: kinds.map((kind) => ({ kind, employmentId: null, alternates: [] })) });
  await assignApprovalTemplate(adminCtx(b), { templateId: id, companyIds: [b.companyId], leaveTypeIds: [leaveTypeId] });
};

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  hr = adminCtx(b);
  employee = await hire('Aina Baseline', 'employee');
  manager = await hire('Bakri Baseline', 'manager');
  officer = await hire('Citra Baseline', 'hr_admin');
  await setReportingLine(hr, { subordinateEmploymentId: employee.employmentId, managerEmploymentId: manager.employmentId, lineType: 'administrative', validFrom: '2024-01-01' });
  types = {
    // An unpaid leave type as HR sets one up: every day beyond a balance that nobody has becomes unpaid.
    UNPAID: await addType({ code: 'UNPAID', name: 'Fictional Unpaid Leave', paid: false, allowUnpaidLeave: true, counting: 'working_days', sendToPayroll: true,
      durations: ['full_day', 'half_day_am', 'half_day_pm', 'hourly'] }),
    ANNUAL: b.annualLeaveTypeId,
    EMERGENCY: await addType({ code: 'EMERGENCY', name: 'Fictional Emergency Leave', paid: true, counting: 'calendar_days' }),
  };
  await setType(types.ANNUAL, { counting: 'working_days' });
  await levels(['direct_manager', 'hr_admin'], types.UNPAID);
});

type Submission = Parameters<typeof requestLeave>[1];
const apply = (over: Partial<Submission> = {}, ctx: SessionContext = employee.ctx) => requestLeave(ctx, {
  employmentId: employee.employmentId, leaveTypeId: types.UNPAID, startDate: MON, endDate: WED, reason: 'Fictional reason', today: TODAY, ...over });
const approve = (id: string, ctx: SessionContext) => decideLeave(ctx, { leaveRequestId: id, decision: 'approved' });
const applications = () => owner.db.select().from(schema.leaveRequest).orderBy(asc(schema.leaveRequest.createdAt), asc(schema.leaveRequest.startDate));

/** Ids as labels in the order they are met, and times as TIME. */
function labelled(value: unknown) {
  const labels = new Map<string, string>([...Object.entries(types).map(([code, id]) => [id, code] as const),
    [employee.employmentId, 'EMPLOYEE'], [manager.employmentId, 'MANAGER'], [officer.employmentId, 'OFFICER'], [b.tenantId, 'TENANT'], [b.companyId, 'COMPANY']]);
  return JSON.stringify(value)
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => labels.get(id) ?? (labels.set(id, `#${labels.size}`), labels.get(id)!))
    .replace(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}[^"]*/g, 'TIME');
}
/** Everything stored about the employee's leave. */
async function stored() {
  const rows = await applications();
  const order = new Map(rows.map((row, i) => [row.id, i]));
  const at = (id: string | null) => (id == null ? -1 : order.get(id) ?? -1);
  const steps = (await owner.db.select().from(schema.leaveApprovalStep)).sort((x, y) => at(x.leaveRequestId) - at(y.leaveRequestId) || x.stepIndex - y.stepIndex);
  const dates = (await owner.db.select().from(schema.leaveRequestDate)).sort((x, y) => at(x.leaveRequestId) - at(y.leaveRequestId) || x.leaveDate.localeCompare(y.leaveDate));
  const ledger = (await owner.db.select().from(schema.leaveLedger)).sort((x, y) => at(x.sourceRequestId) - at(y.sourceRequestId) || Number(x.days) - Number(y.days));
  const events = await owner.db.execute(sql`select event_type,aggregate_type,aggregate_id,actor_type,actor_id,subject_employment_id,payload from domain_event
    where tenant_id=${b.tenantId}::uuid and (event_type like 'leave-request%' or event_type like 'leave-cancellation%' or event_type like 'payroll%') order by sequence`);
  const notices = await owner.db.execute(sql`select kind,title,body,link_path,severity,recipient_employment_id from notification
    where tenant_id=${b.tenantId}::uuid order by kind,title,body,recipient_employment_id=${employee.employmentId}::uuid`);
  return { rows, steps, dates, ledger, events: [...events], notices: [...notices] };
}
const refusal = (attempt: Promise<unknown>) => attempt.then((answer) => ({ answer }), (error: Error) => ({ refused: error.name, message: error.message, detail: { ...error } }));
const print = (name: string, value: unknown) => console.info(`UNPAID_BASELINE ${JSON.stringify({ name })} ${labelled(value)}`);
/** What a request holds that decides the employee's pay and record: its days, its unpaid days and its state. */
const facts = async () => (await applications()).map((row) => [row.days, row.unpaidDays, row.status]);
const debits = async () => (await owner.db.select().from(schema.leaveLedger).where(eq(schema.leaveLedger.leaveTypeId, types.UNPAID))).map((row) => [row.entryType, Number(row.days)]);

describe('Unpaid Leave from application to approval', () => {
  it.each([
    ['full day', {}, 3],
    ['one full day', { endDate: MON }, 1],
    ['half day', { endDate: MON, durationType: 'half_day_am' }, 0.5],
    ['half day on the last date', { halfDayEdge: 'last' }, 2.5],
    ['hourly', { endDate: MON, durationType: 'hourly', fromTime: '09:00', toTime: '13:00' }, 0.5],
  ] as [string, Partial<Submission>, number][])('%s', async (name, over, days) => {
    await goLive();
    const answer = await apply(over);
    const sent = await stored();
    expect(answer.days).toBe(days);
    expect(await facts()).toEqual([[days.toFixed(2), days.toFixed(2), 'pending']]);
    await approve(answer.leaveRequestId, manager.ctx);
    await approve(answer.leaveRequestId, hr);
    expect(await facts()).toEqual([[days.toFixed(2), days.toFixed(2), 'approved']]);
    expect(await debits()).toEqual([['debit', 0]]);
    print(name, { answer, sent, decided: await stored() });
  });

  it('calendar days over a weekend', async () => {
    await setType(types.UNPAID, { counting: 'calendar_days' });
    await goLive();
    const answer = await apply({ startDate: FRI, endDate: '2026-07-13' });
    expect(await facts()).toEqual([['4.00', '4.00', 'pending']]);
    print('calendar days', { answer, sent: await stored() });
  });

  it('filed by HR for the employee and approved on behalf of the manager', async () => {
    await goLive();
    const answer = await apply({}, officer.ctx);
    const sent = await stored();
    const decision = await refusal(decideLeaveOnBehalf(hr, { leaveRequestId: answer.leaveRequestId, onBehalfOfEmploymentId: manager.employmentId, decision: 'approved', note: 'Fictional note', expectedStepIndex: 0 }));
    await approve(answer.leaveRequestId, hr);
    expect(await facts()).toEqual([['3.00', '3.00', 'approved']]);
    print('on behalf', { answer, sent, decision, decided: await stored() });
  });

  it('edited before it is approved', async () => {
    await goLive();
    const { leaveRequestId } = await apply();
    const answer = await editLeaveRequest(employee.ctx, { leaveRequestId, leaveTypeId: types.UNPAID, startDate: MON, endDate: THU, reason: 'Fictional reason', today: TODAY });
    expect(await facts()).toEqual([['4.00', '4.00', 'pending']]);
    await approve(leaveRequestId, manager.ctx);
    await approve(leaveRequestId, hr);
    expect(await debits()).toEqual([['debit', 0]]);
    print('edit', { answer, decided: await stored() });
  });

  it('edited from another leave type into Unpaid Leave, and out of it', async () => {
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: employee.employmentId, leaveTypeId: types.ANNUAL, entryType: 'accrual', days: '10.00', effectiveOn: '2026-01-01' });
    await goLive();
    const { leaveRequestId } = await apply({ leaveTypeId: types.ANNUAL });
    const edit = (leaveTypeId: string) => editLeaveRequest(employee.ctx, { leaveRequestId, leaveTypeId, startDate: MON, endDate: WED, reason: 'Fictional reason', today: TODAY });
    await edit(types.UNPAID);
    expect(await facts()).toEqual([['3.00', '3.00', 'pending']]);
    const into = await stored();
    await edit(types.ANNUAL);
    expect(await facts()).toEqual([['3.00', null, 'pending']]);
    print('edit between types', { into, out: await stored() });
  });

  it('rejected, then sent again', async () => {
    await goLive();
    const { leaveRequestId: originalId } = await apply();
    await decideLeave(manager.ctx, { leaveRequestId: originalId, decision: 'rejected', rejectReason: 'Fictional rejection' });
    const form = await leaveResubmissionForm(employee.ctx, originalId);
    const answer = await resubmitLeave(employee.ctx, { originalId, leaveTypeId: types.UNPAID, startDate: TUE, endDate: WED, reason: 'Fictional reason', attachment: 'none', today: TODAY });
    expect(await facts()).toEqual([['3.00', '3.00', 'rejected'], ['2.00', '2.00', 'pending']]);
    // The settings of each offered type stay on the server; what they make of the list is printed under "preview".
    print('resubmit', { form: { ...form, types: form.types.map(({ settings: _settings, ...type }) => type) }, answer, after: await stored() });
  });

  it('a leave type decided date by date is still decided whole when its days are unpaid', async () => {
    await setType(types.UNPAID, { perDateApproval: true });
    await levels(['direct_manager'], types.UNPAID);
    await goLive();
    const answer = await apply();
    const sent = await stored();
    expect(sent.dates).toEqual([]);
    await approve(answer.leaveRequestId, manager.ctx);
    print('per-date approval', { answer, sent, decided: await stored() });
  });
});

describe("Emergency Leave's unpaid part", () => {
  it('is filed as before; its approval is recorded', async () => {
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: employee.employmentId, leaveTypeId: types.ANNUAL, entryType: 'accrual', days: '1.00', effectiveOn: '2026-01-01' });
    await goLive();
    const answer = await apply({ leaveTypeId: types.EMERGENCY, unpaidConsent: true });
    print('emergency, sent', { answer, sent: await stored() });
    const unpaid = (await applications()).find((row) => row.leaveTypeId === types.UNPAID)!;
    expect([unpaid.startDate, unpaid.endDate, unpaid.days]).toEqual([TUE, WED, '2.00']);
    await approve(unpaid.id, manager.ctx);
    const outcome = await refusal(approve(unpaid.id, hr));
    const [after] = await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.id, unpaid.id));
    // Printed, not asserted: before the change this approval asks the Unpaid Leave balance.
    print('emergency, unpaid part approved', { outcome: 'refused' in outcome ? outcome : 'approved', status: after!.status, unpaidDays: after!.unpaidDays, ledger: await debits() });
  });
});

describe('cancellation', () => {
  it('withdrawn, cancelled by HR, and asked back by the employee', async () => {
    await goLive();
    const { leaveRequestId: withdrawn } = await apply();
    await cancelOwnLeave(employee.ctx, { leaveRequestId: withdrawn });
    const { leaveRequestId } = await apply();
    await approve(leaveRequestId, manager.ctx);
    await approve(leaveRequestId, hr);
    const asked = await refusal(requestLeaveCancellation(employee.ctx, { leaveRequestId, cancelDates: [WED], reason: 'Fictional', today: TODAY }));
    const byHr = await adminCancelLeave(hr, { leaveRequestId, reason: 'Fictional' });
    expect(await facts()).toEqual([['3.00', '3.00', 'cancelled'], ['3.00', '3.00', 'cancelled']]);
    expect(byHr.restoredDays).toBe(0);
    print('cancellation', { asked, byHr, after: await stored() });
  });
});

describe('what the employee is shown before sending', () => {
  it('the days, the figures under the form and the words beside the type', async () => {
    await goLive();
    const preview = (over: Partial<Parameters<typeof previewLeaveDeduction>[1]> = {}, ctx: SessionContext = employee.ctx) => previewLeaveDeduction(ctx, {
      employmentId: employee.employmentId, leaveTypeId: types.UNPAID, startDate: MON, endDate: WED, today: TODAY, includeAvailableBalance: true, includeHolidayWarnings: true, includeDayRows: true, ...over });
    const shown = {
      fullDay: await preview(), halfDay: await preview({ endDate: MON, durationType: 'half_day_am' }),
      hourly: await preview({ endDate: MON, durationType: 'hourly', fromTime: '09:00', toTime: '13:00' }), forHr: await preview({}, hr),
    };
    expect([shown.fullDay.days, shown.fullDay.unpaidDays, shown.fullDay.balanceAfter]).toEqual([3, 3, 0]);
    const offered = (await listLeaveTypes(employee.ctx)).filter((type) => type.id === types.UNPAID);
    await apply({ startDate: FRI, endDate: FRI });
    print('preview', { ...shown, whileOneWaits: await preview(), summary: await leaveTypeApplySummary(employee.ctx, { employmentId: employee.employmentId, leaveTypeId: types.UNPAID }),
      summaries: [...await leaveTypeApplySummaries(employee.ctx, employee.employmentId, [types.UNPAID])],
      offers: [...(await ownLeaveOffers(employee.ctx, employee.employmentId, offered as Parameters<typeof ownLeaveOffers>[2])).offers] });
  });
});

describe('the rules that have nothing to do with a balance refuse as before, with the same words', () => {
  it.each([
    ['advance notice', { minAdvanceDays: 60 }, {}],
    ['advance notice in working days', { minAdvanceDays: 30, minAdvanceDayType: 'working_days' }, {}],
    ['backdating', { backdatingLimitDays: 3 }, { startDate: '2026-06-01', endDate: '2026-06-02' }],
    ['minimum days', { minDaysPerApplication: '4' }, {}],
    ['maximum consecutive days', { maxConsecutiveDays: '2', maxConsecutiveUnit: 'working_days' }, {}],
    ['yearly limit', { maxDaysPerLeaveYear: '2' }, {}],
    ['document', { requiresDocument: true, mandatoryAfterDays: 2 }, {}],
    // df384f3d: Required asks for a reason; a caller without the list may answer with a reason or a remark, so neither is sent.
    ['reason or remark', { employeeRemarkRequired: true }, { reason: undefined }],
    ['eligibility', { eligibility: { gender: 'female' } }, {}],
    ['a part of a day that is not allowed', { durations: ['full_day'] }, { endDate: MON, durationType: 'half_day_am' }],
    ['a range without a working day', {}, { startDate: '2026-07-11', endDate: '2026-07-12' }],
    ['next leave year', {}, { startDate: '2027-01-04', endDate: '2027-01-05' }],
    ['a leave type HR made inactive', { archivedAt: new Date('2026-06-01T00:00:00Z') }, {}],
  ] as [string, Partial<TypeRow>, Partial<Submission>][])('%s', async (name, setting, over) => {
    if (Object.keys(setting).length > 0) await setType(types.UNPAID, setting);
    await goLive();
    const outcome = await refusal(apply(over));
    expect(outcome).toHaveProperty('refused');
    expect(await applications()).toEqual([]);
    print(`refused: ${name}`, outcome);
  });

  it('a second application over the same dates', async () => {
    await setType(types.UNPAID, { duplicateApplicationPolicy: 'restrict_any' });
    await goLive();
    await apply();
    const outcome = await refusal(apply({ startDate: WED, endDate: THU }));
    expect(outcome).toHaveProperty('refused');
    print('refused: duplicate', outcome);
  });

  it('the yearly limit counts what is already taken', async () => {
    await setType(types.UNPAID, { maxDaysPerLeaveYear: '5' });
    await goLive();
    const { leaveRequestId } = await apply();
    await approve(leaveRequestId, manager.ctx);
    await approve(leaveRequestId, hr);
    await apply({ startDate: '2026-08-03', endDate: '2026-08-04' });
    const outcome = await refusal(apply({ startDate: '2026-08-05', endDate: '2026-08-05' }));
    expect(outcome).toHaveProperty('refused');
    print('refused: yearly limit, already used', outcome);
  });
});

describe('payroll', () => {
  it('deducts the same amount for the same approved unpaid leave', async () => {
    await setCompensation(hr, { employmentId: employee.employmentId, basicSalary: 3100, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
    await setStatutoryProfileMY(hr, { personId: employee.personId, icNumber: '900101015201' });
    await goLive();
    for (const over of [{ endDate: TUE }, { startDate: THU, endDate: THU, durationType: 'half_day_am' as const }]) {
      const { leaveRequestId } = await apply(over);
      await approve(leaveRequestId, manager.ctx);
      await approve(leaveRequestId, hr);
    }
    const { batchId } = await createBatch(hr, { companyId: b.companyId, payPeriod: '2026-07', scope: { employmentIds: [employee.employmentId] } });
    await generatePayslips(hr, { batchId });
    const slips = await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batchId));
    expect(slips).toHaveLength(1);
    // RM3,100 over the 31 days of July: RM100 a day, 2.5 days.
    expect(Number(slips[0]!.otherDeductions)).toBe(250);
    print('payslip', slips);
  });
});
