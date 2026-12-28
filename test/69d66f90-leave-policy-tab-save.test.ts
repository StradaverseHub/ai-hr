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
 *   · the page's cards fit in one save: LEAVE_TYPE_TAB_MAX_CARDS is 20 (the page draws 19 cards; see
 *     test/69d66f90-leave-policy-one-page.dom.test.tsx), and a 21st is refused before anything runs;
 *   · anyone who is not an HR administrator is sent away before anything runs (unchanged).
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
import { LEAVE_TYPE_TAB_MAX_CARDS } from '../core/leave-type-tab-save';
import { saveLeaveTypeTabAction, type LeaveTypeTabCard } from '../app/admin/actions';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

let b: Base;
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
  allowUpl: (id: string, n: string) => typeCard(id, n, [['allowUpl', '1'], ['allowUnpaidLeaveValue', 'yes']]),
  minDays: (id: string, n: string) => typeCard(id, n, [['minDays', '1'], ['minDaysPerApplication', '1.5']]),
  maxConsecutive: (id: string, n: string) =>
    typeCard(id, n, [['maxConsecutive', '1'], ['maxConsecutiveMode', 'limited'], ['maxConsecutiveDays', '6'], ['maxConsecutiveUnit', 'working_days']]),
  counting: (id: string, n: string) => typeCard(id, n, [['counting', '1'], ['countingValue', 'working_days']]),
  dayTypeInclusion: (id: string, n: string) => typeCard(id, n, [['dayTypeInclusion', '1'], ['dayType_restDay', 'on'], ['dayType_publicHoliday', 'on']]),
  backdating: (id: string, n: string, days: string) => typeCard(id, n, [['backdating', '1'], ['backdatingLimitDays', days]]),
  minAdvance: (id: string, n: string) => typeCard(id, n, [['minAdvance', '1'], ['minAdvanceDays', '2'], ['minAdvanceDayType', 'calendar_days']]),
  applicationFields: (id: string, n: string) =>
    typeCard(id, n, [['applicationFields', '1'], ['requiresDocumentValue', 'required'], ['employeeRemarkRequiredValue', 'required']]),
  yearLimit: (id: string, n: string) =>
    typeCard(id, n, [['applicationLimits', '1'], ['maxDaysPerLeaveYearMode', 'limited'], ['maxDaysPerLeaveYear', '10'], ['maxDaysPeriod', 'leave_year']]),
  duplicatePolicy: (id: string, n: string) => typeCard(id, n, [['duplicatePolicy', '1'], ['duplicatePolicyValue', 'restrict_same']]),
  balanceSource: (id: string, n: string) => typeCard(id, n, [['balanceSource', '1'], ['balanceSourceMode', 'own']]),
  negativeBalance: (id: string, n: string) =>
    typeCard(id, n, [['negativeBalance', '1'], ['allowNegativeBalanceValue', 'yes'], ['maxNegativeBalance', '3']]),
  applyNotice: (id: string, n: string) =>
    typeCard(id, n, [['applyNotice', '1'], ['enableApplyNotice', 'on'], ['customMessageApplyNotice', 'Tell your team first (fictional).']]),
  durations: (id: string, n: string) => typeCard(id, n, [['durations', '1'], ['duration', 'full_day'], ['duration', 'half_day_am']]),
  document: (id: string, n: string) =>
    typeCard(id, n, [['document', '1'], ['mandatoryAfterDays', '2'], ['maxFileSizeMb', '5'], ['allowedMimeType', 'application/pdf'], ['hrRemarkRequired', 'on']]),
  overrideRules: (id: string, n: string) => typeCard(id, n, [['overrideRules', '1']]),
  cancelApproved: (id: string, n: string) =>
    typeCard(id, n, [['cancelApproved', '1'], ['employeeCancelApproved', 'on'], ['cancelNoticeDays', '2'], ['cancelApproval', 'reapproval'], ['cancelNotify', 'on']]),
};

/** Every column of the row as Postgres renders it, so "unchanged" means byte-identical, not merely equal in JS. */
async function columnsOf(id: string): Promise<Record<string, string>> {
  const [r] = await owner.db.execute<{ j: Record<string, unknown> }>(sql`select to_jsonb(t) as j from public.leave_type t where t.id = ${id}::uuid`);
  expect(r, 'the leave type row exists').toBeTruthy();
  return Object.fromEntries(Object.entries(r.j).map(([k, v]) => [k, JSON.stringify(v)]));
}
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
  state.session = ctx();
});

