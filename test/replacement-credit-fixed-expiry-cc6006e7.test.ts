/**
 * Board cc6006e7 (stage 3), plan point 10: a credit that expires on a fixed calendar date, against a real database.
 *
 *  - ONE ANSWER ON EVERY PATH. The roster, HR's Add (both services), an employee's request, an approved attendance change,
 *    the form's pre-fill, the form's warning and the details panel give the same date for the same input, on each Expiry
 *    Date Basis; days and months give what they gave before.
 *  - THE DATE IS FROZEN. Changing the rule moves no credit already held, and the expiry and year-end runs read the date on
 *    the credit.
 *  - A credit already expired on its approval day is still refused, and one that expires that day is still given.
 *  - ONLY A REAL DAY AND MONTH is saved, by the service and by the table.
 *  - THE EARLIER WEB VERSION (which reads a unit it does not know as days) can neither save such a company's settings nor
 *    give it a credit. A company on days or months notices nothing.
 *
 * Every expected date is written out by hand. The phone's approval is in test/mobile-v2-approvals.test.ts, the date
 * arithmetic alone in test/toil-expiry-basis-anchor.test.ts.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { checkIn, checkOut, decideAttendanceCorrection, requestAttendanceCorrection } from '../core/attendance';
import { setCompensation } from '../core/comp';
import { hireEmployee } from '../core/org';
import { replacementCreditDetails } from '../core/replacement-credit-details';
import { decideReplacementLeaveRequest, submitReplacementLeaveRequest } from '../core/replacement-request';
import { setRestDay } from '../core/roster';
import {
  ToilCreditExpiredOnApprovalError,
  accrueToil,
  closeReplacementLeaveYear,
  grantLeaveCredit,
  grantLeaveCreditRows,
  leaveCreditGrantContext,
  listToilPolicies,
  previewLeaveCredit,
  runToilExpiry,
  setToilPolicy,
  type ToilPolicyInput,
} from '../core/toil';
import { hrGrantExpiry } from '../lib/replacement-credit-expiry';
import { seedAttendanceSubmissionBase } from './helpers/attendance-submission-fixture';
import { closeAll, entitledCtx, latestEventPayload, migrateTestDb, owner, resetDb, setModule, type Base } from './harness';

const WORKED = '2026-07-04'; // a Saturday, made a rest day below
const SUBMITTED = '2026-07-20';
const APPROVED = '2026-07-25';
const APPROVED_ON = new Date('2026-07-25T03:00:00.000Z');

let b: Base;
let ctx: SessionContext;

const policy = (over: Partial<ToilPolicyInput> = {}): ToilPolicyInput => ({
  companyId: b.companyId, enabled: true, accrualBasis: 'hours_worked', expiryDays: 90, expiryMonths: 3, onExpiry: 'convert_to_pay', allowFirstScheduleEligible: false,
  autoAccrueOnApproval: true, carryForwardAtYearEnd: false, employeeRequestEnabled: true, ...over,
});
const fixed = (expiryFixedMonth: number, expiryFixedDay: number) => ({ expiryUnit: 'fixed_date' as const, expiryFixedMonth, expiryFixedDay });

async function hire() {
  const e = await hireEmployee(ctx, {
    person: { fullName: 'Fictional Worker', primaryEmail: `${randomUUID()}@example.test` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01', grantLeaveTypes: [],
  });
  await setCompensation(ctx, { employmentId: e.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  return e.employmentId;
}
/** Somebody who worked a rest day from 08:00 to 17:00. */
async function worker(date = WORKED) {
  const employmentId = await hire();
  await setRestDay(ctx, { employmentId, shiftDate: date });
  await checkIn(ctx, { employmentId, date, time: '08:00:00' });
  await checkOut(ctx, { employmentId, date, time: '17:00:00' });
  return employmentId;
}
const creditsOf = (employmentId: string) => owner.db.select().from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, employmentId));
const policyRow = async () => (await owner.db.select().from(schema.toilPolicy).where(eq(schema.toilPolicy.companyId, b.companyId)))[0];
/** Everything a held credit is: its row, the ledger behind the balance, and its events. */
const held = async () => ({
  credits: await owner.db.select().from(schema.toilAccrual).orderBy(schema.toilAccrual.id),
  ledger: await owner.db.select().from(schema.leaveLedger).orderBy(schema.leaveLedger.id),
  events: await owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.aggregateType, 'toil-accrual')).orderBy(schema.domainEvent.id),
});

