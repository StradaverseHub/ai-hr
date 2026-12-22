/**
 * 2f803985 (round 2) — the Overtime Setting's calculation, end to end through the ONE duration owner that
 * attendance execution, Payroll replay and TOIL replay all call (packs/attendance/policy-duration.ts), with
 * every worked example from the request. Also the section's save/load contract per field and its
 * conditional fields (lib/schedule-overtime-setting.ts), and the two known-zero outcomes that must not
 * hold Payroll: Manual, and Intersect / Approved Overtime on a day with no overtime request.
 * Pure: no database. The Payroll and TOIL journeys are in overtime-setting-2f803985-payroll.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { ATTENDANCE_POLICY_DAY_CLASSES, effectiveAttendanceGroupPolicy, validateAttendanceGroupPolicy, type AttendanceGroupPolicy, type AttendancePolicyDayClass } from '../lib/attendance-group-policy';
import type { PolicyCalendarProof } from '../lib/attendance-policy-calendar';
import { attendancePolicyLatenessAfterOffset, deriveAttendancePolicyDurationProposal, type PolicyDurationProposalInput } from '../packs/attendance/policy-duration';
import { attendancePolicyPlanNotRequested } from '../packs/attendance/policy-plan-input';
import { attendancePolicyFinancialDurationContract } from '../packs/attendance/policy-financial-contract';
import { defaultScheduleOvertimeSetting, parseScheduleOvertimeSetting, scheduleOvertimeOwnRules, scheduleOvertimeSettingFromPolicy, scheduleOvertimeSettingPolicy, type ScheduleOvertimeSetting } from '../lib/schedule-overtime-setting';
import { applyOtRuleRows } from '../core/attendance-rule';

const companyId = '00000000-0000-4000-8000-000000000002';
const pattern = '00000000-0000-4000-8000-000000000001';
const calendar = (date: string, dayClass: AttendancePolicyDayClass = 'normal'): PolicyCalendarProof => ({ state: 'known', date, companyId, dayClass,
  moneyDay: dayClass === 'normal' || dayClass === 'off' ? 'workday' : dayClass === 'rest' ? 'rest_day' : 'holiday', references: [`fictional-calendar:${date}`] });
function policy(over: Partial<AttendanceGroupPolicy['overtime']> = {}): AttendanceGroupPolicy {
  return { version: 1, clock: { pairing: 'auto', minimumIntervalMinutes: 0, lateGraceMinutes: 0, earlyGraceMinutes: 0, skipLatenessIfIncomplete: false },
    overtime: { enabled: true, beforeShift: false, afterShift: true, allowBackdatedWithoutClock: false, splitAtMidnight: false, offsetLateness: false,
      approval: 'auto', autoMethod: 'actual', rounding: { mode: 'none', step: null },
      days: Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key => [key, { minimumMinutes: 0, maximumMinutes: null, patternVersionId: pattern }])) as AttendanceGroupPolicy['overtime']['days'],
      ...over } };
}
/** A 09:00–18:00 day with after-shift overtime from 18:00 (1080). */
function input(over: Partial<PolicyDurationProposalInput> & { overtime?: Partial<AttendanceGroupPolicy['overtime']> } = {}): PolicyDurationProposalInput {
  const { overtime, ...rest } = over;
  const p = policy(overtime);
  return { sourceDate: '2026-11-10', companyId, periodMinutes: 2880, policy: p, workedIntervals: [{ from: 540, to: 1170 }],
    eligibleActualIntervals: [{ from: 1080, to: 1170 }], eligiblePlannedIntervals: null, unpaidIntervals: [], lateOffsetIntervals: null,
    calendar: [calendar('2026-11-10'), calendar('2026-11-11')], method: p.overtime.autoMethod, approval: 'policyAuto',
    allocationByClass: Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key => [key, 'earliest'])) as PolicyDurationProposalInput['allocationByClass'], ...rest };
}
function payable(value: PolicyDurationProposalInput) {
  const result = deriveAttendancePolicyDurationProposal(value);
  if (result.status !== 'calculated') throw Error(`expected a calculated proposal, got ${JSON.stringify(result)}`);
  return result;
}

