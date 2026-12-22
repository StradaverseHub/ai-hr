/**
 * Board 29246f3d stage 2 — Replacement Credit "Expiry Date Basis" against a real database (migration 10310).
 *
 * Owner decisions, 21 December 2026:
 *  - D2: a credit whose expiry, counted from the company's basis, falls before its approval day is REFUSED (no HR
 *    override on the approval paths); nothing is written, so the day's overtime stays payable. An employee request
 *    covering several dates is refused as a whole, naming the expired dates.
 *  - D3: every company starts on Approval Date (column default, no backfill); credits already held never move.
 *
 * Dates are injected (approval instants, request "today"), and every expected date is written out by hand.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { seedAttendanceSubmissionBase } from './helpers/attendance-submission-fixture';
import { closeAll, entitledCtx, latestEventPayload, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { recordWorkedHours } from './helpers/replacement-credit-claims';
import type { SessionContext } from '../db/client';
import { hireEmployee } from '../core/org';
import { setCompensation } from '../core/comp';
import { setRestDay } from '../core/roster';
import { checkIn, checkOut, requestAttendanceCorrection, decideAttendanceCorrection } from '../core/attendance';
import {
  accrueToil,
  listToilPolicies,
  previewLeaveCredit,
  setToilPolicy,
  ToilCreditExpiredOnApprovalError,
  ToilSweepForbiddenError,
  type ToilPolicyInput,
} from '../core/toil';
import { decideReplacementLeaveRequest, listReplacementLeaveRequests, submitReplacementLeaveRequest } from '../core/replacement-request';

let b: Base;
let ctx: SessionContext;

const REST_DAY = '2026-07-04'; // a Saturday, made a rostered rest day below
const APPROVED_ON = new Date('2026-07-06T02:00:00.000Z'); // 10:00 in Kuala Lumpur on Monday 6 July
const uniqEmail = () => `teb_${Math.random().toString(36).slice(2)}@t.local`;

const policy = (companyId: string, over: Partial<ToilPolicyInput> = {}): ToilPolicyInput => ({
  companyId,
  enabled: true,
  accrualBasis: 'hours_worked',
  expiryDays: 90,
  onExpiry: 'convert_to_pay',
  allowFirstScheduleEligible: false,
  autoAccrueOnApproval: false,
  carryForwardAtYearEnd: false,
  employeeRequestEnabled: true,
  ...over,
});

/** Above the First Schedule ceiling, so the statutory floor never gets in the way of the expiry rule. */
async function hire() {
  const e = await hireEmployee(ctx, {
    person: { fullName: 'Expiry Basis Worker', primaryEmail: uniqEmail() },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });
  await setCompensation(ctx, { employmentId: e.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  return e.employmentId;
}

/** Work a rostered rest day with 480 minutes of overtime. */
async function workRestDay(employmentId: string, date = REST_DAY) {
  await setRestDay(ctx, { employmentId, shiftDate: date });
  await checkIn(ctx, { employmentId, date, time: '08:00:00' });
  await checkOut(ctx, { employmentId, date, time: '17:00:00' });
}

const accrualsFor = (employmentId: string) =>
  owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, employmentId));
const storedPolicy = async (companyId: string) =>
  (await owner.db.select().from(schema.toilPolicy).where(eq(schema.toilPolicy.companyId, companyId)))[0];

beforeAll(async () => {
  await migrateTestDb();
});
afterAll(async () => {
  await closeAll();
});
beforeEach(async () => {
  await resetDb();
  b = await seedAttendanceSubmissionBase();
  await setModule(b.tenantId, 'toil', 'active');
  ctx = await entitledCtx(b);
});

