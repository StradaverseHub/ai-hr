/**
 * Board 69d66f90 Stage 1 — WHAT THE LEAVE POLICY PAGE'S ONE SAVE WRITES (`saveLeaveTypeTabAction` with `tab: 'policy'`,
 * app/admin/actions.ts, and core/leave-type-tab-save.ts), against a real database.
 *
 * The Leave Cycle and the application rules moved from the Leave Type tab to Leave Policy, and the three Leave Policy
 * steps became one page with one Save. The cards post exactly what they posted before (the same forms), so:
 *
 *   · a save that changes cards from every section of the page (cycle, earning, balance, application limits, timing,
 *     fields, the other rules) writes them all in ONE call, and every column no card sent is byte-identical;
 *   · every moved setting saves from the Leave Policy page with the value the Leave Type tab used to save;
 *   · one refused card — a rules card (the earning method) or a leave type card (backdating) — means nothing on the page
 *     is saved, and the refusal names that card;
 *   · 4a310717: the entitlement tables, the default table and carry forward left the page for the Entitlement Table step,
 *     so a save of EVERY card the page draws leaves them exactly as they were;
 *   · the page's cards fit in one save: LEAVE_TYPE_TAB_MAX_CARDS is 24, the cards of all steps (10581fd1; 80f9d462: with Allow proration; 45febbb2: a table's employees), and a 25th is refused before anything runs;
 *   · anyone who is not an HR administrator is sent away before anything runs (unchanged).
 *
 * 565e61c4 — THE APPLICATION RULES ARE A TAB OF THEIR OWN, WITH THEIR OWN SAVE (`tab: 'application'`). A page opened before
 * that update still sends every card with `tab: 'policy'`: the tests above are that page, and stay as they were. Added:
 *
 *   · each of the two saves changes only its own columns; every other column is byte-identical;
 *   · the two saves together store exactly what the one older save stored;
 *   · one refused application rule: nothing on that tab is saved, and what Leave Policy saved stays;
 *   · overlapping entitlement tables do not refuse an Application Rules save;
 *   · a forged post of the new tab by someone who is not an HR administrator writes nothing.
 *
 * 54667f1a — FOUR CARDS LEFT, AND THE THREE LIMITS ARE ONE. Leave Policy draws 4 cards and Application Rules 10; the minimum
 * writes the durations it stands for. Balance Deduction Source, Duplicate Leave Application and Override Leave Application are
 * in no list of columns below, so a save that touched one of them fails here. That a page from before is refused, and that
 * saved values stay: test/leave-policy-removed-cards-54667f1a.test.ts.
 *
 * df384f3d: the Application Fields card posts the Reason setting and the reasons employees can choose, in the place of
 * "Employee Remark required" (its own cases: test/leave-type-reasons-df384f3d-actions.test.ts).
 *
 * Mocks and helpers copied from test/3ac01b97-leave-type-tab-save.test.ts. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/policy' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }),
}));
vi.mock('next-intl/server', () => {
  const translator = (namespace?: string) => {
    const t = (key: string, values?: Record<string, unknown>) =>
      `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return {
    getLocale: async () => 'en',
    getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace),
  };
});
vi.mock('next/cache', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/cache')>()),
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` });
  }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { createLeaveType } from '../core/admin';
import { createEntitlementTemplate, setLeaveTypeDefaultTemplate } from '../core/entitlement-template';
import { LEAVE_TYPE_TAB_MAX_CARDS } from '../lib/leave-type-card-fields';
import { saveLeaveTypeTabAction, type LeaveTypeTabCard } from '../app/admin/actions';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;
/** An active leave reason: a leave type is Required only with one ticked. */
let reasonId: string;
/** d5444f97 — a deduction pay item: unpaid leave is saved with the one payslips show it under. */
let payItemId: string;
const ctx = (): SessionContext => adminCtx(b);
const code = () => `FIC_${randomUUID().slice(0, 8).toUpperCase().replace(/-/g, '')}`;
const typeCard = (id: string, name: string, entries: [string, string][]): LeaveTypeTabCard => ({
  kind: 'type',
  entries: [['id', id], ['name', name], ...entries],
});
const rulesCard = (id: string, entries: [string, string][]): LeaveTypeTabCard => ({ kind: 'rules', entries: [['leaveTypeId', id], ...entries] });

