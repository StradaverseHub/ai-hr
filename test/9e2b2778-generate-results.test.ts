/**
 * 9e2b2778 (revision 2) — GENERATE ENTITLEMENT, RESULTS BY EMPLOYEE, against a real database.
 *
 * What the owner-approved plan asks this to prove:
 *   · Step ③: Selected = Passed + Not granted + Not included, and each employee who is not granted or not
 *     included shows the right reason — read off the generation service's own decision, not a UI rule.
 *   · An employee passing on one type and not eligible on another counts ONCE, as Passed, with the other
 *     type's reason under them.
 *   · Preview and the committed run still write the same things as before: the run items keep the engine's
 *     outcome verbatim (no display detail is stored) and the CSV keeps its columns.
 *   · "View results" on a past run reads only that run's not-granted employees, is tenant-isolated, and a
 *     malformed or foreign id reads as not found.
 *
 * Year 2025 throughout: a past year, so the selection's late edge is 31 December and nothing depends on
 * the day the suite runs.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import * as schema from '../db/schema';
import { hireEmployee } from '../core/org';
import {
  leaveGenerationRunCsv,
  leaveGenerationRunResults,
  previewLeaveGeneration,
  runLeaveGeneration,
  type LeaveGenerationResult,
} from '../core/leave-generation';
import { generationLineVerdict } from '../lib/leave-generation-results';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, seedEntitlement, type Base } from './harness';

let b: Base;

beforeAll(async () => {
  await migrateTestDb();
});
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
});
afterAll(closeAll);

const YEAR = 2025;

const hire = async (name: string, hiredOn = '2020-01-01', base: Base = b) => {
  const { employmentId } = await hireEmployee(adminCtx(base), {
    person: { fullName: name, primaryEmail: `r2_${randomUUID().slice(0, 8)}@t.local` },
    companyId: base.companyId,
    departmentId: base.deptA,
    employmentType: 'full_time',
    hiredOn,
  });
  return employmentId;
};

const addType = async (code: string, name: string, eligibility?: unknown) => {
  const [t] = await owner.db
    .insert(schema.leaveType)
    .values({
      tenantId: b.tenantId,
      code,
      name,
      paid: true,
      allowNegativeBalance: true,
      ...(eligibility ? { eligibility: eligibility as never } : {}),
    })
    .returning({ id: schema.leaveType.id });
  return t.id;
};

const policyFor = (leaveTypeId: string, annualDays: number) =>
  seedEntitlement(adminCtx(b), { leaveTypeId, annualDays, validFrom: '2020-01-01' });

/** Annual Leave 12 days; Study configured at 0 days (no band); Maternity for women only (blank gender ⇒ excluded). */
async function seedTypes() {
  await policyFor(b.annualLeaveTypeId, 12);
  const study = await addType('STUDY', 'Study Leave');
  await policyFor(study, 0);
  const maternity = await addType('MATX', 'Maternity Leave', { gender: ['female'] });
  await policyFor(maternity, 60);
  return { study, maternity };
}

const tilesAddUp = (r: LeaveGenerationResult) => {
  expect(r.employees.length).toBe(r.employeesPassed + r.employeesFailed + r.employeesNotIncluded);
  expect(r.employees.filter((e) => e.status === 'granted' || e.status === 'already_granted')).toHaveLength(r.employeesPassed);
  expect(r.employees.filter((e) => e.status === 'not_granted')).toHaveLength(r.employeesFailed);
  expect(r.employees.filter((e) => e.status === 'not_included')).toHaveLength(r.employeesNotIncluded);
};

