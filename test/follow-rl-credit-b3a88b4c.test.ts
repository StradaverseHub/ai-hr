/**
 * Board b3a88b4c — "FOLLOW RL CREDIT", against a real database: who sees Replacement Leave and may use it.
 *
 *  - NOT TICKED, nothing changes: the type's own conditions decide, and no statement of this feature runs.
 *  - TICKED, one answer everywhere: the apply menu (web and mobile), the on-behalf map, the balances, Home, My Leave, the
 *    Employee Assignment overview, the balance inquiry, a submission and an edit. An employee has the type when their own
 *    company selects them under Replacement Credit, or when they already hold days or have an application that has not ended.
 *  - The type's own conditions rest while the box is ticked, and return when it is unticked or the add-on is switched off.
 *  - Credits are worked out, added, used, expired and reversed as before.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { checkIn, checkOut } from '../core/attendance';
import { readEmployeeHomeTimeOff } from '../core/employee-home-time-off';
import {
  InsufficientLeaveBalanceOnSubmitError,
  LeaveIneligibleError,
  ReplacementLeaveNotAssignedError,
  decideLeave,
  editLeaveRequest,
  requestLeave,
} from '../core/leave';
import { submitMobileLeave } from '../core/mobile-leave-command';
import { myLeaveDashboard } from '../core/my-leave';
import {
  eligibleLeaveTypeIdsFor,
  employeeAssignmentOverviewFor,
  leaveEntitlementBreakdown,
  leaveBalanceInquiryMembership,
  leaveBalances,
  listEligibleLeaveTypesFor,
} from '../core/read';
import { saveReplacementRequestSelection, setReplacementCreditInUse } from '../core/replacement-credit-settings';
import { replacementLeaveAudienceTx } from '../core/replacement-leave-link';
import { decideReplacementLeaveRequest, submitReplacementLeaveRequest } from '../core/replacement-request';
import { setRestDay } from '../core/roster';
import { reverseLeaveCredit, runToilExpiry, setToilPolicy } from '../core/toil';
import { closeAll, entitledCtx, migrateTestDb, owner, setModule } from './harness';
import { explainLeaveSummary } from '../lib/leave-summary-explain';
import { FRAME, TODAY, balanceOf, buildWorld, credit, credits, follow, ledger, ownConditions, toilInput, worked, type Who, type World } from './helpers/follow-rl-credit';
import { addDays } from './helpers/leave-booking-frame';
import { observeStatements } from './helpers/statement-observer';

const EVERYONE: Who[] = ['ada', 'ben', 'cho', 'dee', 'eve'];
let w: World;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => { w = await buildWorld(); });

/** Every place that decides whether one employee has the leave type, each asked on its own. */
async function places(who: Who): Promise<Record<string, boolean>> {
  const { ctx, rl } = w, employmentId = w.id[who], self = w.self[who];
  const names = (rows: { id: string }[]) => rows.some((r) => r.id === rl);
  const cards = (rows: { leaveTypeId: string }[]) => rows.some((r) => r.leaveTypeId === rl);
  const home = await readEmployeeHomeTimeOff(self, employmentId, 'en');
  return {
    'HR menu': names(await listEligibleLeaveTypesFor(ctx, employmentId)),
    'own menu, web and mobile': names(await listEligibleLeaveTypesFor(self, employmentId, 'en')),
    'on-behalf map': ((await eligibleLeaveTypeIdsFor(ctx, Object.values(w.id)))[employmentId] ?? []).includes(rl),
    'HR balances': cards(await leaveBalances(ctx, employmentId)),
    'own balances': cards(await leaveBalances(self, employmentId, 'en')),
    'Home balances': home.balances.some((x) => x.id === rl),
    'My Leave': cards((await myLeaveDashboard(self, employmentId, { today: TODAY })).cards),
    'Employee Assignment overview': (await employeeAssignmentOverviewFor(ctx, { employmentId, asOf: TODAY }))!.find((r) => r.leaveTypeId === rl)!.eligible,
    'balance inquiry': cards(await leaveBalanceInquiryMembership(ctx, [employmentId], TODAY, 'en')),
  };
}
/** Who has the type, by name; every place must agree about each of them. HR's balance inquiry also lists a type the employee
 *  has records of (a credit that was reversed or has expired), as it does for every leave type. */