/** What each Leave Policy card posts (app/admin/leave-config/types/leave-type-tabs.tsx and leave-type-sub-forms.tsx). */
const cards = {
  // A new type starts on Calendar to Calendar; the card moves it to Anniversary to Anniversary.
  cycle: (id: string, n: string) => typeCard(id, n, [['yearCycle', '1'], ['yearCycleValue', 'a2a']]),
  earning: (id: string, method: string) =>
    rulesCard(id, [['earningRendered', '1'], ['method', method], ['entitlementRoundingMethodRendered', '1'], ['entitlementRoundingMethod', 'none']]),
  /** d5444f97 — Unpaid Leave: Allow Unpaid Leave and the pay item it needs. */
  unpaid: (id: string, n: string): LeaveTypeTabCard => ({
    kind: 'unpaidLeave',
    entries: [['id', id], ['name', n], ['allowUnpaidUnder', 'balance'], ['allowUnpaid', 'yes'], ['unpaidPayItemId', payItemId]],
  }),
  limits: (id: string, n: string) =>
    typeCard(id, n, [
      ['minDays', '1'], ['minDaysDurations', '1'], ['maxConsecutive', '1'], ['applicationLimits', '1'], ['minDaysPerApplication', '0.50'],
      ['maxConsecutiveDays', '6.00'], ['maxConsecutiveUnit', 'working_days'], ['maxDaysPerLeaveYear', '10.00'], ['maxDaysPeriod', 'leave_year'], ['customMessageMinDays', ''],
    ]),
  halfShift: (id: string, n: string) => typeCard(id, n, [['halfShift', '1'], ['halfShiftFullDeduction', 'on']]),
  counting: (id: string, n: string) => typeCard(id, n, [['counting', '1'], ['countingValue', 'working_days']]),
  dayTypeInclusion: (id: string, n: string) => typeCard(id, n, [['dayTypeInclusion', '1'], ['dayType_restDay', 'on'], ['dayType_publicHoliday', 'on']]),
  backdating: (id: string, n: string, days: string) => typeCard(id, n, [['backdating', '1'], ['backdatingLimitDays', days]]),
  minAdvance: (id: string, n: string) => typeCard(id, n, [['minAdvance', '1'], ['minAdvanceDays', '2'], ['minAdvanceDayType', 'calendar_days']]),
  applicationFields: (id: string, n: string) =>
    typeCard(id, n, [['applicationFields', '1'], ['requiresDocumentValue', 'required'], ['leaveReasonSetting', 'required'], ['leaveTypeReasonIds', reasonId]]),
  negativeBalance: (id: string, n: string): LeaveTypeTabCard => ({
    kind: 'negativeBalance',
    entries: [['id', id], ['name', n], ['negativeBalance', '1'], ['allowNegativeBalanceValue', 'yes'], ['maxNegativeBalance', '3'], ['negativePayItemId', payItemId]],
  }),
  applyNotice: (id: string, n: string) =>
    typeCard(id, n, [['applyNotice', '1'], ['enableApplyNotice', 'on'], ['customMessageApplyNotice', 'Tell your team first (fictional).']]),
  document: (id: string, n: string) =>
    typeCard(id, n, [['document', '1'], ['mandatoryAfterDays', '2'], ['maxFileSizeMb', '5'], ['allowedMimeType', 'application/pdf'], ['hrRemarkRequired', 'on']]),
  cancelApproved: (id: string, n: string) =>
    typeCard(id, n, [['cancelApproved', '1'], ['employeeCancelApproved', 'on'], ['cancelNoticeDays', '2'], ['cancelApproval', 'reapproval'], ['cancelNotify', 'on']]),
};

/** Every card Leave Policy draws, and every card Application Rules draws, each with a value the new leave type does not have
 *  (69d66f90-leave-policy-one-page.dom.test.tsx counts them on the screen). */