const rows = [{ workedDate: WORKED, dayType: 'rest_day' as const, claimStart: '08:00', claimEnd: '17:00' }];
/** Each path that gives a credit: worked on 4 July, submitted (where somebody submits) on 20 July, approved on 25 July. */
const GRANTS: Record<string, (employmentId: string) => Promise<unknown>> = {
  roster: (employmentId) => accrueToil(ctx, { employmentId, workedDate: WORKED, approvedOn: APPROVED_ON }),
  'HR adds rows': (employmentId) => grantLeaveCreditRows(ctx, { employmentId, rows, reason: 'Stock take', today: APPROVED, approvedOn: APPROVED_ON }),
  'HR adds days': (employmentId) => grantLeaveCredit(ctx, { employmentId, workedDate: WORKED, days: 1, reason: 'Stock take', today: APPROVED, approvedOn: APPROVED_ON }),
  request: async (employmentId) => {
    const { requestId } = await submitReplacementLeaveRequest(ctx, { employmentId, unit: 'day', lines: [{ workedDate: WORKED, days: 1 }], today: SUBMITTED });
    return decideReplacementLeaveRequest(ctx, { requestId, decision: 'approved', decidedAt: APPROVED_ON });
  },
  automatic: async (employmentId) => {
    const { correctionId } = await requestAttendanceCorrection(ctx, { employmentId, date: WORKED, checkIn: '08:00:00', checkOut: '17:30:00', reason: 'Stayed for the stock take' });
    await owner.db.update(schema.attendanceCorrection).set({ createdAt: new Date('2026-07-20T03:00:00.000Z') }).where(eq(schema.attendanceCorrection.id, correctionId));
    // This path takes the approval day from the clock.
    vi.useFakeTimers({ toFake: ['Date'], now: APPROVED_ON });
    try {
      return await decideAttendanceCorrection(ctx, { expectedStageIndex: 0, correctionId, decision: 'approved' });
    } finally {
      vi.useRealTimers();
    }
  },
};
const PATHS = Object.keys(GRANTS);

beforeAll(migrateTestDb);
afterAll(closeAll);
afterEach(() => { vi.useRealTimers(); });
beforeEach(async () => {
  await resetDb();
  b = await seedAttendanceSubmissionBase();
  await setModule(b.tenantId, 'toil', 'active');
  ctx = await entitledCtx(b);
});

