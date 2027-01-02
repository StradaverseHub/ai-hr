/**
 * 3ac01b97 · One Save per tab of a leave type — WHAT THE TAB'S SAVE WRITES (`saveLeaveTypeTabAction`,
 * app/admin/actions.ts, and core/leave-type-tab-save.ts).
 *
 * The owner-approved plan: each tab has one Save that saves every changed card on the tab together, with the same
 * checks; if any card has a problem nothing on the tab is saved and that card shows its message; cards nobody
 * changed are not touched. The bar (app/admin/leave-config/types/tab-save.tsx) sends each changed card exactly as
 * its form posts it; this file drives the REAL action with those posts and reads what was stored:
 *
 *   · an HR administrator is required — anyone else is sent away before anything runs;
 *   · another tenant's leave type is refused as missing, and nothing of it changes;
 *   · two changed cards are written together, one `leave-type.updated` event per card, and every column of the cards
 *     that were not sent is byte-identical afterwards;
 *   · one refused card means nothing on the tab is saved, and the refusal names that card;
 *   · a card is applied to the tab's leave type, whatever id it carried;
 *   · a rename and another card in one save keep the new name, and a card's carried copy of the name never renames
 *     the type back;
 *   · a rules card (setLeaveTypeRules) and a leave type card share the one transaction;
 *   · the Approval section's chosen workflow (ba72bef2) and its per-date approval card are saved, or refused, together;
 *   · read budget (ADR 0181): one transaction per save; statements recorded as `TAB_SAVE_BUDGET {json}`.
 *
 * Module mocks mirror test/leave-type-workflow-read-budget-ba72bef2.test.ts: redirect() throws, as in real
 * Next.js. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/types' }),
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
import { createEntitlementTemplate } from '../core/entitlement-template';
import { setApprovalTemplateActive } from '../core/leave-approval-template';
import { saveLeaveTypeTabAction, type LeaveTypeTabCard } from '../app/admin/actions';
import { adminCtx, closeAll, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { createStoredTemplate } from './helpers/older-approval-sources';
import { observeStatements } from './helpers/statement-observer';

/** First CI measurement (run 49738608120: 10 and 22 statements) plus room; budgets only go down. Statements grow with
 *  the number of CHANGED cards (one service call each, at most LEAVE_TYPE_TAB_MAX_CARDS), never with employees or
 *  companies. */
const BUDGETS = {
  '2 cards': { transactions: 1, statements: 13 },
  '5 cards': { transactions: 1, statements: 28 },
  /** d5444f97 — Leave Policy of Annual Leave: Unpaid Leave with its pay item, and the two for a resignation. */
  'pay items': { transactions: 1, statements: 22 },
  /** d5444f97 — Negative Balance, its maximum and its pay item: one card that writes both. */
  'negative balance': { transactions: 1, statements: 18 },
} as const;

let b: Base;
const ctx = (): SessionContext => adminCtx(b);
const code = () => `FIC_${randomUUID().slice(0, 8).toUpperCase().replace(/-/g, '')}`;
const typeCard = (entries: [string, string][]): LeaveTypeTabCard => ({ kind: 'type', entries });
const rulesCard = (entries: [string, string][]): LeaveTypeTabCard => ({ kind: 'rules', entries });

/** What tab 4's cards post (app/admin/leave-config/types/leave-type-tabs.tsx), with the name they were drawn with. */
const backdating = (id: string, name: string, days: string): LeaveTypeTabCard =>
  typeCard([['id', id], ['name', name], ['backdating', '1'], ['backdatingLimitDays', days]]);
/** 54667f1a, d5444f97: this card stands where Duplicate Leave Application, then Allow Unpaid Leave, stood; a page that still sends
 *  one of those is refused (test/leave-pay-items-d5444f97.test.ts). */
const perDate = (id: string, name: string, on: boolean): LeaveTypeTabCard =>
  typeCard([['id', id], ['name', name], ['partialApproval', '1'], ...(on ? ([['perDateApproval', 'on']] as [string, string][]) : [])]);
const minAdvance = (id: string, name: string, days: string): LeaveTypeTabCard =>
  typeCard([['id', id], ['name', name], ['minAdvance', '1'], ['minAdvanceDays', days], ['minAdvanceDayType', 'calendar_days']]);
