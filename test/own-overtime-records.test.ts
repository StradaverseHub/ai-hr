/**
 * d1ac7134 (Part 1) — Self Overtime > Overtime Records: the `ownOvertimeRecords` read.
 *
 * What it pins, with real authorised fixtures (no mocks):
 *  A · A legacy day with overtime and no application reads "Counted automatically" (never Pending Submission Request),
 *      shows the stored clocked and payable minutes, and offers no Apply. A day with no recorded overtime is no row.
 *  B · Plan first: an approved future plan reads "Planned, not worked yet", type "Planned in advance", payable not final.
 *  C · Apply after working: a past-date application reads "Applied after working"; once approved, the payable figure is
 *      the same `attendance.ot_minutes` payroll reads for that day.
 *  D · Duplicate guards: Apply appears only after a rejection or withdrawal, never beside a pending or approved one,
 *      and Withdraw follows cancelPlannedOvertime's rule.
 *  E · Counts and paging in SQL: 1,000 days read with the same statement count as 3 days; keyset pages do not overlap.
 *  G · Backdate limit: a rejected date older than the Schedule Group's limit offers "Too late to apply", not Apply.
 *  F · Own employment only (two employees): another person's employment is refused, RLS hides their rows.
 */
import {afterAll, beforeAll, beforeEach, describe, expect, it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {and, eq, sql} from 'drizzle-orm';
import * as s from '../db/schema';
import {adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, setModule, type Base} from './harness';
import {seedAttendanceSubmissionBase} from './helpers/attendance-submission-fixture';
import {observeStatements} from './helpers/statement-observer';
import {resolveEntitlementsTx} from '../core/entitlements';
import {hireEmployee} from '../core/org';
import {cancelPlannedOvertime, decideAttendanceCorrection, requestAttendanceCorrection} from '../core/attendance';
import {ensureStandardRule, ownOvertimeRecords, saveScheduleGroupOvertimeSetting, scheduleGroupOvertimeSetting} from '../packs/attendance/service';
import {assignDefaultShift, createShift} from '../core/roster';
import {defaultScheduleOvertimeSetting} from '../lib/schedule-overtime-setting';
import {todayInKualaLumpur} from '../lib/hr-date';
import type {SessionContext} from '../db/client';

let b: Base;
const today = () => todayInKualaLumpur();
const shift = (days: number) => new Date(Date.parse(`${today()}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const page = {limit: 25, last: false, exactCount: false, size: 25 as const};

async function hire(name: string) {
  const e = await hireEmployee(adminCtx(b), {
    person: {fullName: name, primaryEmail: `ownot_${randomUUID()}@t.local`},
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2020-01-01',
  });
  const userId = await createAppUser(b.tenantId, e.personId, 'employee');
  const entitlements = await owner.db.transaction((tx) => resolveEntitlementsTx(tx, b.tenantId));
  const ctx = {tenantId: b.tenantId, userId, personId: e.personId, roles: ['employee'], entitlements} as SessionContext;
  return {employmentId: e.employmentId, ctx};
}
const day = (employmentId: string, date: string, otMinutes: number, rawMinutes = otMinutes) =>
  owner.db.insert(s.attendance).values({tenantId: b.tenantId, employmentId, attendanceDate: date, checkInAt: '09:00:00', checkOutAt: '20:30:00',
    workedMinutes: 600, otMinutes, calcTrace: {v: 1, overtime: {rawMinutes}} as never});
const file = (ctx: SessionContext, employmentId: string, date: string, minutes = 120) =>
  requestAttendanceCorrection(ctx, {employmentId, date, requestedOtMinutes: minutes, reason: `Overtime ${date}`,
    plannedStartTime: '18:00', plannedEndTime: '20:00', otReasonCategory: 'project_deadline'});
const read = (ctx: SessionContext, employmentId: string, extra: Partial<Parameters<typeof ownOvertimeRecords>[2]> = {}) =>
  ownOvertimeRecords(ctx, employmentId, {page, ...extra});

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => { await resetDb(); b = await seedAttendanceSubmissionBase(); });

describe('A · counted automatically', () => {
  it('a legacy day with overtime and no application is counted, with stored clocked and payable minutes and no Apply', async () => {
    const me = await hire('Counted Worker');
    await day(me.employmentId, shift(-5), 90, 95);
    await day(me.employmentId, shift(-4), 0, 0); // worked, no overtime: not a record
    const r = await read(me.ctx, me.employmentId);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({date: shift(-5), status: 'counted', type: 'notApplied', clockIn: '09:00', clockOut: '20:30',
      clockedMinutes: 95, payableMinutes: 90, payableFinal: true, apply: null, application: null});
    expect(r.counts).toMatchObject({counted: 1, pending: 0, planned: 0, approved: 0, rejected: 0, withdrawn: 0});
    expect(JSON.stringify(r.rows)).not.toMatch(/amount|salary|MinorUnits/i);
  });
});

describe('B · plan first', () => {
  it('an approved future plan reads Planned, not worked yet; payable is not final and Withdraw is offered', async () => {
    const me = await hire('Planner');
    const {correctionId} = await file(me.ctx, me.employmentId, shift(10));
    let r = await read(me.ctx, me.employmentId);
    expect(r.rows[0]).toMatchObject({status: 'pending', type: 'inAdvance', payableFinal: false, clockIn: null,
      application: {id: correctionId, status: 'pending', plannedStart: '18:00', plannedEnd: '20:00', requestedMinutes: 120, canWithdraw: true}});
    await decideAttendanceCorrection(adminCtx(b), {expectedStageIndex: 0, correctionId, decision: 'approved'});
    r = await read(me.ctx, me.employmentId);
    expect(r.rows[0]).toMatchObject({status: 'planned', type: 'inAdvance', payableFinal: false, apply: null,
      application: {status: 'approved', canWithdraw: true, countedOn: null}});
    expect(r.counts.planned).toBe(1);
  });
});

describe('C · apply after working', () => {
  it('a past-date application reads Applied after working, and the approved payable is what payroll reads', async () => {
    const me = await hire('After Worker');
    const date = shift(-3);
    await day(me.employmentId, date, 150, 150);
    const {correctionId} = await file(me.ctx, me.employmentId, date, 120);
    let r = await read(me.ctx, me.employmentId);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({date, status: 'pending', type: 'afterWork', payableFinal: false, clockedMinutes: 150});
    await decideAttendanceCorrection(adminCtx(b), {expectedStageIndex: 0, correctionId, decision: 'approved'});
    r = await read(me.ctx, me.employmentId);
    const [stored] = await owner.db.select({ot: s.attendance.otMinutes}).from(s.attendance)
      .where(and(eq(s.attendance.employmentId, me.employmentId), eq(s.attendance.attendanceDate, date)));
    expect(r.rows[0]).toMatchObject({status: 'approved', type: 'afterWork', payableFinal: true, apply: null});
    expect(r.rows[0].payableMinutes).toBe(stored.ot);
    expect(r.rows[0].application?.canWithdraw).toBe(false);
  });
});

describe('D · duplicate guards and Withdraw', () => {
  it('Apply appears only after a rejection or a withdrawal; the date shows its most live application', async () => {
    const me = await hire('Guarded Worker');
    const rejected = await file(me.ctx, me.employmentId, shift(-2));
    await decideAttendanceCorrection(adminCtx(b), {expectedStageIndex: 0, correctionId: rejected.correctionId, decision: 'rejected', rejectReason: 'Not needed'});
    const withdrawn = await file(me.ctx, me.employmentId, shift(12));
    await cancelPlannedOvertime(me.ctx, {correctionId: withdrawn.correctionId});
    let r = await read(me.ctx, me.employmentId);
    const byDate = new Map(r.rows.map((x) => [x.date, x]));
    expect(byDate.get(shift(-2))).toMatchObject({status: 'rejected', apply: 'available', application: {rejectReason: 'Not needed', canWithdraw: false}});
    expect(byDate.get(shift(12))).toMatchObject({status: 'withdrawn', apply: 'available', application: {canWithdraw: false}});
    // A new application on the rejected date becomes the row; the rejected one stays counted on the date.
    await file(me.ctx, me.employmentId, shift(-2));
    r = await read(me.ctx, me.employmentId);
    expect(r.rows.find((x) => x.date === shift(-2))).toMatchObject({status: 'pending', apply: null, application: {count: 2, canWithdraw: true}});
    expect(r.counts).toMatchObject({pending: 1, withdrawn: 1, rejected: 0});
  });

  it('filters by status in SQL, with the chip counts unchanged by the filter', async () => {
    const me = await hire('Filter Worker');
    await day(me.employmentId, shift(-6), 60);
    await day(me.employmentId, shift(-7), 60);
    await file(me.ctx, me.employmentId, shift(9));
    const counted = await read(me.ctx, me.employmentId, {status: 'counted'});
    expect(counted.rows.map((x) => x.status)).toEqual(['counted', 'counted']);
    expect(counted.total).toEqual({count: 2, capped: false});
    expect(counted.counts).toMatchObject({counted: 2, pending: 1});
  });
});

describe('E · counts and paging in SQL', () => {
  it('1,000 days cost the same statements as 3, keyset pages are ordered and never overlap', async () => {
    const small = await hire('Small Worker'), big = await hire('Big Worker');
    for (let i = 1; i <= 3; i++) await day(small.employmentId, shift(-i), 30);
    await owner.db.insert(s.attendance).values(Array.from({length: 1000}, (_, i) => ({tenantId: b.tenantId, employmentId: big.employmentId,
      attendanceDate: shift(-1 - i), checkInAt: '09:00:00', checkOutAt: '19:00:00', otMinutes: 30})));
    const few = await observeStatements(() => read(small.ctx, small.employmentId));
    const many = await observeStatements(() => read(big.ctx, big.employmentId));
    expect(many.statements.length).toBe(few.statements.length);
    expect(many.statements.length).toBeLessThanOrEqual(12);
    expect(many.result.counts.counted).toBe(1000);
    expect(many.result.total).toEqual({count: 1000, capped: false});
    const first = many.result.rows;
    expect(first).toHaveLength(25);
    expect(first.map((x) => x.date)).toEqual([...first.map((x) => x.date)].sort().reverse());
    const second = await read(big.ctx, big.employmentId, {page: {...page, after: first.at(-1)!.id}});
    expect(second.rows).toHaveLength(25);
    expect(second.rows[0].date < first.at(-1)!.date).toBe(true);
    expect(second.hasPrev).toBe(true);
    const back = await read(big.ctx, big.employmentId, {page: {...page, before: second.rows[0].id}});
    expect(back.rows.map((x) => x.id)).toEqual(first.map((x) => x.id));
    const asc = await read(big.ctx, big.employmentId, {dir: 'asc'});
    expect(asc.rows[0].date).toBe(shift(-1000));
  });
});

describe('F · own employment only', () => {
  it("refuses another person's employment, and never returns their rows", async () => {
    const a = await hire('Worker A'), other = await hire('Worker B');
    await day(a.employmentId, shift(-2), 45);
    await expect(read(other.ctx, a.employmentId)).rejects.toThrow(/own employment/);
    expect((await read(other.ctx, other.employmentId)).rows).toHaveLength(0);
    expect((await read(a.ctx, a.employmentId)).rows).toHaveLength(1);
    // An administrator (no person of their own on this employment) gets the same refusal: this is a self-service read.
    await expect(read(adminCtx(b), a.employmentId)).rejects.toThrow(/own employment/);
  });
});

describe('G · backdate limit', () => {
  it('a rejected date past the limit in force reads Too late to apply; one within it still offers Apply', async () => {
    await setModule(b.tenantId, 'attendance', 'active');
    const admin = adminCtx(b);
    const ruleId = (await ensureStandardRule(admin)).id;
    const me = await hire('Backdate Worker');
    const shiftDef = await createShift(admin, {code: 'OR_' + randomUUID().slice(0, 6), name: 'Fictional 09:00-18:00', startTime: '09:00', endTime: '18:00',
      breakMinutes: 0, weeklyPattern: [1, 2, 3, 4, 5, 6, 7], ruleId});
    await assignDefaultShift(admin, {employmentId: me.employmentId, shiftId: shiftDef.id});
    // Both applications are filed and rejected before any limit exists.
    for (const date of [shift(-6), shift(-2)]) {
      const {correctionId} = await file(me.ctx, me.employmentId, date);
      await decideAttendanceCorrection(admin, {expectedStageIndex: 0, correctionId, decision: 'rejected', rejectReason: 'Fictional'});
    }
    let r = await read(me.ctx, me.employmentId);
    expect(r.rows.map((x) => x.apply)).toEqual(['available', 'available']);
    // A limit of 3 days, saved through the genuine writer, then its start declared-restored to 10 days ago
    // (the same fixture restoration as test/overtime-backdate-control-87bd9656.test.ts).
    const view = await scheduleGroupOvertimeSetting(admin, {ruleId});
    const saved = await saveScheduleGroupOvertimeSetting(admin, {ruleId, scope: {kind: 'companies', companyIds: [b.companyId]}, effectiveFrom: shift(1),
      setting: {...defaultScheduleOvertimeSetting(null), approval: 'manual', backdateControl: true, backdateDays: 3}, expectedToken: view.token,
      reason: 'Fictional overtime records backdate fixture'});
    const revisionId = saved.revisions[0].id;
    await owner.db.transaction(async (tx) => {
      await tx.execute(sql`ALTER TABLE attendance_group_policy_revision DISABLE TRIGGER attendance_group_policy_revision_guard`);
      const updated = await tx.update(s.attendanceGroupPolicyRevision).set({effectiveFrom: shift(-10)})
        .where(eq(s.attendanceGroupPolicyRevision.id, revisionId)).returning();
      expect(updated).toHaveLength(1);
      await tx.execute(sql`ALTER TABLE attendance_group_policy_revision ENABLE TRIGGER attendance_group_policy_revision_guard`);
    });
    r = await read(me.ctx, me.employmentId);
    const byDate = new Map(r.rows.map((x) => [x.date, x]));
    expect(byDate.get(shift(-6))).toMatchObject({status: 'rejected', apply: 'tooLate'});
    expect(byDate.get(shift(-2))).toMatchObject({status: 'rejected', apply: 'available'});
  });
});