describe('Auto Overtime Approval Method — the request examples through the shared duration owner', () => {
  it('Intersect Actual and Pre-Approved: approved 120, actual 90, pays 90', () => {
    const r = payable(input({ overtime: { autoMethod: 'intersect' }, method: 'intersect', eligiblePlannedIntervals: [{ from: 1080, to: 1200 }] }));
    expect(r.payableMinutes).toBe(90);
  });
  it('Intersect never pays more than the approved duration when the employee works longer', () => {
    const r = payable(input({ overtime: { autoMethod: 'intersect' }, method: 'intersect', workedIntervals: [{ from: 540, to: 1260 }],
      eligibleActualIntervals: [{ from: 1080, to: 1260 }], eligiblePlannedIntervals: [{ from: 1080, to: 1200 }] }));
    expect(r.payableMinutes).toBe(120);
  });
  it('Actual Hours: actual 120 pays 120 with no approved limit', () => {
    const r = payable(input({ workedIntervals: [{ from: 540, to: 1200 }], eligibleActualIntervals: [{ from: 1080, to: 1200 }] }));
    expect(r.payableMinutes).toBe(120);
  });
  it('Approved Overtime: approved 120, actual 90, pays 120', () => {
    const r = payable(input({ overtime: { autoMethod: 'preApproved' }, method: 'preApproved', eligiblePlannedIntervals: [{ from: 1080, to: 1200 }] }));
    expect(r.payableMinutes).toBe(120);
    expect(r.intervalBasis).toBe('approvedPlan');
  });
});

describe('Offset Overtime by Lateness and Show Lateness Exception After Offset', () => {
  const late20 = [{ from: 540, to: 560 }];
  it('20 minutes late against 60 eligible minutes leaves 40, and the source intervals are untouched', () => {
    const value = input({ overtime: { offsetLateness: true }, workedIntervals: [{ from: 560, to: 1140 }], eligibleActualIntervals: [{ from: 1080, to: 1140 }], lateOffsetIntervals: late20 });
    const before = JSON.stringify(value);
    const r = payable(value);
    expect(r.payableMinutes).toBe(40);
    expect(r.lateOffsetMinutes).toBe(20);
    expect(JSON.stringify(value), 'clocking and lateness evidence are never rewritten').toBe(before);
  });
  it('applies the approval method BEFORE the offset: Intersect 90 of approved 120, then 20 late, pays 70', () => {
    const r = payable(input({ overtime: { autoMethod: 'intersect', offsetLateness: true }, method: 'intersect', workedIntervals: [{ from: 560, to: 1170 }],
      eligiblePlannedIntervals: [{ from: 1080, to: 1200 }], lateOffsetIntervals: late20 }));
    expect(r.selectionSteps.map(step => step.kind)).toEqual(['breaks', 'method', 'lateOffset']);
    expect(r.payableMinutes).toBe(70);
  });
  it('reports the remaining lateness only when Show Lateness Exception After Offset is on', () => {
    // 20 minutes late, 10 eligible: the offset absorbs 10 and 10 minutes of lateness remain.
    const short = { workedIntervals: [{ from: 560, to: 1090 }], eligibleActualIntervals: [{ from: 1080, to: 1090 }], lateOffsetIntervals: late20 };
    const shown = input({ overtime: { offsetLateness: true, showLatenessExceptionAfterOffset: true }, ...short });
    expect(attendancePolicyLatenessAfterOffset(shown.policy, payable(shown))).toEqual({ lateMinutes: 20, offsetMinutes: 10, remainingMinutes: 10 });
    const hidden = input({ overtime: { offsetLateness: true, showLatenessExceptionAfterOffset: false }, ...short });
    expect(attendancePolicyLatenessAfterOffset(hidden.policy, payable(hidden))).toBeNull();
    const absorbed = input({ overtime: { offsetLateness: true, showLatenessExceptionAfterOffset: true }, workedIntervals: [{ from: 560, to: 1140 }], eligibleActualIntervals: [{ from: 1080, to: 1140 }], lateOffsetIntervals: late20 });
    expect(attendancePolicyLatenessAfterOffset(absorbed.policy, payable(absorbed))?.remainingMinutes).toBe(0);
  });
});