const applyNotice = (id: string, name: string, text: string): LeaveTypeTabCard =>
  typeCard([['id', id], ['name', name], ['applyNotice', '1'], ['enableApplyNotice', 'on'], ['customMessageApplyNotice', text]]);
const dayTypeInclusion = (id: string, name: string): LeaveTypeTabCard =>
  typeCard([['id', id], ['name', name], ['dayTypeInclusion', '1'], ['dayType_restDay', 'on'], ['dayType_publicHoliday', 'on']]);

/** Every column of the row as Postgres renders it, so "unchanged" means byte-identical, not merely equal in JS. */
async function columnsOf(id: string): Promise<Record<string, string>> {
  const [r] = await owner.db.execute<{ j: Record<string, unknown> }>(
    sql`select to_jsonb(t) as j from public.leave_type t where t.id = ${id}::uuid`,
  );
  expect(r, 'the leave type row exists').toBeTruthy();
  return Object.fromEntries(Object.entries(r.j).map(([k, v]) => [k, JSON.stringify(v)]));
}
const without = (cols: Record<string, string>, keys: string[]) =>
  Object.fromEntries(Object.entries(cols).filter(([k]) => !keys.includes(k)));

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
  return (await createLeaveType(ctx(), { counting: 'calendar_days', category: 'operational', code: code(), name, paid: true })).id;
}

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  state.session = ctx();
});

describe('3ac01b97 · who may save a tab', () => {
  it('sends anyone who is not an HR administrator away before anything runs', async () => {
    const id = await newType('Volunteer Leave (fictional)');
    const before = await columnsOf(id);
    state.session = { tenantId: b.tenantId, userId: b.adminUserId, roles: ['employee'] } satisfies SessionContext;
    await expect(
      saveLeaveTypeTabAction({ leaveTypeId: id, cards: [backdating(id, 'Volunteer Leave (fictional)', '5')] }),
    ).rejects.toThrow('NEXT_REDIRECT /');
    expect(await columnsOf(id)).toEqual(before);
  });

  it("refuses another tenant's leave type as missing, and changes nothing of it", async () => {
    const other = await seedBase();
    const before = await columnsOf(other.annualLeaveTypeId);
    const events = await eventsOn(other.annualLeaveTypeId, 'leave-type.updated');
    const result = await saveLeaveTypeTabAction({
      leaveTypeId: other.annualLeaveTypeId,
      cards: [backdating(other.annualLeaveTypeId, 'Annual Leave', '9')],
    });
    expect(result).toEqual({ ok: false, errors: [{ index: -1, error: 'admin.leaveConfigTypes.saveBar.notFound' }] });
    expect(await columnsOf(other.annualLeaveTypeId)).toEqual(before);
    expect(await eventsOn(other.annualLeaveTypeId, 'leave-type.updated')).toBe(events);
  });
});

describe('3ac01b97 · saving every changed card on a tab together', () => {
  it('writes two changed cards, one event each, and leaves every column of the unsent cards byte-identical', async () => {
    const name = 'Study Leave (fictional)';
    const id = await newType(name);
    const before = await columnsOf(id);
    const events = await eventsOn(id, 'leave-type.updated');

    const result = await saveLeaveTypeTabAction({
      leaveTypeId: id,
      cards: [backdating(id, name, '7'), perDate(id, name, true)],
    });
    expect(result).toEqual({ ok: true, saved: 2 });

    const r = await row(id);
    expect(r.backdatingLimitDays).toBe(7);
    expect(r.perDateApproval).toBe(true);
    expect(await eventsOn(id, 'leave-type.updated'), 'one audit event per card, as each card saved alone').toBe(events + 2);
    // The two cards' own columns changed; everything else — the minimum notice, durations, unpaid leave and
    // every other card's settings, the name included — is exactly what it was. `rule_version` is the row's version,
    // which the leave_type_rule_version trigger (migrations 0925/9500) moves on every update: one per card, exactly
    // as two separate card saves move it.
    const after = await columnsOf(id);
    const touched = ['backdating_limit_days', 'custom_messages', 'per_date_approval', 'rule_version'];
    expect(without(after, touched)).toEqual(without(before, touched));
    expect(Number(JSON.parse(after.rule_version)) - Number(JSON.parse(before.rule_version))).toBe(2);
    expect(Object.keys(before).length, 'non-vacuous: the row has its columns').toBeGreaterThan(20);
  });

  it('saves nothing on the tab when one card is refused, and names that card', async () => {
    const name = 'Exam Leave (fictional)';
    const id = await newType(name);
    const before = await columnsOf(id);
    const events = await eventsOn(id, 'leave-type.updated');

    const result = await saveLeaveTypeTabAction({
      leaveTypeId: id,
      cards: [perDate(id, name, true), backdating(id, name, '-1')],
    });
    expect(result.ok).toBe(false);
    const errors = result.ok ? [] : result.errors;
    expect(errors.map((e) => e.index), 'only the refused card is named').toEqual([1]);
    expect(errors[0].error).toContain('Backdating limit');

    expect(await columnsOf(id), 'the valid card before it was rolled back too').toEqual(before);
    expect(await eventsOn(id, 'leave-type.updated')).toBe(events);
  });

  it("applies every card to the tab's leave type, whatever id the card carried", async () => {
    const id = await newType('Marriage Leave (fictional)');
    const elsewhere = await newType('Paternity Leave (fictional)');
    const untouched = await columnsOf(elsewhere);
    const result = await saveLeaveTypeTabAction({
      leaveTypeId: id,
      cards: [backdating(elsewhere, 'Paternity Leave (fictional)', '4')],
    });
    expect(result).toEqual({ ok: true, saved: 1 });
    expect((await row(id)).backdatingLimitDays).toBe(4);
    expect((await row(id)).name, "the tab's type keeps its own name").toBe('Marriage Leave (fictional)');
    expect(await columnsOf(elsewhere)).toEqual(untouched);
  });
});