describe('69d66f90 · the Leave Policy page saves every changed card in one call', () => {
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
        cards.allowUpl(id, name),
        cards.minDays(id, name),
        cards.backdating(id, name, '7'),
        cards.duplicatePolicy(id, name),
      ],
    });
    expect(result).toEqual({ ok: true, saved: 6 });

    const r = await row(id);
    expect(r.yearCycleOverride).toBe('a2a');
    expect(r.accrualMethod).toBe('grant_on_hire_prorated');
    expect(r.allowUnpaidLeave).toBe(true);
    expect(Number(r.minDaysPerApplication)).toBe(1.5);
    expect(r.backdatingLimitDays).toBe(7);
    expect(r.duplicateApplicationPolicy).toBe('restrict_same');
    // Nothing the page did not send moved: the Leave Type tab's settings, the name, Paid, the description.
    expect(r.name).toBe(name);
    expect(r.paid).toBe(true);
    expect(r.description).toBe('Kept (fictional).');
    expect(r.perDateApproval).toBe(true);
    const touched = [
      'year_cycle_override', 'accrual_method', 'accrual_day', 'accrual_unconfigured', 'rounding_method', 'rounding_threshold', 'rounding_bands',
      'entitlement_rounding_method', 'entitlement_rounding_bands', 'allow_unpaid_leave', 'min_days_per_application', 'custom_messages',
      'backdating_limit_days', 'duplicate_application_policy', 'rule_version',
    ];
    const after = await columnsOf(id);
    expect(without(after, touched)).toEqual(without(before, touched));
    expect(Object.keys(before).length, 'non-vacuous: the row has its columns').toBeGreaterThan(20);
  });

  it('every moved setting saves from the Leave Policy page with the value Step 1 used to save', async () => {
    const name = 'Fictional Exam Leave';
    const id = await newType(name);
    const result = await saveLeaveTypeTabAction({
      leaveTypeId: id,
      tab: 'policy',
      cards: [
        cards.cycle(id, name),
        cards.minDays(id, name),
        cards.maxConsecutive(id, name),
        cards.counting(id, name),
        cards.dayTypeInclusion(id, name),
        cards.backdating(id, name, '3'),
        cards.minAdvance(id, name),
        cards.applicationFields(id, name),
        cards.yearLimit(id, name),
      ],
    });
    expect(result).toEqual({ ok: true, saved: 9 });
    const r = await row(id);
    expect(r.yearCycleOverride).toBe('a2a');
    expect(Number(r.minDaysPerApplication)).toBe(1.5);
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

    const everyCard = [
      cards.cycle(id, name), cards.earning(id, 'grant_on_hire_prorated'), cards.balanceSource(id, name), cards.negativeBalance(id, name),
      cards.allowUpl(id, name), cards.minAdvance(id, name), cards.backdating(id, name, '7'), cards.counting(id, name),
      cards.dayTypeInclusion(id, name), cards.applicationFields(id, name), cards.applyNotice(id, name), cards.durations(id, name),
      cards.document(id, name), cards.minDays(id, name), cards.maxConsecutive(id, name), cards.yearLimit(id, name),
      cards.overrideRules(id, name), cards.duplicatePolicy(id, name), cards.cancelApproved(id, name),
    ];
    expect(everyCard, 'as many as the page draws (69d66f90-leave-policy-one-page.dom.test.tsx)').toHaveLength(19);
    expect(await saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'policy', cards: everyCard })).toEqual({ ok: true, saved: 19 });

    const r = await row(id);
    expect(r, 'the save did write the page').toMatchObject({ yearCycleOverride: 'a2a', accrualMethod: 'grant_on_hire_prorated', allowNegativeBalance: true, hrRemarkRequired: true, employeeCancelApproved: true });
    expect(await received()).toEqual(before);
  });
});

describe('69d66f90 · one refused card: nothing on the Leave Policy page is saved', () => {
  it('a refused rules card (the earning method) rolls back the leave type cards around it', async () => {
    const name = 'Fictional Sabbatical';
    const id = await newType(name);
    const before = await columnsOf(id);
    const events = await eventsOn(id, 'leave-type.updated');
    const result = await saveLeaveTypeTabAction({
      leaveTypeId: id,
      tab: 'policy',
      // Monthly Accrual is only for the Annual Leave type; this one is not.
      cards: [cards.cycle(id, name), cards.earning(id, 'earned_monthly'), cards.backdating(id, name, '7')],
    });
    expect(result.ok).toBe(false);
    const errors = result.ok ? [] : result.errors;
    expect(errors.map((e) => e.index), 'only the refused card is named').toEqual([1]);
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
      cards: [cards.cycle(id, name), cards.earning(id, 'grant_on_hire_prorated'), cards.allowUpl(id, name), cards.backdating(id, name, '-1')],
    });
    expect(result.ok).toBe(false);
    const errors = result.ok ? [] : result.errors;
    expect(errors.map((e) => e.index)).toEqual([3]);
    expect(errors[0].error).toContain('Backdating limit');
    expect(await columnsOf(id)).toEqual(before);
  });
});

describe('69d66f90 · the page fits in one save, and the guard is unchanged', () => {
  it('LEAVE_TYPE_TAB_MAX_CARDS holds the 19 cards the Leave Policy page draws; a 21st card is refused before anything runs', async () => {
    expect(LEAVE_TYPE_TAB_MAX_CARDS).toBe(20);
    const name = 'Fictional Jury Leave';
    const id = await newType(name);
    const before = await columnsOf(id);
    const twenty = Array.from({ length: 20 }, (_, i) => cards.backdating(id, name, String(i + 1)));
    expect(await saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'policy', cards: twenty })).toEqual({ ok: true, saved: 20 });
    expect((await row(id)).backdatingLimitDays).toBe(20);
    const mid = await columnsOf(id);
    const result = await saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'policy', cards: [...twenty, cards.backdating(id, name, '99')] });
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
