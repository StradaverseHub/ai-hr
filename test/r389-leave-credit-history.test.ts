/**
 * r389 · c507f512 · MY LEAVE — Leave Request and Replacement Credit Request (a6a4aa5f, ba039150, bc3e203d).
 * c507f512 made one screen of Replacement Credit Status and Replacement Credit Details: the requests, and the credits
 * nobody requested, without any used or available figure. 2af612d5 gave a request its requested days and every HR
 * adjustment its own row, with no approval status. Parts 4, 5, 6 and 8 below pin that screen.
 *
 * WHAT THIS FILE DEFENDS, in the order the risk sits:
 *
 *  1. WHOSE ROWS. The history and its export list the SIGNED-IN PERSON's requests only — not a colleague's,
 *     not another company's, not another tenant's — and that holds for viewers whom RLS lets SEE other
 *     people's requests (a line manager, an HR administrator who is also an employee). Those two are the
 *     non-vacuity cases: each is first shown to read other people's rows through RLS, so an empty history
 *     for them can only be the person filter's doing.
 *  2. CANCEL. Only the employee's own, only while pending, once; it leaves the approver's queue. RLS is shown
 *     to ADMIT both a manager's write and an employee's write to a decided row, so the refusals below are the
 *     service's guard and not the policy (CLAUDE.md §8 — a green refusal test may be pinning RLS).
 *  3. EVERY CREDIT STATUS, AS STORED, kernel-driven: available, used (consumed, given back, consumed again),
 *     expired, paid out, reversed — plus pending, rejected and cancelled requests. Usage is Σ toil.consumed −
 *     Σ toil.restored, each application named by its dates and leave type; settlement in days, never money.
 *  4. THE LIST CONTRACT shared by the screen and the file: one row per date worked of a request and one per HR
 *     adjustment, filters with both days included, Clear, newest first, counts under the filters that ignore the tab,
 *     nothing about how much of a credit was used or is left, and the export holding exactly the screen's filtered rows.
 *  5. THE MENU AND THE MESSAGES: the credit row is gated on `toil`; "Leave Overview" reads "Leave Request" in all
 *     six locales and the mobile preview's twin says the same; the retired link key and the "+"-free trigger.
 *  6. THE SUBMIT STAYS ON THE SCREEN, on success and on error.
 *  8. REQUESTED AND ADJUSTED: the days asked for survive an approval that re-reads attendance; a reversal is its own
 *     row with its reason and the name of who did it; older hand-made adjustments are listed and the system's are not;
 *     and none of it reaches anybody but the person whose record it is.
 *
 * Dates derive from `todayInKualaLumpur()` (CLAUDE.md §8); expiry instants are noon in Kuala Lumpur so no
 * assertion sits on a midnight.
 */
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { redirectMock, revalidateMock, sessionHolder } = vi.hoisted(() => ({
  // Throws like Next's, so an action cannot fall out of its own catch into a second redirect.
  redirectMock: vi.fn((url: string): never => {
    throw Object.assign(new Error('NEXT_REDIRECT'), { digest: `NEXT_REDIRECT;replace;${url}` });
  }),
  revalidateMock: vi.fn((_path: string) => undefined),
  sessionHolder: { s: null as unknown },
}));
vi.mock('next/navigation', () => ({ redirect: redirectMock, notFound: vi.fn(() => undefined) }));
vi.mock('next/cache', () => ({ revalidatePath: revalidateMock, revalidateTag: vi.fn(() => undefined) }));
vi.mock('@/lib/session', () => ({ getSession: vi.fn(async () => sessionHolder.s) }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const nodeFs = await import('node:fs');
  const en = JSON.parse(nodeFs.readFileSync('messages/en.json', 'utf8'));
  return {
    getTranslations: async (ns?: string) => createTranslator({ locale: 'en', messages: en, namespace: ns as never }),
    getLocale: async () => 'en',
  };
});

import { and, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import { adminCtx, closeAll, createAppUser, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { correctClocks, recordWorkedHours } from './helpers/replacement-credit-claims';
import { hireEmployee, setReportingLine } from '../core/org';
import { setCompensation } from '../core/comp';
import { setRestDay } from '../core/roster';
import { setLeaveApprovalPolicy } from '../core/leave-approval-policy';
import { adminCancelLeave, decideLeave, requestLeave } from '../core/leave';
import { grantLeaveCredit, listEarnedLeaveCredits, listOwnEarnedLeaveCredits, reverseLeaveCredit, runToilExpiry, setToilPolicy } from '../core/toil';
import {
  cancelOwnReplacementLeaveRequest,
  decideReplacementLeaveRequest,
  listPendingReplacementLeaveRequests,
  ReplacementRequestInvalidError,
  ReplacementRequestNotPendingError,
  submitReplacementLeaveRequest,
} from '../core/replacement-request';
import { listOwnLeaveCreditHistory } from '../core/leave-credit-history';
import { ownCreditGrantsTx, ownCreditScreenFacts } from '../core/own-leave-screens';
import {
  APPROVAL_TABS,
  CREDIT_STATUS_OF_ACCRUAL,
  applyCreditRequestFilters,
  creditRequestParams,
  creditRequestRows,
  creditRequestYears,
  parseCreditRequestQuery,
  type CreditRequestFilters,
  type CreditRequestRow,
} from '../lib/leave-credit-history';
import { formatDmy } from '../lib/date-display';
import { csvSafeCell } from '../lib/csv';
import { formatDays } from '../lib/day-format';
import { todayInKualaLumpur } from '../lib/hr-date';
import { leaveBookingFrame } from './helpers/leave-booking-frame';
import { eventHrDay } from './helpers/database-hr-day';
import { cancelLeaveCreditRequestAction, submitLeaveCreditRequestAction } from '../app/leave/credit/actions';
import { GET as exportGET } from '../app/leave/credit/export/route';
import { leavePack } from '../packs/leave';

const ROOT = path.resolve(__dirname, '..');
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const codeOnly = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '');
const LOCALES = ['en', 'ms', 'ta', 'th', 'vi', 'zh'] as const;
const cat = (l: string) => JSON.parse(read(`messages/${l}.json`));

const TODAY = todayInKualaLumpur();
const addDays = (iso: string, n: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const d = (n: number) => addDays(TODAY, n);
/** Noon in Kuala Lumpur on `iso` — a decision instant whose KL calendar day is `iso` beyond doubt. */
const noonKL = (iso: string) => new Date(`${iso}T04:00:00Z`);
/**
 * The Replacement Leave the employee applies for: a Monday at least 14 days out and the Monday after it. The frame
 * judges both applications on APPLY_ON — TODAY, or 1 January when those Mondays would fall in next year — so the
 * flat future-leave-year gate (core/leave.ts) never refuses them, whatever day the suite runs
 * (test/helpers/leave-booking-frame.ts). Credits, expiry and every other date stay on the real day, TODAY.
 */
const { applyOn: APPLY_ON, monday: BOOKED_MONDAY } = leaveBookingFrame({ today: TODAY, leadDays: 14, lastOffset: 7 });
/** Every filter off, which is how the screen opens. */
const NO_FILTERS: CreditRequestFilters = { status: 'all', dayType: null, year: null, from: null, to: null };
/** The rows of the screen, its panel and its export: the page's own two reads and its own join. */
const screenRows = async (ctx: SessionContext) => creditRequestRows(await listOwnLeaveCreditHistory(ctx), await ownCreditScreenFacts(ctx));
const ownGrants = async (ctx: SessionContext) => (await ownCreditScreenFacts(ctx)).grants;

let b: Base;
let admin: SessionContext;

const POLICY = (companyId: string, over: Record<string, unknown> = {}) => ({
  companyId,
  enabled: true,
  accrualBasis: 'hours_worked' as const,
  expiryDays: 90,
  onExpiry: 'lapse' as const,
  allowFirstScheduleEligible: false,
  autoAccrueOnApproval: false,
  carryForwardAtYearEnd: false,
  employeeRequestEnabled: true,
  ...over,
});

async function hire(name: string, base: Base = b, companyId = base.companyId, departmentId = base.deptA) {
  const e = await hireEmployee(adminCtx(base), {
    person: { fullName: name, primaryEmail: `r389_${randomUUID().slice(0, 8)}@t.local` },
    companyId,
    departmentId,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });
  await setCompensation(adminCtx(base), { employmentId: e.employmentId, basicSalary: 8000, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
  return e;
}

async function ctxFor(
  e: { personId: string },
  role: 'employee' | 'manager' | 'hr_admin',
  base: Base = b,
  entitlements: SessionContext['entitlements'] = admin.entitlements,
): Promise<SessionContext> {
  return { tenantId: base.tenantId, userId: await createAppUser(base.tenantId, e.personId, role), personId: e.personId, roles: [role], entitlements };
}

async function managed(name: string, mgrName: string) {
  const emp = await hire(name);
  const mgr = await hire(mgrName);
  await setReportingLine(adminCtx(b), {
    subordinateEmploymentId: emp.employmentId,
    managerEmploymentId: mgr.employmentId,
    lineType: 'administrative',
    validFrom: '2024-01-01',
  });
  return { emp, mgr, empCtx: await ctxFor(emp, 'employee'), mgrCtx: await ctxFor(mgr, 'manager') };
}

/** A rest-day claim through the request layer, one line per date. */
async function claim(ctx: SessionContext, employmentId: string, dates: string[], submittedOn = TODAY, base: Base = b) {
  for (const shiftDate of dates) await setRestDay(adminCtx(base), { employmentId, shiftDate });
  await recordWorkedHours(adminCtx(base), employmentId, dates.map((workedDate) => ({ workedDate, days: 1 })));
  const { requestId } = await submitReplacementLeaveRequest(ctx, {
    employmentId,
    unit: 'day',
    lines: dates.map((workedDate) => ({ workedDate, days: 1 })),
    reason: `Fixture claim ${dates.join(',')}`,
    today: submittedOn,
  });
  return requestId;
}

async function replacementTypeId() {
  const [lt] = await owner.db
    .select({ id: schema.leaveType.id })
    .from(schema.leaveType)
    .where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, 'REPLACEMENT')));
  return lt.id;
}

async function accrualOf(requestId: string) {
  const [l] = await owner.db
    .select({ accrualId: schema.replacementLeaveRequestDate.accrualId })
    .from(schema.replacementLeaveRequestDate)
    .where(eq(schema.replacementLeaveRequestDate.requestId, requestId));
  return l.accrualId!;
}

async function redirectOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (e) {
    const digest = (e as { digest?: string }).digest;
    if (digest?.startsWith('NEXT_REDIRECT;replace;')) return digest.slice('NEXT_REDIRECT;replace;'.length);
    throw e;
  }
  throw new Error('the action returned without redirecting');
}