describe('9e2b2778 r2 · step ③ results by employee, from the service', () => {
  it('passes once with the other types explained; reasons come from the engine lines', async () => {
    const { study, maternity } = await seedTypes();
    const mei = await hire('Mei Ling');

    const res = await previewLeaveGeneration(adminCtx(b), {
      year: YEAR,
      leaveTypeIds: [b.annualLeaveTypeId, study, maternity],
      targetMode: 'criteria',
      criteria: {},
    });
    tilesAddUp(res);
    expect(res.employees.map((e) => [e.employmentId, e.name, e.status, e.days, e.notIncluded])).toEqual([
      [mei, 'Mei Ling', 'granted', 12, null],
    ]);
    // The display detail rides the line; the outcome is the engine's unchanged value.
    const studyLine = res.lines.find((l) => l.leaveTypeId === study)!;
    expect(studyLine.outcome).toBe('no_entitlement');
    expect(studyLine.noEntitlementDetail).toBe('no_band');
    expect(res.lines.find((l) => l.leaveTypeId === maternity)!.outcome).toBe('not_eligible');

    // 470dbc9d — UPDATED ON PURPOSE: the row of the preview step went with the step, and the engine says which part of the table gave
    // nothing: this one has a row for her, of 0 days. Her status and the three verdicts are what they were.
    expect(res.employees[0].person).toBe('ready');
    expect(Object.fromEntries(res.lines.map((l) => [l.leaveTypeName, generationLineVerdict(l)]))).toEqual({ 'Annual Leave': 'added', 'Study Leave': 'no_band', 'Maternity Leave': 'not_eligible' });
    expect(studyLine.noEntitlementReason).toMatchObject({ kind: 'zero_days', on: '2025-01-01', years: 5 });
  });

  it('an employee granted nothing is Not granted, with a reason for every type', async () => {
    const { study, maternity } = await seedTypes();
    const farah = await hire('Farah');

    const res = await previewLeaveGeneration(adminCtx(b), {
      year: YEAR,
      leaveTypeIds: [study, maternity],
      targetMode: 'individual',
      employmentIds: [farah],
    });
    tilesAddUp(res);
    expect(res.employeesFailed).toBe(1);
    expect(res.employees.map((e) => [e.employmentId, e.status])).toEqual([[farah, 'not_granted']]);
    expect(res.lines.map(generationLineVerdict).sort()).toEqual(['no_band', 'not_eligible']);
  });

  it('PICKED employees the year leaves out are Not included, with the selection’s own reason', async () => {
    await seedTypes();
    const stays = await hire('In The Year');
    const joinsLater = await hire('Joins In 2026', '2026-03-01');
    const leftEarlier = await hire('Left In 2024', '2020-01-01');
    await owner.db.update(schema.employment).set({ terminatedOn: '2024-06-30' }).where(eq(schema.employment.id, leftEarlier));

    const res = await previewLeaveGeneration(adminCtx(b), {
      year: YEAR,
      leaveTypeIds: [b.annualLeaveTypeId],
      targetMode: 'individual',
      employmentIds: [stays, joinsLater, leftEarlier],
    });
    tilesAddUp(res);
    // The stored/engine figures are what they always were: two people never reach the selection at all.
    expect(res.employeesSelected).toBe(1);
    expect(res.employeesNotIncluded).toBe(2);
    expect(res.employees.map((e) => [e.employmentId, e.status, e.notIncluded?.reason ?? null])).toEqual([
      [stays, 'granted', null],
      [joinsLater, 'not_included', 'joined_after_year'],
      [leftEarlier, 'not_included', 'left_before_year'],
    ]);
    expect(res.employees.find((e) => e.employmentId === leftEarlier)!.notIncluded!.terminatedOn).toBe('2024-06-30');
  });

  it('everyone picked out of the year: no engine call, and every one of them still named', async () => {
    await seedTypes();
    const joinsLater = await hire('Joins In 2026', '2026-03-01');
    const res = await previewLeaveGeneration(adminCtx(b), {
      year: YEAR,
      targetMode: 'individual',
      employmentIds: [joinsLater],
    });
    tilesAddUp(res);
    expect(res.employeesReached).toBe(0);
    expect(res.employees.map((e) => [e.employmentId, e.notIncluded?.reason])).toEqual([[joinsLater, 'joined_after_year']]);
  });

  it('a selection whose leave types this sweep never grants is Not included: no leave type', async () => {
    const unconfigured = await addType('NOCFG', 'Unconfigured Leave');
    const a = await hire('Aina');
    const res = await previewLeaveGeneration(adminCtx(b), {
      year: YEAR,
      leaveTypeIds: [unconfigured],
      targetMode: 'criteria',
      criteria: {},
    });
    tilesAddUp(res);
    expect(res.employeesSelected).toBe(1);
    expect(res.employeesReached).toBe(0);
    expect(res.employees.map((e) => [e.employmentId, e.status, e.notIncluded?.reason])).toEqual([[a, 'not_included', 'no_leave_type']]);
  });
});

