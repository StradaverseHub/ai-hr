/**
 * Board 54667f1a (owner-approved plan, points 2 to 5) — WHAT THE LEAVE TYPE SCREENS SAVE, and what they no longer take.
 *
 *   · a page opened before the change still posts Allowed Durations, Balance Deduction Source, Duplicate Leave Application,
 *     Override Leave Application, or a minimum that did not yet decide the durations: refused by the tab's Save and by the
 *     card's own, with a message to reload the page, and nothing is saved, not even the card beside it;
 *   · the Emergency Leave box saves the one stored rule it stands for, leaves the rules nobody sees, and is refused on
 *     Emergency Leave itself and while the organisation has no active Emergency Leave type;
 *   · D3: Balance Deduction Source and Duplicate Leave Application stay where they are set, through every card of both tabs,
 *     in a duplicated leave type and through an import, and go on deciding, with the reason in words;
 *   · D4, D8: a new leave type checks no duplicates and starts with a minimum of 1 day, whoever creates it.
 *
 * The real actions with the posts a browser makes; the messages are the real English ones. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/admin/leave-config/types' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => undefined, delete: () => undefined }),
}));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { readFileSync: readText } = await import('node:fs');
  const messages = JSON.parse(readText('messages/en.json', 'utf8'));
  const translate = (namespace?: string) => createTranslator({ locale: 'en', messages, namespace: namespace as never });
  return { getLocale: async () => 'en', getTranslations: async (arg?: string | { namespace?: string }) => translate(typeof arg === 'string' ? arg : arg?.namespace) };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  redirect: vi.fn((url: string) => { throw Object.assign(new Error(`NEXT_REDIRECT ${url}`), { digest: `NEXT_REDIRECT;replace;${url}` }); }),
}));
vi.mock('../lib/session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/session')>()),
  getSession: async () => state.session,
  getBrowserCommandSession: async () => state.session,
}));

import * as schema from '../db/schema';
import { saveLeaveTypeTabAction, updateLeaveTypeAction, type LeaveTypeTabCard } from '../app/admin/actions';
import { archiveLeaveType, createLeaveType, duplicateLeaveType, updateLeaveType } from '../core/admin';
import { DuplicateLeaveApplicationError, InsufficientLeaveBalanceOnSubmitError, LeaveDurationNotAllowedError } from '../core/leave';
import { ensureReplacementLeaveTypeForSweepTx } from '../core/toil';
import { seedReferenceDataMY } from '../localization/my/provision';
import { adminCtx, closeAll, eventTypesFor, latestEventPayload, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { withTenant } from '../db/client';
import { APPLY_ON, MON, outsideApproverFixture, type OutsideApproverFixture } from './helpers/outside-approver-fixture';

const RELOAD = 'This page has changed since you opened it. Nothing was saved. Reload the page and try again.';
const NAME = 'Fictional Family Leave';
let f: OutsideApproverFixture;
let emergency: string;

// The clock stands on the fixture's application day, so nothing here depends on the real date.
beforeAll(async () => { vi.useFakeTimers({ now: new Date(`${APPLY_ON}T02:00:00Z`), toFake: ['Date'] }); await migrateTestDb(); });
afterAll(async () => { vi.useRealTimers(); await closeAll(); });
beforeEach(async () => {
  await resetDb();
  f = await outsideApproverFixture();
  emergency = await addType({ code: 'EMERGENCY', name: 'Emergency Leave' });
  state.session = f.hr;
});

type NewType = typeof schema.leaveType.$inferInsert;
const code = () => `FIC_${randomUUID().slice(0, 8).toUpperCase()}`;
async function addType(over: Partial<NewType> = {}, tenantId = f.b.tenantId): Promise<string> {
  const [row] = await owner.db.insert(schema.leaveType)
    .values({ tenantId, code: code(), name: NAME, paid: true, counting: 'calendar_days', minDaysPerApplication: '1.00', ...over })
    .returning({ id: schema.leaveType.id });
  return row!.id;
}
const row = async (id: string) => (await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0]!;
const wholeRow = async (id: string) => (await owner.db.execute<{ j: Record<string, unknown> }>(sql`select to_jsonb(t) as j from public.leave_type t where t.id=${id}::uuid`))[0]!.j;

const card = (id: string, entries: [string, string][], name = NAME): LeaveTypeTabCard => ({ kind: 'type', entries: [['id', id], ['name', name], ...entries] });
const save = (leaveTypeId: string, ...cards: LeaveTypeTabCard[]) => saveLeaveTypeTabAction({ leaveTypeId, cards, tab: 'application' });
/** The card's own Save: where it went. */
const post = async (one: LeaveTypeTabCard): Promise<string> => {
  const form = new FormData();
  for (const [key, value] of one.entries) form.append(key, value);
  const error = await updateLeaveTypeAction(form).then(() => null, (e: Error) => e);
  expect(error?.message).toMatch(/^NEXT_REDIRECT /);
  return decodeURIComponent(error!.message.slice('NEXT_REDIRECT '.length).replace(/\+/g, ' '));
};
const backdating = (id: string): LeaveTypeTabCard => card(id, [['backdating', '1'], ['backdatingLimitDays', '9']]);
const notice = (id: string, days: string, more: [string, string][] = []): LeaveTypeTabCard =>
  card(id, [['minAdvance', '1'], ['minAdvanceDays', days], ['minAdvanceDayType', 'calendar_days'], ...more]);