describe('Overtime Rounding Method and Overtime Rounding to Minute — applied last', () => {
  it.each([
    [46, 15, 'up', 60], [46, 15, 'down', 45], [61, 30, 'up', 90], [61, 30, 'down', 60], [91, 45, 'up', 135], [91, 45, 'down', 90],
  ] as const)('%i actual minutes, %i-minute interval, round %s, pays %i', (actual, step, mode, expected) => {
    const r = payable(input({ overtime: { rounding: { mode, step } }, workedIntervals: [{ from: 540, to: 1080 + actual }], eligibleActualIntervals: [{ from: 1080, to: 1080 + actual }] }));
    expect(r.payableMinutes).toBe(expected);
  });
  it('rounds after the lateness offset, never the raw clocking duration: 61 − 20 = 41, rounded up to 45', () => {
    const r = payable(input({ overtime: { offsetLateness: true, rounding: { mode: 'up', step: 15 } }, workedIntervals: [{ from: 560, to: 1141 }],
      eligibleActualIntervals: [{ from: 1080, to: 1141 }], lateOffsetIntervals: [{ from: 540, to: 560 }] }));
    expect(r.payableMinutes).toBe(45);
    expect(r.classes[0].steps.at(-1)).toMatchObject({ kind: 'rounding', before: 41, after: 45 });
  });
});

describe('Split Overtime at Midnight — 10-Nov-2026 10:00 PM to 11-Nov-2026 2:00 AM', () => {
  const night = { workedIntervals: [{ from: 1320, to: 1560 }], eligibleActualIntervals: [{ from: 1320, to: 1560 }] };
  it('gives 10-Nov 2 hours and 11-Nov 2 hours of early overtime when enabled', () => {
    const r = payable(input({ overtime: { splitAtMidnight: true }, ...night }));
    expect(r.parts.map(part => ({ date: part.date, minutes: part.allocatedPayableMinutes }))).toEqual([
      { date: '2026-11-10', minutes: 120 }, { date: '2026-11-11', minutes: 120 }]);
    expect(r.payableMinutes).toBe(240);
  });
  it('keeps all 4 hours on 10-Nov when disabled', () => {
    const r = payable(input(night));
    expect(r.parts.map(part => ({ date: part.date, minutes: part.allocatedPayableMinutes }))).toEqual([{ date: '2026-11-10', minutes: 240 }]);
  });
});

describe('known-zero outcomes that must not hold Payroll', () => {
  const identity = { tenantId: '00000000-0000-4000-8000-0000000000aa', companyId, employmentId: '00000000-0000-4000-8000-0000000000bb',
    sourceId: '00000000-0000-4000-8000-0000000000cc', calculationId: '00000000-0000-4000-8000-0000000000dd', date: '2026-11-10' };
  const selected = (p: AttendanceGroupPolicy) => ({ id: '00000000-0000-4000-8000-0000000000ee', companyId, ruleId: '00000000-0000-4000-8000-0000000000ff',
    ordinal: 1, effectiveFrom: '2026-11-01', policy: p, activation: { epoch: 3, actorUserId: identity.employmentId, recordedAt: '2026-10-31T00:00:00.000Z', reason: 'fictional' } });
  it('Manual creates no payable attendance overtime, without needing clocks, a plan or a formula', () => {
    // 94b2edd0 — as the writer stores it (version 2) and as the calculation reads it: Manual needs no pattern.
    const manual = effectiveAttendanceGroupPolicy(scheduleOvertimeSettingPolicy(defaultScheduleOvertimeSetting('manual'), { previous: null, lateGraceMinutes: 5, earlyGraceMinutes: 0 }), 4320).policy;
    expect(manual.overtime).toMatchObject({ enabled: false, approval: 'manual' });
    const s = selected(manual);
    const contract = attendancePolicyFinancialDurationContract(identity, { source: { tenantId: identity.tenantId, employmentId: identity.employmentId,
      attendanceId: '00000000-0000-4000-8000-000000000011', date: identity.date }, policyDurationFormulaInput: { authority: 'durationSourceOnly', state: 'disabled', references: [] },
      attendanceGroupPolicy: s, policyExecutionContext: { state: 'policy', employmentId: identity.employmentId, date: identity.date, companyId, selected: s } as never } as never);
    expect(contract).toMatchObject({ state: 'none', reason: 'manualApproval', approvalStatus: 'notRequired', policyRevisionId: s.id });
    // A disabled policy yields zero through the duration owner too, even with clocked overtime.
    expect(payable(input({ policy: manual, approval: 'approved', method: 'actual' })).payableMinutes).toBe(0);
  });
  it('treats a day with no overtime request (or only rejected or cancelled ones) as an empty approved plan', () => {
    const p = policy({ autoMethod: 'intersect' }), s = selected(p);
    const context = { state: 'policy', employmentId: identity.employmentId, date: identity.date, companyId, selected: s } as never;
    const approvals = (requests: { status: string; cancelledAt: string | null; requestedMinutes: number | null }[]) =>
      ({ authority: 'sourceOnly', policyRevisionId: s.id, mode: 'auto', autoMethod: 'intersect', activation: { ...s.activation }, requests }) as never;
    expect(attendancePolicyPlanNotRequested(context, approvals([]), identity.tenantId)).toMatchObject({ state: 'known', intervals: [], references: [] });
    expect(attendancePolicyPlanNotRequested(context, approvals([{ status: 'rejected', cancelledAt: null, requestedMinutes: 60 },
      { status: 'approved', cancelledAt: '2026-11-09T00:00:00.000Z', requestedMinutes: 30 }, { status: 'approved', cancelledAt: null, requestedMinutes: null }]), identity.tenantId)).not.toBeNull();
    expect(attendancePolicyPlanNotRequested(context, approvals([{ status: 'pending', cancelledAt: null, requestedMinutes: 60 }]), identity.tenantId), 'a pending request waits').toBeNull();
    expect(attendancePolicyPlanNotRequested(context, approvals([{ status: 'approved', cancelledAt: null, requestedMinutes: 60 }]), identity.tenantId), 'an approved request needs its receipts').toBeNull();
    expect(payable(input({ overtime: { autoMethod: 'intersect' }, method: 'intersect', eligiblePlannedIntervals: [] })).payableMinutes).toBe(0);
  });
});