describe('9e2b2778 r2 · the committed run writes what it always wrote', () => {
  it('run items keep the engine outcome verbatim and the CSV keeps its columns; the run equals the preview', async () => {
    const { study, maternity } = await seedTypes();
    await hire('Mei Ling');
    await hire('Daniel Tan');
    const req = { year: YEAR, leaveTypeIds: [b.annualLeaveTypeId, study, maternity], targetMode: 'criteria' as const, criteria: {} };

    const preview = await previewLeaveGeneration(adminCtx(b), req);
    const run = await runLeaveGeneration(adminCtx(b), req);
    expect(run.employees).toEqual(preview.employees);
    expect(run.employeesNotIncluded).toBe(preview.employeesNotIncluded);

    const items = await owner.db
      .select({
        employmentId: schema.leaveGenerationRunItem.employmentId,
        leaveTypeId: schema.leaveGenerationRunItem.leaveTypeId,
        outcome: schema.leaveGenerationRunItem.outcome,
        days: schema.leaveGenerationRunItem.days,
      })
      .from(schema.leaveGenerationRunItem)
      .where(eq(schema.leaveGenerationRunItem.runId, run.runId!));
    const key = (x: { employmentId: string; leaveTypeId: string; outcome: string; days: number | string }) =>
      `${x.employmentId}|${x.leaveTypeId}|${x.outcome}|${Number(x.days)}`;
    expect(items.map(key).sort()).toEqual(preview.lines.map(key).sort());
    expect(items.filter((i) => i.leaveTypeId === study).map((i) => i.outcome)).toEqual(['no_entitlement', 'no_entitlement']);

    const csv = await leaveGenerationRunCsv(adminCtx(b), { runId: run.runId! });
    const [header, ...body] = csv.content.trim().split('\n');
    expect(header).toBe(
      ['Employee', 'Employment ID', 'Leave Type', 'Outcome', 'Days Granted', 'Carried Forward', 'Forfeited', 'Below Statutory Floor',
        // 790f6fbc: new columns, at the end.
        'Earning Method', 'Generated Until', 'Earned Days Added',
        // a90db304: why a line failed, and the run the line belongs to, at the end again.
        'Failure Reason', 'Execution Type', 'Execution Date and Time', 'Leave Year', 'Month', 'Employee Group', 'Status', 'Employees Processed',
        'Successful', 'Not Granted', 'Failed', 'Not Included', 'Records Granted', 'Forfeits',
        // fed8129b: the employee's status and why, and the counts by status, at the end once more.
        'Employee Status', 'Reason', 'Employees Selected', 'New Entitlement', 'Already Granted', 'Not Eligible', 'Needs Review',
        // 470dbc9d: the employee's result and the counts by result, at the end again.
        'Employee Result', 'Given Now', 'Already There', 'Not Applicable']
        .map((h) => `"${h}"`)
        .join(','),
    );
    expect(body).toHaveLength(items.length);
    expect(csv.content).not.toContain('no_band');
  });
});

describe('9e2b2778 r2 · View results on a past run', () => {
  it('lists only that run’s not-granted employees, with their logged outcomes, and counts not included', async () => {
    const { study, maternity } = await seedTypes();
    const mei = await hire('Mei Ling');
    const farah = await hire('Farah');

    // Run 1: Annual for Mei only; Study + Maternity for Farah only.
    const one = await runLeaveGeneration(adminCtx(b), {
      year: YEAR,
      leaveTypeIds: [study, maternity],
      targetMode: 'individual',
      employmentIds: [farah],
    });
    const two = await runLeaveGeneration(adminCtx(b), {
      year: YEAR,
      leaveTypeIds: [b.annualLeaveTypeId, study],
      targetMode: 'individual',
      employmentIds: [mei],
    });

    const r1 = await leaveGenerationRunResults(adminCtx(b), { runId: one.runId! });
    expect(r1).not.toBeNull();
    expect(r1!.employees.map((e) => [e.employmentId, e.lines.map((l) => [l.leaveTypeName, l.outcome])])).toEqual([
      [farah, [['Maternity Leave', 'not_eligible'], ['Study Leave', 'no_entitlement']]],
    ]);
    // 470dbc9d revision 2 — UPDATED ON PURPOSE: HR chose Study Leave, which has no entitlement table, and that is something HR can
    // correct, so Farah counts as Failed and no longer as Not granted. She is listed with the same outcomes as before.
    expect([r1!.employeesSelected, r1!.employeesPassed, r1!.employeesFailed, r1!.employeesErrored, r1!.employeesNotIncluded]).toEqual([1, 0, 0, 1, 0]);
    // r299's server flag is decided only for earned_method lines; these are not, so it is false on each.
    expect(r1!.employees.flatMap((e) => e.lines.map((l) => l.earnedMethodNotAnnualLeave))).toEqual([false, false]);

    // Run 2: Mei passed (Annual granted), so she is not listed even though Study was not granted.
    const r2 = await leaveGenerationRunResults(adminCtx(b), { runId: two.runId! });
    expect(r2!.employees).toEqual([]);
  });

  it('is tenant-isolated: another tenant’s administrator cannot read the run; a malformed id is not found', async () => {
    const { study } = await seedTypes();
    const farah = await hire('Farah');
    const run = await runLeaveGeneration(adminCtx(b), { year: YEAR, leaveTypeIds: [study], targetMode: 'individual', employmentIds: [farah] });

    const other = await seedBase();
    expect(await leaveGenerationRunResults(adminCtx(other), { runId: run.runId! })).toBeNull();
    expect(await leaveGenerationRunResults(adminCtx(b), { runId: 'not-a-run' })).toBeNull();
    expect(await leaveGenerationRunResults(adminCtx(b), { runId: randomUUID() })).toBeNull();
    // …and the owning tenant still reads it.
    expect((await leaveGenerationRunResults(adminCtx(b), { runId: run.runId! }))!.employees).toHaveLength(1);
  });
});
