/**
 * Board b3a88b4c — "FOLLOW RL CREDIT", against a real database: when the box may be ticked, and what may no longer give the
 * leave type days once it is.
 *
 *  - Refused while an entitlement table is in force or starts later (the refusal names it; it is not removed), on any type
 *    credits are not added to, without the add-on, and with an event cycle or a shared balance.
 *  - Ticked: no table, rule, default, selection, year opening, recalculation, hire grant, adjustment or import gives or
 *    takes a day, and days earned from credits before are left exactly as they are.
 */
import { and, desc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { duplicateLeaveType, updateLeaveType } from '../core/admin';
import { saveEntitlementTableSelection } from '../core/entitlement-selection';
import {
  createEligibilityRule,
  createEntitlementTemplate,
  retireEntitlementTemplate,
  setLeaveTypeDefaultTemplate,
  updateEntitlementTemplate,
} from '../core/entitlement-template';
import { openLeaveYear, reprojectEntitlementForEmployment, reprojectEntitlementForLeaveTypeCohort } from '../core/leave';
import { applyLeaveAdjustmentBatch } from '../core/leave-adjustment';
import { validateLeaveBfImport } from '../core/leave-bf-import';
import { validateLeaveHistoryImport } from '../core/leave-history-import';
import { validateLeaveImport } from '../core/leave-import';
import { followReplacementCreditPreview, replacementCreditCompanies, replacementLeaveSetup } from '../core/replacement-credit-settings';
import { ReplacementLeaveLinkError, followBlockingTables } from '../core/replacement-leave-link';
import { closeAll, entitledCtx, migrateTestDb, owner, seedEntitlement, setModule } from './harness';
import { TODAY, balanceOf, buildWorld, credit, follow, hire, ledger, ownConditions, stored, type World } from './helpers/follow-rl-credit';
import { addDays } from './helpers/leave-booking-frame';

const YEAR = Number(TODAY.slice(0, 4));
let w: World;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => { w = await buildWorld(); });

/** The closed reason a call was refused for, or a failure of the test when it was not refused at all. */
async function refusal(run: () => Promise<unknown>): Promise<ReplacementLeaveLinkError> {
  try { await run(); } catch (e) {
    if (e instanceof ReplacementLeaveLinkError) return e;
    throw e;
  }
  throw new Error('expected a refusal');
}
const follows = async () => (await stored(w.rl)).followReplacementCredit;
const table = (name: string, validFrom: string, leaveTypeId = w.rl) =>
  createEntitlementTemplate(w.ctx, { leaveTypeId, name, serviceBands: [{ fromYears: 0, toYears: null, days: 5 }], validFrom });
const annualName = async () => (await stored(w.b.annualLeaveTypeId)).name;