describe('every path gives the same expiry date', () => {
  const RULES: [string, Partial<ToilPolicyInput>, string][] = [
    ['31 December, Approval Date', { ...fixed(12, 31), expiryBasis: 'approval_date' }, '2026-12-31'],
    ['31 December, Overtime Date', { ...fixed(12, 31), expiryBasis: 'worked_date' }, '2026-12-31'],
    ['31 December, Submitted Date', { ...fixed(12, 31), expiryBasis: 'applied_date' }, '2026-12-31'],
    ['the approval day itself, Approval Date', { ...fixed(7, 25), expiryBasis: 'approval_date' }, '2026-07-25'],
    ['the day before the approval, Approval Date', { ...fixed(7, 24), expiryBasis: 'approval_date' }, '2027-07-24'],
    ['the day before the overtime, Overtime Date', { ...fixed(7, 3), expiryBasis: 'worked_date' }, '2027-07-03'],
    ['29 February, next year has none', { ...fixed(2, 29), expiryBasis: 'approval_date' }, '2027-02-28'],
    ['90 days, as before', { expiryUnit: 'days', expiryBasis: 'approval_date' }, '2026-10-23'],
    ['3 months, as before', { expiryUnit: 'months', expiryBasis: 'worked_date' }, '2026-10-04'],
  ];
  it.each(RULES)('%s', async (_label, rule, expected) => {
    await setToilPolicy(ctx, policy(rule));
    const out: Record<string, unknown> = {};
    for (const path of PATHS) {
      const employmentId = await worker();
      if (path === 'HR adds rows') {
        // What the form shows before the save.
        out['the pre-filled date'] = (await previewLeaveCredit(ctx, { employmentId, workedDate: WORKED, approvedOn: APPROVED_ON })).defaultExpiresOn;
        const shown = (await leaveCreditGrantContext(ctx, { employmentId, today: APPROVED })).expiry!;
        out['the warning'] = hrGrantExpiry({ expiryBasis: shown.basis, expiryUnit: shown.unit, expiryDays: shown.days, expiryMonths: shown.months, expiryFixedMonth: shown.fixedMonth, expiryFixedDay: shown.fixedDay }, WORKED, APPROVED);
      }
      await GRANTS[path](employmentId);
      const credits = await creditsOf(employmentId);
      expect(credits, path).toHaveLength(1);
      out[path] = credits[0].expiresOn;
      expect(credits[0].expiryRule, path).toBe(rule.expiryUnit);
      const details = (await replacementCreditDetails(ctx, { accrualId: credits[0].id }))!;
      out[`${path}: details`] = details.expiresOn;
      const submits = path === 'request' || path === 'automatic';
      expect(details.expiry, `${path}: why`).toEqual({
        basis: rule.expiryBasis,
        from: { approval_date: APPROVED, worked_date: WORKED, applied_date: submits ? SUBMITTED : WORKED }[rule.expiryBasis!],
        ...(rule.expiryUnit === 'fixed_date' ? { unit: 'fixed_date', month: rule.expiryFixedMonth, day: rule.expiryFixedDay } : { unit: rule.expiryUnit, count: rule.expiryUnit === 'days' ? 90 : 3 }),
      });
    }
    expect(out).toEqual({
      ...Object.fromEntries([...PATHS, ...PATHS.map((p) => `${p}: details`), 'the pre-filled date'].map((k) => [k, expected])),
      'the warning': { expiresOn: expected, expired: false },
    });
  });

  it('a leap year has its 29 February, and HR\'s typed date owes the rule nothing', async () => {
    await setToilPolicy(ctx, policy(fixed(2, 29)));
    const [leap, typed] = [await worker(), await worker()];
    await grantLeaveCreditRows(ctx, { employmentId: leap, rows, reason: 'Late entry', today: '2027-07-24', approvedOn: new Date('2027-07-24T03:00:00.000Z') });
    expect((await creditsOf(leap))[0].expiresOn).toBe('2028-02-29');
    const { accrualId } = await grantLeaveCredit(ctx, { employmentId: typed, workedDate: WORKED, days: 1, reason: 'Agreed', expiresOn: '2026-09-30', today: APPROVED, approvedOn: APPROVED_ON });
    expect((await creditsOf(typed))[0]).toMatchObject({ expiresOn: '2026-09-30', expiryRule: 'typed' });
    expect((await replacementCreditDetails(ctx, { accrualId }))!.expiry).toEqual({ unit: 'typed' });
    const payload = (await latestEventPayload(b.tenantId, accrualId, 'toil.accrued'))!;
    expect([payload.expiresOnTypedByHr, 'expiryRule' in payload]).toEqual([true, false]);
  });

  it('a credit from before the rule was recorded says so, whatever the settings are today', async () => {
    await setToilPolicy(ctx, policy(fixed(12, 31)));
    const employmentId = await worker();
    const { accrualId } = await accrueToil(ctx, { employmentId, workedDate: WORKED, approvedOn: APPROVED_ON });
    const before = await replacementCreditDetails(ctx, { accrualId });
    await owner.db.execute(sql`update domain_event set payload = payload - 'expiryRule' where aggregate_id = ${accrualId}::uuid and event_type = 'toil.accrued'`);
    expect(await replacementCreditDetails(ctx, { accrualId })).toEqual({ ...before, expiry: null });
  });
});