const BOX: [string, string] = ['offerEmergencyShown', '1'];
const TICKED: [string, string] = ['offerEmergencyLeave', 'on'];

describe('54667f1a · a page opened before the change', () => {
  it.each<[string, [string, string][]]>([
    ['Allowed Durations', [['durations', '1'], ['duration', 'half_day_am'], ['duration', 'half_day_pm']]],
    ['Balance Deduction Source', [['balanceSource', '1'], ['balanceSourceTypeId', '']]],
    ['Duplicate Leave Application', [['duplicatePolicy', '1'], ['duplicatePolicyValue', 'allow']]],
    ['Override Leave Application', [['overrideRules', '1']]],
    ['a minimum that did not decide the durations yet', [['minDays', '1'], ['minDaysPerApplication', '0.5']]],
  ])('%s is refused by both saves, with a message to reload, and nothing is saved', async (_name, entries) => {
    const id = await addType({ duplicateApplicationPolicy: 'restrict_any', balanceSourceTypeId: f.b.annualLeaveTypeId,
      overrideRules: [{ trigger: 'advance_notice_not_met', action: 'convert_to_emergency', enabled: true }] });
    const before = await wholeRow(id);
    // The card beside it is one the page still has: it is not saved either, and the refusal is on the card that is gone.
    expect(await save(id, backdating(id), card(id, entries))).toEqual({ ok: false, errors: [{ index: 1, error: RELOAD, code: 'pageChanged' }] });
    expect(await post(card(id, entries))).toContain(RELOAD);
    // A forged post that says it is another card as well is still the card that is gone.
    expect(await save(id, card(id, [...entries, ['backdating', '1'], ['backdatingLimitDays', '9']]))).toMatchObject({ ok: false, errors: [{ code: 'pageChanged' }] });
    expect(await wholeRow(id)).toEqual(before);
    expect(await eventTypesFor(f.b.tenantId, id)).toEqual([]);
  });

  it('is not refused for what still means the same: the two maximums, saved on their own', async () => {
    const id = await addType();
    expect(await save(id, card(id, [['maxConsecutive', '1'], ['maxConsecutiveMode', 'limited'], ['maxConsecutiveDays', '6'], ['maxConsecutiveUnit', 'working_days']]))).toEqual({ ok: true, saved: 1 });
    expect(await row(id)).toMatchObject({ maxConsecutiveDays: '6.00', maxConsecutiveUnit: 'working_days', minDaysPerApplication: '1.00' });
  });
});