async function whoHas(): Promise<Who[]> {
  const out: Who[] = [];
  for (const who of EVERYONE) {
    const answers = await places(who);
    const [first] = Object.values(answers);
    const records = (await ledger(w.id[who], w.rl)).length > 0;
    expect(answers, `${who}: every place gives one answer`).toEqual(Object.fromEntries(Object.keys(answers).map((k) => [k, first || (records && k === 'balance inquiry')])));
    if (first) out.push(who);
  }
  return out;
}
const apply = (who: Who, over: { leaveTypeId?: string; ctx?: SessionContext; startDate?: string; endDate?: string } = {}) =>
  requestLeave(over.ctx ?? w.self[who], {
    employmentId: w.id[who], leaveTypeId: over.leaveTypeId ?? w.rl, startDate: over.startDate ?? FRAME.monday, endDate: over.endDate ?? over.startDate ?? FRAME.monday, today: FRAME.applyOn,
  });

describe('the box is not ticked', () => {
  it('the leave type starts unticked, its own conditions decide in every place, and Replacement Credit is never asked', async () => {
    expect((await owner.db.select({ follows: schema.leaveType.followReplacementCredit }).from(schema.leaveType)).every((t) => t.follows === false)).toBe(true);
    expect(await whoHas(), 'no condition: everybody').toEqual(EVERYONE);
    const seen = await observeStatements(() => listEligibleLeaveTypesFor(w.ctx, w.id.ada));
    expect(seen.statements.length).toBeGreaterThan(0);
    expect(seen.statements.filter((s) => /toil_policy|toil_request_member/.test(s.sql))).toEqual([]);

    await ownConditions(w);
    expect(await whoHas(), 'a condition nobody meets: nobody, whatever Replacement Credit says').toEqual([]);
    await expect(apply('ada')).rejects.toBeInstanceOf(LeaveIneligibleError);
    await expect(apply('ada')).rejects.not.toBeInstanceOf(ReplacementLeaveNotAssignedError);
  });
});