describe('3ac01b97 · one name per save', () => {
  it('a rename and another card in one save keep the new name; a carried copy never renames the type back', async () => {
    const c = code();
    const { id } = await createLeaveType(ctx(), { counting: 'calendar_days', category: 'operational', code: c, name: 'Sabbatical (fictional)', paid: true });
    const identity = typeCard([
      ['id', id], ['identity', '1'], ['visual', '1'], ['code', c], ['icon', ''], ['color', ''],
      ['name', 'Career Break (fictional)'],
    ]);
    // The Approval card, drawn before the rename, carries the old name.
    const approval = typeCard([['id', id], ['name', 'Sabbatical (fictional)'], ['partialApproval', '1'], ['perDateApproval', 'on']]);
    const result = await saveLeaveTypeTabAction({ leaveTypeId: id, cards: [identity, approval] });
    expect(result).toEqual({ ok: true, saved: 2 });
    expect(await row(id)).toMatchObject({ name: 'Career Break (fictional)', perDateApproval: true });

    // A later save of a card drawn before the rename (the page not yet redrawn) keeps the stored name.
    const stale = await saveLeaveTypeTabAction({ leaveTypeId: id, cards: [backdating(id, 'Sabbatical (fictional)', '3')] });
    expect(stale).toEqual({ ok: true, saved: 1 });
    expect((await row(id)).name).toBe('Career Break (fictional)');
    expect((await row(id)).backdatingLimitDays).toBe(3);
  });
});

describe('a32e894e · Basic Information: three sections, one save, no section wipes its neighbour', () => {
  it('the identity and Approval cards save together; each leaves the other section, Paid and Description alone', async () => {
    const c = code();
    const { id } = await createLeaveType(ctx(), { counting: 'calendar_days', category: 'operational', code: c, name: 'Volunteer Leave (fictional)', paid: false });
    await owner.db.update(schema.leaveType).set({ description: 'Kept (fictional).', backdatingLimitDays: 5 }).where(eq(schema.leaveType.id, id));
    const identity = typeCard([
      ['id', id], ['identity', '1'], ['visual', '1'], ['code', c], ['icon', ''], ['color', ''], ['name', 'Community Leave (fictional)'],
    ]);
    const approvers = typeCard([['id', id], ['name', 'Volunteer Leave (fictional)'], ['partialApproval', '1'], ['perDateApproval', 'on']]);
    const result = await saveLeaveTypeTabAction({ leaveTypeId: id, cards: [identity, approvers] });
    expect(result).toEqual({ ok: true, saved: 2 });
    const r = await row(id);
    expect(r.name).toBe('Community Leave (fictional)');
    expect(r.perDateApproval).toBe(true);
    expect(r.paid, 'Paid is the Unpaid Leave card’s alone').toBe(false);
    expect(r.description).toBe('Kept (fictional).');
    expect(r.backdatingLimitDays, 'a Leave Policy setting is untouched').toBe(5);

    // The next save of the identity section alone leaves the approvers section as saved.
    const again = await saveLeaveTypeTabAction({ leaveTypeId: id, cards: [identity] });
    expect(again).toEqual({ ok: true, saved: 1 });
    expect((await row(id)).perDateApproval).toBe(true);
  });
});