describe('54667f1a · one minimum saves what employees can choose', () => {
  const limits = (id: string, min: string) => card(id, [['minDays', '1'], ['minDaysDurations', '1'], ['minDaysPerApplication', min], ['customMessageMinDays', ''],
    ['maxConsecutive', '1'], ['maxConsecutiveDays', '5'], ['maxConsecutiveUnit', 'calendar_days'], ['applicationLimits', '1'], ['maxDaysPerLeaveYear', '']]);

  it('writes the minimum and the durations it stands for together, and says both in the record', async () => {
    const id = await addType();
    for (const [min, stored, durations] of [['0.50', '0.50', ['half_day_am', 'half_day_pm']], ['', null, ['half_day_am', 'half_day_pm', 'hourly']], ['2.00', '2.00', null]] as const) {
      const was = await row(id);
      expect(await save(id, limits(id, min))).toEqual({ ok: true, saved: 1 });
      expect(await row(id), min).toMatchObject({ minDaysPerApplication: stored, durations, maxConsecutiveDays: '5.00', maxDaysPerLeaveYear: null });
      const event = await latestEventPayload(f.b.tenantId, id, 'leave-type.updated') as { before: Record<string, unknown>; after: Record<string, unknown> };
      expect([event.before.durations ?? null, event.after.durations ?? null], min).toEqual([was.durations, durations]);
    }
  });

  it('a leave type the conversion left alone keeps its durations until another minimum is saved', async () => {
    const id = await addType({ minDaysPerApplication: '1.00', durations: ['half_day_am'] });
    expect(await save(id, limits(id, '1.00'))).toEqual({ ok: true, saved: 1 });
    expect(await row(id)).toMatchObject({ minDaysPerApplication: '1.00', durations: ['half_day_am'], maxConsecutiveDays: '5.00' });
    expect(await save(id, limits(id, '0.50'))).toEqual({ ok: true, saved: 1 });
    expect(await row(id)).toMatchObject({ minDaysPerApplication: '0.50', durations: ['half_day_am', 'half_day_pm'] });
  });

  it.each(['0.3', '0.25', '0', '-1', 'abc'])('refuses a minimum of %s and changes nothing', async (min) => {
    const id = await addType();
    const before = await wholeRow(id);
    expect(await save(id, limits(id, min))).toMatchObject({ ok: false, errors: [{ index: 0 }] });
    expect(await wholeRow(id)).toEqual(before);
  });
});