const policyCards = (id: string, n: string) => [
  cards.cycle(id, n), cards.earning(id, 'grant_on_hire_prorated'), cards.negativeBalance(id, n), cards.unpaid(id, n),
];
const applicationCards = (id: string, n: string) => [
  cards.limits(id, n), cards.minAdvance(id, n), cards.counting(id, n), cards.halfShift(id, n), cards.dayTypeInclusion(id, n),
  cards.backdating(id, n, '7'), cards.applicationFields(id, n), cards.applyNotice(id, n), cards.document(id, n), cards.cancelApproved(id, n),
];
/** The columns each tab owns. Written out, so a card that starts to write a column of the other tab is seen here. */
const POLICY_COLUMNS = [
  'year_cycle_override', 'accrual_method', 'accrual_day', 'accrual_unconfigured', 'rounding_method', 'rounding_threshold', 'rounding_bands',
  'entitlement_rounding_method', 'entitlement_rounding_threshold', 'entitlement_rounding_bands',
  'allow_negative_balance', 'max_negative_balance', 'negative_pay_item_id', 'paid', 'allow_unpaid_leave', 'unpaid_pay_item_id',
];
const APPLICATION_COLUMNS = [
  'min_advance_days', 'min_advance_day_type', 'backdating_limit_days', 'counting', 'day_type_inclusion', 'requires_document',
  'employee_remark_required', 'hr_remark_required', 'custom_messages', 'durations', 'mandatory_after_days', 'allowed_mime_types', 'max_doc_bytes',
  'min_days_per_application', 'max_consecutive_days', 'max_consecutive_unit', 'max_days_per_leave_year', 'max_days_period',
  'half_shift_full_deduction', 'employee_cancel_approved', 'cancel_notice_days', 'cancel_auto_approve', 'cancel_notify',
];
/** Every save of a rule moves the rule version (a trigger of the table). */
const VERSION = 'rule_version';

/** Every column of the row as Postgres renders it, so "unchanged" means byte-identical, not merely equal in JS. */
async function columnsOf(id: string): Promise<Record<string, string>> {
  const [r] = await owner.db.execute<{ j: Record<string, unknown> }>(sql`select to_jsonb(t) as j from public.leave_type t where t.id = ${id}::uuid`);
  expect(r, 'the leave type row exists').toBeTruthy();
  return Object.fromEntries(Object.entries(r.j).map(([k, v]) => [k, JSON.stringify(v)]));
}
const changed = (before: Record<string, string>, after: Record<string, string>) => Object.keys(after).filter((k) => after[k] !== before[k]);
const without = (cols: Record<string, string>, keys: string[]) => Object.fromEntries(Object.entries(cols).filter(([k]) => !keys.includes(k)));
async function eventsOn(id: string, eventType: string): Promise<number> {
  const rows = await owner.db
    .select({ seq: schema.domainEvent.sequence })
    .from(schema.domainEvent)
    .where(and(eq(schema.domainEvent.aggregateId, id), eq(schema.domainEvent.eventType, eventType)));
  return rows.length;
}
async function row(id: string) {
  const [r] = await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id));
  return r;
}
async function newType(name: string) {
  return (await createLeaveType(ctx(), { category: 'operational', code: code(), name, paid: true })).id;
}

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  [{ id: payItemId }] = await owner.db.insert(schema.payComponent)
    .values({ tenantId: b.tenantId, code: 'FUPL', name: 'Fictional unpaid leave', kind: 'deduction' } as typeof schema.payComponent.$inferInsert).returning({ id: schema.payComponent.id });
  [{ id: reasonId }] = await owner.db.insert(schema.leaveReason).values({ tenantId: b.tenantId, name: 'Fictional family matter' }).returning({ id: schema.leaveReason.id });
  state.session = ctx();
});