describe('ticking the box', () => {
  it('is saved once, with before and after in the history, and changes nothing else on the type', async () => {
    const { followReplacementCredit: _before, updatedAt: _u1, ...rest } = (await stored(w.rl)) as Record<string, unknown>;
    await follow(w);
    const { followReplacementCredit: now, updatedAt: _u2, ...after } = (await stored(w.rl)) as Record<string, unknown>;
    expect(now).toBe(true);
    expect(after).toEqual(rest);
    const [event] = await owner.db.select().from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.aggregateId, w.rl), eq(schema.domainEvent.eventType, 'leave-type.updated'))).orderBy(desc(schema.domainEvent.occurredAt)).limit(1);
    expect(event.payload).toMatchObject({ before: { followReplacementCredit: false }, after: { followReplacementCredit: true } });
    // A save that does not carry the box leaves it alone.
    await updateLeaveType(w.ctx, { id: w.rl, name: 'Replacement Leave (Fictional)' });
    expect(await follows()).toBe(true);
    await follow(w, false);
    expect(await follows()).toBe(false);
  });

  it('is refused while a table is in force, and while one starts later; the refusal names it and removes nothing', async () => {
    const current = await table('Fictional Days Now', `${YEAR - 1}-01-01`);
    let no = await refusal(() => follow(w));
    expect([no.reason, no.tables]).toEqual(['entitlement_table', [{ lineageId: current.lineageId, name: 'Fictional Days Now' }]]);
    expect(await follows()).toBe(false);
    expect(await followReplacementCreditPreview(w.ctx, { leaveTypeId: w.rl })).toEqual({ tables: no.tables, counts: null });
    expect((await replacementLeaveSetup(w.ctx, { leaveTypeId: w.rl }))!.tables).toEqual(no.tables);

    await retireEntitlementTemplate(w.ctx, { lineageId: current.lineageId, validTo: TODAY });
    const later = await table('Fictional Days Later', addDays(TODAY, 40));
    no = await refusal(() => follow(w));
    expect([no.reason, no.tables.map((t) => t.name)]).toEqual(['entitlement_table', ['Fictional Days Later']]);

    await owner.db.delete(schema.entitlementTemplate).where(eq(schema.entitlementTemplate.lineageId, later.lineageId));
    await follow(w);
    expect(await follows(), 'an ended table does not stand in the way').toBe(true);
  });

  it('is refused on any other leave type, without the add-on, and with an event cycle or a shared balance', async () => {
    const annual = w.b.annualLeaveTypeId, name = await annualName();
    expect((await refusal(() => updateLeaveType(w.ctx, { id: annual, name, followReplacementCredit: true }))).reason).toBe('not_replacement_leave');
    expect((await stored(annual)).followReplacementCredit).toBe(false);

    await owner.db.update(schema.leaveType).set({ yearCycleOverride: 'event', eventDaysPerEvent: '1' }).where(eq(schema.leaveType.id, w.rl));
    expect((await refusal(() => follow(w))).reason).toBe('leave_cycle');
    await owner.db.update(schema.leaveType).set({ yearCycleOverride: null, eventDaysPerEvent: null, balanceSourceTypeId: annual }).where(eq(schema.leaveType.id, w.rl));
    expect((await refusal(() => follow(w))).reason).toBe('balance_source');
    await owner.db.update(schema.leaveType).set({ balanceSourceTypeId: null }).where(eq(schema.leaveType.id, w.rl));
    const [borrower] = await owner.db.insert(schema.leaveType).values({ tenantId: w.b.tenantId, code: 'BORROWER', name: 'Fictional Borrower', paid: true, balanceSourceTypeId: w.rl }).returning({ id: schema.leaveType.id });
    expect((await refusal(() => follow(w))).reason).toBe('balance_source');
    await owner.db.update(schema.leaveType).set({ balanceSourceTypeId: null }).where(eq(schema.leaveType.id, borrower.id));

    await setModule(w.b.tenantId, 'toil', 'disabled');
    expect((await refusal(async () => follow(w, true, { ...w.ctx, entitlements: (await entitledCtx(w.b)).entitlements }))).reason).toBe('module_off');
    expect(await follows()).toBe(false);
  });

  it('once ticked, the type keeps its cycle, its own balance and its role; unticking is always allowed', async () => {
    await follow(w);
    const save = (over: Partial<Parameters<typeof updateLeaveType>[1]>, id = w.rl, name = 'Replacement Leave') => () => updateLeaveType(w.ctx, { id, name, ...over });
    expect((await refusal(save({ balanceSourceTypeId: w.b.annualLeaveTypeId }))).reason).toBe('balance_source');
    expect((await refusal(save({ balanceSourceTypeId: w.rl }, w.b.annualLeaveTypeId, await annualName()))).reason).toBe('balance_source');
    await setModule(w.b.tenantId, 'toil', 'disabled');
    await follow(w, false, { ...w.ctx, entitlements: (await entitledCtx(w.b)).entitlements });
    expect(await follows()).toBe(false);
  });

  it('a copy of the type does not follow', async () => {
    await follow(w);
    const copy = await duplicateLeaveType(w.ctx, { sourceId: w.rl, code: 'RL_COPY', name: 'Fictional Copy' });
    expect((await stored(copy.id)).followReplacementCredit).toBe(false);
    expect(await follows()).toBe(true);
  });
});

