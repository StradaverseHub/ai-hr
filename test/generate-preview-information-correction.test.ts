/**
 * Generate Entitlement preview — an employee with an information-only correction dated after 1 January.
 *
 * Staging (build ANRNGEbqmTZyEBxy-VNK3): the default selection (every employee, by criteria) made the preview throw
 * the engine's review refusal, recorded as an unexpected server error, and steps ② and ③ only said "We could not
 * work out who this covers". The engine's guard is right to refuse an employee whose earlier leave HR has not reviewed;
 * the PREVIEW must instead name them, leave them out, and preview everybody else. Since fed8129b the RUN does the same.
 *
 * Proved here, against a real database:
 *   · the preview no longer throws; the corrected employee is 'not_included' with reason
 *     'information_correction_review', and the others preview exactly as they do without the correction;
 *   · a correction of a field leave does not read (Direct Superior) still leaves them in;
 *   · when every selected employee needs review the engine is never asked (an empty list means EVERYONE to it);
 *   · the real run leaves them out as the preview said, and gives everybody else theirs; the engine asked for them by itself
 *     still refuses with the same sentence and writes nothing (fed8129b);
 *   · the guard and the preview's reader answer from the one predicate.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { hireEmployee } from '../core/org';
import { previewLeaveGeneration, runLeaveGeneration } from '../core/leave-generation';
import {
  INFORMATION_LEAVE_REVIEW_MESSAGE,
  LeaveInformationCorrectionReviewError,
  assertInformationLeavePeriodTx,
  informationLeaveReviewEmploymentIdsTx,
  openLeaveYear,
} from '../core/leave';
import { withTenant } from '../db/client';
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

const hire = async (name: string) => {
  const { employmentId } = await hireEmployee(adminCtx(b), {
    person: { fullName: name, primaryEmail: `ic_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2020-01-01',
  });
  return employmentId;
};

/** The event an information-only correction writes (core/movement.ts), dated after 1 January of the year. */
const correct = async (employmentId: string, payload: Record<string, unknown>) => {
  await owner.client`insert into domain_event(tenant_id,aggregate_type,aggregate_id,event_type,actor_type,subject_employment_id,payload)
    values(${b.tenantId}::uuid,'employment',${employmentId}::uuid,'employment.information.corrected','system',${employmentId}::uuid,${JSON.stringify(payload)}::jsonb)`;
};

const ledgerRows = async () => {
  const [{ n }] = await owner.client`select count(*)::int as n from leave_ledger where tenant_id=${b.tenantId}::uuid`;
  return n as number;
};

const request = { year: YEAR, leaveTypeIds: [] as string[], targetMode: 'criteria' as const, criteria: {}, employmentIds: [] as string[] };