describe('69d66f90 · one save writes every changed card, also those a page opened before 565e61c4 still sends as Leave Policy', () => {
  it('writes cards from every section together, and every column no card sent is byte-identical', async () => {
    const name = 'Fictional Study Leave';
    const id = await newType(name);
    await owner.db.update(schema.leaveType).set({ description: 'Kept (fictional).', perDateApproval: true }).where(eq(schema.leaveType.id, id));
    const before = await columnsOf(id);
    expect(before.year_cycle_override).toBe('"c2c"');

    const result = await saveLeaveTypeTabAction({
      leaveTypeId: id,
      tab: 'policy',
      // Screen order: Leave Cycle, Earning Method, the balance rules, Application Limits, Timing, the other rules.
      cards: [
        cards.cycle(id, name),
        cards.earning(id, 'grant_on_hire_prorated'),
        cards.unpaid(id, name),
        cards.limits(id, name),
        cards.halfShift(id, name),
        cards.backdating(id, name, '7'),
      ],
    });
    expect(result).toEqual({ ok: true, saved: 6 });

    const r = await row(id);
    expect(r.yearCycleOverride).toBe('a2a');
    expect(r.accrualMethod).toBe('grant_on_hire_prorated');
    expect(r.allowUnpaidLeave).toBe(true);
    expect(Number(r.minDaysPerApplication)).toBe(0.5);
    expect(r.durations, '54667f1a: the durations the minimum stands for').toEqual(['half_day_am', 'half_day_pm']);
    expect(r.halfShiftFullDeduction).toBe(true);
    expect(r.backdatingLimitDays).toBe(7);
    // Nothing the page did not send moved: the Leave Type tab's settings, the name, Paid, the description.
    expect(r.name).toBe(name);
    expect(r.paid).toBe(true);
    expect(r.description).toBe('Kept (fictional).');
    expect(r.perDateApproval).toBe(true);
    const touched = [
      'year_cycle_override', 'accrual_method', 'accrual_day', 'accrual_unconfigured', 'rounding_method', 'rounding_threshold', 'rounding_bands',
      'entitlement_rounding_method', 'entitlement_rounding_bands', 'allow_unpaid_leave', 'unpaid_pay_item_id', 'min_days_per_application', 'durations', 'custom_messages',
      'max_consecutive_days', 'max_consecutive_unit', 'max_days_per_leave_year', 'max_days_period', 'half_shift_full_deduction',
      'backdating_limit_days', 'rule_version',
    ];
    const after = await columnsOf(id);
    expect(without(after, touched)).toEqual(without(before, touched));
    expect(Object.keys(before).length, 'non-vacuous: the row has its columns').toBeGreaterThan(20);
  });

  it('every moved setting saves under the older tab name with the value Step 1 used to save', async () => {
    const name = 'Fictional Exam Leave';
    const id = await newType(name);
    const result = await saveLeaveTypeTabAction({
      leaveTypeId: id,
      tab: 'policy',
      cards: [
        cards.cycle(id, name),
        cards.limits(id, name),
        cards.counting(id, name),
        cards.dayTypeInclusion(id, name),
        cards.backdating(id, name, '3'),
        cards.minAdvance(id, name),
        cards.applicationFields(id, name),
      ],
    });
    expect(result).toEqual({ ok: true, saved: 7 });
    const r = await row(id);
    expect(r.yearCycleOverride).toBe('a2a');
    expect(Number(r.minDaysPerApplication)).toBe(0.5);
    expect(Number(r.maxConsecutiveDays)).toBe(6);
    expect(r.maxConsecutiveUnit).toBe('working_days');
    expect(r.counting).toBe('working_days');
    expect(r.dayTypeInclusion).toMatchObject({ restDay: true, publicHoliday: true });
    expect(r.backdatingLimitDays).toBe(3);
    expect(r.minAdvanceDays).toBe(2);
    expect(r.minAdvanceDayType).toBe('calendar_days');
    expect(r.requiresDocument).toBe(true);
    expect(r.employeeRemarkRequired).toBe(true);
    expect(Number(r.maxDaysPerLeaveYear)).toBe(10);
    expect(r.maxDaysPeriod).toBe('leave_year');
  });
});

