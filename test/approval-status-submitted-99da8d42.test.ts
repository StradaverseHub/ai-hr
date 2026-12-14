/**
 * Board 99da8d42 — Approval Status reads an employee's own requests by SUBMITTED date, latest submitted first.
 *
 * The submitted day is the Malaysian calendar day of `created_at` (the rule HR's Application History uses), both
 * bounds inclusive; the status buttons count over the same dates in one grouped query; the default order and the
 * mobile keyset are unchanged; and another employee's requests never appear. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { myAttendanceCorrectionCounts, myAttendanceCorrections, myAttendanceCorrectionsPage } from '../core/attendance';
import { parseSubmittedWindow, submittedWindowRead } from '../app/attendance/request-status/rows';
import { adminCtx, closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;
let subject: { personId: string; employmentId: string };
let other: { personId: string; employmentId: string };
let subjectCtx: SessionContext;
let otherCtx: SessionContext;

const hire = (name: string) =>
  hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `as99_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });
const sessionFor = async (who: { personId: string }): Promise<SessionContext> => {
  const userId = await createAppUser(b.tenantId, who.personId, 'employee');
  return { tenantId: b.tenantId, userId, personId: who.personId, roles: ['employee'], grants: [{ role: 'employee', companyId: b.companyId }], entitlements: harnessSnapshot(b.tenantId) };
};
/** One request: the day it is about, the instant it was submitted (UTC), and its status. */
const file = async (employmentId: string, attendanceDate: string, createdAt: string, status: 'pending' | 'approved' | 'rejected' | 'cancelled' = 'approved') => {
  const [row] = await owner.db.insert(schema.attendanceCorrection).values({
    tenantId: b.tenantId, employmentId, attendanceDate, proposedCheckIn: '09:00', proposedCheckOut: '18:00',
    reason: `Fictional ${attendanceDate}`, status, createdAt: new Date(createdAt),
  }).returning({ id: schema.attendanceCorrection.id });
  return row.id;
};
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
const read = (from: string | null, to: string | null, extra: { status?: 'pending' | 'approved' | 'rejected' | 'cancelled' } = {}) =>
  myAttendanceCorrections(subjectCtx, subject.employmentId, { ...extra, ...submittedWindowRead(parseSubmittedWindow(from, to)), limit: 501 });

let r1: string, r2: string, r3: string, r4: string;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  subject = await hire('Fictional Applicant');
  other = await hire('Fictional Colleague');
  subjectCtx = await sessionFor(subject);
  otherCtx = await sessionFor(other);
  // Attendance dates run the OTHER way from submission, so the two orders differ visibly.
  r1 = await file(subject.employmentId, '2026-11-28', '2026-11-02T02:00:00Z', 'approved'); // submitted 2 Nov 10:00 KL
  r2 = await file(subject.employmentId, '2026-11-20', '2026-11-09T23:30:00Z', 'pending'); //  submitted 10 Nov 07:30 KL
  r3 = await file(subject.employmentId, '2026-11-05', '2026-11-15T04:00:00Z', 'rejected'); // submitted 15 Nov 12:00 KL
  r4 = await file(subject.employmentId, '2026-10-30', '2026-11-15T04:00:00Z', 'pending'); //  same instant as r3: tie on id
  await file(other.employmentId, '2026-11-12', '2026-11-12T03:00:00Z', 'pending');
});

describe('99da8d42 — latest submitted first, with or without dates', () => {
  it('orders by submission, newest first, ties broken by id; the default order is unchanged', async () => {
    const tied = [r3, r4].sort().reverse();
    expect(ids(await read(null, null))).toEqual([...tied, r2, r1]);
    expect(ids(await myAttendanceCorrections(subjectCtx, subject.employmentId, { limit: 501 })), 'other callers keep attendance-date order')
      .toEqual([r1, r2, r3, r4]);
  });

  it('From only, To only and both bounds are inclusive Malaysian days', async () => {
    expect(ids(await read('2026-11-10', null))).toEqual([...[r3, r4].sort().reverse(), r2]);
    expect(ids(await read(null, '2026-11-10'))).toEqual([r2, r1]);
    expect(ids(await read('2026-11-02', '2026-11-02'))).toEqual([r1]);
    expect(ids(await read('2026-11-16', null))).toEqual([]);
  });

  it('a request submitted at 07:30 in Kuala Lumpur belongs to that day, not the UTC day before', async () => {
    expect(ids(await read('2026-11-10', '2026-11-10'))).toEqual([r2]);
    expect(ids(await read('2026-11-09', '2026-11-09'))).toEqual([]);
  });

  it('status and dates combine', async () => {
    expect(ids(await read('2026-11-10', null, { status: 'pending' }))).toEqual([r4, r2]);
  });
});

describe('99da8d42 — the status buttons count over the same dates', () => {
  it('counts per status for the window, and every request without one (mobile unchanged)', async () => {
    expect(await myAttendanceCorrectionCounts(subjectCtx, subject.employmentId, { submittedFrom: '2026-11-10' }))
      .toEqual({ pending: 2, approved: 0, rejected: 1, cancelled: 0 });
    expect(await myAttendanceCorrectionCounts(subjectCtx, subject.employmentId, { submittedTo: '2026-11-09' }))
      .toEqual({ pending: 0, approved: 1, rejected: 0, cancelled: 0 });
    expect(await myAttendanceCorrectionCounts(subjectCtx, subject.employmentId))
      .toEqual({ pending: 2, approved: 1, rejected: 1, cancelled: 0 });
  });
});

describe('99da8d42 — own requests only, and the mobile keyset untouched', () => {
  it('another employee asking for these requests reads nothing and counts nothing', async () => {
    expect(await myAttendanceCorrections(otherCtx, subject.employmentId, { ...submittedWindowRead(parseSubmittedWindow(null, null)), limit: 501 })).toEqual([]);
    expect(await myAttendanceCorrectionCounts(otherCtx, subject.employmentId, { submittedFrom: '2026-11-01' }))
      .toEqual({ pending: 0, approved: 0, rejected: 0, cancelled: 0 });
  });

  it('the mobile page keeps attendance-date order and its cursor', async () => {
    const first = await myAttendanceCorrectionsPage(subjectCtx, subject.employmentId, { limit: 2 });
    expect(ids(first)).toEqual([r1, r2]);
    const last = first[first.length - 1];
    const next = await myAttendanceCorrectionsPage(subjectCtx, subject.employmentId, { limit: 2, before: { date: last.attendanceDate, at: last.cursorAt, id: last.id } });
    expect(ids(next)).toEqual([r3, r4]);
  });
});