describe('the box is ticked', () => {
  beforeEach(async () => { await ownConditions(w); await follow(w); });

  it('only whom their own company selects has the type, in every place; its own conditions are not asked', async () => {
    expect(await whoHas()).toEqual(['ada']);
    // The other two companies: requests are off in one (D5), Replacement Credit is not used in the other.
    await setToilPolicy(w.ctx, toilInput(w.companies.quiet));
    expect(await whoHas(), 'requests switched on: an older settings row with no choice means everyone of that company').toEqual(['ada', 'dee']);
    await setReplacementCreditInUse(w.ctx, { companyId: w.companies.asks, inUse: false });
    expect(await whoHas(), 'a company that stopped selects nobody').toEqual(['dee']);
  });

  it('an older saved choice of who may ask is honoured, and names of another company mean nothing in this one', async () => {
    await owner.db.update(schema.toilPolicy).set({ requestSelectionMode: null, requestCriteria: null, requestEligibility: { employmentIds: [w.id.ben, w.id.eve] } }).where(eq(schema.toilPolicy.companyId, w.companies.asks));
    await owner.db.delete(schema.toilRequestMember);
    expect(await whoHas()).toEqual(['ben']);
  });

  it('a credit keeps the type: HR adds one for somebody not selected, or in a company with requests off', async () => {
    await credit(w, 'cho');
    await credit(w, 'dee');
    expect(await whoHas()).toEqual(['ada', 'cho', 'dee']);
    // Ada is taken off the list after a credit, and keeps it too; Ben, who never had one, does not appear.
    await credit(w, 'ada', 1);
    await saveReplacementRequestSelection(w.ctx, { companyId: w.companies.asks, selection: { mode: 'named', ops: [{ kind: 'remove', employmentIds: [w.id.ada] }, { kind: 'add', employmentIds: [w.id.ben] }] }, today: TODAY });
    expect(await whoHas()).toEqual(['ada', 'ben', 'cho', 'dee']);
    await saveReplacementRequestSelection(w.ctx, { companyId: w.companies.asks, selection: { mode: 'named', ops: [{ kind: 'remove', employmentIds: [w.id.ben] }, { kind: 'add', employmentIds: [w.id.cho] }] }, today: TODAY });
    expect(await whoHas()).toEqual(['ada', 'cho', 'dee']);
  });

  it('a submission gives the same answer on the web, in the mobile app and on behalf; the balance is still asked', async () => {
    // The app judges on the real day, so its leave is for the latest weekday, which is never in a leave year not yet open.
    let recent = TODAY;
    while ([0, 6].includes(new Date(`${recent}T00:00:00Z`).getUTCDay())) recent = addDays(recent, -1);
    const mobile = (who: Who, n: number) => submitMobileLeave(w.self[who], w.id[who], {
      requestId: `00000000-0000-4000-8000-00000000000${n}`, leaveTypeId: w.rl, startDate: recent, endDate: recent, durationType: 'full_day',
    });
    for (const attempt of [() => apply('ben'), () => apply('ben', { ctx: w.ctx }), () => mobile('ben', 1)]) {
      await expect(attempt()).rejects.toBeInstanceOf(ReplacementLeaveNotAssignedError);
    }
    // Selected and without a day: allowed to ask, refused for the balance, exactly as before.
    await expect(apply('ada')).rejects.toBeInstanceOf(InsufficientLeaveBalanceOnSubmitError);
    await expect(mobile('ada', 2)).rejects.toBeInstanceOf(InsufficientLeaveBalanceOnSubmitError);
    expect(await owner.db.select().from(schema.leaveRequest)).toEqual([]);

    await credit(w, 'cho');
    const own = await apply('cho');
    expect(own.leaveRequestId).toBeTruthy();
    await decideLeave(w.ctx, { leaveRequestId: own.leaveRequestId, decision: 'approved' });
    expect(await balanceOf(w.id.cho, w.rl)).toBe(0);
    expect((await credits(w.id.cho)).map((c) => [c.status, Number(c.daysTaken)])).toEqual([['taken', 1]]);
    // The day is used, the leave has not been taken yet: Cho still has the type, so the leave can be seen and cancelled.
    expect(await whoHas()).toEqual(['ada', 'cho']);
    await withTenant(w.ctx, async (tx) => {
      const on = (asOf: string) => replacementLeaveAudienceTx(tx, { leaveTypeIds: new Set([w.rl]), employmentIds: Object.values(w.id), asOf });
      expect((await on(FRAME.monday)).has(w.rl, w.id.cho), 'on its last day').toBe(true);
      expect((await on(addDays(FRAME.monday, 1))).has(w.rl, w.id.cho), 'once it has ended').toBe(false);
    });
  });

  it('an application of another type cannot be changed into Replacement Leave by somebody who may not use it', async () => {
    await owner.db.insert(schema.leaveLedger).values([w.id.ben, w.id.ada].map((employmentId) => ({ tenantId: w.b.tenantId, employmentId, leaveTypeId: w.b.annualLeaveTypeId, entryType: 'accrual', days: '10', effectiveOn: `${FRAME.monday.slice(0, 4)}-01-01` })) as never);
    const change = async (who: Who) => {
      const { leaveRequestId } = await apply(who, { leaveTypeId: w.b.annualLeaveTypeId });
      return editLeaveRequest(w.self[who], { leaveRequestId, leaveTypeId: w.rl, startDate: FRAME.monday, endDate: FRAME.monday, today: FRAME.applyOn });
    };
    await expect(change('ben')).rejects.toBeInstanceOf(ReplacementLeaveNotAssignedError);
    await expect(change('ada')).rejects.toBeInstanceOf(InsufficientLeaveBalanceOnSubmitError);
    await credit(w, 'cho');
    await owner.db.insert(schema.leaveLedger).values({ tenantId: w.b.tenantId, employmentId: w.id.cho, leaveTypeId: w.b.annualLeaveTypeId, entryType: 'accrual', days: '10', effectiveOn: `${FRAME.monday.slice(0, 4)}-01-01` } as never);
    await change('cho');
    expect((await owner.db.select().from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, w.id.cho))).map((r) => r.leaveTypeId)).toEqual([w.rl]);
  });

  it('a credit waiting for approval adds nothing; approval adds it; reversal and expiry take it back as before', async () => {
    const day = worked(3);
    await setRestDay(w.ctx, { employmentId: w.id.ada, shiftDate: day });
    await checkIn(w.ctx, { employmentId: w.id.ada, date: day, time: '08:00:00' });
    await checkOut(w.ctx, { employmentId: w.id.ada, date: day, time: '17:00:00' });
    const asked = await submitReplacementLeaveRequest(w.self.ada, { employmentId: w.id.ada, unit: 'day', lines: [{ workedDate: day, days: 1 }], today: TODAY });
    expect(await balanceOf(w.id.ada, w.rl)).toBe(0);
    const waiting = (await myLeaveDashboard(w.self.ada, w.id.ada, { today: TODAY })).cards.find((c) => c.leaveTypeId === w.rl)!;
    expect(waiting, 'the card shows 0.00, not "no entitlement"').toMatchObject({ fromCredits: true, takenOnly: false, balance: 0, canApplyFor: 0 });
    await decideReplacementLeaveRequest(w.ctx, { requestId: asked.requestId, decision: 'approved' });
    expect(await balanceOf(w.id.ada, w.rl)).toBe(1);
    expect((await myLeaveDashboard(w.self.ada, w.id.ada, { today: TODAY })).cards.find((c) => c.leaveTypeId === w.rl)).toMatchObject({ balance: 1, canApplyFor: 1 });

    // Cho is not selected: the one credit is what keeps the type, and once it is reversed or has expired it is gone.
    await credit(w, 'cho');
    await reverseLeaveCredit(w.ctx, { accrualId: (await credits(w.id.cho))[0].id, reason: 'Entered for the wrong person' });
    expect(await balanceOf(w.id.cho, w.rl)).toBe(0);
    expect(await whoHas()).toEqual(['ada']);
    await credit(w, 'dee', 1);
    expect(await whoHas()).toEqual(['ada', 'dee']);
    const [lot] = await credits(w.id.dee);
    await runToilExpiry(w.ctx, { today: addDays(lot.expiresOn!, 1) });
    expect(await balanceOf(w.id.dee, w.rl)).toBe(0);
    expect(await whoHas()).toEqual(['ada']);
  });

  it('days from before stay and keep the type, whatever gave them', async () => {
    await owner.db.insert(schema.leaveLedger).values({ tenantId: w.b.tenantId, employmentId: w.id.eve, leaveTypeId: w.rl, entryType: 'accrual', days: '2', effectiveOn: '2026-01-01' } as never);
    expect(await whoHas()).toEqual(['ada', 'eve']);
    expect(await balanceOf(w.id.eve, w.rl)).toBe(2);
  });

  it('no screen calls an entitlement table missing; unticked, it is said as before', async () => {
    await credit(w, 'ada');
    const said = async () => {
      const card = (await myLeaveDashboard(w.self.ada, w.id.ada, { today: TODAY })).cards.find((c) => c.leaveTypeId === w.rl)!;
      const hr = (await leaveEntitlementBreakdown(w.ctx, w.id.ada, w.rl, TODAY, 'en', { derivation: true }))!;
      return [card.fromCredits === true, card.entitlementStatus, card.hasEntitlement, hr.entitlementStatus, explainLeaveSummary(hr, { available: hr.totalAvailable }).eligible.map((s) => s.key)];
    };
    expect(await said()).toEqual([true, 'from_credits', false, 'from_credits', ['eligibleFromCredits']]);
    await ownConditions(w, null);
    await follow(w, false);
    expect(await said()).toEqual([false, 'no_entitlement_table', false, 'no_entitlement_table', ['eligibleNoTable']]);
  });

  it('unticked, or the add-on switched off: the type\'s own conditions are back, unchanged', async () => {
    await follow(w, false);
    expect(await whoHas(), 'nobody meets the type\'s own condition').toEqual([]);
    await follow(w);
    expect(await whoHas()).toEqual(['ada']);

    await setModule(w.b.tenantId, 'toil', 'disabled');
    const entitlements = (await entitledCtx(w.b)).entitlements;
    w.ctx = { ...w.ctx, entitlements };
    for (const who of EVERYONE) w.self[who] = { ...w.self[who], entitlements };
    expect(await whoHas(), 'the box is still ticked in the database, and rests').toEqual([]);
    await ownConditions(w, null);
    expect(await whoHas()).toEqual(EVERYONE);
  });

  it('another organisation\'s and another company\'s choice is never read, and an employee learns only about themselves', async () => {
    // The same people named by the other company's settings select nobody in the first one.
    await setToilPolicy(w.ctx, toilInput(w.companies.quiet, { requestEligibility: { employmentIds: [w.id.ben] } }));
    expect(await whoHas()).toEqual(['ada']);
    // An organisation of its own, whose settings name Ben: nothing here changes.
    const [t] = await owner.db.insert(schema.tenant).values({ workosOrgId: 'org_follow_other', name: 'Other Fictional Organisation' }).returning({ id: schema.tenant.id });
    const [c] = await owner.db.insert(schema.company).values({ tenantId: t.id, legalName: 'Other Fictional Company' }).returning({ id: schema.company.id });
    await owner.db.insert(schema.toilPolicy).values({ tenantId: t.id, companyId: c.id, enabled: true, employeeRequestEnabled: true, requestEligibility: { employmentIds: [w.id.ben] } } as never);
    expect(await whoHas()).toEqual(['ada']);
    // Ben's own session cannot use the question to read about Ada.
    await withTenant(w.self.ben, async (tx) => {
      const audience = await replacementLeaveAudienceTx(tx, { leaveTypeIds: new Set([w.rl]), employmentIds: [w.id.ada, w.id.ben], asOf: TODAY });
      expect([audience.has(w.rl, w.id.ada), audience.has(w.rl, w.id.ben)]).toEqual([false, false]);
    });
  });

  it('one read for the whole list: the same statements for one employee as for all of them, and no exclusive access lock', async () => {
    const cost = async (ids: string[]) => {
      const seen = await observeStatements(() => eligibleLeaveTypeIdsFor(w.ctx, ids));
      expect(seen.statements.filter((s) => /pg_advisory_xact_lock\(/.test(s.sql)), 'no exclusive lock').toEqual([]);
      expect(seen.statements.some((s) => /toil_policy/.test(s.sql)), 'Replacement Credit was asked').toBe(true);
      return seen.statements.length;
    };
    expect(await cost(Object.values(w.id))).toBe(await cost([w.id.ada]));
  });
});

describe('a second active type that calls itself Replacement Leave', () => {
  it('has the box on neither side by accident: only the type credits are added to may follow', async () => {
    const [second] = await owner.db.insert(schema.leaveType).values({ tenantId: w.b.tenantId, code: 'REPLACEMENT_OLD', name: 'Older Replacement Leave', paid: true, role: null }).returning({ id: schema.leaveType.id });
    // The database refuses the flag on a type that is neither by role nor by code.
    await expect(owner.db.update(schema.leaveType).set({ followReplacementCredit: true }).where(eq(schema.leaveType.id, second.id))).rejects.toThrow();
    await follow(w);
    expect((await owner.db.select({ id: schema.leaveType.id }).from(schema.leaveType).where(and(eq(schema.leaveType.tenantId, w.b.tenantId), eq(schema.leaveType.followReplacementCredit, true)))).map((r) => r.id)).toEqual([w.rl]);
  });
});