describe('a credit that is already past its date when it is approved (unchanged)', () => {
  it('Overtime Date: every approval is refused and gives nothing; HR\'s Add still gives it, marked', async () => {
    // Worked on 4 July, the date is 10 July, approved on 25 July.
    await setToilPolicy(ctx, policy({ ...fixed(7, 10), expiryBasis: 'worked_date' }));
    for (const path of ['roster', 'request'] as const) {
      const employmentId = await worker();
      const refusal = await GRANTS[path](employmentId).catch((e: unknown) => e);
      expect(refusal, path).toBeInstanceOf(ToilCreditExpiredOnApprovalError);
      expect((refusal as Error).message, path).toContain('expired on 10-Jul');
      expect(await creditsOf(employmentId), path).toEqual([]);
    }
    // The attendance change itself is approved; the overtime stays payable.
    const attended = await worker();
    expect(await GRANTS.automatic(attended)).toMatchObject({ status: 'approved' });
    expect(await creditsOf(attended)).toEqual([]);

    const added = await worker();
    const shown = (await leaveCreditGrantContext(ctx, { employmentId: added, today: APPROVED })).expiry!;
    expect(hrGrantExpiry({ expiryBasis: shown.basis, expiryUnit: shown.unit, expiryDays: shown.days, expiryMonths: shown.months, expiryFixedMonth: shown.fixedMonth, expiryFixedDay: shown.fixedDay }, WORKED, APPROVED)).toEqual({ expiresOn: '2026-07-10', expired: true });
    const { rows: [{ accrualId }] } = await grantLeaveCreditRows(ctx, { employmentId: added, rows, reason: 'Agreed late', today: APPROVED, approvedOn: APPROVED_ON });
    expect((await creditsOf(added))[0].expiresOn).toBe('2026-07-10');
    expect(await latestEventPayload(b.tenantId, accrualId, 'toil.accrued')).toMatchObject({ expiredOnGrant: true, expiredOnGrantOn: APPROVED });
  });

  it('Submitted Date counts a request from the day it was sent, so the same company gives it next year\'s date', async () => {
    await setToilPolicy(ctx, policy({ ...fixed(7, 10), expiryBasis: 'applied_date' }));
    const [asked, elected] = [await worker(), await worker()];
    await GRANTS.request(asked);
    expect((await creditsOf(asked))[0].expiresOn).toBe('2027-07-10');
    // Nobody submitted this one: the day worked, as with days and months.
    await expect(GRANTS.roster(elected)).rejects.toBeInstanceOf(ToilCreditExpiredOnApprovalError);
  });

  it('the date is the approval day: given, for that one day', async () => {
    await setToilPolicy(ctx, policy({ ...fixed(7, 25), expiryBasis: 'worked_date' }));
    const employmentId = await worker();
    await GRANTS.request(employmentId);
    expect((await creditsOf(employmentId))[0].expiresOn).toBe(APPROVED);
  });
});

describe('the date is frozen on the credit', () => {
  it('changing the rule, to a fixed date, to another one and back, leaves every held credit byte for byte', async () => {
    await setToilPolicy(ctx, policy());
    await GRANTS.roster(await worker());
    await setToilPolicy(ctx, policy(fixed(12, 31)));
    await GRANTS.request(await worker());
    const before = await held();
    expect(before.credits.map((c) => [c.expiresOn, c.expiryRule]).sort()).toEqual([['2026-10-23', 'days'], ['2026-12-31', 'fixed_date']]);
    for (const rule of [fixed(8, 1), { ...fixed(2, 29), expiryBasis: 'worked_date' as const }, { expiryUnit: 'months' as const, expiryMonths: 1 }, { expiryDays: 1 }]) {
      await setToilPolicy(ctx, policy(rule));
      expect(await held()).toEqual(before);
    }
  });

  it('the expiry run reads the date on the credit: untouched on that day, expired the day after, whatever the rule is now', async () => {
    await setToilPolicy(ctx, policy({ ...fixed(12, 31), onExpiry: 'lapse' }));
    const employmentId = await worker();
    await GRANTS.request(employmentId);
    // An earlier date than the credit's own.
    await setToilPolicy(ctx, policy({ ...fixed(8, 1), onExpiry: 'lapse' }));
    const statusAfter = async (today: string) => {
      await runToilExpiry(ctx, { today });
      const [c] = await creditsOf(employmentId);
      return [c.expiresOn, c.status === 'active'];
    };
    expect(await statusAfter('2026-08-02')).toEqual(['2026-12-31', true]);
    expect(await statusAfter('2026-12-30')).toEqual(['2026-12-31', true]);
    expect(await statusAfter('2027-01-01')).toEqual(['2026-12-31', false]);
  });

  it('the year-end run keeps a carried credit\'s own date', async () => {
    await setToilPolicy(ctx, policy({ ...fixed(3, 31), carryForwardAtYearEnd: true }));
    const employmentId = await worker();
    await GRANTS.request(employmentId);
    const before = await creditsOf(employmentId);
    expect(before.map((c) => c.expiresOn)).toEqual(['2027-03-31']);
    await setToilPolicy(ctx, policy({ ...fixed(1, 1), carryForwardAtYearEnd: true }));
    await closeReplacementLeaveYear(ctx, { asOf: '2026-12-31' });
    expect(await creditsOf(employmentId)).toMatchObject([{ status: 'active', expiresOn: '2027-03-31' }]);
  });
});