describe('54667f1a · Offer Emergency Leave when the notice is too short', () => {
  const rule = () => ({ trigger: 'advance_notice_not_met', action: 'convert_to_emergency', enabled: true, targetLeaveTypeId: emergency });
  const HIDDEN = { trigger: 'insufficient_balance', action: 'split_unpaid', enabled: true } as const;

  it('saves the stored rule with the notice, keeps the rules nobody sees, and records before and after', async () => {
    const id = await addType({ overrideRules: [HIDDEN] });
    expect(await save(id, notice(id, '7', [BOX, TICKED]))).toEqual({ ok: true, saved: 1 });
    expect(await row(id)).toMatchObject({ minAdvanceDays: 7, overrideRules: [rule(), HIDDEN] });
    expect(await latestEventPayload(f.b.tenantId, id, 'leave-type.updated')).toMatchObject({ before: { overrideRules: [HIDDEN] }, after: { overrideRules: [rule(), HIDDEN] } });
    // The card's own Save does the same; a card without the box, and an unchanged box, leave the rule as it is.
    expect(await post(notice(id, '7', [BOX]))).not.toContain('error=');
    expect((await row(id)).overrideRules).toEqual([HIDDEN]);
    await save(id, notice(id, '7', [BOX, TICKED]));
    for (const more of [[], [TICKED], [BOX, TICKED]]) {
      expect(await save(id, notice(id, '5', more))).toEqual({ ok: true, saved: 1 });
      expect((await row(id)).overrideRules, JSON.stringify(more)).toEqual([rule(), HIDDEN]);
    }
  });

  it('an unticked box that was drawn unticked leaves a rule the screen does not show', async () => {
    const other = await addType({ name: 'Fictional Other Leave' });
    for (const stored of [[{ ...rule(), targetLeaveTypeId: other }], [{ trigger: 'advance_notice_not_met', action: 'block', enabled: true }]] as NonNullable<NewType['overrideRules']>[]) {
      const id = await addType({ name: `Fictional ${randomUUID().slice(0, 6)}`, overrideRules: stored });
      expect(await save(id, card(id, [['minAdvance', '1'], ['minAdvanceDays', '3'], ['minAdvanceDayType', 'calendar_days'], BOX], (await row(id)).name))).toEqual({ ok: true, saved: 1 });
      expect(await row(id)).toMatchObject({ minAdvanceDays: 3, overrideRules: stored });
    }
  });

  it('is refused, ticked or not, once the organisation has no active Emergency Leave type; another customer\'s does not count', async () => {
    const id = await addType({ overrideRules: [{ ...rule() }] as NewType['overrideRules'] });
    await addType({ code: 'EMERGENCY', name: 'Emergency Leave' }, (await seedBase()).tenantId);
    await archiveLeaveType(f.hr, { id: emergency, archived: true });
    const before = await wholeRow(id);
    const error = 'Your organisation has no active Emergency Leave type any more, so applications cannot be submitted as Emergency Leave. Nothing was saved. Reload the page and try again.';
    for (const more of [[BOX, TICKED], [BOX]]) {
      expect(await save(id, notice(id, '7', more))).toEqual({ ok: false, errors: [{ index: 0, error, code: 'noEmergencyType' }] });
      expect(await post(notice(id, '7', more))).toContain(error);
    }
    expect(await wholeRow(id), 'not the days of notice either').toEqual(before);
    // The page as it is drawn now has no box: the notice is saved and the rule waits.
    expect(await save(id, notice(id, '7'))).toEqual({ ok: true, saved: 1 });
    expect(await row(id)).toMatchObject({ minAdvanceDays: 7, overrideRules: [rule()] });
  });

  it.each<[string, { code?: string; role?: 'emergency' }]>([['by its seeded code', {}], ['by its role', { code: 'EL_FIC', role: 'emergency' }]])('is refused on Emergency Leave itself, %s', async (_name, over) => {
    await owner.db.update(schema.leaveType).set(over.code ? over : { code: 'EMERGENCY' }).where(eq(schema.leaveType.id, emergency));
    const before = await wholeRow(emergency);
    expect(await save(emergency, card(emergency, [['minAdvance', '1'], ['minAdvanceDays', '2'], ['minAdvanceDayType', 'calendar_days'], BOX, TICKED], 'Emergency Leave')))
      .toEqual({ ok: false, errors: [{ index: 0, error: 'Emergency Leave cannot be submitted as itself. Nothing was saved. Reload the page and try again.', code: 'emergencyItself' }] });
    expect(await wholeRow(emergency)).toEqual(before);
  });

  it('someone who is not an HR administrator is sent away, and the service changes nothing for them', async () => {
    const id = await addType();
    const before = await wholeRow(id);
    state.session = f.nurul.ctx;
    await expect(save(id, notice(id, '7', [BOX, TICKED]))).rejects.toThrow('NEXT_REDIRECT /');
    await updateLeaveType(f.nurul.ctx, { id, name: NAME, minAdvanceDays: 7, offerEmergencyLeave: true }).catch(() => null);
    expect(await wholeRow(id)).toEqual(before);
  });
});