describe('3ac01b97 · cards of different services share the one transaction', () => {
  it("tab 3: the carry rules card and the negative balance card are saved together, each with its own event", async () => {
    const id = b.annualLeaveTypeId;
    const name = (await row(id)).name;
    const rulesEvents = await eventsOn(id, 'leave-type.rules.updated');
    const typeEvents = await eventsOn(id, 'leave-type.updated');
    const carry = rulesCard([
      ['leaveTypeId', id], ['carryBlockRendered', '1'], ['carryForwardEnabled', 'on'], ['carryForwardMax', '5'],
      ['carryForwardPercent', ''], ['carryForwardExpiryMode', 'date'], ['carryForwardExpiryMonth', '3'],
      ['carryForwardExpiryDay', '31'], ['maxBalanceDays', ''],
    ]);
    const negative = typeCard([
      ['id', id], ['name', name], ['negativeBalance', '1'], ['allowNegativeBalanceValue', 'yes'], ['maxNegativeBalance', '2'],
    ]);
    const result = await saveLeaveTypeTabAction({ leaveTypeId: id, cards: [carry, negative] });
    expect(result).toEqual({ ok: true, saved: 2 });
    const r = await row(id);
    expect(r.carryForwardEnabled).toBe(true);
    expect(Number(r.carryForwardMax)).toBe(5);
    expect(r.allowNegativeBalance).toBe(true);
    expect(Number(r.maxNegativeBalance)).toBe(2);
    expect(await eventsOn(id, 'leave-type.rules.updated')).toBe(rulesEvents + 1);
    expect(await eventsOn(id, 'leave-type.updated')).toBe(typeEvents + 1);
  });

  it('tab 3: the default table card is refused with another leave type\'s table and nothing is saved; with its own, both cards are', async () => {
    const id = b.annualLeaveTypeId;
    const name = (await row(id)).name;
    const bands = [
      { fromYears: 0, toYears: 2, days: 20 },
      { fromYears: 2, toYears: null, days: 24 },
    ];
    const own = await createEntitlementTemplate(ctx(), { leaveTypeId: id, name: 'Fictional Default Table', serviceBands: bands, validFrom: '2020-01-01' });
    const otherType = await newType('Fictional Study Leave');
    const foreign = await createEntitlementTemplate(ctx(), { leaveTypeId: otherType, name: 'Fictional Study Table', serviceBands: bands, validFrom: '2020-01-01' });
    const defaultTable = (lineageId: string): LeaveTypeTabCard => ({
      kind: 'defaultTable',
      entries: [['leaveTypeId', id], ['defaultTemplateLineageId', lineageId]],
    });
    const negative = typeCard([
      ['id', id], ['name', name], ['negativeBalance', '1'], ['allowNegativeBalanceValue', 'yes'], ['maxNegativeBalance', '1.5'],
    ]);
    const before = await columnsOf(id);

    const refused = await saveLeaveTypeTabAction({ leaveTypeId: id, cards: [defaultTable(foreign.lineageId), negative] });
    expect(refused.ok).toBe(false);
    expect(refused.ok === false && refused.errors.map((e) => e.index)).toEqual([0]);
    expect(await columnsOf(id), 'the negative balance card rolled back with the refused default table').toEqual(before);

    const result = await saveLeaveTypeTabAction({ leaveTypeId: id, cards: [defaultTable(own.lineageId), negative] });
    expect(result).toEqual({ ok: true, saved: 2 });
    const r = await row(id);
    expect(r.defaultEntitlementTemplateLineageId).toBe(own.lineageId);
    expect(r.allowNegativeBalance).toBe(true);
    expect(Number(r.maxNegativeBalance)).toBe(1.5);
  });

  // ba72bef2 — this section held the priority rules editor; the field that chooses the leave type's workflow replaced it.
  it('Approval: the chosen workflow and the per-date approval card are refused together, then saved together', async () => {
    const id = b.annualLeaveTypeId;
    const levels = [{ kind: 'hr_admin' as const, employmentId: null, alternates: [] }];
    const usable = (await createStoredTemplate(ctx(), { name: 'Fictional HR only', description: null, levels })).id;
    const inactive = (await createStoredTemplate(ctx(), { name: 'Fictional retired', description: null, levels })).id;
    await setApprovalTemplateActive(ctx(), inactive, false);
    const name = (await row(id)).name;
    const workflow = (templateId: string) =>
      typeCard([['id', id], ['name', name], ['approvalWorkflow', '1'], ['approvalTemplateId', templateId]]);
    const partial = typeCard([['id', id], ['name', name], ['partialApproval', '1'], ['perDateApproval', 'on']]);

    // An inactive workflow is refused, so the per-date approval change is not saved either.
    const refused = await saveLeaveTypeTabAction({ leaveTypeId: id, cards: [workflow(inactive), partial] });
    expect(refused.ok).toBe(false);
    const errors = refused.ok ? [] : refused.errors;
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ index: 0 });
    expect(errors[0].error).toContain('leaveTypeWorkflow.refused.unavailable');
    expect(await row(id)).toMatchObject({ perDateApproval: false, approvalTemplateId: null });

    const saved = await saveLeaveTypeTabAction({ leaveTypeId: id, cards: [workflow(usable), partial] });
    expect(saved).toEqual({ ok: true, saved: 2 });
    expect(await row(id)).toMatchObject({ perDateApproval: true, approvalTemplateId: usable });
  });
});