describe('only a real day and month is saved', () => {
  it('the service refuses the rest and writes nothing; 29 February is accepted', async () => {
    await setToilPolicy(ctx, policy());
    const before = await policyRow();
    for (const [month, day] of [[4, 31], [2, 30], [6, 31], [0, 1], [13, 1], [1, 0], [1, 32], [1.5, 1], [null, 31], [12, null], [undefined, undefined], ['12', '31']] as const)
      await expect(setToilPolicy(ctx, policy({ expiryUnit: 'fixed_date', expiryFixedMonth: month as number, expiryFixedDay: day as number })), `${day}/${month}`).rejects.toThrow('Choose a real day and month for the fixed expiry date, such as 31 December.');
    await expect(setToilPolicy(ctx, policy({ expiryUnit: 'weeks' as never }))).rejects.toThrow('Choose how a credit expires: days, months or a fixed calendar date.');
    expect(await policyRow()).toEqual(before);
    await setToilPolicy(ctx, policy(fixed(2, 29)));
    expect(await policyRow()).toMatchObject({ expiryUnit: 'fixed_date', expiryFixedMonth: 2, expiryFixedDay: 29, expiryDays: 90, expiryMonths: 3 });
    expect((await listToilPolicies(ctx, [b.companyId]))[0]).toMatchObject({ expiryUnit: 'fixed_date', expiryFixedMonth: 2, expiryFixedDay: 29 });
  });

  it('leaving a fixed date clears it, and a date sent with another unit is not kept', async () => {
    await setToilPolicy(ctx, policy(fixed(12, 31)));
    await setToilPolicy(ctx, policy({ expiryUnit: 'months', expiryFixedMonth: 12, expiryFixedDay: 31 }));
    expect(await policyRow()).toMatchObject({ expiryUnit: 'months', expiryFixedMonth: null, expiryFixedDay: null });
    const [{ payload }] = (await owner.db.select().from(schema.domainEvent).where(eq(schema.domainEvent.eventType, 'toil-policy.updated')).orderBy(schema.domainEvent.sequence)).slice(-1);
    expect(payload).toMatchObject({ expiryUnit: 'months', expiryFixedMonth: null, expiryFixedDay: null, previous: { expiryUnit: 'fixed_date', expiryFixedMonth: 12, expiryFixedDay: 31 } });
  });

  it('the table refuses the same, whoever writes', async () => {
    await setToilPolicy(ctx, policy());
    for (const [unit, month, day] of [['fixed_date', null, null], ['fixed_date', 12, null], ['fixed_date', null, 31], ['fixed_date', 4, 31], ['fixed_date', 2, 30], ['fixed_date', 13, 1], ['fixed_date', 0, 1], ['fixed_date', 1, 0], ['fixed_date', 1, 32], ['days', 12, 31], ['months', 12, 31], ['days', 12, null]] as const)
      await expect(owner.db.execute(sql`update toil_policy set expiry_unit = ${unit}::toil_expiry_unit, expiry_fixed_month = ${month}::int, expiry_fixed_day = ${day}::int`), `${unit} ${day}/${month}`)
        .rejects.toMatchObject({ cause: { constraint_name: 'toil_policy_expiry_fixed_date_check' } });
    for (const [month, day] of [[2, 29], [4, 30], [12, 31]])
      await owner.db.execute(sql`update toil_policy set expiry_unit = 'fixed_date', expiry_fixed_month = ${month}::int, expiry_fixed_day = ${day}::int`);
    expect(await policyRow()).toMatchObject({ expiryFixedMonth: 12, expiryFixedDay: 31 });
  });
});