describe('the setting (migration 10310)', () => {
  it('a policy saved without a basis is on Approval Date, the column default (D3)', async () => {
    await setToilPolicy(ctx, policy(b.companyId));
    expect((await storedPolicy(b.companyId)).expiryBasis).toBe('approval_date');
    const [view] = await listToilPolicies(ctx, [b.companyId]);
    expect(view.expiryBasis).toBe('approval_date');
  });

  it('a company with no policy row reads Approval Date too', async () => {
    const [view] = await listToilPolicies(ctx, [b.companyId]);
    expect(view.isDefault).toBe(true);
    expect(view.expiryBasis).toBe('approval_date');
  });

  it('a save round-trips the basis, and a later save that omits it keeps it', async () => {
    await setToilPolicy(ctx, policy(b.companyId, { expiryBasis: 'worked_date' }));
    expect((await listToilPolicies(ctx, [b.companyId]))[0].expiryBasis).toBe('worked_date');
    await setToilPolicy(ctx, policy(b.companyId, { expiryDays: 60 })); // no expiryBasis
    const row = await storedPolicy(b.companyId);
    expect(row.expiryBasis).toBe('worked_date');
    expect(row.expiryDays).toBe(60);
    await setToilPolicy(ctx, policy(b.companyId, { expiryBasis: 'applied_date' }));
    expect((await storedPolicy(b.companyId)).expiryBasis).toBe('applied_date');
  });

  it('the policy change is audited with the basis', async () => {
    await setToilPolicy(ctx, policy(b.companyId, { expiryBasis: 'applied_date' }));
    const [ev] = await owner.db
      .select({ payload: schema.domainEvent.payload })
      .from(schema.domainEvent)
      .where(eq(schema.domainEvent.eventType, 'toil-policy.updated'));
    expect((ev.payload as Record<string, unknown>).expiryBasis).toBe('applied_date');
  });

  it('refuses a basis that is not one of the three choices', async () => {
    await expect(
      setToilPolicy(ctx, policy(b.companyId, { expiryBasis: 'payroll_date' as never })),
    ).rejects.toThrow('Choose an expiry date basis: Approval Date, Overtime Date or Submitted Date.');
  });

  it('a non-admin is refused and nothing is written', async () => {
    const employeeCtx = await entitledCtx(b, ['employee']);
    await expect(setToilPolicy(employeeCtx, policy(b.companyId, { expiryBasis: 'worked_date' }))).rejects.toBeInstanceOf(
      ToilSweepForbiddenError,
    );
    expect(await storedPolicy(b.companyId)).toBeUndefined();
  });

  it('one company\'s basis does not reach another company or another tenant', async () => {
    const [coB] = await owner.db
      .insert(schema.company)
      .values({ tenantId: b.tenantId, legalName: 'Fictional Second Sdn Bhd' })
      .returning({ id: schema.company.id });
    await setToilPolicy(ctx, policy(b.companyId, { expiryBasis: 'worked_date' }));
    await setToilPolicy(ctx, policy(coB.id));
    expect((await storedPolicy(b.companyId)).expiryBasis).toBe('worked_date');
    expect((await storedPolicy(coB.id)).expiryBasis).toBe('approval_date');

    // A second tenant with its own basis: this tenant's admin neither sees nor moves it.
    const other = await seedBase();
    await setModule(other.tenantId, 'toil', 'active');
    const otherCtx = await entitledCtx(other);
    await setToilPolicy(otherCtx, policy(other.companyId, { expiryBasis: 'applied_date' }));
    const seenFromHere = await listToilPolicies(ctx, [other.companyId]);
    expect(seenFromHere.every((v) => v.isDefault === true && v.expiryBasis === 'approval_date')).toBe(true);
    await setToilPolicy(ctx, policy(b.companyId, { expiryBasis: 'approval_date' }));
    expect((await storedPolicy(other.companyId)).expiryBasis).toBe('applied_date');
  });
});

