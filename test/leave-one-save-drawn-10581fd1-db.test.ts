/**
 * Board 10581fd1 (D4): A CARD OF THE LEAVE TYPE SCREEN KNOWS EVERY SETTING ITS SAVE WRITES (lib/leave-type-card-fields.ts).
 *
 * What a card compares is a list, and a setting that is not on it could be written over without anybody being told. So each card is
 * saved alone, on a real database, and what it changed of the stored row is held against its list: nothing it wrote is missing, and
 * nothing it does not write is on it for no reason. The cards of Application Rules are the ones recorded in
 * test/fixtures/application-rules-before-acf8325b.json as the screen sends them now; the others are written out here.
 * And what the page is drawn with is what the Save reads: the same texts for the same stored values, for every kind of value.
 * All names are invented.
 */
import { readFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false }) }));
vi.mock('next-intl/server', () => {
  const t = Object.assign((key: string) => key, { rich: (key: string) => key, has: () => true });
  return { getLocale: async () => 'en', getTranslations: async () => t };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()), getSession: async () => state.session, getBrowserCommandSession: async () => state.session,
}));

import { saveLeaveTypeTabAction, type LeaveTypeTabCard } from '../app/admin/actions';
import { createEntitlementTemplate } from '../core/entitlement-template';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { DRAWN_COLUMNS, leaveTypeCardFields } from '../lib/leave-type-card-fields';
import { LEAVE_COLOR_TOKENS, LEAVE_ICON_KEYS } from '../lib/leave-visual-keys';
import { closeAll, entitledCtx, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { CASES, ID, NAME, postedNow, REASONS, type Sent } from './helpers/application-rules-posts-acf8325b';
import { createStoredTemplate } from './helpers/older-approval-sources';
import { cardsOf, drawnPage, from } from './helpers/leave-one-save-10581fd1';

const BEFORE = (JSON.parse(readFileSync(new URL('./fixtures/application-rules-before-acf8325b.json', import.meta.url), 'utf8')) as { sent: Record<string, Sent> }).sent;
const HALVES = JSON.stringify([{ from: 0, to: 0.5, result: 0.5 }, { from: 0.51, to: 1, result: 1 }]);
/** Columns a Save moves that are no setting: they count the saves, or say when something was changed. */
const NO_SETTING = ['rule_version', 'created_at', 'updated_at', 'earning_changed_at', 'accrual_unconfigured'];
/** Stored under another name in what a page is drawn with. */
const ELSEWHERE: Record<string, (field: string) => boolean> = {
  custom_messages: (field) => field.startsWith('message:'),
  year_cycle_override: (field) => field === 'year_cycle',
  pending_year_cycle_job_id: (field) => field === 'year_cycle',
};

let b: Base, hr: SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  await setModule(b.tenantId, 'toil', 'active');
  hr = await entitledCtx(b);
  state.session = hr;
  await owner.db.delete(schema.leaveType).where(eq(schema.leaveType.code, 'REPLACEMENT'));
  await owner.db.update(schema.leaveType).set({ code: 'FICTIONAL_BASE', role: null, archivedAt: new Date('2026-01-01T00:00:00Z') }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
  await owner.db.insert(schema.leaveReason).values(REASONS.map(({ id, name }) => ({ id, name, tenantId: b.tenantId })));
});

type Row = Partial<typeof schema.leaveType.$inferInsert>;
async function start(row: Row = {}) {
  await owner.db.delete(schema.leaveTypeReason).where(eq(schema.leaveTypeReason.leaveTypeId, ID));
  await owner.db.delete(schema.leaveType).where(eq(schema.leaveType.id, ID));
  await owner.db.insert(schema.leaveType).values({ code: 'FICTIONAL', accrualMethod: 'grant_on_hire_prorated', ...row, id: ID, tenantId: b.tenantId, name: NAME, counting: 'working_days' } as typeof schema.leaveType.$inferInsert);
  await owner.db.insert(schema.leaveTypeReason).values(REASONS.filter((reason) => reason.ticked).map(({ id }) => ({ tenantId: b.tenantId, leaveTypeId: ID, leaveReasonId: id })));
}
const columns = async () => (await owner.db.execute<{ j: Record<string, unknown> }>(sql`select to_jsonb(t) as j from public.leave_type t where t.id = ${ID}::uuid`))[0]!.j;
const differing = (a: Record<string, unknown>, z: Record<string, unknown>) => [...new Set([...Object.keys(a), ...Object.keys(z)])].filter((name) => JSON.stringify(a[name]) !== JSON.stringify(z[name]));