describe('4a310717 · what employees receive is not on the Leave Policy page, and its Save never touches it', () => {
  it('saving every card the page draws keeps carry forward, the maximum balance, the default table and the tables as stored', async () => {
    const name = 'Fictional Family Leave';
    const id = await newType(name);
    // A leave type with everything the Entitlement Table step owns filled in: its own carry forward and maximum balance,
    // two tables with a carry of their own, the scheme that gives one of them, and a default table.
    await owner.db
      .update(schema.leaveType)
      .set({
        carryForwardEnabled: true, carryForwardMax: '5', carryForwardPercent: '50', carryForwardExpiryMode: 'months', carryForwardExpiryMonths: 3,
        carryForwardIncludeEarned: true, maxBalanceDays: '30', carryByTableFromYear: 2027,
      })
      .where(eq(schema.leaveType.id, id));
    const table = (n: string, days: number) =>
      createEntitlementTemplate(ctx(), {
        leaveTypeId: id, name: n, validFrom: '2026-01-01',
        serviceBands: [{ fromYears: 0, toYears: 2, days }, { fromYears: 2, toYears: null, days: days + 4, maxBalanceDays: 40 }],
      });
    const first = await table('Fictional Table A', 8);
    await table('Fictional Table B', 10);
    await owner.db.update(schema.entitlementTemplate).set({ carryMethod: 'fixed', carryDays: '4', carryPercent: null }).where(eq(schema.entitlementTemplate.id, first.id));
    const scheme = randomUUID();
    await owner.db.insert(schema.entitlementEligibilityRule).values({
      id: scheme, lineageId: scheme, tenantId: b.tenantId, name: 'Fictional scheme', templateLineageId: first.lineageId, criteria: {}, validFrom: '2026-01-01',
    });
    await setLeaveTypeDefaultTemplate(ctx(), { leaveTypeId: id, templateLineageId: first.lineageId });

    const received = async () => {
      const cols = await columnsOf(id);
      const own = Object.fromEntries(Object.entries(cols).filter(([k]) => /^carry_|^max_balance_days$|^default_entitlement_template/.test(k)));
      const [tables] = await owner.db.execute<{ j: unknown }>(
        sql`select jsonb_agg(to_jsonb(t) order by t.id) as j from public.entitlement_template t where t.leave_type_id = ${id}::uuid`,
      );
      const [schemes] = await owner.db.execute<{ j: unknown }>(
        sql`select jsonb_agg(to_jsonb(r) order by r.id) as j from public.entitlement_eligibility_rule r where r.template_lineage_id = ${first.lineageId}::uuid`,
      );
      return { own, tables: tables.j as unknown[], schemes: schemes.j as unknown[] };
    };
    const before = await received();
    expect(before.own, 'non-vacuous: every one of them holds a value').toMatchObject({
      carry_forward_enabled: 'true', carry_forward_max: '5', carry_forward_percent: '50', carry_forward_expiry_mode: '"months"',
      carry_forward_expiry_months: '3', carry_forward_include_earned: 'true', carry_by_table_from_year: '2027', max_balance_days: '30',
      default_entitlement_template_lineage_id: JSON.stringify(first.lineageId),
    });
    expect(before.tables).toHaveLength(2);
    expect(before.schemes).toHaveLength(1);

    // One save with both tabs' cards, under the tab name a page opened before 565e61c4 sends.
    const everyCard = [...policyCards(id, name), ...applicationCards(id, name)];
    expect(everyCard, 'as many as the two steps draw').toHaveLength(14);
    expect(await saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'policy', cards: everyCard })).toEqual({ ok: true, saved: 14 });

    const r = await row(id);
    expect(r, 'the save did write the page').toMatchObject({ yearCycleOverride: 'a2a', accrualMethod: 'grant_on_hire_prorated', allowNegativeBalance: true, hrRemarkRequired: true, employeeCancelApproved: true });
    expect(await received()).toEqual(before);
  });
});