describe('granting on each basis (roster election)', () => {
  it('Approval Date reproduces today\'s expiry exactly, and the audit names the basis and anchor', async () => {
    const employmentId = await hire();
    await setToilPolicy(ctx, policy(b.companyId)); // no basis: the default
    await workRestDay(employmentId);
    const r = await accrueToil(ctx, { employmentId, workedDate: REST_DAY, approvedOn: APPROVED_ON });
    // The pre-29246f3d answer (test/replacement-leave-controls.test.ts): approval 2026-07-06 + 90 days.
    expect(r.expiresOn).toBe('2026-10-04');
    const [acc] = await accrualsFor(employmentId);
    expect(acc.expiresOn).toBe('2026-10-04');
    const payload = await latestEventPayload(b.tenantId, acc.id, 'toil.accrued');
    expect(payload?.expiryBasis).toBe('approval_date');
    expect(payload?.expiryAnchorOn).toBe('2026-07-06');
    expect(payload?.expiresOn).toBe('2026-10-04');
  });

  it('Overtime Date counts from the day worked', async () => {
    const employmentId = await hire();
    await setToilPolicy(ctx, policy(b.companyId, { expiryBasis: 'worked_date' }));
    await workRestDay(employmentId);
    const r = await accrueToil(ctx, { employmentId, workedDate: REST_DAY, approvedOn: APPROVED_ON });
    expect(r.expiresOn).toBe('2026-10-02'); // 2026-07-04 + 90
    const [acc] = await accrualsFor(employmentId);
    expect((await latestEventPayload(b.tenantId, acc.id, 'toil.accrued'))?.expiryAnchorOn).toBe('2026-07-04');
  });

  it('Applied Date on the roster path, where nobody applied, is the day worked', async () => {
    const employmentId = await hire();
    await setToilPolicy(ctx, policy(b.companyId, { expiryBasis: 'applied_date', expiryUnit: 'months', expiryMonths: 1 }));
    await workRestDay(employmentId);
    const r = await accrueToil(ctx, { employmentId, workedDate: REST_DAY, approvedOn: APPROVED_ON });
    expect(r.expiresOn).toBe('2026-08-04'); // 2026-07-04 + 1 calendar month
    const [acc] = await accrualsFor(employmentId);
    expect(acc.requestedOn).toBe(REST_DAY);
    const payload = await latestEventPayload(b.tenantId, acc.id, 'toil.accrued');
    expect(payload?.expiryBasis).toBe('applied_date');
    expect(payload?.expiryAnchorOn).toBe(REST_DAY);
  });

  it('switching the basis moves no credit already held', async () => {
    const employmentId = await hire();
    await setToilPolicy(ctx, policy(b.companyId));
    await workRestDay(employmentId);
    await accrueToil(ctx, { employmentId, workedDate: REST_DAY, approvedOn: APPROVED_ON });
    await setToilPolicy(ctx, policy(b.companyId, { expiryBasis: 'worked_date', expiryDays: 1 }));
    const [acc] = await accrualsFor(employmentId);
    expect(acc.expiresOn).toBe('2026-10-04');
  });

  it('the Add form pre-fill equals the expiry a grant on that day saves', async () => {
    const employmentId = await hire();
    await setToilPolicy(ctx, policy(b.companyId, { expiryBasis: 'applied_date', expiryDays: 30 }));
    await workRestDay(employmentId);
    const preview = await previewLeaveCredit(ctx, { employmentId, workedDate: REST_DAY, approvedOn: APPROVED_ON });
    expect(preview.defaultExpiresOn).toBe('2026-08-03'); // HR grant: Applied Date = the day worked, + 30
    const r = await accrueToil(ctx, { employmentId, workedDate: REST_DAY, approvedOn: APPROVED_ON });
    expect(r.expiresOn).toBe(preview.defaultExpiresOn);
  });
});