describe('54667f1a · D3: the two settings no screen shows any more', () => {
  const hidden = (r: { balanceSourceTypeId: string | null; duplicateApplicationPolicy: string | null }) => [r.balanceSourceTypeId, r.duplicateApplicationPolicy];

  it('every card of both tabs keeps them, and so does a duplicated leave type', async () => {
    const id = await addType({ balanceSourceTypeId: f.b.annualLeaveTypeId, duplicateApplicationPolicy: 'restrict_any' });
    const stored = hidden(await row(id));
    const cards: [string, string][][] = [
      [['backdating', '1'], ['backdatingLimitDays', '9']],
      [['minAdvance', '1'], ['minAdvanceDays', '2'], ['minAdvanceDayType', 'working_days'], BOX, TICKED],
      [['minDays', '1'], ['minDaysDurations', '1'], ['minDaysPerApplication', '0.50'], ['maxConsecutive', '1'], ['maxConsecutiveDays', ''], ['applicationLimits', '1'], ['maxDaysPerLeaveYear', '10']],
      [['applicationFields', '1'], ['requiresDocumentValue', 'optional']],
      [['negativeBalance', '1'], ['allowNegativeBalanceValue', 'yes'], ['maxNegativeBalance', '5']],
      [['counting', '1'], ['countingValue', 'working_days']],
    ];
    const unpaid = { kind: 'unpaidLeave' as const, entries: [['id', id], ['name', NAME], ['allowUnpaidUnder', 'balance'], ['allowUnpaid', 'no']] as [string, string][] };
    expect(await save(id, ...cards.map((entries) => card(id, entries)), unpaid)).toEqual({ ok: true, saved: cards.length + 1 });
    expect(await row(id)).toMatchObject({ backdatingLimitDays: 9, minDaysPerApplication: '0.50', maxDaysPerLeaveYear: '10.00', counting: 'working_days' });
    expect(hidden(await row(id))).toEqual(stored);
    const copy = await duplicateLeaveType(f.hr, { sourceId: id, code: 'FIC_COPY', name: 'Fictional Copy' });
    expect(hidden(await row(copy.id))).toEqual(stored);
  });

  it('no import writes a leave type, so none can change them', () => {
    const imports = readdirSync('core').filter((file) => /import/.test(file) && file.endsWith('.ts'));
    expect(imports).toEqual(expect.arrayContaining(['leave-history-import.ts']));
    for (const file of imports) expect(readFileSync(`core/${file}`, 'utf8'), file).not.toMatch(/(?:insert|update)\(leaveType\)|(?:insert into|update)\s+(?:public\.)?leave_type\b/i);
  });

  it('they go on deciding, and say why: a second application on the same dates, and the balance of the other leave type', async () => {
    // Taken from Annual Leave, of which everybody here has 20 days.
    const id = await addType({ balanceSourceTypeId: f.b.annualLeaveTypeId, duplicateApplicationPolicy: 'restrict_any' });
    await f.apply(f.nurul, 0, { leaveTypeId: id });
    const twice = await f.apply(f.nurul, 0, { leaveTypeId: id }).catch((e: Error) => e);
    expect(twice).toBeInstanceOf(DuplicateLeaveApplicationError);
    expect((twice as Error).message).toBe('A leave application already exists for the selected date. Multiple leave applications on the same date are not allowed.');
    const [{ left }] = await owner.db.execute<{ left: string }>(sql`select coalesce(sum(days),0)::text as left from public.leave_ledger where employment_id=${f.nurul.employmentId}::uuid and leave_type_id=${f.b.annualLeaveTypeId}::uuid`);
    expect(Number(left)).toBe(20);
    await owner.db.insert(schema.leaveLedger).values({ tenantId: f.b.tenantId, employmentId: f.nurul.employmentId, leaveTypeId: f.b.annualLeaveTypeId, entryType: 'adjustment', days: '-16.00', effectiveOn: APPLY_ON });
    await expect(f.apply(f.nurul, 1, { leaveTypeId: id }), 'one day of Annual Leave is left').rejects.toBeInstanceOf(InsufficientLeaveBalanceOnSubmitError);
  });
});