describe('69d66f90 · one refused card: nothing on the Leave Policy page is saved', () => {
  it('a refused rules card (the earning method) rolls back the leave type cards around it', async () => {
    const name = 'Fictional Medical Leave';
    const id = await newType(name);
    await owner.db.update(schema.leaveType).set({ role: 'sick' }).where(eq(schema.leaveType.id, id));
    const before = await columnsOf(id);
    const events = await eventsOn(id, 'leave-type.updated');
    const result = await saveLeaveTypeTabAction({
      leaveTypeId: id,
      tab: 'policy',
      // Monthly Accrual for Medical Leave needs HR's confirmation of the legal minimum (54667f1a, D2); this card brings none.
      cards: [cards.cycle(id, name), cards.earning(id, 'earned_monthly'), cards.backdating(id, name, '7')],
    });
    expect(result.ok).toBe(false);
    const errors = result.ok ? [] : result.errors;
    expect(errors.map((e) => e.index), 'only the refused card is named').toEqual([1]);
    expect(errors[0].error).toBe('admin.leave.subStep.earningNotConfirmed');
    expect(await columnsOf(id), 'the cycle before it and the backdating after it were rolled back').toEqual(before);
    expect(await eventsOn(id, 'leave-type.updated')).toBe(events);
  });

  it('a refused leave type card rolls back the cycle and earning cards before it', async () => {
    const name = 'Fictional Garden Leave';
    const id = await newType(name);
    const before = await columnsOf(id);
    const result = await saveLeaveTypeTabAction({
      leaveTypeId: id,
      tab: 'policy',
      cards: [cards.cycle(id, name), cards.earning(id, 'grant_on_hire_prorated'), cards.unpaid(id, name), cards.backdating(id, name, '-1')],
    });
    expect(result.ok).toBe(false);
    const errors = result.ok ? [] : result.errors;
    expect(errors.map((e) => e.index)).toEqual([3]);
    expect(errors[0].error).toContain('Backdating limit');
    expect(await columnsOf(id)).toEqual(before);
  });
});

describe('69d66f90 · the page fits in one save, and the guard is unchanged', () => {
  it('LEAVE_TYPE_TAB_MAX_CARDS holds the cards of every step (10581fd1); a 25th card is refused before anything runs', async () => {
    expect(LEAVE_TYPE_TAB_MAX_CARDS).toBe(24);
    const name = 'Fictional Jury Leave';
    const id = await newType(name);
    const before = await columnsOf(id);
    const most = Array.from({ length: 24 }, (_, i) => cards.backdating(id, name, String(i + 1)));
    expect(await saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'policy', cards: most })).toEqual({ ok: true, saved: 24 });
    expect((await row(id)).backdatingLimitDays).toBe(24);
    const mid = await columnsOf(id);
    const result = await saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'policy', cards: [...most, cards.backdating(id, name, '99')] });
    expect(result.ok).toBe(false);
    expect(await columnsOf(id)).toEqual(mid);
    expect(mid).not.toEqual(before);
  });

  it('sends anyone who is not an HR administrator away before anything runs', async () => {
    const name = 'Fictional Volunteer Leave';
    const id = await newType(name);
    const before = await columnsOf(id);
    state.session = { tenantId: b.tenantId, userId: b.adminUserId, roles: ['employee'] } satisfies SessionContext;
    await expect(saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'policy', cards: [cards.cycle(id, name)] })).rejects.toThrow('NEXT_REDIRECT /');
    expect(await columnsOf(id)).toEqual(before);
  });
});