describe('while the box is ticked, only an approved credit gives or takes days', () => {
  beforeEach(async () => { await credit(w, 'ada'); });

  it('no table, rule, default or selection can be made for the type; another type\'s are unaffected', async () => {
    // A table HR ended before the box was ticked: it stays on file, and nothing may bring it back.
    const old = await table('Fictional Old Table', `${YEAR - 2}-01-01`);
    const rule = { name: 'Fictional rule', templateLineageId: old.lineageId, criteria: {}, validFrom: `${YEAR - 2}-01-01` };
    await retireEntitlementTemplate(w.ctx, { lineageId: old.lineageId, validTo: TODAY });
    await follow(w);
    for (const [what, run] of [
      ['a new table', () => table('Fictional New Table', addDays(TODAY, 1))],
      ['a rule for an ended table', () => createEligibilityRule(w.ctx, rule)],
      ['a default table', () => setLeaveTypeDefaultTemplate(w.ctx, { leaveTypeId: w.rl, templateLineageId: old.lineageId })],
      ['who an ended table is for', () => saveEntitlementTableSelection(w.ctx, { templateLineageId: old.lineageId, selection: { mode: 'criteria', criteria: {} } })],
    ] as const) expect((await refusal(run)).reason, what).toBe('days_from_credits_only');
    expect((await stored(w.rl)).defaultEntitlementTemplateLineageId).toBeNull();
    const annual = await table('Fictional Annual Table', `${YEAR}-01-01`, w.b.annualLeaveTypeId);
    await updateEntitlementTemplate(w.ctx, { lineageId: annual.lineageId, name: 'Fictional Annual Table, renamed', validFrom: addDays(TODAY, 1) });
  });

  it('a year opening and a recalculation write no Replacement Leave row and take nothing from an earned credit; other types open', async () => {
    await seedEntitlement(w.ctx, { leaveTypeId: w.b.annualLeaveTypeId, annualDays: 12, validFrom: `${YEAR - 1}-01-01`, name: 'Fictional annual' });
    const old = await table('Fictional Old Table', `${YEAR - 1}-01-01`);
    await createEligibilityRule(w.ctx, { name: 'Fictional rule', templateLineageId: old.lineageId, criteria: {}, validFrom: `${YEAR - 1}-01-01` });
    await retireEntitlementTemplate(w.ctx, { lineageId: old.lineageId, validTo: TODAY });
    await follow(w);
    const before = await ledger(w.id.ada, w.rl);
    expect(before.map((r) => Number(r.days))).toEqual([1]);

    // The table ended today, so its last day was yesterday: on 1 January that is a day of the year before.
    const year = Number(addDays(TODAY, -1).slice(0, 4));
    const preview = await openLeaveYear(w.ctx, { year, dryRun: true });
    const outcome = (rows: typeof preview.rows, leaveTypeId: string) => [...new Set(rows.filter((r) => r.leaveTypeId === leaveTypeId).map((r) => r.outcome))];
    expect(outcome(preview.rows, w.rl), 'the preview says why').toEqual(['follows_replacement_credit']);
    const opened = await openLeaveYear(w.ctx, { year, leaveTypeIds: [w.rl, w.b.annualLeaveTypeId] });
    expect(outcome(opened.rows, w.rl)).toEqual(['follows_replacement_credit']);
    expect(await balanceOf(w.id.ada, w.b.annualLeaveTypeId), 'Annual Leave opened as always').toBe(12);
    for (const asOf of [TODAY, `${YEAR}-12-31`]) await reprojectEntitlementForLeaveTypeCohort(w.ctx, { leaveTypeId: w.rl, trigger: 'fictional', asOf });
    expect(await ledger(w.id.ada, w.rl)).toEqual(before);
    for (const who of ['ben', 'cho', 'dee', 'eve'] as const) expect(await ledger(w.id[who], w.rl)).toEqual([]);

    // The same table with the box unticked does what it always did, so the silence above is the box's.
    await follow(w, false);
    const again = await openLeaveYear(w.ctx, { year, leaveTypeIds: [w.rl], dryRun: true });
    expect(outcome(again.rows, w.rl)).not.toContain('follows_replacement_credit');
  });

  it('a new employee gets no Replacement Leave days on the hire date, even when asked for by name', async () => {
    const old = await table('Fictional Old Table', `${YEAR - 1}-01-01`);
    await createEligibilityRule(w.ctx, { name: 'Fictional rule', templateLineageId: old.lineageId, criteria: {}, validFrom: `${YEAR - 1}-01-01` });
    const named = [{ id: w.rl, code: 'REPLACEMENT' }];
    const at = { companyId: w.companies.asks, departmentId: w.b.deptA };
    const before = await hire(w.ctx, 'fay', at, { hiredOn: addDays(TODAY, -30), grantLeaveTypes: named });
    expect((await ledger(before.employmentId, w.rl)).length, 'without the box the table gives days').toBeGreaterThan(0);
    await retireEntitlementTemplate(w.ctx, { lineageId: old.lineageId, validTo: TODAY });
    await follow(w);
    const after = await hire(w.ctx, 'gil', at, { hiredOn: addDays(TODAY, -30), grantLeaveTypes: named });
    expect(await ledger(after.employmentId, w.rl)).toEqual([]);
  });

  it('a Leave Adjustment and the three imports are refused, and nothing is written', async () => {
    await follow(w);
    const [ada] = await owner.db.select({ code: schema.employment.employeeCode }).from(schema.employment).where(eq(schema.employment.id, w.id.ada));
    const before = await ledger(w.id.ada, w.rl);
    await expect(applyLeaveAdjustmentBatch(w.ctx, {
      leaveTypeIds: [w.rl], days: 2, effectiveOn: TODAY, reason: 'Fictional adjustment', targetMode: 'individual', employmentIds: [w.id.ada],
    } as Parameters<typeof applyLeaveAdjustmentBatch>[1])).rejects.toThrow(/Replacement Credit/);
    const adjustment = await validateLeaveImport(w.ctx, { records: [{ employee_id: ada.code!, leave_type: 'REPLACEMENT', transaction_type: 'adjustment', days: '2', effective_date: TODAY }] } as never);
    const broughtForward = await validateLeaveBfImport(w.ctx, { records: [{ employee_id: ada.code!, leave_code: 'REPLACEMENT', entitlement_year: String(YEAR), bf_days: '2', remark: 'Fictional' }] } as never);
    expect(adjustment.rows.map((r) => r.ok)).toEqual([false]);
    expect(broughtForward.rows.map((r) => r.status)).toEqual(['error']);
    for (const row of [adjustment.rows[0], broughtForward.rows[0]]) expect(row.errors.join(' ')).toMatch(/Replacement Credit/);
    const history = (over: Record<string, unknown> = {}) => validateLeaveHistoryImport(w.ctx, { records: [{
      employee_no: ada.code!, leave_reference: 'LV/FICTIONAL/1', leave_code: 'REPLACEMENT', leave_start_date: '2025-03-03', leave_end_date: '2025-03-03', number_of_day: '1', remark: 'Fictional',
    }], ...over } as never);
    expect((await history()).rows[0].errors.join(' ')).toMatch(/Replacement Credit/);
    expect(await ledger(w.id.ada, w.rl)).toEqual(before);
  });
});