/** Saves one card alone and answers the settings it says it writes, having checked that it wrote no other. `turnsOff`: what the rules
 *  turn off because of it, which is no choice of the card. */
async function alone(card: LeaveTypeTabCard, label: string, turnsOff: string[] = []): Promise<{ fields: string[]; changed: string[] }> {
  const page = await drawnPage(hr, ID), before = await columns();
  const fields = leaveTypeCardFields(card.kind, (name) => card.entries.find(([field]) => field === name)?.[1], page);
  expect(await saveLeaveTypeTabAction({ leaveTypeId: ID, cards: [from(page, card)] }), label).toMatchObject({ ok: true, saved: 1 });
  const changed = differing(page, await drawnPage(hr, ID));
  expect(changed.filter((name) => !fields.includes(name)), `${label}: written, and not compared`).toEqual(turnsOff);
  for (const column of differing(before, await columns()).filter((name) => !NO_SETTING.includes(name))) {
    expect(fields.some(ELSEWHERE[column] ?? ((field) => field === column)), `${label}: ${column} was written, and is not compared`).toBe(true);
  }
  return { fields, changed };
}

/** The settings some card was seen to change, over the whole file: the last test says which were never seen. */
const seen = new Set<string>(), listed = new Set<string>();
const note = ({ fields, changed }: { fields: string[]; changed: string[] }) => { fields.forEach((name) => listed.add(name)); changed.forEach((name) => seen.add(name)); };

const ON: Row = {
  minDaysPerApplication: '1.00', durations: ['full_day'], customMessages: { minDaysPerApplication: 'Take one day or more (fictional).', applyNotice: 'Hand over your work first (fictional).' },
  maxConsecutiveDays: '14.00', maxConsecutiveUnit: 'working_days', maxDaysPerLeaveYear: '20.00', maxDaysPeriod: 'calendar_year', requiresDocument: true, mandatoryAfterDays: 2,
  maxDocBytes: 5 * 1024 * 1024, allowedMimeTypes: ['application/pdf', 'image/jpeg'], hrRemarkRequired: true, employeeRemarkRequired: true, employeeCancelApproved: true,
  cancelNoticeDays: 3, cancelAutoApprove: true, cancelNotify: true, minAdvanceDays: 3, minAdvanceDayType: 'working_days', backdatingLimitDays: 7, dayTypeInclusion: { restDay: true }, halfShiftFullDeduction: true,
};