describe('Overtime Setting — every field saves and reopens exactly as saved', () => {
  const base = { previous: null, lateGraceMinutes: 7, earlyGraceMinutes: 3 };
  const cases: ScheduleOvertimeSetting[] = [];
  for (const approval of ['manual', 'auto'] as const) for (const autoMethod of ['intersect', 'actual', 'preApproved'] as const) for (const maximum of [null, 240] as const) {
    const setting = defaultScheduleOvertimeSetting(approval);
    cases.push({ ...setting, autoMethod, allowBackdatedWithoutClock: autoMethod === 'actual', days: { ...setting.days, rest: { minimumMinutes: maximum === null ? 0 : 30, maximumMinutes: maximum } } });
  }
  it.each(cases.map((setting, index) => ({ index, setting })))('round-trips case $index', ({ setting }) => {
    const stored = scheduleOvertimeSettingPolicy(setting, base);
    expect(stored.version).toBe(2);
    expect(stored.overtime.enabled).toBe(setting.approval === 'auto');
    expect(stored.clock).toMatchObject({ lateGraceMinutes: 7, earlyGraceMinutes: 3 });
    expect(scheduleOvertimeSettingFromPolicy(JSON.parse(JSON.stringify(stored)))).toEqual(setting);
  });
  it('94b2edd0 · stores no calculation rule and no pattern choice, whatever the company held before', () => {
    const previous = policy({ beforeShift: true, splitAtMidnight: true, offsetLateness: true, rounding: { mode: 'up', step: 45 } });
    previous.clock.lateGraceMinutes = 11; previous.overtime.days.rest.minimumMinutes = 30;
    const stored = scheduleOvertimeSettingPolicy(scheduleOvertimeSettingFromPolicy(previous), { previous, lateGraceMinutes: 0, earlyGraceMinutes: 0 });
    expect(stored.clock.lateGraceMinutes, 'clock settings carry forward').toBe(11);
    expect(stored.overtime.days.rest).toEqual({ minimumMinutes: 30, maximumMinutes: null });
    expect(Object.keys(stored.overtime).sort()).toEqual(['allowBackdatedWithoutClock', 'approval', 'autoMethod', 'days', 'enabled']);
  });
  it('94b2edd0 · shows the rules a company that is not switched over still holds, exactly as stored', () => {
    const p = policy({ beforeShift: true, afterShift: false, splitAtMidnight: true, offsetLateness: true, showLatenessExceptionAfterOffset: true, rounding: { mode: 'nearest', step: 10 } });
    expect(scheduleOvertimeOwnRules(p)).toEqual({ rules: { beforeShift: true, afterShift: false, splitAtMidnight: true, offsetLateness: true, showLatenessExceptionAfterOffset: true,
      rounding: { mode: 'nearest', step: 10 } }, patternVersionIds: Object.fromEntries(ATTENDANCE_POLICY_DAY_CLASSES.map(key => [key, pattern])) });
  });
});