describe('what the screens are told', () => {
  it('the confirmation counts who is selected, who keeps days, who holds other days and who stops seeing the type', async () => {
    await credit(w, 'cho');
    await owner.db.insert(schema.leaveLedger).values({ tenantId: w.b.tenantId, employmentId: w.id.eve, leaveTypeId: w.rl, entryType: 'accrual', days: '2', effectiveOn: `${YEAR}-01-01` } as never);
    // Without conditions of its own the type is offered to everybody today: Ben and Dee stop seeing it.
    expect(await followReplacementCreditPreview(w.ctx, { leaveTypeId: w.rl })).toEqual({ tables: [], counts: { eligible: 1, eligibleCompanies: 1, keeping: 2, otherDays: 1, leaving: 2 } });
    await ownConditions(w);
    expect((await followReplacementCreditPreview(w.ctx, { leaveTypeId: w.rl })).counts, 'its own conditions let nobody see it today').toMatchObject({ leaving: 0 });
    expect(await follows(), 'the question saves nothing').toBe(false);
    expect((await refusal(() => followReplacementCreditPreview(w.ctx, { leaveTypeId: w.b.annualLeaveTypeId }))).reason).toBe('not_replacement_leave');
  });

  it('the setup and the company list: used by 2 of 3 companies, one selected; nothing for another type or without the add-on', async () => {
    expect(await replacementLeaveSetup(w.ctx, { leaveTypeId: w.rl })).toEqual({ follows: false, inUse: 2, companies: 3, tables: [] });
    expect(await replacementLeaveSetup(w.ctx, { leaveTypeId: w.b.annualLeaveTypeId })).toBeNull();
    const rows = await replacementCreditCompanies(w.ctx);
    expect(Object.fromEntries(rows.map((r) => [r.id, [r.inUse, r.requestsOn, r.eligible, r.active]]))).toEqual({
      [w.companies.asks]: [true, true, 1, 3], [w.companies.quiet]: [true, false, 0, 1], [w.companies.none]: [false, false, 0, 1],
    });
    await setModule(w.b.tenantId, 'toil', 'disabled');
    expect(await replacementLeaveSetup({ ...w.ctx, entitlements: (await entitledCtx(w.b)).entitlements }, { leaveTypeId: w.rl })).toBeNull();
  });

  it('a table blocks the box until its end date has come (the end date itself is no longer covered)', () => {
    const v = (lineageId: string, name: string, validFrom: string, validTo: string | null) => ({ lineageId, name, validFrom, validTo });
    const today = '2026-06-15';
    expect(followBlockingTables([], today)).toEqual([]);
    expect(followBlockingTables([v('a', 'Ended', '2025-01-01', '2026-06-15'), v('b', 'Last day', '2025-01-01', '2026-06-16'), v('c', 'Later', '2027-01-01', null)], today))
      .toEqual([{ lineageId: 'b', name: 'Last day' }, { lineageId: 'c', name: 'Later' }]);
    expect(followBlockingTables([v('a', 'First name', '2024-01-01', '2026-07-01'), v('a', 'New name', '2026-07-01', null)], today), 'one line, latest name').toEqual([{ lineageId: 'a', name: 'New name' }]);
  });
});

describe('a grade or company change', () => {
  it('recalculates the other leave types and leaves a following Replacement Leave alone', async () => {
    await credit(w, 'ada');
    await follow(w);
    const before = await ledger(w.id.ada, w.rl);
    expect(before.length).toBe(1);
    await seedEntitlement(w.ctx, { leaveTypeId: w.b.annualLeaveTypeId, annualDays: 12, validFrom: `${YEAR}-01-01`, name: 'Fictional annual' });
    await reprojectEntitlementForEmployment(w.ctx, { employmentId: w.id.ada, asOf: TODAY, trigger: 'fictional' });
    expect(await ledger(w.id.ada, w.rl)).toEqual(before);
  });
});