describe('3ac01b97 · read budget (ADR 0181)', () => {
  it('saves a tab in one transaction, and its statements grow only with the cards that changed', async () => {
    const name = 'Community Leave (fictional)';
    const id = await newType(name);
    const measure = async (label: keyof typeof BUDGETS, cards: LeaveTypeTabCard[], leaveTypeId = id, tab?: string) => {
      const observed = await observeStatements(() => saveLeaveTypeTabAction({ leaveTypeId, cards, tab }));
      expect(observed.result).toEqual({ ok: true, saved: cards.length });
      const measured = { label, transactions: observed.transactions, statements: observed.statements.length, ms: Math.round(observed.ms) };
      console.log('TAB_SAVE_BUDGET ' + JSON.stringify(measured));
      expect(measured.transactions, `${label} transactions`).toBe(BUDGETS[label].transactions);
      expect(measured.statements, `${label} statements`).toBeLessThanOrEqual(BUDGETS[label].statements);
      return measured;
    };
    const two = await measure('2 cards', [backdating(id, name, '2'), perDate(id, name, true)]);
    const five = await measure('5 cards', [
      backdating(id, name, '3'),
      minAdvance(id, name, '1'),
      perDate(id, name, false),
      dayTypeInclusion(id, name),
      applyNotice(id, name, 'Fictional notice.'),
    ]);
    // Per card, not per anything else: three more cards cost no more than three times what one card costs.
    const perCard = (five.statements - two.statements) / 3;
    expect(perCard, 'statements per extra card').toBeLessThanOrEqual(Math.ceil(two.statements / 2) + 2);

    const payItem = async (itemCode: string, kind: 'deduction' | 'allowance') =>
      (await owner.db.insert(schema.payComponent).values({ tenantId: b.tenantId, code: itemCode, name: `Fictional ${itemCode}`, kind } as typeof schema.payComponent.$inferInsert)
        .returning({ id: schema.payComponent.id }))[0].id;
    const [earning, deduction] = [await payItem('FENC', 'allowance'), await payItem('FDED', 'deduction')];
    const annual = b.annualLeaveTypeId;
    await measure('pay items', [
      { kind: 'unpaidLeave', entries: [['id', annual], ['name', 'Annual Leave'], ['allowUnpaidUnder', 'balance'], ['allowUnpaid', 'yes'], ['unpaidPayItemId', deduction]] },
      { kind: 'resignationPayItems', entries: [['encashmentPayItemId', earning], ['overtakenPayItemId', deduction]] },
    ], annual, 'policy');
    await measure('negative balance', [{
      kind: 'negativeBalance',
      entries: [['id', annual], ['name', 'Annual Leave'], ['negativeBalance', '1'], ['allowNegativeBalanceValue', 'yes'], ['maxNegativeBalance', '4'], ['negativePayItemId', deduction]],
    }], annual, 'policy');
  });
});