describe('Overtime Setting form', () => {
  const form = (fields: Record<string, string>) => { const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.set(k, v); return fd; };
  const base = { otApproval: 'auto', otAutoMethod: 'intersect' };
  it('94b2edd0 · refuses a page opened before the change, or a crafted post, that still sends a moved field', () => {
    for (const [key, value] of [['otBeforeShift', 'on'], ['otAfterShift', 'on'], ['otSplitAtMidnight', 'on'], ['otOffsetLateness', 'on'], ['otShowLatenessException', 'on'], ['otRoundingMode', 'up'],
      ['otRoundingStep', '15'], ['otPattern_rest', pattern], ['otScope', 'all'], ['otCompanyIds', companyId], ['otEffectiveFrom', '2030-01-02']])
      expect(() => parseScheduleOvertimeSetting(form({ ...base, [key]: value })), key).toThrow('now set in Overtime Patterns');
    expect(parseScheduleOvertimeSetting(form(base))).toEqual({ ...defaultScheduleOvertimeSetting('auto'), autoMethod: 'intersect' });
  });
  it('94b2edd0 · reads the minimum and maximum minutes of each day type; blank is no limit', () => {
    const parsed = parseScheduleOvertimeSetting(form({ ...base, otMinimum_normal: '30', otMaximum_normal: '240', otMinimum_rest: '', otMaximum_publicHoliday: '4320', otAllowBackdated: 'on' }));
    expect(parsed.days).toMatchObject({ normal: { minimumMinutes: 30, maximumMinutes: 240 }, rest: { minimumMinutes: 0, maximumMinutes: null }, publicHoliday: { minimumMinutes: 0, maximumMinutes: 4320 } });
    expect(parsed.allowBackdatedWithoutClock).toBe(true);
    for (const value of ['-1', '1.5', '4321', 'abc', '1e2']) expect(() => parseScheduleOvertimeSetting(form({ ...base, otMaximum_off: value })), value).toThrow('whole minutes');
    expect(() => parseScheduleOvertimeSetting(form({ ...base, otMinimum_off: '60', otMaximum_off: '30' }))).toThrow('cannot be more than the maximum');
  });
  it('needs an approval method and a known Auto method', () => {
    expect(() => parseScheduleOvertimeSetting(form({}))).toThrow('Overtime Approval Method');
    expect(() => parseScheduleOvertimeSetting(form({ ...base, otAutoMethod: 'whichever' }))).toThrow('Auto Overtime Approval Method');
    expect(parseScheduleOvertimeSetting(form({ otApproval: 'manual' })).approval).toBe('manual');
  });
});

describe('Show Lateness Exception After Offset — the employee exception list', () => {
  it('adds the remaining lateness to the Late In exception only when the recorded marker carries it', async () => {
    const { classifyDay } = await import('../packs/attendance/exceptions');
    const row = { date: '2026-11-10', attendanceId: 'a', status: 'present', context: null, checkInAt: '2026-11-10T09:20:00+08:00', checkOutAt: '2026-11-10T18:10:00+08:00',
      dayType: 'workday' as const, workedMinutes: 530, scheduledMinutes: 540, lateMinutes: 20, earlyOutMinutes: 0, shiftStart: '09:00:00', shiftEnd: '18:00:00', isRosterRest: false };
    const plain = classifyDay(row);
    expect(plain).toMatchObject({ section: 'short', lateMinutes: 20, latenessAfterOffsetMinutes: null });
    const shown = classifyDay({ ...row, calcTrace: { overtimePattern: { status: 'recorded', latenessAfterOffset: { lateMinutes: 20, offsetMinutes: 10, remainingMinutes: 10 } } } });
    expect(shown, 'the original lateness stays; the remainder is added').toMatchObject({ section: 'short', lateMinutes: 20, latenessAfterOffsetMinutes: 10 });
    const refused = classifyDay({ ...row, calcTrace: { overtimePattern: { status: 'refused', latenessAfterOffset: { remainingMinutes: 10 } } } });
    expect(refused?.latenessAfterOffsetMinutes).toBeNull();
  });
});