describe('10581fd1 · every card compares what it writes', () => {
  it.each(Object.entries(CASES).filter(([, c]) => !c.kind))('Application Rules: %s', async (name, c) => {
    const sent = postedNow(BEFORE[name]!, c.base) as LeaveTypeTabCard[];
    expect(sent.length).toBeGreaterThan(0);
    await start(c.base === 'on' ? ON : { employeeCancelApproved: false });
    for (const [index, card] of sent.entries()) note(await alone(card, `${name} [${index}]`));
  });

  it('Basic Information, Leave Policy and Entitlement Table', async () => {
    await start({ role: null });
    const item = async (code: string, kind: 'deduction' | 'allowance') => (await owner.db.insert(schema.payComponent).values({ tenantId: b.tenantId, code, name: `Fictional ${code}`, kind } as typeof schema.payComponent.$inferInsert)
      .returning({ id: schema.payComponent.id }))[0]!.id;
    const [deduction, earning] = [await item('FDED', 'deduction'), await item('FENC', 'allowance')];
    const workflow = (await createStoredTemplate(hr, { name: 'Fictional HR only', description: null, levels: [{ kind: 'hr_admin' as const, employmentId: null, alternates: [] }] })).id;
    const table = await createEntitlementTemplate(hr, { leaveTypeId: ID, name: 'Fictional Executive', serviceBands: [{ fromYears: 0, toYears: null, days: 14 }], validFrom: '2020-01-01' });
    const c = cardsOf(ID, NAME);
    const steps: [string, LeaveTypeTabCard][] = [
      ['the details', { kind: 'type', entries: [['id', ID], ['identity', '1'], ['visual', '1'], ['code', 'FICTIONAL_TWO'], ['icon', LEAVE_ICON_KEYS[0]!], ['color', LEAVE_COLOR_TOKENS[0]!], ['name', 'Fictional Renamed']] }],
      ['the workflow', c.workflow(workflow)],
      ['date by date', c.perDate(true)],
      ['the scheduler', c.schedule(true, 6)],
      ['the cycle', c.cycle('c2c')],
      ['the ticks of Allow proration', c.proration(false, true)],
      ['a quota', c.cycle('event', '4')],
      ['a leave year again', c.cycle('a2a')],
      ['the earning method', c.earning('earned_monthly', [['accrualDay', '5'], ['roundingMethodRendered', '1'], ['roundingMethod', 'custom'], ['roundingBands', HALVES], ['entitlementRoundingMethodRendered', '1'], ['entitlementRoundingMethod', 'custom'], ['entitlementRoundingBands', HALVES]])],
      ['the carry', c.carry('5')],
      ['negative balance', { ...c.negative('3'), entries: [...c.negative('3').entries, ['negativePayItemId', deduction]] }],
      ['unpaid leave', c.unpaid(true, 'balance', deduction)],
      ['the default table', c.defaultTable(table.lineageId)],
      ['the open table', c.table(table.lineageId, { name: 'Fictional Executive', days: 17, from: '2020-01-01', carryDays: '4' })],
      ['No Balance', c.details({ code: 'FICTIONAL_TWO', entitlementType: 'balance' })],
    ];
    for (const [label, card] of steps) {
      // Days given per event have no yearly entitlement to add, so the running scheduler goes off, whoever set it last.
      const done = await alone(card, label, label === 'a quota' ? ['schedule'] : []);
      if (label !== 'No Balance') expect(done.changed.length, `${label}: non-vacuous, it changed something`).toBeGreaterThan(0);
      note(done);
    }
    // Annual Leave's own two. Its mark is no setting of the screen (80f9d462).
    await owner.db.update(schema.leaveType).set({ role: 'annual' }).where(eq(schema.leaveType.id, ID));
    note(await alone({ kind: 'resignationPayItems', entries: [['encashmentPayItemId', earning], ['overtakenPayItemId', deduction]] }, 'a resignation'));
  });

  it('No Balance also writes what Allow Unpaid Leave means for it; “Follow RL Credit”, only its box', async () => {
    await start({ paid: true, allowUnpaidLeave: true });
    const none = await alone(cardsOf(ID, NAME).details({ code: 'FICTIONAL', entitlementType: 'none' }), 'No Balance');
    expect(none.changed.sort()).toEqual(['entitlement_type', 'paid']);
    note(none);
    await start({ code: 'REPLACEMENT', role: 'replacement' });
    const follow = await alone(cardsOf(ID, NAME).followCredit(true), 'follow');
    expect(follow.changed).toEqual(['follow_replacement_credit']);
    note(follow);
  });

  it('and nothing is on the lists that no card was seen to change', () => {
    // Settings the screen's cards write only on leave types, or in combinations, the steps above do not make.
    const elsewhere = [...listed].filter((name) => !seen.has(name)).sort();
    console.log('DRAWN_NEVER_CHANGED ' + JSON.stringify(elsewhere));
    expect(listed.size).toBeGreaterThan(50);
    expect(elsewhere.length).toBeLessThan(listed.size / 3);
  });
});

describe('10581fd1 · what the page is drawn with', () => {
  it('is only for the leave type it is asked for, short, and the same for the same stored values', async () => {
    await start(ON);
    const one = await drawnPage(hr, ID), again = await drawnPage(hr, ID);
    expect(again).toEqual(one);
    expect(Object.keys(one)).toEqual(expect.arrayContaining([...DRAWN_COLUMNS, 'reasons', 'schedule', 'proration', 'year_cycle']));
    for (const [name, text] of Object.entries(one)) expect(text.length, name).toBeLessThanOrEqual(24);
    // Every column the lists name is a column: none of them reads as "not there".
    const row = await columns();
    expect(DRAWN_COLUMNS.filter((column) => !Object.hasOwn(row, column))).toEqual([]);
    await owner.db.update(schema.leaveType).set({ allowedMimeTypes: ['application/pdf', 'image/png'] }).where(eq(schema.leaveType.id, ID));
    expect(differing(one, await drawnPage(hr, ID)), 'a long value differs by its mark').toEqual(['allowed_mime_types']);
  });
});