describe('Generate Entitlement preview with an information-only correction', () => {
  it('names the corrected employee as needing review and previews everyone else', async () => {
    await seedEntitlement(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, annualDays: 12, validFrom: '2020-01-01' });
    const alice = await hire('Alice Clean');
    const bob = await hire('Bob Corrected');
    const carol = await hire('Carol Clean');

    const before = await previewLeaveGeneration(adminCtx(b), request);
    await correct(bob, { effectiveOn: `${YEAR}-06-01` });
    const before2 = await ledgerRows();

    const res = await previewLeaveGeneration(adminCtx(b), request);
    expect(await ledgerRows()).toBe(before2); // a preview writes nothing

    const byId = new Map(res.employees.map((e) => [e.employmentId, e]));
    expect(byId.get(bob)).toMatchObject({
      name: 'Bob Corrected',
      status: 'not_included',
      days: 0,
      notIncluded: { reason: 'information_correction_review' },
    });
    // Everyone else previews as they did before the correction.
    for (const id of [alice, carol]) {
      expect(byId.get(id)?.status).toBe(before.employees.find((e) => e.employmentId === id)?.status);
      expect(byId.get(id)?.status).toBe('granted');
      expect(byId.get(id)?.days).toBe(12);
    }
    expect(res.lines.some((l) => l.employmentId === bob)).toBe(false);
    expect(res.employeesSelected).toBe(before.employeesSelected);
    expect(res.employeesReached).toBe(before.employeesReached - 1);
    expect(res.employeesNotIncluded).toBe(before.employeesNotIncluded + 1);
    expect(res.employees.length).toBe(res.employeesPassed + res.employeesFailed + res.employeesNotIncluded);
  }, 120_000);

  it('keeps an employee whose correction changed only a field leave does not read', async () => {
    await seedEntitlement(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, annualDays: 12, validFrom: '2020-01-01' });
    const dan = await hire('Dan Superior');
    await correct(dan, { effectiveOn: `${YEAR}-06-01`, fields: ['directSuperior'] });
    const res = await previewLeaveGeneration(adminCtx(b), request);
    expect(res.employees.find((e) => e.employmentId === dan)?.status).toBe('granted');
  }, 120_000);

  it('never hands the engine an empty list when every selected employee needs review', async () => {
    await seedEntitlement(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, annualDays: 12, validFrom: '2020-01-01' });
    const only = await hire('Erin Only');
    const others = await hire('Frank Other');
    await correct(only, { effectiveOn: `${YEAR}-03-01` });
    const res = await previewLeaveGeneration(adminCtx(b), { ...request, targetMode: 'individual', employmentIds: [only] });
    expect(res.employeesReached).toBe(0);
    expect(res.lines).toEqual([]);
    expect(res.lines.some((l) => l.employmentId === others)).toBe(false);
    expect(res.employees).toEqual([
      expect.objectContaining({ employmentId: only, status: 'not_included', notIncluded: expect.objectContaining({ reason: 'information_correction_review' }) }),
    ]);
  }, 120_000);

  it('the real run leaves out the same employee and gives everybody else theirs; the engine still refuses them', async () => {
    await seedEntitlement(adminCtx(b), { leaveTypeId: b.annualLeaveTypeId, annualDays: 12, validFrom: '2020-01-01' });
    const gina = await hire('Gina Clean');
    const hank = await hire('Hank Corrected');
    await correct(hank, { effectiveOn: `${YEAR}-06-01` });
    const before = await ledgerRows();
    for (const employmentIds of [[hank], [gina, hank]]) {
      const asked = openLeaveYear(adminCtx(b), { year: YEAR, employmentIds });
      await expect(asked).rejects.toBeInstanceOf(LeaveInformationCorrectionReviewError);
      await expect(asked).rejects.toThrow(INFORMATION_LEAVE_REVIEW_MESSAGE);
    }
    expect(await ledgerRows()).toBe(before);
    const preview = await previewLeaveGeneration(adminCtx(b), request);
    const run = await runLeaveGeneration(adminCtx(b), request);
    expect(run.people).toEqual({ total: 2, ready: 1, granted: 0, notEligible: 0, needsReview: 1 });
    expect(run.people).toEqual(preview.people);
    const given = await owner.client`select employment_id, days::float8 as days from leave_ledger where tenant_id = ${b.tenantId}::uuid and entry_type = 'accrual'`;
    expect([...given]).toEqual([{ employment_id: gina, days: 12 }]);
  }, 120_000);

  it('the guard and the reader agree, from one predicate', async () => {
    const ivy = await hire('Ivy Corrected');
    const jay = await hire('Jay Clean');
    await correct(ivy, { effectiveOn: `${YEAR}-02-01` });
    await withTenant(adminCtx(b), async (tx) => {
      expect(await informationLeaveReviewEmploymentIdsTx(tx, `${YEAR}-01-01`, [ivy, jay])).toEqual([ivy]);
      expect(await informationLeaveReviewEmploymentIdsTx(tx, `${YEAR}-01-01`, [jay])).toEqual([]);
      expect(await informationLeaveReviewEmploymentIdsTx(tx, `${YEAR}-01-01`, [])).toEqual([]);
      // A correction dated on or before the processing date does not protect it.
      expect(await informationLeaveReviewEmploymentIdsTx(tx, `${YEAR}-02-01`, [ivy])).toEqual([]);
      await expect(assertInformationLeavePeriodTx(tx, `${YEAR}-01-01`, { employmentIds: [ivy] })).rejects.toBeInstanceOf(LeaveInformationCorrectionReviewError);
      await expect(assertInformationLeavePeriodTx(tx, `${YEAR}-01-01`, { employmentIds: [jay] })).resolves.toBeUndefined();
    });
  }, 120_000);
});