describe('approved order on a split night: split, method, lateness offset on the shift date, rounding last per date', () => {
  // 09:00–18:00 shift; the employee arrives 20 minutes late, leaves 18:00, returns 22:00 and works to 02:00.
  const night = (splitAtMidnight: boolean, rounding: AttendanceGroupPolicy['overtime']['rounding']) => input({
    overtime: { splitAtMidnight, offsetLateness: true, rounding }, workedIntervals: [{ from: 560, to: 1080 }, { from: 1320, to: 1560 }],
    eligibleActualIntervals: [{ from: 1320, to: 1560 }], lateOffsetIntervals: [{ from: 540, to: 560 }] });
  const perDate = (r: ReturnType<typeof payable>) => r.parts.map(part => ({ date: part.date,
    minutes: part.allocatedPayableMinutes + (r.classes.find(row => row.calendarDate === part.date)?.unplacedPayableMinutes ?? 0) }));
  it('split ON, no rounding: the 20 late minutes come off the shift date only — 100 on 10-Nov, 120 on 11-Nov', () => {
    const r = payable(night(true, { mode: 'none', step: null }));
    expect(perDate(r)).toEqual([{ date: '2026-11-10', minutes: 100 }, { date: '2026-11-11', minutes: 120 }]);
    expect(r.payableMinutes).toBe(220);
  });
  it.each([['down', 15, 90, 120], ['up', 15, 105, 120], ['down', 30, 90, 120], ['up', 45, 135, 135], ['down', 45, 90, 90]] as const)(
    'split ON, round %s %i: each date rounds its own portion — 10-Nov %i, 11-Nov %i', (mode, step, shiftDate, nextDate) => {
      const r = payable(night(true, { mode, step }));
      expect(perDate(r)).toEqual([{ date: '2026-11-10', minutes: shiftDate }, { date: '2026-11-11', minutes: nextDate }]);
      expect(r.classes.map(row => row.calendarDate)).toEqual(['2026-11-10', '2026-11-11']);
    });
  it('split OFF: one date, 240 − 20 = 220, rounded once', () => {
    expect(perDate(payable(night(false, { mode: 'none', step: null })))).toEqual([{ date: '2026-11-10', minutes: 220 }]);
    expect(payable(night(false, { mode: 'down', step: 15 })).payableMinutes).toBe(210);
  });
  it('only when the shift-date portion is exhausted does remaining lateness reach the next date\'s early overtime', () => {
    // 150 minutes late against 120 shift-date minutes: 10-Nov 0, then 30 more off 11-Nov's 120 = 90.
    const r = payable(input({ overtime: { splitAtMidnight: true, offsetLateness: true }, workedIntervals: [{ from: 690, to: 1080 }, { from: 1320, to: 1560 }],
      eligibleActualIntervals: [{ from: 1320, to: 1560 }], lateOffsetIntervals: [{ from: 540, to: 690 }] }));
    // The shift date's portion is consumed entirely (no part remains for it); the rest comes off the next date.
    expect(r.parts.map(part => ({ date: part.date, minutes: part.allocatedPayableMinutes }))).toEqual([{ date: '2026-11-11', minutes: 90 }]);
    expect(r.lateOffsetMinutes).toBe(150);
  });
});

// ── 87bd9656 — None rounding, Overtime Backdate Control, and unchanged results for existing groups ─────────
describe('87bd9656 · Overtime Rounding Method None through the shared duration owner (the request table)', () => {
  it.each([
    [31, 'none', null, 31], [31, 'up', 15, 45], [31, 'down', 15, 30],
    [46, 'none', null, 46], [46, 'up', 15, 60], [46, 'down', 15, 45],
  ] as const)('%i actual eligible minutes, %s, interval %s, pays %i', (actual, mode, step, expected) => {
    const rounding = { mode, step } as AttendanceGroupPolicy['overtime']['rounding'];
    const r = payable(input({ overtime: { rounding }, workedIntervals: [{ from: 540, to: 1080 + actual }], eligibleActualIntervals: [{ from: 1080, to: 1080 + actual }] }));
    expect(r.payableMinutes).toBe(expected);
    if (mode === 'none') expect(r.classes.flatMap(row => row.steps).some(step => step.kind === 'rounding'), 'no rounding step under None').toBe(false);
  });
});