describe('54667f1a · no refusal sends HR to a setting that is gone', () => {
  it('a leave type that takes its balance from another one: what is refused, and what HR can do', async () => {
    const lender = await addType({ code: 'FIC_LENDS', name: 'Fictional Lending Leave' });
    const id = await addType({ balanceSourceTypeId: lender });
    expect(await save(id, card(id, [['yearCycle', '1'], ['yearCycleValue', 'event'], ['eventDaysPerEvent', '3']]))).toMatchObject({
      ok: false, errors: [{ index: 0, error: `${NAME} takes its balance from another leave type, so it cannot use Event / Lifetime Quota, which counts its own days. Choose another Leave Cycle.` }] });
    await archiveLeaveType(f.hr, { id: lender, archived: true });
    await expect(duplicateLeaveType(f.hr, { sourceId: id, code: 'FIC_COPY', name: 'Fictional Copy' })).rejects
      .toThrow('This leave type takes its balance from Fictional Lending Leave, which is inactive, so it cannot be duplicated. Make Fictional Lending Leave active first, or add a new leave type instead.');
    // The advice works.
    await archiveLeaveType(f.hr, { id: lender, archived: false });
    expect((await row((await duplicateLeaveType(f.hr, { sourceId: id, code: 'FIC_COPY', name: 'Fictional Copy' })).id)).balanceSourceTypeId).toBe(lender);
  });

  it('no message of the leave type screens and no refusal of the service names one of the removed sections', () => {
    const texts = (value: unknown): string[] => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(texts) : []);
    const { leave, leaveConfigTypes, leaveTypeList } = JSON.parse(readFileSync('messages/en.json', 'utf8')).admin;
    const messages = texts({ leave, leaveConfigTypes, leaveTypeList });
    expect(messages.length).toBeGreaterThan(300);
    const thrown = [...readFileSync('core/admin.ts', 'utf8').matchAll(/new \w*Error\(\s*(['"`])([\s\S]*?)\1/g)].map((m) => m[2]!);
    expect(thrown.length).toBeGreaterThan(100);
    const gone = /balance deduction source first|change that first|allowed durations|duplicate leave application|override leave application/i;
    expect([...messages, ...thrown].filter((text) => gone.test(text))).toEqual([]);
  });
});

describe('54667f1a · D4 and D8: a new leave type', () => {
  it('starts with a minimum of 1 day and no duplicate check, whoever creates it', async () => {
    const byHr = (await createLeaveType(f.hr, { counting: 'calendar_days', category: 'operational', code: 'FIC_NEW', name: 'Fictional New Leave', paid: true })).id;
    await owner.db.delete(schema.leaveType).where(eq(schema.leaveType.code, 'REPLACEMENT'));
    const byCredit = await withTenant(adminCtx(f.b), (tx) => ensureReplacementLeaveTypeForSweepTx(tx, adminCtx(f.b)));
    const [tenant] = await owner.db.insert(schema.tenant).values({ workosOrgId: `org_${randomUUID()}`, name: 'Fictional New Group' }).returning({ id: schema.tenant.id });
    const seeded = await owner.db.transaction((tx) => seedReferenceDataMY(tx as never, tenant!.id));
    const ids = [byHr, byCredit, ...Object.values(seeded)];
    expect(ids.length).toBeGreaterThan(5);
    for (const id of ids) {
      const type = await row(id);
      expect([type.minDaysPerApplication, type.durations, type.duplicateApplicationPolicy ?? 'allow'], type.code).toEqual(['1.00', null, 'allow']);
    }
  });

  it('takes full days only, and two applications on the same dates', async () => {
    const id = (await createLeaveType(f.hr, { counting: 'calendar_days', category: 'operational', code: 'FIC_NEW', name: 'Fictional New Leave', paid: true })).id;
    await updateLeaveType(f.hr, { id, name: 'Fictional New Leave', allowNegativeBalance: true, maxNegativeBalance: 20 });
    const applications = () => owner.db.select({ days: schema.leaveRequest.days, duration: schema.leaveRequest.durationType }).from(schema.leaveRequest).where(eq(schema.leaveRequest.leaveTypeId, id));
    for (const part of [{ durationType: 'half_day_am' }, { durationType: 'half_day_pm' }, { durationType: 'hourly', fromTime: '09:00', toTime: '11:00' }] as const) {
      await expect(f.apply(f.nurul, 0, { leaveTypeId: id, endDate: MON, ...part }), part.durationType).rejects.toBeInstanceOf(LeaveDurationNotAllowedError);
    }
    expect(await applications()).toEqual([]);
    await f.apply(f.nurul, 0, { leaveTypeId: id });
    await f.apply(f.nurul, 0, { leaveTypeId: id });
    expect((await applications()).map((a) => a.duration)).toEqual(['full_day', 'full_day']);
  });
});