describe('565e61c4 · Leave Policy and Application Rules each save their own settings', () => {
  it.each([
    ['policy', policyCards, POLICY_COLUMNS, APPLICATION_COLUMNS],
    ['application', applicationCards, APPLICATION_COLUMNS, POLICY_COLUMNS],
  ] as const)('a save of every card of the %s tab leaves every other column byte-identical', async (tab, cardsOf, own, others) => {
    const name = 'Fictional Marriage Leave';
    const id = await newType(name);
    // Both tabs filled in first, so "untouched" is about values HR had set.
    expect(await saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'policy', cards: policyCards(id, name) })).toEqual({ ok: true, saved: 4 });
    expect(await saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'application', cards: applicationCards(id, name) })).toEqual({ ok: true, saved: 10 });
    const filled = await columnsOf(id);
    // The tab under test goes back to a new leave type's values; the other tab keeps what HR set.
    const fresh = await columnsOf(await newType('Fictional Untouched Leave'));
    const reset = own.filter((k) => filled[k] !== fresh[k]);
    expect(reset.length, 'non-vacuous: the save writes them').toBeGreaterThan(tab === 'policy' ? 3 : 12);
    // In one statement: some of them are checked together.
    const back = sql.join(reset.map((k) => sql`${sql.identifier(k)} = f.${sql.identifier(k)}`), sql`, `);
    await owner.db.execute(sql`update public.leave_type t set ${back} from public.leave_type f where t.id = ${id}::uuid and f.name = 'Fictional Untouched Leave'`);
    const before = await columnsOf(id);
    expect(others.filter((k) => before[k] !== fresh[k]).length, 'non-vacuous: the other tab holds values').toBeGreaterThan(tab === 'policy' ? 12 : 3);

    expect(await saveLeaveTypeTabAction({ leaveTypeId: id, tab, cards: cardsOf(id, name) })).toMatchObject({ ok: true });
    const after = await columnsOf(id);
    expect(changed(before, after).filter((k) => !own.includes(k as never) && k !== VERSION)).toEqual([]);
    expect(changed(before, after)).toEqual(expect.arrayContaining(reset));
    expect(without(after, [VERSION]), 'and it is again what HR had').toEqual(without(filled, [VERSION]));
  });

  it('the two saves store exactly what one save of the same cards under the older tab name stores', async () => {
    const older = await newType('Fictional Older Page Leave');
    const newer = await newType('Fictional Newer Page Leave');
    const same = (cols: Record<string, string>) => without(cols, ['id', 'code', 'name', 'created_at', 'updated_at', VERSION]);
    const start = await columnsOf(older);
    expect(same(await columnsOf(newer)), 'they start the same').toEqual(same(start));
    expect(
      await saveLeaveTypeTabAction({ leaveTypeId: older, tab: 'policy', cards: [...policyCards(older, 'Fictional Older Page Leave'), ...applicationCards(older, 'Fictional Older Page Leave')] }),
    ).toEqual({ ok: true, saved: 14 });
    expect(await saveLeaveTypeTabAction({ leaveTypeId: newer, tab: 'policy', cards: policyCards(newer, 'Fictional Newer Page Leave') })).toEqual({ ok: true, saved: 4 });
    expect(await saveLeaveTypeTabAction({ leaveTypeId: newer, tab: 'application', cards: applicationCards(newer, 'Fictional Newer Page Leave') })).toEqual({ ok: true, saved: 10 });
    const stored = await columnsOf(older);
    expect(changed(start, stored).length, 'non-vacuous').toBeGreaterThan(15);
    expect(same(await columnsOf(newer))).toEqual(same(stored));
  });

  it('one refused application rule: nothing on that tab is saved, and what Leave Policy saved stays', async () => {
    const name = 'Fictional Pilgrimage Leave';
    const id = await newType(name);
    expect(await saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'policy', cards: policyCards(id, name) })).toEqual({ ok: true, saved: 4 });
    const before = await columnsOf(id);
    const result = await saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'application', cards: [cards.minAdvance(id, name), cards.backdating(id, name, '-1'), cards.limits(id, name)] });
    expect(result.ok ? [] : result.errors.map((e) => e.index)).toEqual([1]);
    expect(await columnsOf(id)).toEqual(before);
  });

  it('two tables that both reach an employee do not refuse an Application Rules save', async () => {
    const name = 'Fictional Overlap Leave';
    const id = await newType(name);
    for (const [n, days] of [['Fictional Overlap A', 8], ['Fictional Overlap B', 10]] as const) {
      const table = await createEntitlementTemplate(ctx(), { leaveTypeId: id, name: n, validFrom: '2026-01-01', serviceBands: [{ fromYears: 0, toYears: null, days }] });
      const scheme = randomUUID();
      await owner.db.insert(schema.entitlementEligibilityRule).values({
        id: scheme, lineageId: scheme, tenantId: b.tenantId, name: `${n} selection`, templateLineageId: table.lineageId, criteria: {}, validFrom: '2026-01-01',
      });
    }
    expect(await saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'application', cards: applicationCards(id, name) })).toEqual({ ok: true, saved: 10 });
  });

  it('a forged post of the new tab by someone who is not an HR administrator is sent away and writes nothing', async () => {
    const name = 'Fictional Relocation Leave';
    const id = await newType(name);
    const before = await columnsOf(id);
    for (const roles of [['employee'], ['manager']] as SessionContext['roles'][]) {
      state.session = { tenantId: b.tenantId, userId: b.adminUserId, roles } satisfies SessionContext;
      await expect(saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'application', cards: applicationCards(id, name) })).rejects.toThrow('NEXT_REDIRECT /');
    }
    expect(await columnsOf(id)).toEqual(before);
  });
});