describe('87bd9656 · Overtime Setting save and reopen with the backdate control', () => {
  const base = { previous: null, lateGraceMinutes: 0, earlyGraceMinutes: 0 };
  it.each([1, 3, 365])('stores %i backdate days only when ticked, and reopens them exactly', days => {
    const setting: ScheduleOvertimeSetting = { ...defaultScheduleOvertimeSetting('manual'), backdateControl: true, backdateDays: days };
    const stored = scheduleOvertimeSettingPolicy(setting, base);
    expect(stored.overtime.backdateLimitDays).toBe(days);
    expect(scheduleOvertimeSettingFromPolicy(JSON.parse(JSON.stringify(stored)))).toEqual(setting);
  });
  it('writes no backdate key at all when the control is off, and never carries a previous limit forward', () => {
    const previous = policy({ backdateLimitDays: 7 });
    const stored = scheduleOvertimeSettingPolicy(defaultScheduleOvertimeSetting('auto'), { ...base, previous });
    expect(Object.hasOwn(stored.overtime, 'backdateLimitDays')).toBe(false);
    expect(JSON.stringify(stored)).not.toContain('backdateLimitDays');
    expect(scheduleOvertimeSettingFromPolicy(stored)).toMatchObject({ backdateControl: false, backdateDays: null });
  });
});

describe('87bd9656 · Overtime Setting form — Allow Backdate Application Within (Days)', () => {
  const form = (fields: Record<string, string>) => { const fd = new FormData(); for (const [k, v] of Object.entries(fields)) fd.set(k, v); return fd; };
  const manual = { otApproval: 'manual', otAutoMethod: 'actual' };
  it.each(['', ' ', '0', '1.5', '366', '-3', 'abc', '1e2'])('refuses %j days while the control is ticked', days => {
    expect(() => parseScheduleOvertimeSetting(form({ ...manual, otBackdateControl: 'on', otBackdateDays: days }))).toThrow('Allow Backdate Application Within (Days)');
  });
  it('accepts whole days from 1 to 365', () => {
    for (const days of [1, 3, 365]) expect(parseScheduleOvertimeSetting(form({ ...manual, otBackdateControl: 'on', otBackdateDays: String(days) })))
      .toMatchObject({ backdateControl: true, backdateDays: days });
  });
  it('drops a stale day count when the control is unticked', () => {
    expect(parseScheduleOvertimeSetting(form({ ...manual, otBackdateDays: '0' }))).toMatchObject({ backdateControl: false, backdateDays: null });
  });
});

describe('87bd9656 · existing groups keep exactly the same results', () => {
  it('a pre-existing Round Up / Round Down revision validates to identical bytes and pays identical minutes', () => {
    for (const rounding of [{ mode: 'up', step: 15 }, { mode: 'down', step: 30 }] as const) {
      // As the Overtime Setting writer stored it before 87bd9656 (canonical key order, no backdate key).
      const stored = validateAttendanceGroupPolicy(policy({ rounding: { ...rounding }, showLatenessExceptionAfterOffset: false }), 4320), bytes = JSON.stringify(stored);
      expect(JSON.stringify(validateAttendanceGroupPolicy(JSON.parse(bytes), 4320))).toBe(bytes);
      // 94b2edd0 — such a revision is read as saved and never rewritten by this section.
      expect(scheduleOvertimeSettingFromPolicy(JSON.parse(bytes))).toMatchObject({ approval: 'auto', backdateControl: false, backdateDays: null });
      expect(scheduleOvertimeOwnRules(JSON.parse(bytes)).rules.rounding).toEqual(rounding);
      const r = payable(input({ policy: JSON.parse(bytes), workedIntervals: [{ from: 540, to: 1126 }], eligibleActualIntervals: [{ from: 1080, to: 1126 }] }));
      expect(r.payableMinutes).toBe(rounding.mode === 'up' ? 60 : 30);
    }
  });
  it('a legacy group (no dated policy) keeps its band rounding untouched', () => {
    const rule = { applyToEarlyOt: false, otRows: [{ fromMinutes: 0, toMinutes: 0, roundingMode: 'down', roundToMinutes: 15 }] } as never;
    expect([applyOtRuleRows(31, 0, rule), applyOtRuleRows(46, 0, rule), applyOtRuleRows(46, 0, null)]).toEqual([30, 45, 46]);
  });
});