describe('the web version before this one', () => {
  /** Its save: the one statement of its setToilPolicy, which knows neither new column. */
  const earlierSave = (expiryUnit: 'days' | 'months') => withTenant(ctx, (tx) => tx.execute(sql`
    insert into toil_policy (tenant_id, company_id, enabled, accrual_basis, expiry_days, on_expiry, expiry_unit, expiry_months, expiry_basis)
    values (${b.tenantId}::uuid, ${b.companyId}::uuid, true, 'hours_worked', 60, 'convert_to_pay', ${expiryUnit}::toil_expiry_unit, 3, 'approval_date')
    on conflict (company_id) do update set enabled = true, accrual_basis = 'hours_worked', expiry_days = 60, on_expiry = 'convert_to_pay', expiry_unit = ${expiryUnit}::toil_expiry_unit, expiry_months = 3`));
  /** Its credit: every column it writes, with the date it would work out by reading the unknown unit as days. A day HR added: a roster
   *  credit of that version on a rest day is refused for another reason since stage 2 (migration 10610). */
  const earlierCredit = async (employmentId: string) => {
    const { id } = await policyRow();
    return withTenant(ctx, (tx) => tx.execute(sql`
      insert into toil_accrual (tenant_id, employment_id, worked_date, worked_day_kind, ot_minutes, days_credited, accrual_basis, requested_on, approved_on, expires_on, status, expiry_action, source, policy_id)
      values (${b.tenantId}::uuid, ${employmentId}::uuid, ${WORKED}::date, 'rest_day', 480, 1, 'hours_worked', ${WORKED}::date, ${APPROVED_ON.toISOString()}::timestamptz, '2026-10-23'::date, 'active', 'convert_to_pay', 'hr_manual_grant', ${id}::uuid)`));
  };

  it('is refused by the database for a company on a fixed date: no settings changed, no credit with a wrong date', async () => {
    await setToilPolicy(ctx, policy(fixed(12, 31)));
    const employmentId = await worker();
    await GRANTS['HR adds rows'](await worker());
    const [settings, credits] = [await policyRow(), await held()];
    for (const unit of ['days', 'months'] as const) await expect(earlierSave(unit), unit).rejects.toMatchObject({ cause: { constraint_name: 'toil_policy_expiry_fixed_date_check' } });
    await expect(earlierCredit(employmentId)).rejects.toMatchObject({ cause: { message: 'A credit under a fixed calendar expiry date must name the rule its expiry date came from' } });
    expect(await policyRow()).toEqual(settings);
    expect(await held()).toEqual(credits);
    // Stopping the company is a change of one value and still works.
    await withTenant(ctx, (tx) => tx.execute(sql`update toil_policy set enabled = false where company_id = ${b.companyId}::uuid`));
    expect(await policyRow()).toMatchObject({ enabled: false, expiryFixedMonth: 12, expiryFixedDay: 31 });
  });

  it.each(['days', 'months'] as const)('works as it did for a company on %s', async (expiryUnit) => {
    await setToilPolicy(ctx, policy({ expiryUnit }));
    await earlierSave(expiryUnit);
    expect(await policyRow()).toMatchObject({ expiryUnit, expiryDays: 60, expiryFixedMonth: null, expiryFixedDay: null });
    const employmentId = await worker();
    await earlierCredit(employmentId);
    expect(await creditsOf(employmentId)).toMatchObject([{ expiresOn: '2026-10-23', expiryRule: null, status: 'active' }]);
  });

  it('a held credit can still be used, reversed or expired by it: only a new one must name its rule', async () => {
    await setToilPolicy(ctx, policy());
    const employmentId = await worker();
    await earlierCredit(employmentId);
    await setToilPolicy(ctx, policy(fixed(12, 31)));
    await withTenant(ctx, (tx) => tx.execute(sql`update toil_accrual set status = 'reversed' where employment_id = ${employmentId}::uuid`));
    expect((await creditsOf(employmentId)).map((c) => [c.status, c.expiryRule])).toEqual([['reversed', null]]);
    await expect(owner.db.execute(sql`update toil_accrual set expiry_rule = 'weeks'`)).rejects.toMatchObject({ cause: { constraint_name: 'toil_accrual_expiry_rule_check' } });
  });
});