beforeAll(async () => {
  await migrateTestDb();
});
afterAll(async () => {
  await closeAll();
});
beforeEach(async () => {
  redirectMock.mockClear();
  revalidateMock.mockClear();
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  admin = await entitledCtx(b);
  await setLeaveApprovalPolicy(adminCtx(b), { companyId: b.companyId, levels: ['direct_manager'] });
  await setToilPolicy(admin, POLICY(b.companyId));
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
// (1) WHOSE ROWS
// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('r389 · Leave Credit History lists the signed-in person’s own requests and nobody else’s', () => {
  it('own requests only — not a colleague’s, another company’s or another tenant’s, whoever can see them', async () => {
    const { emp, empCtx, mgr, mgrCtx } = await managed('Aisyah Own', 'Mahmud Manager');
    const r1 = await claim(empCtx, emp.employmentId, [d(-40), d(-38)]);
    const r2 = await claim(empCtx, emp.employmentId, [d(-20)]);
    await decideReplacementLeaveRequest(mgrCtx, { requestId: r1, decision: 'approved' });

    // A colleague in the same company.
    const bala = await hire('Bala Colleague');
    const balaCtx = await ctxFor(bala, 'employee');
    const r3 = await claim(balaCtx, bala.employmentId, [d(-25)]);

    // Another company of the same tenant.
    const [c2] = await owner.db.insert(schema.company).values({ tenantId: b.tenantId, legalName: 'Second Sdn Bhd' }).returning({ id: schema.company.id });
    const [dept2] = await owner.db.insert(schema.department).values({ tenantId: b.tenantId, companyId: c2.id, name: 'Ops' }).returning({ id: schema.department.id });
    await setToilPolicy(admin, POLICY(c2.id));
    const chen = await hire('Chen Other Company', b, c2.id, dept2.id);
    const chenCtx = await ctxFor(chen, 'employee');
    const r4 = await claim(chenCtx, chen.employmentId, [d(-30)]);

    // Another tenant altogether.
    const b2 = await seedBase();
    await setModule(b2.tenantId, 'toil', 'active');
    const admin2 = await entitledCtx(b2);
    await setToilPolicy(admin2, POLICY(b2.companyId));
    const dina = await hire('Dina Other Tenant', b2);
    const dinaCtx = await ctxFor(dina, 'employee', b2, admin2.entitlements);
    await claim(dinaCtx, dina.employmentId, [d(-12)], TODAY, b2);

    // An HR administrator who is ALSO an employee with a request of her own.
    const hana = await hire('Hana HR');
    const hanaCtx = await ctxFor(hana, 'hr_admin');
    const r6 = await claim(hanaCtx, hana.employmentId, [d(-15)]);

    const mine = await listOwnLeaveCreditHistory(empCtx);
    expect(new Set(mine.map((l) => l.requestId))).toEqual(new Set([r1, r2]));
    expect(mine.map((l) => l.workedDate).sort()).toEqual([d(-40), d(-38), d(-20)].sort());
    expect(mine.every((l) => l.requestRef === l.requestId.replace(/-/g, '').slice(0, 8).toUpperCase())).toBe(true);

    // NON-VACUITY for the two viewers whose history must be their own: each READS other people's requests
    // through RLS, so their empty / own-only history is the person filter, not the policy.
    const seenBy = (ctx: SessionContext) =>
      withTenant(ctx, (tx) => tx.select({ id: schema.replacementLeaveRequest.id }).from(schema.replacementLeaveRequest));
    const hanaSees = (await seenBy(hanaCtx)).map((r) => r.id);
    expect(hanaSees, 'the HR administrator can see colleagues’ requests through RLS').toEqual(expect.arrayContaining([r1, r2, r3, r4, r6]));
    expect((await listOwnLeaveCreditHistory(hanaCtx)).map((l) => l.requestId)).toEqual([r6]);

    const mgrSees = (await seenBy(mgrCtx)).map((r) => r.id);
    expect(mgrSees, 'the manager can see the report’s requests through RLS').toEqual(expect.arrayContaining([r1, r2]));
    expect(await listOwnLeaveCreditHistory(mgrCtx)).toEqual([]);
    void mgr;

    // The colleague, the other company and the other tenant see only their own.
    expect((await listOwnLeaveCreditHistory(balaCtx)).map((l) => l.requestId)).toEqual([r3]);
    expect((await listOwnLeaveCreditHistory(chenCtx)).map((l) => l.requestId)).toEqual([r4]);
    expect((await listOwnLeaveCreditHistory(dinaCtx)).every((l) => ![r1, r2, r3, r4, r6].includes(l.requestId))).toBe(true);

    // The screen is those requests and nothing else, newest first, counted by status.
    const { rows, counts } = applyCreditRequestFilters(await screenRows(empCtx), NO_FILTERS);
    expect(rows.map((r) => [r.requestId, r.workedDate])).toEqual([[r2, d(-20)], [r1, d(-38)], [r1, d(-40)]]);
    expect(counts).toEqual({ all: 3, pending: 1, approved: 2, rejected: 0, cancelled: 0 });
    // The credits are the person's own too: the manager and the HR administrator can read the approved ones through
    // RLS, and neither screen lists them.
    const lotsSeenBy = (ctx: SessionContext) => withTenant(ctx, (tx) => tx.select({ id: schema.toilAccrual.id }).from(schema.toilAccrual));
    expect((await lotsSeenBy(mgrCtx)).length).toBe(2);
    expect((await lotsSeenBy(hanaCtx)).length).toBe(2);
    expect(await ownGrants(empCtx)).toHaveLength(2);
    expect(await ownGrants(mgrCtx)).toEqual([]);
    expect(await ownGrants(hanaCtx)).toEqual([]);
    expect((await screenRows(hanaCtx)).map((r) => r.requestId)).toEqual([r6]);
    // Approved lines carry their credit; the pending line has none (expiry and status read "—" on screen).
    expect(mine.filter((l) => l.requestId === r1).every((l) => l.credit?.status === 'available')).toBe(true);
    expect(mine.find((l) => l.requestId === r2)!.credit).toBeNull();
  });

  it('a rehired person keeps the requests of the earlier employment — every employment of the person, no one else’s', async () => {
    const { emp, empCtx, mgrCtx } = await managed('Aisyah Rehired', 'Mahmud Rehire');
    const now = await claim(empCtx, emp.employmentId, [d(-11)]);
    await decideReplacementLeaveRequest(mgrCtx, { requestId: now, decision: 'approved' });
    // The EARLIER employment of the same person (ended before the current one began), with a request it made
    // then. Written directly: the request path rightly refuses a terminated employment, and this case is
    // about what the history READS, not about who may still submit.
    const [old] = await owner.db
      .insert(schema.employment)
      .values({ tenantId: b.tenantId, personId: emp.personId, companyId: b.companyId, hiredOn: '2020-01-01', terminatedOn: '2023-06-30', employeeCode: `OLD-${randomUUID().slice(0, 4)}` })
      .returning({ id: schema.employment.id });
    const [oldReq] = await owner.db
      .insert(schema.replacementLeaveRequest)
      .values({ tenantId: b.tenantId, employmentId: old.id, unit: 'day', totalDays: '1.00', submittedOn: '2023-03-02', status: 'rejected', reason: 'From the first employment' })
      .returning({ id: schema.replacementLeaveRequest.id });
    await owner.db
      .insert(schema.replacementLeaveRequestDate)
      .values({ tenantId: b.tenantId, requestId: oldReq.id, subjectEmploymentId: old.id, workedDate: '2023-03-01', days: '1.00', workedDayKind: 'rest_day' });
    // Somebody else's earlier employment is not swept in by the same rule.
    const other = await hire('Bala Other Person');
    const [otherOld] = await owner.db
      .insert(schema.employment)
      .values({ tenantId: b.tenantId, personId: other.personId, companyId: b.companyId, hiredOn: '2020-01-01', terminatedOn: '2023-06-30', employeeCode: `OTH-${randomUUID().slice(0, 4)}` })
      .returning({ id: schema.employment.id });
    await owner.db
      .insert(schema.replacementLeaveRequest)
      .values({ tenantId: b.tenantId, employmentId: otherOld.id, unit: 'day', totalDays: '1.00', submittedOn: '2023-03-02', status: 'pending', reason: 'Not Aisyah' });

    const mine = await listOwnLeaveCreditHistory(empCtx);
    expect(new Set(mine.map((l) => l.requestId))).toEqual(new Set([now, oldReq.id]));
    expect(mine.find((l) => l.requestId === oldReq.id)).toMatchObject({ workedDate: '2023-03-01', approvalStatus: 'rejected', dayType: 'rest_day', credit: null });
    // The screen opens on every date, so the earlier employment's request is in it without choosing a year.
    const { filters } = parseCreditRequestQuery({});
    expect(applyCreditRequestFilters(await screenRows(empCtx), filters).rows.map((r) => r.workedDate)).toEqual([d(-11), '2023-03-01']);
    expect(creditRequestYears(await screenRows(empCtx), TODAY, null)).toContain('2023');
    // A credit of the earlier employment as well, and never somebody else's.
    const lot = (employmentId: string, workedDate: string) => ({ tenantId: b.tenantId, employmentId, workedDate, otMinutes: 0, daysCredited: '1.00', accrualBasis: 'hours_worked' as const, dayType: 'rest_day' as const, source: 'roster' as const, expiresOn: '2023-12-31' });
    await owner.db.insert(schema.toilAccrual).values([lot(old.id, '2023-04-02'), lot(otherOld.id, '2023-04-09')]);
    expect((await ownGrants(empCtx)).map((g) => g.workedDate)).toEqual([d(-11), '2023-04-02']);
    // Leave Details asks for one employment: the same reader, narrowed, and still never another person's.
    const narrowed = (ctx: SessionContext, employmentId: string) => withTenant(ctx, async (tx) => (await ownCreditGrantsTx(tx, ctx, { employmentId })).map((g) => g.workedDate));
    expect(await narrowed(empCtx, old.id)).toEqual(['2023-04-02']);
    expect(await narrowed(empCtx, emp.employmentId)).toEqual([d(-11)]);
    expect(await narrowed(empCtx, otherOld.id)).toEqual([]);
    expect(await narrowed(mgrCtx, emp.employmentId)).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
// (2) CANCEL
// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('r389 · Cancel withdraws the employee’s own PENDING request, once, and takes it off the approver’s list', () => {
  it('own + pending only; RLS admits the writes the guard refuses; the queue and the date are released', async () => {
    const { emp, empCtx, mgrCtx } = await managed('Aisyah Cancel', 'Mahmud Approver');
    const rA = await claim(empCtx, emp.employmentId, [d(-3)]);
    const rB = await claim(empCtx, emp.employmentId, [d(-4)]);
    const queue = async () => (await listPendingReplacementLeaveRequests(mgrCtx)).map((r) => r.id);
    expect(await queue()).toEqual(expect.arrayContaining([rA, rB]));

    // ── RLS IS NOT THE CONTROL (verified): the manager may WRITE the report's pending row through the policy…
    const rlsWrite = (ctx: SessionContext, id: string) =>
      withTenant(ctx, (tx) =>
        tx.update(schema.replacementLeaveRequest).set({ updatedAt: new Date() }).where(eq(schema.replacementLeaveRequest.id, id)).returning({ id: schema.replacementLeaveRequest.id }),
      );
    expect(await rlsWrite(mgrCtx, rA), 'replacement_leave_request_rls admits the manager’s UPDATE').toHaveLength(1);
    // …so this refusal is the service's ownership guard, and it does not say whether the id exists.
    await expect(cancelOwnReplacementLeaveRequest(mgrCtx, { requestId: rA })).rejects.toThrow(ReplacementRequestInvalidError);
    await expect(cancelOwnReplacementLeaveRequest(mgrCtx, { requestId: rA })).rejects.toThrow('Replacement Credit request not found.');

    // A colleague cannot see it at all (that one IS RLS) and gets the same answer.
    const bala = await hire('Bala Stranger');
    const balaCtx = await ctxFor(bala, 'employee');
    await expect(cancelOwnReplacementLeaveRequest(balaCtx, { requestId: rA })).rejects.toThrow('Replacement Credit request not found.');
    await expect(cancelOwnReplacementLeaveRequest(empCtx, { requestId: randomUUID() })).rejects.toThrow('Replacement Credit request not found.');
    expect((await owner.db.select().from(schema.replacementLeaveRequest).where(eq(schema.replacementLeaveRequest.id, rA)))[0].status).toBe('pending');

    // The employee cancels: once.
    await expect(cancelOwnReplacementLeaveRequest(empCtx, { requestId: rA })).resolves.toEqual({ requestId: rA, status: 'cancelled' });
    const [row] = await owner.db.select().from(schema.replacementLeaveRequest).where(eq(schema.replacementLeaveRequest.id, rA));
    expect(row.status).toBe('cancelled');
    expect(row.decidedAt, 'a withdrawal is not an approval instant').toBeNull();
    const events = await owner.db
      .select()
      .from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.aggregateId, rA), eq(schema.domainEvent.eventType, 'replacement-leave-request.cancelled')));
    expect(events).toHaveLength(1);
    expect(events[0].subjectEmploymentId).toBe(emp.employmentId);
    expect(await queue(), 'it left the approver’s list').not.toContain(rA);
    expect(await queue()).toContain(rB);
    await expect(cancelOwnReplacementLeaveRequest(empCtx, { requestId: rA })).rejects.toThrow(ReplacementRequestNotPendingError);

    // A decided request is refused — and RLS would have admitted the employee's write to it.
    await decideReplacementLeaveRequest(mgrCtx, { requestId: rB, decision: 'approved' });
    expect(await rlsWrite(empCtx, rB), 'the policy has no status predicate').toHaveLength(1);
    await expect(cancelOwnReplacementLeaveRequest(empCtx, { requestId: rB })).rejects.toThrow(ReplacementRequestNotPendingError);
    expect((await owner.db.select().from(schema.replacementLeaveRequest).where(eq(schema.replacementLeaveRequest.id, rB)))[0].status).toBe('approved');

    // The history shows the withdrawal with its day, from the event: the Kuala Lumpur day of the occurred_at
    // PostgreSQL stamped on it, converted by PostgreSQL (the module's TODAY is a day behind it past midnight).
    const hist = await listOwnLeaveCreditHistory(empCtx);
    const cancelled = hist.find((l) => l.requestId === rA)!;
    expect(cancelled).toMatchObject({ approvalStatus: 'cancelled', decidedOn: await eventHrDay(rA, 'replacement-leave-request.cancelled'), credit: null, decisionNote: null });

    // A cancelled request no longer holds its date: the same date can be claimed again.
    await expect(claim(empCtx, emp.employmentId, [d(-3)])).resolves.toMatch(/^[0-9a-f-]{36}$/);
  });

  it('the Cancel action redirects back to the same view with a toast, or with the translated refusal', async () => {
    const { emp, empCtx, mgrCtx } = await managed('Aisyah Action', 'Mahmud Action');
    const en = cat('en');
    const rP = await claim(empCtx, emp.employmentId, [d(-8)]);
    const rD = await claim(empCtx, emp.employmentId, [d(-9)]);
    await decideReplacementLeaveRequest(mgrCtx, { requestId: rD, decision: 'rejected', note: 'No' });
    sessionHolder.s = empCtx;

    const form = (requestId: string, back: string) => {
      const f = new FormData();
      f.set('requestId', requestId);
      f.set('back', back);
      return f;
    };
    const ok = new URL(await redirectOf(() => cancelLeaveCreditRequestAction(form(rP, 'status=pending&size=20'))), 'http://x');
    expect(ok.pathname).toBe('/leave/credit');
    expect(ok.searchParams.get('status')).toBe('pending');
    expect(ok.searchParams.get('size')).toBe('20');
    expect(ok.searchParams.get('toast')).toBe(en.leaveCreditHistory.cancelledToast);
    expect(revalidateMock.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(['/leave/credit', '/leave', '/approvals']));

    const refused = new URL(await redirectOf(() => cancelLeaveCreditRequestAction(form(rD, ''))), 'http://x');
    expect(refused.pathname).toBe('/leave/credit');
    expect(refused.searchParams.get('error')).toBe(en.leaveCreditHistory.cancelNotPending);

    // `back` is a query string for this page or nothing — never a way off it.
    const off = await redirectOf(() => cancelLeaveCreditRequestAction(form(rP, '//evil.example/x')));
    expect(off.startsWith('/leave/credit?')).toBe(true);
    expect(off).not.toContain('evil');
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
// (3) + (4) EVERY CREDIT STATUS, KERNEL-DRIVEN, AND THE LIST CONTRACT OVER THEM
// ─────────────────────────────────────────────────────────────────────────────────────────────────────
async function statusesWorld() {
  const { emp, empCtx, mgrCtx } = await managed('Aisyah Statuses', 'Mahmud Statuses');
  const E = emp.employmentId;
  const RL = await replacementTypeId();

  // A · USED — consumed by a leave application, given back when HR cancelled it, consumed again by another.
  // It is the only active credit while that happens, so FIFO cannot pick a different one.
  const rUsed = await claim(empCtx, E, [d(-50)]);
  await decideReplacementLeaveRequest(mgrCtx, { requestId: rUsed, decision: 'approved' });
  const mon1 = BOOKED_MONDAY;
  const L1 = await requestLeave(empCtx, { employmentId: E, leaveTypeId: RL, startDate: mon1, endDate: mon1, reason: 'First go', today: APPLY_ON });
  await decideLeave(mgrCtx, { leaveRequestId: L1.leaveRequestId, decision: 'approved' });
  await adminCancelLeave(admin, { leaveRequestId: L1.leaveRequestId, reason: 'Plans changed' });
  const mon2 = addDays(mon1, 7);
  const L2 = await requestLeave(empCtx, { employmentId: E, leaveTypeId: RL, startDate: mon2, endDate: mon2, reason: 'Second go', today: APPLY_ON });
  await decideLeave(mgrCtx, { leaveRequestId: L2.leaveRequestId, decision: 'approved' });

  // B · EXPIRED — approved long enough ago that it lapsed (policy: lapse, frozen at approval).
  const rExp = await claim(empCtx, E, [d(-130)], d(-125));
  await decideReplacementLeaveRequest(mgrCtx, { requestId: rExp, decision: 'approved', decidedAt: noonKL(d(-120)) });
  // C · PAID OUT — approved while the policy said convert_to_pay (frozen onto the credit), then expired.
  await setToilPolicy(admin, POLICY(b.companyId, { onExpiry: 'convert_to_pay' }));
  const rPaid = await claim(empCtx, E, [d(-140)], d(-135));
  await decideReplacementLeaveRequest(mgrCtx, { requestId: rPaid, decision: 'approved', decidedAt: noonKL(d(-121)) });
  await setToilPolicy(admin, POLICY(b.companyId));
  await runToilExpiry(admin, { today: TODAY });

  // D · REVERSED by HR.
  const rRev = await claim(empCtx, E, [d(-10)]);
  await decideReplacementLeaveRequest(mgrCtx, { requestId: rRev, decision: 'approved' });
  await reverseLeaveCredit(admin, { accrualId: await accrualOf(rRev), reason: 'Entered twice', today: TODAY });

  // E · AVAILABLE, expiring in exactly 30 and in exactly 31 days (approval + 90).
  const r30 = await claim(empCtx, E, [d(-65)], d(-61));
  await decideReplacementLeaveRequest(mgrCtx, { requestId: r30, decision: 'approved', decidedAt: noonKL(d(-60)) });
  const r31 = await claim(empCtx, E, [d(-66)], d(-60));
  await decideReplacementLeaveRequest(mgrCtx, { requestId: r31, decision: 'approved', decidedAt: noonKL(d(-59)) });

  // F · PENDING, REJECTED (with the approver's remarks), CANCELLED.
  const rPend = await claim(empCtx, E, [d(-5)]);
  const rRej = await claim(empCtx, E, [d(-6)]);
  await decideReplacementLeaveRequest(mgrCtx, { requestId: rRej, decision: 'rejected', note: 'You were rostered to work that day.' });
  const rCan = await claim(empCtx, E, [d(-7)]);
  await cancelOwnReplacementLeaveRequest(empCtx, { requestId: rCan });

  return { E, RL, empCtx, mgrCtx, L1: L1.leaveRequestId, L2: L2.leaveRequestId, mon2, rUsed, rExp, rPaid, rRev, r30, r31, rPend, rRej, rCan };
}

describe('r389 · every credit status, read as the system stored it', () => {
  it('available, used, expired, paid out and reversed — with usage net of give-backs, and days never money', async () => {
    const w = await statusesWorld();
    // The new personal earned register consumes these same canonical employee-request lots, including
    // expiry and pay settlement. This compares the whole projection, including actor and usage history.
    const personal = await listOwnEarnedLeaveCredits(w.empCtx, { today: TODAY });
    expect(personal).toEqual(await listEarnedLeaveCredits(admin, { employmentId: w.E, today: TODAY }));
    expect(new Set(personal.rows.map(row => row.status))).toEqual(new Set(['available', 'fully_used', 'expired', 'paid_out', 'reversed']));
    const lines = await listOwnLeaveCreditHistory(w.empCtx);
    const by = (id: string) => lines.find((l) => l.requestId === id)!;

    // Credit Status covers EVERY toil_accrual_status value, and this fixture produced every one of them.
    expect(Object.keys(CREDIT_STATUS_OF_ACCRUAL).sort()).toEqual([...schema.toilAccrualStatusEnum.enumValues].sort());
    const raw = await owner.db.select({ status: schema.toilAccrual.status }).from(schema.toilAccrual).where(eq(schema.toilAccrual.employmentId, w.E));
    expect(new Set(raw.map((r) => r.status))).toEqual(new Set(schema.toilAccrualStatusEnum.enumValues));
    expect(new Set(lines.flatMap((l) => (l.credit ? [l.credit.status] : [])))).toEqual(new Set(Object.values(CREDIT_STATUS_OF_ACCRUAL)));

    // USED: Σ consumed (2 days, two applications) − Σ restored (1 day, the cancelled one) = 1 day, and only
    // the application that still holds it is listed, by its dates and leave type.
    const usedAccrual = await accrualOf(w.rUsed);
    const evs = await owner.db.select({ t: schema.domainEvent.eventType }).from(schema.domainEvent).where(eq(schema.domainEvent.aggregateId, usedAccrual));
    expect(evs.filter((e) => e.t === 'toil.consumed'), 'non-vacuity: two consumptions happened').toHaveLength(2);
    expect(evs.filter((e) => e.t === 'toil.restored'), 'non-vacuity: one give-back happened').toHaveLength(1);
    expect(by(w.rUsed).credit).toMatchObject({ status: 'used', daysCredited: 1, used: 1, remaining: 0, settled: null });
    expect(by(w.rUsed).credit!.usage).toEqual([{ leaveRequestId: w.L2, startDate: w.mon2, endDate: w.mon2, leaveTypeId: w.RL, days: 1 }]);

    // EXPIRED: the forfeited days and the day of the sweep.
    expect(by(w.rExp).credit).toMatchObject({ status: 'expired', used: 0, remaining: 0, settled: { kind: 'expired', days: 1, on: TODAY } });
    // PAID OUT: in days. The settlement event DOES carry money — and none of it was read.
    expect(by(w.rPaid).credit).toMatchObject({ status: 'paid_out', remaining: 0, settled: { kind: 'paid_out', days: 1, on: TODAY } });
    const [converted] = await owner.db
      .select({ payload: schema.domainEvent.payload })
      .from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.aggregateId, await accrualOf(w.rPaid)), eq(schema.domainEvent.eventType, 'toil.converted')));
    expect(Object.keys(converted.payload as object), 'non-vacuity: the event holds an amount').toContain('amountOwed');
    const serialised = JSON.stringify(lines);
    for (const money of ['amountOwed', 'valuationBasis', 'orpDivisor', 'amount']) expect(serialised).not.toContain(money);

    // REVERSED by HR, on the day it was reversed.
    expect(by(w.rRev).credit).toMatchObject({ status: 'reversed', remaining: 0, reversedOn: TODAY });

    // AVAILABLE, with the stored expiry.
    expect(by(w.r30).credit).toMatchObject({ status: 'available', expiresOn: d(30), used: 0, remaining: 1 });
    expect(by(w.r31).credit).toMatchObject({ status: 'available', expiresOn: d(31) });

    // PENDING / REJECTED / CANCELLED: no credit, so expiry and credit status are "—".
    expect(by(w.rPend)).toMatchObject({ approvalStatus: 'pending', credit: null, decidedOn: null });
    expect(by(w.rRej)).toMatchObject({ approvalStatus: 'rejected', credit: null, decidedOn: TODAY, decisionNote: 'You were rostered to work that day.' });
    // A withdrawal is dated by its cancellation event's occurred_at (PostgreSQL's now()), read back from PostgreSQL.
    expect(by(w.rCan)).toMatchObject({ approvalStatus: 'cancelled', credit: null, decidedOn: await eventHrDay(w.rCan, 'replacement-leave-request.cancelled') });

    // The attendance snapshot is the stored one: a rest-day claim has no shift end to store. 29246f3d Point 2 — it does
    // store the clock-out its window was read from (null here before, when the window was typed).
    expect(by(w.rPend)).toMatchObject({ shiftEnd: null, actualClockOut: '16:00:00' });
  });

  it('a request once, an adjustment with its source and no approval status, a reversal as its own row, and no used or available figure', async () => {
    const w = await statusesWorld();
    const E = w.E;
    // Four more credits with no request behind them: HR's by hand, one from the roster, one from attendance, and a
    // legacy one that does not say how it came.
    const hr = await hire('Hana Grants');
    const hrCtx = { ...(await ctxFor(hr, 'hr_admin')), grants: [{ role: 'hr_admin' as const, companyId: b.companyId }] };
    await setRestDay(adminCtx(b), { employmentId: E, shiftDate: d(-31) });
    const byHr = await grantLeaveCredit(hrCtx, { employmentId: E, workedDate: d(-31), days: 0.5, reason: 'Stocktake on a rest day', expiresOn: d(60), today: TODAY });
    const lot = (workedDate: string, source: 'roster' | 'auto_approval' | null, daysCredited = '1.00') => ({
      tenantId: b.tenantId, employmentId: E, workedDate, otMinutes: 480, daysCredited, accrualBasis: 'hours_worked' as const,
      dayType: 'rest_day' as const, source, approvedOn: noonKL(addDays(workedDate, 1)), expiresOn: d(45),
    });
    const [roster, attendance, legacy] = await owner.db.insert(schema.toilAccrual)
      .values([lot(d(-32), 'roster', '0.37'), lot(d(-33), 'auto_approval', '1.25'), lot(d(-34), null, '2.00')]).returning({ id: schema.toilAccrual.id });

    const rows = await screenRows(w.empCtx);
    // Nine requests, four credits without one, and the reversal of one approved request. The six approved requests have
    // a credit each, listed once.
    expect(await ownGrants(w.empCtx)).toHaveLength(10);
    expect(rows).toHaveLength(14);
    expect(new Set(rows.map((r) => r.rowId)).size).toBe(14);
    const of = (id: string) => rows.filter((r) => r.requestId === id);
    for (const id of [w.rUsed, w.rExp, w.rPaid, w.rRev, w.r30, w.r31, w.rPend, w.rRej, w.rCan]) expect(of(id), id).toHaveLength(1);

    // Approved: the decision's day, the CREDIT's days and its expiry, beside the days asked for.
    expect(of(w.r30)[0]).toMatchObject({ kind: 'request', source: 'request', status: 'approved', date: d(-61), requestedDays: 1, actedOn: d(-60), creditedDays: 1, expiresOn: d(30), reversedOn: null });
    // Not approved: nothing credited, whatever the request asked for.
    for (const [id, status] of [[w.rPend, 'pending'], [w.rRej, 'rejected'], [w.rCan, 'cancelled']] as const)
      expect(of(id)[0]).toMatchObject({ status, date: TODAY, requestedDays: 1, creditedDays: null, expiresOn: null });
    // Used up, expired and paid out credits are Approved like any other, and nothing on the row says which.
    for (const id of [w.rUsed, w.rExp, w.rPaid]) expect(of(id)[0]).toMatchObject({ status: 'approved', creditedDays: 1, reversedOn: null });
    // Reversed by HR after approval: still Approved with its amount, and the reversal is a row of its own.
    expect(of(w.rRev)[0]).toMatchObject({ status: 'approved', creditedDays: 1, reversedOn: TODAY });
    const deductions = rows.filter((r) => r.kind === 'deduction');
    expect(deductions).toEqual([expect.objectContaining({
      rowId: `${await accrualOf(w.rRev)}:reversal`, source: 'hr', status: null, requestId: null, date: TODAY, workedDate: d(-10), dayType: 'rest_day',
      requestedDays: null, creditedDays: -1, expiresOn: null, reason: 'Entered twice', reverses: { days: 1, on: TODAY },
    })]);

    const lotRow = (id: string) => rows.find((r) => r.rowId === id)!;
    expect(lotRow(byHr.accrualId)).toMatchObject({ kind: 'credit', status: null, requestId: null, requestRef: null, source: 'hr', requestedDays: null, creditedDays: 0.5, expiresOn: d(60), reason: 'Stocktake on a rest day', actedByName: 'Hana Grants' });
    expect(lotRow(roster.id)).toMatchObject({ kind: 'credit', status: null, source: 'roster', date: d(-31), creditedDays: 0.37, expiresOn: d(45), actedByName: null });
    expect(lotRow(attendance.id)).toMatchObject({ source: 'attendance', date: d(-32), creditedDays: 1.25 });
    expect(lotRow(legacy.id)).toMatchObject({ source: 'other', status: null, creditedDays: 2 });

    // All is the requests and the adjustments; each status counts requests only.
    expect(applyCreditRequestFilters(rows, NO_FILTERS).counts).toEqual({ all: 14, pending: 1, approved: 6, rejected: 1, cancelled: 1 });

    // Approved for fewer days than were asked: the credit's days are what the row credits.
    await owner.db.update(schema.toilAccrual).set({ daysCredited: '0.50' }).where(eq(schema.toilAccrual.id, await accrualOf(w.r31)));
    expect((await screenRows(w.empCtx)).find((r) => r.requestId === w.r31)!).toMatchObject({ requestedDays: 1, creditedDays: 0.5 });

    // NOTHING ABOUT USE. The history the Assistant answers from does hold it (the credit used by an application is the
    // proof there was something to leave out); the rows that reach the browser have no such field at any depth.
    expect(JSON.stringify(await listOwnLeaveCreditHistory(w.empCtx))).toMatch(/"used":1/);
    const sent = JSON.stringify(rows);
    for (const never of ['used', 'remaining', 'usage', 'taken', 'available', 'settled', 'paid_out', 'expired', 'amount', w.L1, w.L2]) expect(sent.toLowerCase(), never).not.toContain(never);
  });

  it('filters: both days included, From after To lists nothing, counts follow the dates and ignore the status', async () => {
    const w = await statusesWorld();
    // The requests alone: what adjustments do to the counts is the test above and test/credit-request-rows-c507f512.test.ts.
    const all = (await screenRows(w.empCtx)).filter((r) => r.kind === 'request');
    expect(all, 'nine requests, one date each').toHaveLength(9);
    const ids = (rows: CreditRequestRow[]) => new Set(rows.map((r) => r.requestId));
    const run = (f: Partial<CreditRequestFilters>) => applyCreditRequestFilters(all, { ...NO_FILTERS, ...f });

    // Newest request first, whichever filter is on.
    expect(run({}).rows.map((r) => r.date)).toEqual(all.map((r) => r.date).sort().reverse());
    expect(run({ from: d(-66) }).rows.map((r) => r.date)).toEqual(run({ from: d(-66) }).rows.map((r) => r.date).sort().reverse());
    expect(run({}).counts).toEqual({ all: 9, pending: 1, approved: 6, rejected: 1, cancelled: 1 });

    // Every status shows as many rows as its number, with and without dates, and the numbers do not move with it.
    for (const dates of [{}, { from: d(-66), to: d(-50) }, { from: d(-7) }, { to: d(-60) }]) {
      const { counts } = run(dates);
      expect(counts.pending + counts.approved + counts.rejected + counts.cancelled).toBe(counts.all);
      for (const status of APPROVAL_TABS) {
        expect(run({ ...dates, status }).rows.length, `${JSON.stringify(dates)} ${status}`).toBe(counts[status]);
        expect(run({ ...dates, status }).counts).toEqual(counts);
      }
    }

    // First and last day included; a one-day range; a status inside the dates.
    expect(ids(run({ from: d(-66), to: d(-50) }).rows)).toEqual(new Set([w.r31, w.r30, w.rUsed]));
    expect(ids(run({ from: d(-65), to: d(-65) }).rows)).toEqual(new Set([w.r30]));
    expect(ids(run({ from: d(-7), to: d(-5), status: 'rejected' }).rows)).toEqual(new Set([w.rRej]));
    expect(run({ from: d(-4), to: d(-1) }).rows).toHaveLength(0);
    expect(run({ from: d(-50), to: d(-66) })).toEqual({ rows: [], counts: { all: 0, pending: 0, approved: 0, rejected: 0, cancelled: 0 } });

    // The bare address is every status and every date, and an address round-trips.
    expect(parseCreditRequestQuery({}).filters).toEqual(NO_FILTERS);
    expect(creditRequestParams({ filters: NO_FILTERS }).toString()).toBe('');
    for (const f of [NO_FILTERS, { ...NO_FILTERS, status: 'approved' as const, from: d(-66) }, { status: 'pending' as const, dayType: 'off_day' as const, year: '2025', from: d(-9), to: d(-1) }])
      expect(parseCreditRequestQuery(Object.fromEntries(creditRequestParams({ filters: f }))).filters).toEqual(f);
  });

  it('the export holds exactly the screen’s filtered rows and columns, for the session’s own person, and no used or money figure', async () => {
    const w = await statusesWorld();
    await owner.db.insert(schema.toilAccrual).values({
      tenantId: b.tenantId, employmentId: w.E, workedDate: d(-32), otMinutes: 480, daysCredited: '0.37', accrualBasis: 'hours_worked', dayType: 'rest_day',
      source: 'roster', approvedOn: noonKL(d(-31)), expiresOn: d(45),
    });
    const all = await screenRows(w.empCtx);
    const csvRows = async (qs: string, expectRows: boolean) => {
      const res = await exportGET(new Request(`http://localhost/leave/credit/export?format=csv&${qs}`));
      // An empty view is answered with a sentence, not an empty file.
      expect(res.status, qs).toBe(expectRows ? 200 : 404);
      const text = (await res.text()).replace(/^\uFEFF/, '');
      const [head, ...body] = text.trim().split(/\r?\n/);
      return { head, body, text };
    };
    sessionHolder.s = w.empCtx;
    const QUERIES = ['', 'status=approved', 'status=pending', `from=${d(-66)}&to=${d(-50)}`, `from=${d(-50)}&to=${d(-66)}`, `status=approved&to=${d(-60)}`, 'tab=cancelled', `year=${d(-32).slice(0, 4)}`, 'day=rest_day', 'day=holiday'];
    let compared = 0;
    for (const qs of QUERIES) {
      const screen = applyCreditRequestFilters(all, parseCreditRequestQuery(Object.fromEntries(new URLSearchParams(qs))).filters).rows;
      const { head, body, text } = await csvRows(qs, screen.length > 0);
      if (screen.length === 0) continue;
      compared += 1;
      expect(head).toBe('Date,Date Worked,Day Type,Requested (days),Credited / Deducted (days),Expiry Date,Approval Status,Source,Reversed by HR on');
      expect(body.map((r) => r.split(',')), qs).toEqual(screen.map((r) => [
        formatDmy(r.date),
        r.workedDate ? formatDmy(r.workedDate) : '',
        'Rest day',
        r.requestedDays == null ? '' : formatDays(r.requestedDays),
        r.creditedDays == null ? '' : csvSafeCell(formatDays(r.creditedDays)),
        r.expiresOn ? formatDmy(r.expiresOn) : '',
        r.status ? { pending: 'Pending', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' }[r.status] : '',
        { request: 'Employee Request', hr: 'HR Adjustment', roster: 'Roster', attendance: 'Attendance', other: '' }[r.source],
        r.reversedOn ? formatDmy(r.reversedOn) : '',
      ]));
      // No figure about use is anywhere in the file.
      expect(text).not.toMatch(/RM\s?\d|amountOwed|\bused\b|remaining|available/i);
    }
    expect(compared, 'non-vacuity: most of the queries above did export rows').toBeGreaterThanOrEqual(8);
    const whole = await csvRows('', true);
    expect(whole.body).toHaveLength(11);
    // The deduction keeps its minus sign, and the credit it took back names the day. In the Excel file, the one the screen
    // downloads, it is a number a spreadsheet can add up; in a CSV file every export here puts a quote before a leading minus.
    expect(whole.body.filter((r) => r.includes(",'-1.00,"))).toHaveLength(1);
    const excel = await (await exportGET(new Request('http://localhost/leave/credit/export'))).text();
    expect(excel.match(/x:num="-1\.00">-1\.00</g)).toHaveLength(1);
    expect(whole.body.filter((r) => r.endsWith(`,${formatDmy(TODAY)}`))).toHaveLength(1);
    expect((await csvRows('status=approved', true)).body.some((r) => r.includes('-1.00'))).toBe(false);
    // Paging is not a filter: a later page of the screen still exports the whole filtered list.
    expect((await csvRows('size=10&page=1', true)).body).toHaveLength(11);

    // Another person's session exports their own (none), never this employee's.
    sessionHolder.s = w.mgrCtx;
    const res = await exportGET(new Request('http://localhost/leave/credit/export?format=csv'));
    expect(res.status).toBe(404);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
// (5) THE MENU AND THE MESSAGES
// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('r389 · the My Leave menu, the renamed row, the retired link and the single plus sign', () => {
  it('the menu reads Leave Request, Approval Status, Replacement Credit Request, Leave Details, Leave Calendar, and only the credit row is toil-gated', () => {
    const self = leavePack.navNodes!.find((n) => n.group === 'main')!;
    expect(self.children.map((c) => [c.href, c.labelKey])).toEqual([
      ['/leave', 'leaveOverview'],
      // c7655244 — the application list has its own row again, directly below Leave Request.
      ['/leave/approval-status', 'leaveApprovalStatus'],
      ['/leave/credit', 'leaveCreditHistory'],
      // r404 (42e55e2b) — Leave Details is core leave and not toil-gated, which the sidebar assertions below still
      // prove (only leaveCreditHistory is named there).
      ['/leave/details', 'leaveDetails'],
      // ff39792c — Leave Calendar is core leave too, last.
      ['/leave/calendar', 'leaveCalendar'],
    ]);
    const sidebar = codeOnly(read('lib/navigation/shell-inventory.ts'));
    expect(sidebar).toContain("c.labelKey === 'leaveCreditHistory'");
    expect(sidebar).not.toContain("c.labelKey === 'leaveHistory'");
    for (const l of LOCALES) {
      const nav = cat(l).nav;
      expect(typeof nav.leaveCreditHistory, l).toBe('string');
      if (l !== 'en') expect(nav.leaveCreditHistory, `${l} is translated`).not.toBe(cat('en').nav.leaveCreditHistory);
    }
  });

  it('nav.leaveOverview reads "Leave Request" in six locales, and the mobile preview’s twin says the same', () => {
    const WAS: Record<string, string> = { en: 'Leave Overview', ms: 'Gambaran Cuti', ta: 'விடுப்பு கண்ணோட்டம்', th: 'ภาพรวมการลา', vi: 'Tổng quan nghỉ phép', zh: '休假概览' };
    const NOW: Record<string, string> = { en: 'Leave Request', ms: 'Permohonan Cuti', ta: 'விடுப்பு கோரிக்கை', th: 'คำขอลา', vi: 'Đơn xin nghỉ phép', zh: '休假申请' };
    for (const l of LOCALES) {
      const m = cat(l);
      expect(m.nav.leaveOverview, l).toBe(NOW[l]);
      expect(m.nav.leaveOverview, `${l} changed`).not.toBe(WAS[l]);
      expect(m.mobilePreview.leave.overview, `${l} mobile preview follows the menu`).toBe(m.nav.leaveOverview);
      // Vietnamese avoids repeating the Request leave button's wording.
      if (l === 'vi') expect(m.nav.leaveOverview).not.toBe(m.leave.requestLeave);
    }
    // c507f512 — the page's own title follows the menu now.
    for (const l of LOCALES) expect(cat(l).leave.myAbsenceTitle, l).toBe(cat(l).nav.leaveOverview);
  });

  it('the trigger draws ONE plus: the icon stays, and no locale’s label starts with "+"', () => {
    const dialog = codeOnly(read('components/leave/replacement-leave-request-dialog.tsx'));
    expect(dialog).toContain('<Plus className="size-4" />');
    expect(dialog).toContain("{t('trigger')}");
    for (const l of LOCALES) {
      const trigger: string = cat(l).replacementRequest.trigger;
      expect(trigger.trim().startsWith('+'), `${l}: "${trigger}"`).toBe(false);
      expect(trigger.length, l).toBeGreaterThan(3);
    }
    // 2af612d5 (decision D2) — the button reads Apply Credit, and the form it opens says the same, in every language.
    expect(cat('en').replacementRequest.trigger).toBe('Apply Credit');
    for (const l of LOCALES) expect(cat(l).replacementRequest.title, l).toBe(cat(l).replacementRequest.trigger);
  });

  it('the old list’s four headings are retired in place in all six, and nothing renders them', () => {
    for (const l of LOCALES) {
      const tbl = cat(l).replacementRequest.table;
      for (const k of ['myRequests', 'noRequests', 'statusHeading', 'submittedOn']) expect(tbl[k], `${l}.${k}`).toMatch(/^\[retired r389 —/);
    }
    for (const f of ['app/leave/credit/page.tsx', 'components/leave/leave-credit-history.tsx', 'components/leave/leave-credit-request-table.tsx'])
      for (const k of ['myRequests', 'noRequests', 'statusHeading', 'submittedOn']) expect(codeOnly(read(f)), `${f} renders ${k}`).not.toContain(`'table.${k}'`);
  });

  it('every leaveCreditHistory key exists in six locales, and all are translated', () => {
    const flat = (o: Record<string, unknown>, p = ''): [string, string][] =>
      Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v as Record<string, unknown>, `${p}${k}.`) : [[`${p}${k}`, String(v)] as [string, string]]));
    const en = new Map(flat(cat('en').leaveCreditHistory));
    expect(en.size).toBeGreaterThan(45);
    for (const l of LOCALES.slice(1)) {
      const other = new Map(flat(cat(l).leaveCreditHistory));
      expect([...other.keys()].sort(), l).toEqual([...en.keys()].sort());
      for (const [k, v] of en) expect(other.get(k), `${l}:${k} is still English`).not.toBe(v);
    }
    // And every key the page, the island and the export render exists (a MISSING_MESSAGE passes tsc).
    const used = new Set<string>();
    // (The actions file binds `t` to two namespaces in two functions, so its two keys are named instead.)
    for (const f of ['app/leave/credit/page.tsx', 'components/leave/leave-credit-history.tsx', 'app/leave/credit/export/route.ts']) {
      const src = codeOnly(read(f));
      for (const m of src.matchAll(/\bt\('([^']+)'/g)) used.add(m[1]);
    }
    for (const k of ['cancelNotPending', 'cancelledToast']) used.add(k);
    expect(used.size).toBeGreaterThan(30);
    for (const k of used) expect(en.has(k), `leaveCreditHistory.${k} is rendered but missing`).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
// (6) THE SUBMIT STAYS ON THE SCREEN
// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('c507f512 · a request sent from the form returns to Replacement Credit Request, where it is listed', () => {
  it('on success with the confirmation and the new row, and on error with the reason', async () => {
    await setToilPolicy(
      admin,
      POLICY(b.companyId, { extendedHoursEnabled: true, extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0 }),
    );
    const emp = await hire('Aisyah Submit');
    const empCtx = await ctxFor(emp, 'employee');
    const worked = d(-2);
    await setRestDay(adminCtx(b), { employmentId: emp.employmentId, shiftDate: worked });
    await recordWorkedHours(adminCtx(b), emp.employmentId, [{ workedDate: worked, days: 1 }]);
    sessionHolder.s = empCtx;
    const en = cat('en');
    const form = (reason: string) => {
      const f = new FormData();
      f.append('workedDate', worked);
      f.append('dayType', 'rest_day');
      f.append('claimStart', '09:00');
      f.append('claimEnd', '17:00');
      f.set('reason', reason);
      return f;
    };

    const ok = new URL(await redirectOf(() => submitLeaveCreditRequestAction(form('Covered the stocktake'))), 'http://x');
    expect(ok.pathname).toBe('/leave/credit');
    expect(ok.searchParams.get('toast')).toBe(en.replacementRequest.submittedToast);
    expect(revalidateMock.mock.calls.map((c) => c[0])).toEqual(expect.arrayContaining(['/leave', '/leave/credit']));
    // The address it lands on shows the new request: no status or date is chosen, so nothing can hide it.
    const landed = parseCreditRequestQuery(Object.fromEntries(ok.searchParams)).filters;
    expect(applyCreditRequestFilters(await screenRows(empCtx), landed).rows.map((r) => [r.workedDate, r.status])).toEqual([[worked, 'pending']]);

    const bad = new URL(await redirectOf(() => submitLeaveCreditRequestAction(form('   '))), 'http://x');
    expect(bad.pathname).toBe('/leave/credit');
    expect(bad.searchParams.get('error')).toBe(en.replacementRequest.table.reasonRequired);
  });

  it('2af612d5: when the permission went while the form was open, nothing is written and the screen says why', async () => {
    const emp = await hire('Aisyah Late');
    const empCtx = await ctxFor(emp, 'employee');
    const worked = d(-2);
    await setRestDay(adminCtx(b), { employmentId: emp.employmentId, shiftDate: worked });
    await recordWorkedHours(adminCtx(b), emp.employmentId, [{ workedDate: worked, days: 1 }]);
    sessionHolder.s = empCtx;
    const form = (dayType = 'rest_day') => {
      const f = new FormData();
      f.append('workedDate', worked);
      f.append('dayType', dayType);
      f.append('claimStart', '09:00');
      f.append('claimEnd', '17:00');
      f.set('reason', 'Covered the stocktake');
      return f;
    };
    const requests = () => owner.db.select({ id: schema.replacementLeaveRequest.id }).from(schema.replacementLeaveRequest).where(eq(schema.replacementLeaveRequest.employmentId, emp.employmentId));
    const chosen = (mode: Record<string, unknown>) =>
      setToilPolicy(admin, POLICY(b.companyId, { extendedHoursEnabled: true, extendedHalfDayMinutes: 240, extendedFullDayMinutes: 480, extendedBreakMinutes: 0, extendedGraceMinutes: 0, ...mode }));

    for (const [why, gone] of [
      ['employees may not ask', { employeeRequestEnabled: false }],
      ['the company stopped using it', { enabled: false }],
      ['this employee is not chosen', { requestEligibility: { departmentIds: [b.deptB] } }],
    ] as const) {
      await chosen(gone);
      expect(await redirectOf(() => submitLeaveCreditRequestAction(form())), why).toBe('/leave/credit?refused=1');
      expect(await requests(), why).toEqual([]);
    }
    // Asked again with the permission back, the same form goes through: the refusal was about the permission and nothing else.
    await chosen({ requestEligibility: null });
    expect(new URL(await redirectOf(() => submitLeaveCreditRequestAction(form())), 'http://x').searchParams.has('toast')).toBe(true);
    expect(await requests()).toHaveLength(1);
    // A refusal about the date itself is still the service's own answer: this employee may ask, but that day was no holiday.
    const wrongDay = new URL(await redirectOf(() => submitLeaveCreditRequestAction(form('holiday'))), 'http://x');
    expect(wrongDay.searchParams.has('refused')).toBe(false);
    expect(wrongDay.searchParams.get('error')).toBeTruthy();
    expect(await requests()).toHaveLength(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
// (8) REQUESTED AND ADJUSTED (2af612d5)
// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('2af612d5 · the days asked for, HR’s adjustments, and whose they are', () => {
  const rowOf = async (ctx: SessionContext, workedDate: string) => (await screenRows(ctx)).find((r) => r.workedDate === workedDate && r.kind === 'request')!;

  it('Requested stays what was asked when approval reads attendance again, and is a dash when nothing recorded it', async () => {
    const { emp, empCtx, mgrCtx } = await managed('Aisyah Asked', 'Mahmud Rereads');
    const both = await claim(empCtx, emp.employmentId, [d(-20)]);
    const two = await claim(empCtx, emp.employmentId, [d(-22), d(-23)]);
    expect((await rowOf(empCtx, d(-20))).requestedDays).toBe(1);
    // The clocking is corrected before the approval, so approval finds half a day where a whole one was asked.
    await correctClocks(emp.employmentId, d(-20), { out: '12:00:00' });
    await correctClocks(emp.employmentId, d(-22), { out: '12:00:00' });
    await decideReplacementLeaveRequest(mgrCtx, { requestId: both, decision: 'approved' });
    await decideReplacementLeaveRequest(mgrCtx, { requestId: two, decision: 'approved' });

    // NON-VACUITY: the stored line really was overwritten with the smaller figure.
    const [stored] = await owner.db.select({ days: schema.replacementLeaveRequestDate.days }).from(schema.replacementLeaveRequestDate).where(eq(schema.replacementLeaveRequestDate.requestId, both));
    expect(Number(stored.days)).toBe(0.5);
    expect(await rowOf(empCtx, d(-20))).toMatchObject({ status: 'approved', requestedDays: 1, creditedDays: 0.5 });
    // Two dates and only their total was recorded: which date asked for what is not known once one of them moved.
    expect(await rowOf(empCtx, d(-22))).toMatchObject({ requestedDays: null, creditedDays: 0.5 });
    expect(await rowOf(empCtx, d(-23))).toMatchObject({ requestedDays: null, creditedDays: 1 });

    // An approved request nothing recorded (its events never existed): a dash, not the approved figure.
    const [bare] = await owner.db.insert(schema.replacementLeaveRequest)
      .values({ tenantId: b.tenantId, employmentId: emp.employmentId, unit: 'day', totalDays: '0.37', submittedOn: d(-29), status: 'approved', decidedAt: noonKL(d(-28)) }).returning({ id: schema.replacementLeaveRequest.id });
    await owner.db.insert(schema.replacementLeaveRequestDate).values({ tenantId: b.tenantId, requestId: bare.id, subjectEmploymentId: emp.employmentId, workedDate: d(-30), days: '0.37', eligibleMinutes: 178, workedDayKind: 'rest_day' });
    expect((await rowOf(empCtx, d(-30))).requestedDays).toBeNull();
  });

  it('a reversal names who took the credit back and why, to the person whose credit it was and to nobody else', async () => {
    const { emp, empCtx, mgrCtx } = await managed('Aisyah Reversed', 'Mahmud Sees');
    const hana = await hire('Hana Reverses');
    const hanaCtx = { ...(await ctxFor(hana, 'hr_admin')), grants: [{ role: 'hr_admin' as const, companyId: b.companyId }] };
    await setRestDay(adminCtx(b), { employmentId: emp.employmentId, shiftDate: d(-31) });
    const granted = await grantLeaveCredit(hanaCtx, { employmentId: emp.employmentId, workedDate: d(-31), days: 1, reason: 'Stocktake', expiresOn: d(60), today: TODAY });
    await reverseLeaveCredit(hanaCtx, { accrualId: granted.accrualId, reason: 'Entered for the wrong date', today: TODAY });

    const rows = await screenRows(empCtx);
    // One day, so the deduction stands above the credit it took back.
    expect(rows.map((r) => [r.rowId, r.kind, r.creditedDays, r.reversedOn])).toEqual([[`${granted.accrualId}:reversal`, 'deduction', -1, null], [granted.accrualId, 'credit', 1, TODAY]]);
    expect(rows[0]).toMatchObject({ reason: 'Entered for the wrong date', actedByName: 'Hana Reverses', actedOn: TODAY, workedDate: d(-31), dayType: 'rest_day', reverses: { days: 1, on: TODAY } });
    expect(rows[1]).toMatchObject({ reason: 'Stocktake', actedByName: 'Hana Reverses' });

    // The manager and the HR administrator can read the credit and its events, and their own screens hold none of it.
    for (const ctx of [mgrCtx, hanaCtx]) {
      expect((await withTenant(ctx, (tx) => tx.select({ id: schema.toilAccrual.id }).from(schema.toilAccrual).where(eq(schema.toilAccrual.id, granted.accrualId)))).length).toBe(1);
      expect(await ownCreditScreenFacts(ctx)).toEqual({ grants: [], adjustments: [], submissions: [] });
    }
    // Another company, another tenant, and a login with no person.
    const b2 = await seedBase();
    await setModule(b2.tenantId, 'toil', 'active');
    const dina = await hire('Dina Other Tenant', b2);
    const dinaCtx = await ctxFor(dina, 'employee', b2, (await entitledCtx(b2)).entitlements);
    expect(await ownCreditScreenFacts(dinaCtx)).toEqual({ grants: [], adjustments: [], submissions: [] });
    expect(await ownCreditScreenFacts({ ...empCtx, personId: undefined })).toEqual({ grants: [], adjustments: [], submissions: [] });

    // Whoever reversed it has no person any more: the row stays, without a name.
    await owner.db.update(schema.appUser).set({ personId: null }).where(eq(schema.appUser.id, hanaCtx.userId!));
    expect((await screenRows(empCtx))[0]).toMatchObject({ kind: 'deduction', actedByName: null, reason: 'Entered for the wrong date' });
  });

  it('HR’s older hand-made adjustments are listed with their sign; the system’s own, another type’s and a credit’s own rows are not', async () => {
    const { emp, empCtx, mgrCtx } = await managed('Aisyah Older', 'Mahmud Older');
    const hana = await hire('Hana Older');
    const hanaCtx = await ctxFor(hana, 'hr_admin');
    // A credit, so the replacement type and a real pair of ledger rows (the credit's and its reversal's) exist.
    const rq = await claim(empCtx, emp.employmentId, [d(-10)]);
    await decideReplacementLeaveRequest(mgrCtx, { requestId: rq, decision: 'approved' });
    await reverseLeaveCredit(admin, { accrualId: await accrualOf(rq), reason: 'Entered twice', today: TODAY });
    const RL = await replacementTypeId();
    const entry = (over: Partial<typeof schema.leaveLedger.$inferInsert>) => ({ tenantId: b.tenantId, employmentId: emp.employmentId, leaveTypeId: RL, entryType: 'adjustment' as const, days: '1.00', effectiveOn: '2025-02-01', ...over });
    const [plus, minus] = await owner.db.insert(schema.leaveLedger).values([
      entry({ days: '2.00', reason: 'Opening credit' }), entry({ days: '-0.37', effectiveOn: '2025-02-03', reason: 'Counted twice' }),
      // Not HR's hand, not this leave type, not an adjustment, nothing at all.
      entry({ days: '-1.00', reason: 'sys:carry_forward_expiry' }), entry({ days: '1.00', reason: 'sys:policy_recalc:x' }), entry({ days: '1.00', reason: 'sys:something_new' }),
      entry({ leaveTypeId: b.annualLeaveTypeId, reason: 'Annual, not replacement' }), entry({ entryType: 'accrual', days: '1.00' }), entry({ days: '0.00', reason: 'Nothing' }),
      // Somebody else's, whom the HR administrator and the manager may read.
      entry({ employmentId: hana.employmentId, reason: 'Hana’s own' }),
    ]).returning({ id: schema.leaveLedger.id });

    const old = (await screenRows(empCtx)).filter((r) => r.workedDate == null);
    expect(old.map((r) => [r.rowId, r.kind, r.creditedDays, r.date, r.reason, r.source, r.status])).toEqual([
      [minus.id, 'deduction', -0.37, '2025-02-03', 'Counted twice', 'hr', null], [plus.id, 'credit', 2, '2025-02-01', 'Opening credit', 'hr', null],
    ]);
    expect(await ownCreditScreenFacts(mgrCtx)).toMatchObject({ adjustments: [] });
    expect((await ownCreditScreenFacts(hanaCtx)).adjustments.map((a) => a.reason)).toEqual(['Hana’s own']);
    // Listed in All, and not once a year, a day type or a date is chosen.
    const rows = await screenRows(empCtx);
    expect(applyCreditRequestFilters(rows, NO_FILTERS).rows).toHaveLength(4);
    for (const f of [{ year: '2025' }, { dayType: 'rest_day' as const }, { from: '2025-01-01' }]) expect(applyCreditRequestFilters(rows, { ...NO_FILTERS, ...f }).rows.filter((r) => r.workedDate == null), JSON.stringify(f)).toEqual([]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────────────
// (7) MIGRATION 0512 — THE DECIDER'S NAME, FOR THE REQUEST'S OWNER ONLY
// ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe('r389 · migration 0512: the approver’s name reaches the request’s owner and nobody else', () => {
  const deciders = (ctx: SessionContext, ids: string[]) =>
    withTenant(ctx, async (tx) =>
      (await tx.execute(sql`SELECT request_id, decided_by_name FROM app.own_replacement_request_deciders(${`{${ids.join(',')}}`}::uuid[]) ORDER BY request_id`)) as unknown as {
        request_id: string;
        decided_by_name: string | null;
      }[],
    );

  it('the owner sees who approved and who rejected; RLS alone would not tell them; nobody else gets a row', async () => {
    const { emp, empCtx, mgrCtx } = await managed('Aisyah Named', 'Daniel Tan');
    const rA = await claim(empCtx, emp.employmentId, [d(-12)]);
    await decideReplacementLeaveRequest(mgrCtx, { requestId: rA, decision: 'approved', note: 'Approved — month-end closing.' });
    const rR = await claim(empCtx, emp.employmentId, [d(-13)]);
    await decideReplacementLeaveRequest(mgrCtx, { requestId: rR, decision: 'rejected', note: 'Rostered that day.' });
    const rP = await claim(empCtx, emp.employmentId, [d(-14)]);
    const all = [rA, rR, rP];

    // NON-VACUITY: the plain join, run as the employee through RLS, yields no name — which is the whole reason
    // the function exists. (app_user is tenant-readable; the decider's PERSON row is what RLS withholds.)
    const viaRls = await withTenant(empCtx, (tx) =>
      tx
        .select({ name: schema.person.fullName })
        .from(schema.replacementLeaveRequest)
        .innerJoin(schema.appUser, eq(schema.appUser.id, schema.replacementLeaveRequest.decidedByUserId))
        .innerJoin(schema.person, eq(schema.person.id, schema.appUser.personId))
        .where(eq(schema.replacementLeaveRequest.id, rA)),
    );
    expect(viaRls, 'RLS hides the decider’s person row from the employee').toEqual([]);
    // …while the decider's login IS recorded on the request.
    expect((await owner.db.select().from(schema.replacementLeaveRequest).where(eq(schema.replacementLeaveRequest.id, rA)))[0].decidedByUserId).toBe(mgrCtx.userId);

    // The owner: both decided requests named, the pending one absent.
    expect(await deciders(empCtx, all)).toEqual(
      [
        { request_id: rA, decided_by_name: 'Daniel Tan' },
        { request_id: rR, decided_by_name: 'Daniel Tan' },
      ].sort((a, b) => (a.request_id < b.request_id ? -1 : 1)),
    );
    // …and the history carries it to the View panel.
    const lines = await listOwnLeaveCreditHistory(empCtx);
    expect(lines.find((l) => l.requestId === rA)!.decidedByName).toBe('Daniel Tan');
    expect(lines.find((l) => l.requestId === rR)!.decidedByName).toBe('Daniel Tan');
    expect(lines.find((l) => l.requestId === rP)!.decidedByName).toBeNull();

    // The decider himself — a manager who CAN read the report's request through RLS — gets nothing: not his.
    expect((await withTenant(mgrCtx, (tx) => tx.select({ id: schema.replacementLeaveRequest.id }).from(schema.replacementLeaveRequest).where(eq(schema.replacementLeaveRequest.id, rA)))).length).toBe(1);
    expect(await deciders(mgrCtx, all)).toEqual([]);
    // A manager of somebody else, and another employee of the same company.
    const other = await managed('Bala Elsewhere', 'Chong Other Manager');
    expect(await deciders(other.mgrCtx, all)).toEqual([]);
    expect(await deciders(other.empCtx, all)).toEqual([]);
    // An HR administrator (who reads names through RLS anyway): no administrator branch.
    expect(await deciders(admin, all)).toEqual([]);
    // A different tenant, even holding the ids.
    const b2 = await seedBase();
    await setModule(b2.tenantId, 'toil', 'active');
    const admin2 = await entitledCtx(b2);
    const dina = await hire('Dina Other Tenant', b2);
    expect(await deciders(await ctxFor(dina, 'employee', b2, admin2.entitlements), all)).toEqual([]);
    // No user in the session.
    expect(await deciders({ ...empCtx, userId: undefined }, all)).toEqual([]);

    // SEARCH_PATH: a TEMP app_user table that names the owner's person cannot stand in for the real one.
    const shadowed = await withTenant(other.empCtx, async (tx) => {
      await tx.execute(sql`CREATE TEMP TABLE app_user (id uuid, tenant_id uuid, person_id uuid) ON COMMIT DROP`);
      await tx.execute(sql`INSERT INTO pg_temp.app_user VALUES (${other.empCtx.userId}::uuid, ${b.tenantId}::uuid, ${emp.personId}::uuid)`);
      return tx.execute(sql`SELECT request_id FROM app.own_replacement_request_deciders(${`{${all.join(',')}}`}::uuid[])`);
    });
    expect(shadowed as unknown as unknown[]).toEqual([]);
  });

  it('is SECURITY DEFINER, STABLE, with a pinned search_path, revoked from PUBLIC and granted to ai_hr_app; journal idx 512', async () => {
    const rows = (await owner.db.execute(sql`
      SELECT p.proname, p.prosecdef, p.proconfig, p.provolatile,
             pg_get_function_result(p.oid) AS result, pg_get_function_identity_arguments(p.oid) AS args,
             has_function_privilege('ai_hr_app', p.oid, 'EXECUTE') AS app_exec,
             EXISTS (SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee = 0) AS public_exec
        FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'app' AND p.proname = 'own_replacement_request_deciders'`)) as unknown as Record<string, unknown>[];
    expect(rows).toEqual([
      {
        proname: 'own_replacement_request_deciders',
        prosecdef: true,
        proconfig: ['search_path=pg_catalog, public, pg_temp'],
        provolatile: 's',
        result: 'TABLE(request_id uuid, decided_by_name text)',
        args: 'p_request_ids uuid[]',
        app_exec: true,
        public_exec: false,
      },
    ]);
    // Every relation in the body is schema-qualified (0312's rule), proven on the text, not assumed.
    const body = read('db/migrations/0512_own_replacement_request_deciders.sql').split('AS $$')[1]?.split('$$;')[0] ?? '';
    expect(body.length, 'the function body was found').toBeGreaterThan(300);
    const relations = [...body.matchAll(/\b(?:FROM|JOIN)\s+([\w.]+)/g)].map((m) => m[1]);
    expect(relations.length).toBeGreaterThanOrEqual(5);
    expect(relations.filter((r) => !r.startsWith('public.'))).toEqual([]);
    // The journal: idx 512, and a `when` above 0511's on the sibling branch (1791210418875).
    const journal = JSON.parse(read('db/migrations/meta/_journal.json')) as { entries: { idx: number; when: number; tag: string }[] };
    const entry = journal.entries.find((e) => e.tag === '0512_own_replacement_request_deciders')!;
    expect(entry.idx).toBe(512);
    expect(entry.when).toBeGreaterThan(1791210418875);
  });
});