describe('a credit already expired on its approval day is refused (D2)', () => {
  it('roster election: refused with the sentence, nothing written', async () => {
    const employmentId = await hire();
    await setToilPolicy(ctx, policy(b.companyId, { expiryBasis: 'worked_date', expiryDays: 1 }));
    await workRestDay(employmentId);
    const err = await accrueToil(ctx, { employmentId, workedDate: REST_DAY, approvedOn: APPROVED_ON }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToilCreditExpiredOnApprovalError);
    expect((err as Error).message).toBe(
      "Under this company's rule this credit expired on 05-Jul. Reject it, or HR can add it by hand from Add Replacement Credit.",
    );
    expect(await accrualsFor(employmentId)).toHaveLength(0);
  });

  it('an expiry ON the approval day is still granted (it is not before it)', async () => {
    const employmentId = await hire();
    await setToilPolicy(ctx, policy(b.companyId, { expiryBasis: 'worked_date', expiryDays: 2 }));
    await workRestDay(employmentId);
    const r = await accrueToil(ctx, { employmentId, workedDate: REST_DAY, approvedOn: APPROVED_ON });
    expect(r.expiresOn).toBe('2026-07-06');
  });

  it('auto approval: the attendance approval still goes through, no credit is minted, so the overtime stays payable', async () => {
    const employmentId = await hire();
    await setToilPolicy(ctx, policy(b.companyId, { expiryBasis: 'worked_date', expiryDays: 1, autoAccrueOnApproval: true }));
    await setRestDay(ctx, { employmentId, shiftDate: REST_DAY });
    const cor = await requestAttendanceCorrection(ctx, { employmentId, date: REST_DAY, checkIn: '08:00:00', checkOut: '17:00:00', reason: 'Correction' });
    await expect(
      decideAttendanceCorrection(ctx, { expectedStageIndex: 0, correctionId: cor.correctionId, decision: 'approved' }),
    ).resolves.toMatchObject({ status: 'approved' });
    // No credit means nothing suppresses the day's overtime pay (EXCLUDE_TOIL_BANKED_DAYS reads toil_accrual).
    expect(await accrualsFor(employmentId)).toHaveLength(0);

    // Control: the same approval under Approval Date mints the credit, so the refusal above is the expiry rule.
    const control = await hire();
    await setToilPolicy(ctx, policy(b.companyId, { expiryBasis: 'approval_date', expiryDays: 1, autoAccrueOnApproval: true }));
    await setRestDay(ctx, { employmentId: control, shiftDate: REST_DAY });
    const cor2 = await requestAttendanceCorrection(ctx, { employmentId: control, date: REST_DAY, checkIn: '08:00:00', checkOut: '17:00:00', reason: 'Correction' });
    await decideAttendanceCorrection(ctx, { expectedStageIndex: 0, correctionId: cor2.correctionId, decision: 'approved' });
    expect(await accrualsFor(control)).toHaveLength(1);
  });

  it('employee request over several dates: refused as a whole, naming the expired dates; nothing granted, still pending', async () => {
    const employmentId = await hire();
    // Overtime Date + 18 days: 04-Jul expires 22-Jul (before the 25-Jul decision), 11-Jul expires 29-Jul.
    await setToilPolicy(ctx, policy(b.companyId, { expiryBasis: 'worked_date', expiryDays: 18 }));
    await recordWorkedHours(ctx, employmentId, [{ workedDate: '2026-07-04' }, { workedDate: '2026-07-11' }]);
    const { requestId } = await submitReplacementLeaveRequest(ctx, {
      employmentId,
      unit: 'day',
      lines: [
        { workedDate: '2026-07-04', days: 1 },
        { workedDate: '2026-07-11', days: 1 },
      ],
      today: '2026-07-20',
    });
    const err = await decideReplacementLeaveRequest(ctx, {
      requestId,
      decision: 'approved',
      decidedAt: new Date('2026-07-25T03:00:00.000Z'),
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToilCreditExpiredOnApprovalError);
    expect((err as Error).message).toBe(
      "Under this company's rule the credit for 04-Jul (expired on 22-Jul) has already expired, so nothing in this request is granted. Reject it, or HR can add it by hand from Add Replacement Credit.",
    );
    expect(await accrualsFor(employmentId)).toHaveLength(0); // 11-Jul was not granted either
    const [req] = await listReplacementLeaveRequests(ctx, employmentId);
    expect(req.status).toBe('pending');
    // The request can still be rejected.
    await expect(decideReplacementLeaveRequest(ctx, { requestId, decision: 'rejected' })).resolves.toMatchObject({ status: 'rejected' });
  });

  it('employee request on Applied Date counts from the submission day', async () => {
    const employmentId = await hire();
    await setToilPolicy(ctx, policy(b.companyId, { expiryBasis: 'applied_date', expiryDays: 90 }));
    await recordWorkedHours(ctx, employmentId, [{ workedDate: '2026-07-04' }]);
    const { requestId } = await submitReplacementLeaveRequest(ctx, {
      employmentId,
      unit: 'day',
      lines: [{ workedDate: '2026-07-04', days: 1 }],
      today: '2026-07-20',
    });
    const res = await decideReplacementLeaveRequest(ctx, { requestId, decision: 'approved', decidedAt: new Date('2026-07-25T03:00:00.000Z') });
    expect(res.expiresOn).toBe('2026-10-18'); // 2026-07-20 + 90
  });
});
