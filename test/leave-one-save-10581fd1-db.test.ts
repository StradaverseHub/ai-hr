/**
 * Board 10581fd1 (approved plan, part 2): ONE SAVE FOR ALL STEPS OF A LEAVE TYPE, on a real database and through the action the
 * screen posts to, with the real English words.
 *
 *  §1 cards of every step in one Save: one transaction, one event for each card, one recalculation, started after the commit; and a
 *     refusal on one step leaves the others as they were;
 *  §2 D4: what another administrator changed meanwhile is not written over. The same card is refused, different cards are both
 *     saved, of two Saves at the same moment one is; an older page that sends nothing to compare saves as it did;
 *  §3 the entitlement table open for editing: in place, a new version, the dates that are refused, a table that has ended, that
 *     belongs to another leave type or to another tenant;
 *  §4 Entitlement Type and Allow Unpaid Leave are one write: a closed payroll, and Emergency Leave, are asked about the end only;
 *  §5 the earning method, Leave Cycle and “Follow RL Credit” are judged as the Save leaves them, whichever is first;
 *  §6 the scheduler is saved last, and one HR did not touch is asked once; 80f9d462: Allow proration is one of the cards;
 *  §7 who may, and a session that ended.
 * All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { and, asc, eq, gt, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown, ended: false, recalculations: [] as { leaveTypeId: string; trigger: string; saved: unknown }[], onRecalculation: null as null | (() => Promise<unknown>) }));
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
vi.mock('../lib/session', async (importOriginal) => {
  const { AuthRequiredError } = await import('../lib/auth-errors');
  const session = async () => { if (state.ended) throw new AuthRequiredError(); return state.session; };
  return { ...(await importOriginal<typeof import('../lib/session')>()), getSession: session, getBrowserCommandSession: session };
});
// The module that defines it. What is stored at that moment is read, so that a recalculation inside the Save would be seen.
vi.mock('../core/leave-cohort-job', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../core/leave-cohort-job')>();
  return {
    ...actual,
    createLeaveRecalcJob: vi.fn(async (...args: Parameters<typeof actual.createLeaveRecalcJob>) => {
      state.recalculations.push({ leaveTypeId: args[1].leaveTypeId, trigger: args[1].trigger, saved: await state.onRecalculation?.() });
      return actual.createLeaveRecalcJob(...args);
    }),
  };
});

import { saveLeaveTypeTabAction, type LeaveTypeTabCard } from '../app/admin/actions';
import { updateLeaveType } from '../core/admin';
import { setCompensation } from '../core/comp';
import { createEntitlementTemplate, retireEntitlementTemplate, updateEntitlementTemplate } from '../core/entitlement-template';
import { decideLeave, requestLeave } from '../core/leave';
import { saveLeaveTypeSchedule } from '../core/leave-type-schedule';
import { hireEmployee } from '../core/org';
import { closeBatch, createBatch, generatePayslips } from '../core/payroll';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { formatDmy } from '../lib/date-display';
import { todayInKualaLumpur } from '../lib/hr-date';
import type { LeaveTypeDrawn } from '../lib/leave-type-card-fields';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { adminCtx, closeAll, createAppUser, entitledCtx, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, setModule, type Base } from './harness';
import { cardsOf, drawnPage, from } from './helpers/leave-one-save-10581fd1';
import { observeStatements } from './helpers/statement-observer';

const UP_FRONT = 'grant_on_hire_prorated';
const CHANGED = 'Someone else changed this section after you opened the page, so nothing was saved. Press Discard Changes to see what is saved now.';
const day = (days: number) => new Date(Date.parse(`${todayInKualaLumpur()}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
type TypeRow = typeof schema.leaveType.$inferInsert;

let b: Base, hr: SessionContext;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  hr = await entitledCtx(b);
  Object.assign(state, { session: hr, ended: false, recalculations: [], onRecalculation: null });
});

const addType = async (over: Partial<TypeRow> = {}, tenantId = b.tenantId) =>
  (await owner.db.insert(schema.leaveType).values({ tenantId, code: `FIC_${randomUUID().slice(0, 8).toUpperCase()}`, name: `Fictional ${randomUUID().slice(0, 6)}`, paid: true, counting: 'working_days', accrualMethod: UP_FRONT, ...over })
    .returning({ id: schema.leaveType.id }))[0]!.id;
const type = async (id: string) => (await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0]!;
const cards = async (id: string) => cardsOf(id, (await type(id)).name);
const stored = async (id: string) => (await owner.db.select().from(schema.leaveTypeSchedule).where(eq(schema.leaveTypeSchedule.leaveTypeId, id)))[0];
/** The rows of Allow proration, the oldest first: leave cycle, New Joiners, Resignees. */
const ticks = async (id: string) => (await owner.db.select().from(schema.leaveTypeProrationRule).where(eq(schema.leaveTypeProrationRule.leaveTypeId, id))
  .orderBy(asc(schema.leaveTypeProrationRule.effectiveFrom), asc(schema.leaveTypeProrationRule.savedAt))).map((r) => [r.cycle, r.prorateJoiners, r.prorateLeavers]);
/** Everything stored of the leave type, its tables, its schedule and its ticks, byte for byte. */
const everything = async (id: string) => (await owner.db.execute<{ j: string }>(sql`select concat_ws(' | ', (select to_jsonb(t)::text from public.leave_type t where t.id = ${id}::uuid),
  (select coalesce(jsonb_agg(to_jsonb(e) order by e.id), '[]')::text from public.entitlement_template e where e.leave_type_id = ${id}::uuid),
  (select to_jsonb(s)::text from public.leave_type_schedule s where s.leave_type_id = ${id}::uuid),
  (select jsonb_agg(to_jsonb(r) order by r.saved_at)::text from public.leave_type_proration_rule r where r.leave_type_id = ${id}::uuid)) as j`))[0]!.j;
const versions = (lineageId: string) => owner.db.select().from(schema.entitlementTemplate).where(eq(schema.entitlementTemplate.lineageId, lineageId)).orderBy(asc(schema.entitlementTemplate.validFrom));
const lastEvent = async () => Number((await owner.db.execute<{ n: string }>(sql`select coalesce(max(sequence), 0)::text as n from public.domain_event`))[0]!.n);
const eventsSince = async (at: number) => (await owner.db.select({ type: schema.domainEvent.eventType }).from(schema.domainEvent)
  .where(and(eq(schema.domainEvent.tenantId, b.tenantId), gt(schema.domainEvent.sequence, at))).orderBy(asc(schema.domainEvent.sequence)))
  .map((e) => e.type).filter((name) => /^(leave-type|entitlement-template)\./.test(name));
const save = (id: string, ...sent: LeaveTypeTabCard[]) => saveLeaveTypeTabAction({ leaveTypeId: id, cards: sent });
const savedFrom = (id: string, page: LeaveTypeDrawn, ...sent: LeaveTypeTabCard[]) => save(id, ...sent.map((card) => from(page, card)));
const table = (leaveTypeId: string, name: string, validFrom = '2020-01-01', days = 14) =>
  createEntitlementTemplate(hr, { leaveTypeId, name, serviceBands: [{ fromYears: 0, toYears: null, days }], validFrom });
const payItem = async (code: string) => (await owner.db.insert(schema.payComponent).values({ tenantId: b.tenantId, code, name: `Fictional ${code}`, kind: 'deduction' } as typeof schema.payComponent.$inferInsert)
  .returning({ id: schema.payComponent.id }))[0]!.id;

describe('§1 · every step in one Save', () => {
  it('writes the cards of four steps together: one transaction, one event for each, one recalculation after the commit', async () => {
    const id = await addType({ accrualUnconfigured: new Date('2026-01-05T00:00:00Z') });
    const executive = await table(id, 'Fictional Executive'), clerk = await table(id, 'Fictional Clerk');
    const { code } = await type(id), c = await cards(id), page = await drawnPage(hr, id);
    state.onRecalculation = async () => [(await type(id)).backdatingLimitDays, (await versions(clerk.lineageId)).length];
    const at = await lastEvent();
    const observed = await observeStatements(() => savedFrom(
      id, page,
      c.details({ name: 'Fictional New Name', code }), // Basic Information
      c.earning('earned_monthly', [['accrualDay', '1']]), c.schedule(true, 5), c.proration(true, false), c.negative('2'), // Leave Policy
      c.backdating('7'), c.notice('3'), // Application Rules
      c.defaultTable(executive.lineageId), c.table(clerk.lineageId, { name: 'Fictional Clerk', days: 16, from: '2020-01-01', carryDays: '4' }), // Entitlement Table
    ));
    expect(observed.result).toEqual({ ok: true, saved: 9, drawn: expect.any(Object), at: expect.any(Number) });
    expect(await type(id)).toMatchObject({
      name: 'Fictional New Name', accrualMethod: 'earned_monthly', accrualUnconfigured: null, allowNegativeBalance: true, backdatingLimitDays: 7, minAdvanceDays: 3,
      defaultEntitlementTemplateLineageId: executive.lineageId,
    });
    expect(await stored(id), 'the scheduler, on the method this Save chose').toMatchObject({ enabled: true, runHour: 5 });
    expect(await ticks(id), 'and the ticks beside it').toEqual([[null, true, true], [null, true, false]]);
    expect(await versions(clerk.lineageId)).toMatchObject([{ validTo: null, carryMethod: 'fixed', carryDays: '4.00', serviceBands: [{ fromYears: 0, toYears: null, days: 16 }] }]);
    // The scheduler's event is last: it was saved on the leave type as the others left it.
    expect(await eventsSince(at)).toEqual([
      'leave-type.updated', 'leave-type.rules.updated', 'leave-type.proration-set', 'leave-type.updated', 'leave-type.updated', 'leave-type.updated',
      'leave-type.default-entitlement-table.set', 'entitlement-template.updated', 'leave-type.schedule-set',
    ]);
    // Three of the cards move balances; one recalculation is started, when everything is stored.
    expect(state.recalculations).toEqual([{ leaveTypeId: id, trigger: 'entitlement_template_updated', saved: [7, 1] }]);
    expect(observed.transactions, 'the Save, and the recalculation it starts').toBe(2);
    console.log('ONE_SAVE_BUDGET ' + JSON.stringify({ cards: 9, statements: observed.statements.length, ms: Math.round(observed.ms) }));
  });

  it.each([
    ['the default table alone', 'leave_type_default_table'], ['the first earning method alone', 'leave_type_rules'], ['nothing that moves a balance', null],
  ])('%s: starts %s', async (what, trigger) => {
    const id = await addType({ accrualUnconfigured: new Date('2026-01-05T00:00:00Z') });
    const only = await table(id, 'Fictional Executive'), c = await cards(id);
    const card = trigger === 'leave_type_default_table' ? c.defaultTable(only.lineageId) : trigger === 'leave_type_rules' ? c.earning(UP_FRONT) : c.backdating('3');
    expect(await save(id, card), what).toEqual({ ok: true, saved: 1 });
    expect(state.recalculations.map((r) => r.trigger)).toEqual(trigger ? [trigger] : []);
  });

  it('a refusal on one step leaves every other step as it was, and names every card that has a problem', async () => {
    const id = await addType();
    const own = await table(id, 'Fictional Executive'), c = await cards(id), page = await drawnPage(hr, id);
    const before = await everything(id), at = await lastEvent();
    const answer = await savedFrom(id, page, c.details({ name: 'Fictional New Name', code: (await type(id)).code }), c.negative('-1'), c.backdating('-4'), c.table(own.lineageId, { name: 'Fictional Executive', days: 20, from: '2020-01-01' }));
    expect(answer).toMatchObject({ ok: false, errors: [{ index: 1 }, { index: 2 }] });
    expect(await everything(id)).toBe(before);
    expect(await eventsSince(at)).toEqual([]);
    expect(state.recalculations).toEqual([]);
  });

  it('more cards than the screen has are refused, and so is a card it does not know', async () => {
    const id = await addType(), c = await cards(id);
    for (const sent of [Array.from({ length: 24 }, () => c.backdating('3')), [{ kind: 'everything', entries: [] } as unknown as LeaveTypeTabCard], []])
      expect(await save(id, ...sent)).toMatchObject({ ok: false, errors: [{ index: -1 }] });
    expect((await type(id)).backdatingLimitDays).toBeNull();
  });
});

describe('§2 · nobody\'s work is written over (D4)', () => {
  it('the same card is refused and keeps what the other administrator saved; different cards are both saved', async () => {
    const id = await addType(), c = await cards(id);
    const first = await drawnPage(hr, id), second = await drawnPage(hr, id);
    expect(await savedFrom(id, first, c.backdating('5'))).toMatchObject({ ok: true, saved: 1 });
    const kept = await everything(id);
    // Refused as a whole: the other section of the second administrator is not saved either, and the refusal names the first one's.
    expect(await savedFrom(id, second, c.notice('2'), c.backdating('9'))).toEqual({ ok: false, errors: [{ index: 1, error: CHANGED, code: 'changed' }] });
    expect(await everything(id)).toBe(kept);
    // The other section alone is nobody else's: it is saved beside the first one.
    expect(await savedFrom(id, second, c.notice('2'))).toMatchObject({ ok: true, saved: 1 });
    expect(await type(id)).toMatchObject({ backdatingLimitDays: 5, minAdvanceDays: 2 });
  });

  it('a change that was changed back is no change, and the answer of a Save is what the next one is compared with', async () => {
    const id = await addType(), c = await cards(id), page = await drawnPage(hr, id);
    const one = await savedFrom(id, page, c.backdating('5'));
    if (!one.ok || !one.drawn) throw new Error('the Save says what is stored');
    expect(one.drawn).toEqual(await drawnPage(hr, id));
    expect(one.drawn).not.toEqual(page);
    // The page was not drawn again: its next Save starts from the answer.
    expect(await savedFrom(id, one.drawn, c.backdating('6'))).toMatchObject({ ok: true });
    await updateLeaveType(hr, { id, name: (await type(id)).name, backdatingLimitDays: null });
    expect(await savedFrom(id, page, c.backdating('8')), 'stored again as this page was drawn with it').toMatchObject({ ok: true });
    expect((await type(id)).backdatingLimitDays).toBe(8);
  });

  it('two Saves of the same card at the same moment: one is saved, the other is told; the scheduler\'s card and the ticks alone too', async () => {
    const id = await addType(), c = await cards(id), page = await drawnPage(hr, id);
    for (const [one, other] of [[c.backdating('5'), c.backdating('6')], [c.schedule(true, 5), c.schedule(true, 6)], [c.proration(false, true), c.proration(true, false)]]) {
      const answers = await Promise.all([savedFrom(id, page, one!), savedFrom(id, page, other!)]);
      expect(answers.map((a) => a.ok).sort()).toEqual([false, true]);
      expect(answers.find((a) => !a.ok)).toEqual({ ok: false, errors: [{ index: 0, error: CHANGED, code: 'changed' }] });
      const won = answers[0]!.ok;
      if (one!.kind === 'proration') expect(await ticks(id)).toEqual([[null, true, true], won ? [null, false, true] : [null, true, false]]);
      else expect(one!.kind === 'schedule' ? (await stored(id))!.runHour : (await type(id)).backdatingLimitDays).toBe(won ? 5 : 6);
    }
  });

  it('the ticks of Allow proration: refused when somebody else changed them, and not when only the Leave Cycle beside them moved', async () => {
    const id = await addType(), c = await cards(id), page = await drawnPage(hr, id);
    // A new Leave Cycle writes a row with the ticks as they were: it is another administrator's card, not this one.
    expect(await savedFrom(id, page, c.cycle('c2c'))).toMatchObject({ ok: true });
    expect(await savedFrom(id, page, c.proration(false, true))).toMatchObject({ ok: true, saved: 1 });
    expect(await ticks(id)).toEqual([[null, true, true], ['c2c', true, true], ['c2c', false, true]]);
    const kept = await everything(id);
    expect(await savedFrom(id, page, c.backdating('4'), c.proration(true, false))).toEqual({ ok: false, errors: [{ index: 1, error: CHANGED, code: 'changed' }] });
    expect(await everything(id)).toBe(kept);
    expect(await savedFrom(id, await drawnPage(hr, id), c.proration(true, false))).toMatchObject({ ok: true });
    expect((await ticks(id)).at(-1)).toEqual(['c2c', true, false]);
  });

  it('a page opened before this update sends nothing to compare, and saves as it did; one that leaves a setting out is refused', async () => {
    const id = await addType(), c = await cards(id), page = await drawnPage(hr, id);
    await updateLeaveType(hr, { id, name: (await type(id)).name, backdatingLimitDays: 5 });
    expect(await saveLeaveTypeTabAction({ leaveTypeId: id, tab: 'application', cards: [c.backdating('9')] })).toEqual({ ok: true, saved: 1 });
    expect((await type(id)).backdatingLimitDays).toBe(9);
    const incomplete: Record<string, string>[] = [{}, { min_advance_days: page.min_advance_days! }];
    for (const drawn of [...incomplete, [] as never, 'x' as never])
      expect(await save(id, { ...c.backdating('4'), drawn })).toMatchObject({ ok: false, errors: [{ index: 0, code: 'changed' }] });
    expect((await type(id)).backdatingLimitDays).toBe(9);
  });
});

describe('§3 · the entitlement table open for editing', () => {
  it('its date decides: the same date corrects it in place, a later one starts a new version', async () => {
    const id = await addType(), own = await table(id, 'Fictional Executive'), c = await cards(id);
    const page = await drawnPage(hr, id);
    const one = await savedFrom(id, page, c.table(own.lineageId, { name: 'Fictional Executive', days: 15, from: '2020-01-01' }));
    expect(one).toMatchObject({ ok: true, saved: 1 });
    expect(await versions(own.lineageId)).toMatchObject([{ validFrom: '2020-01-01', validTo: null, serviceBands: [{ days: 15 }] }]);
    expect(await savedFrom(id, await drawnPage(hr, id), c.table(own.lineageId, { name: 'Fictional Executive', days: 18, from: day(30) }))).toMatchObject({ ok: true, saved: 1 });
    expect(await versions(own.lineageId)).toMatchObject([{ validTo: day(30), serviceBands: [{ days: 15 }] }, { validFrom: day(30), validTo: null, serviceBands: [{ days: 18 }] }]);
  });

  it('a date it cannot start on is refused in words, with the dates as the screen writes them', async () => {
    const id = await addType(), own = await table(id, 'Fictional Executive'), c = await cards(id);
    const edit = (from_: string) => save(id, c.backdating('3'), c.table(own.lineageId, { name: 'Fictional Executive', days: 15, from: from_ }));
    expect(await edit('2019-06-01')).toEqual({ ok: false, errors: [{ index: 1, code: 'start_too_early', error: 'This entitlement table has been in force since 01-Jan-2020. Choose that date, or a later one to start a new version.' }] });
    await updateEntitlementTemplate(hr, { lineageId: own.lineageId, validFrom: day(30) });
    expect(await edit(day(-3))).toEqual({ ok: false, errors: [{ index: 1, code: 'overlaps_earlier', error: `An earlier version of this table runs from 01-Jan-2020 until ${formatDmy(day(30))}, so this version cannot start on ${formatDmy(day(-3))}. Choose ${formatDmy(day(30))} or a later date.` }] });
    expect((await type(id)).backdatingLimitDays, 'nor is the other card').toBeNull();
    expect(state.recalculations).toEqual([]);
  });

  it('a table somebody changed, ended or deleted meanwhile', async () => {
    const id = await addType(), c = await cards(id);
    const [one, two] = [await table(id, 'Fictional Executive'), await table(id, 'Fictional Clerk')];
    const page = await drawnPage(hr, id);
    await updateEntitlementTemplate(hr, { lineageId: one.lineageId, validFrom: '2020-01-01', serviceBands: [{ fromYears: 0, toYears: null, days: 21 }] });
    expect(await savedFrom(id, page, c.table(one.lineageId, { name: 'Fictional Executive', days: 15, from: '2020-01-01' }))).toEqual({ ok: false, errors: [{ index: 0, error: CHANGED, code: 'changed' }] });
    expect(await savedFrom(id, page, c.table(two.lineageId, { name: 'Fictional Clerk', days: 15, from: '2020-01-01' })), 'the table beside it is its own').toMatchObject({ ok: true });
    await retireEntitlementTemplate(hr, { lineageId: one.lineageId, validTo: day(1) });
    const ended = { ok: false, errors: [{ index: 0, error: 'This entitlement table was ended or deleted after you opened the page. Nothing was saved.', code: 'ended' }] };
    expect(await savedFrom(id, page, c.table(one.lineageId, { name: 'Fictional Executive', days: 15, from: '2020-01-01' }))).toEqual(ended);
    expect(await save(id, c.table(one.lineageId, { name: 'Fictional Executive', days: 15, from: '2020-01-01' })), 'with nothing to compare').toEqual(ended);
    expect(await save(id, c.table(randomUUID(), { name: 'Fictional', days: 15, from: '2020-01-01' }))).toEqual(ended);
  });

  it('a table of another leave type, and one of another tenant, are refused and stay as they are', async () => {
    const id = await addType(), other = await addType(), c = await cards(id);
    const theirs = await table(other, 'Fictional Other');
    const before = await everything(other);
    expect(await save(id, c.table(theirs.lineageId, { name: 'Taken', days: 99, from: '2020-01-01' }))).toMatchObject({ ok: false, errors: [{ index: 0, code: 'other_leave_type' }] });
    expect(await everything(other)).toBe(before);

    const elsewhere = await seedBase();
    const foreign = await createEntitlementTemplate(adminCtx(elsewhere), { leaveTypeId: elsewhere.annualLeaveTypeId, name: 'Fictional Foreign', serviceBands: [{ fromYears: 0, toYears: null, days: 8 }], validFrom: '2020-01-01' });
    expect(await save(id, c.table(foreign.lineageId, { name: 'Taken', days: 99, from: '2020-01-01' }))).toMatchObject({ ok: false, errors: [{ index: 0, code: 'ended' }] });
    expect(await versions(foreign.lineageId)).toMatchObject([{ name: 'Fictional Foreign', serviceBands: [{ days: 8 }] }]);
    expect(state.recalculations).toEqual([]);
  });

  it('days that are not a table are refused with the sentence the table\'s own Save gives', async () => {
    const id = await addType(), own = await table(id, 'Fictional Executive'), c = await cards(id);
    const card = c.table(own.lineageId, { name: 'Fictional Executive', days: 15, from: '2020-01-01' });
    for (const bands of ['', '[]', 'not json', '[{"fromYears":0,"toYears":null,"days":-1}]']) {
      const answer = await save(id, { ...card, entries: card.entries.map(([name, value]) => [name, name === 'serviceBands' ? bands : value]) });
      expect(answer, bands).toMatchObject({ ok: false, errors: [{ index: 0 }] });
      expect(JSON.stringify(answer)).not.toMatch(/Failed query|undefined|Unexpected token/);
    }
    expect(await versions(own.lineageId)).toMatchObject([{ serviceBands: [{ days: 14 }] }]);
  });
});

describe('§4 · Entitlement Type and Allow Unpaid Leave are one write', () => {
  const july = async (leaveTypeId: string) => {
    const e = await hireEmployee(adminCtx(b), { person: { fullName: 'Aina (fictional)', primaryEmail: `fic_${randomUUID().slice(0, 8)}@fixture.test` }, companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01' });
    await setCompensation(adminCtx(b), { employmentId: e.employmentId, basicSalary: 3100, monthlyAllowance: 0, effectiveFrom: '2024-01-01' });
    await setStatutoryProfileMY(adminCtx(b), { personId: e.personId, icNumber: '900101015201' });
    await owner.db.insert(schema.leaveLedger).values({ tenantId: b.tenantId, employmentId: e.employmentId, leaveTypeId, entryType: 'accrual', days: '5.00', effectiveOn: '2026-01-01' });
    const who: SessionContext = { tenantId: b.tenantId, personId: e.personId, roles: ['employee'], userId: await createAppUser(b.tenantId, e.personId, 'employee'), entitlements: harnessSnapshot(b.tenantId) };
    const { leaveRequestId } = await requestLeave(who, { employmentId: e.employmentId, leaveTypeId, startDate: '2026-07-06', endDate: '2026-07-08', reason: 'Fictional reason', today: '2026-06-15' });
    await decideLeave(adminCtx(b), { leaveRequestId, decision: 'approved' });
    const { batchId } = await createBatch(adminCtx(b), { companyId: b.companyId, payPeriod: '2026-07', scope: { employmentIds: [e.employmentId] } });
    await generatePayslips(adminCtx(b), { batchId });
    await closeBatch(adminCtx(b), { batchId });
  };

  it('a closed payroll that only the state in between would change does not refuse the Save; one the end changes does, on the right card', async () => {
    // Paid, with unpaid days above the balance. No Balance with the box as it is would make every day unpaid, July's too.
    const id = await addType({ paid: true, allowUnpaidLeave: true });
    await july(id);
    const c = await cards(id), { code } = await type(id), page = await drawnPage(hr, id);
    const none = c.details({ code, entitlementType: 'none', employees: 1 });
    const before = await everything(id);
    const closed = await savedFrom(id, page, none, c.backdating('4'));
    expect(closed, 'the type alone: the box stays ticked').toMatchObject({ ok: false, errors: [{ index: 0 }] });
    expect(closed.ok === false && closed.errors).toHaveLength(1);
    expect(await everything(id)).toBe(before);

    const at = await lastEvent();
    expect(await savedFrom(id, page, none, c.unpaid(false, 'balance'), c.backdating('4')), 'the box cleared in the same Save: every day stays paid').toMatchObject({ ok: true, saved: 3 });
    expect(await type(id)).toMatchObject({ entitlementType: 'none', paid: true, allowUnpaidLeave: false, backdatingLimitDays: 4 });
    expect(await eventsSince(at), 'the two are one write, and one event').toEqual(['leave-type.updated', 'leave-type.updated']);
  });

  it('where the box decides what the closed payroll refuses, the box is named', async () => {
    const id = await addType({ paid: true, allowUnpaidLeave: false });
    await july(id);
    const c = await cards(id), { code } = await type(id), item = await payItem('FUNP');
    const answer = await save(id, c.details({ code, entitlementType: 'none', employees: 1 }), c.unpaid(true, 'balance', item));
    expect(answer.ok === false && answer.errors.map((e) => e.index)).toEqual([1]);
    expect(await type(id)).toMatchObject({ entitlementType: 'balance', paid: true, allowUnpaidLeave: false, unpaidPayItemId: null });
  });

  it('back to Balance-Based with the box ticked: paid up to the balance, unpaid above it, with its pay item, in one event', async () => {
    const id = await addType({ entitlementType: 'none', paid: true, allowUnpaidLeave: false }), item = await payItem('FUNP');
    const c = await cards(id), { code } = await type(id), at = await lastEvent();
    expect(await savedFrom(id, await drawnPage(hr, id), c.details({ code, entitlementType: 'balance' }), c.unpaid(true, 'none', item))).toMatchObject({ ok: true, saved: 2 });
    expect(await type(id)).toMatchObject({ entitlementType: 'balance', paid: true, allowUnpaidLeave: true, unpaidPayItemId: item });
    expect((await eventsSince(at)).filter((name) => name === 'leave-type.updated').length).toBeGreaterThanOrEqual(1);
    // Ticked without a pay item is refused as before, and nothing is saved.
    const other = await addType({ entitlementType: 'none', paid: true }), o = await cards(other), before = await everything(other);
    expect(await save(other, o.details({ code: (await type(other)).code, entitlementType: 'balance' }), o.unpaid(true, 'none', ''))).toMatchObject({ ok: false, errors: [{ code: 'payItem' }] });
    expect(await everything(other)).toBe(before);
  });

  it('the leave type Emergency Leave takes its unpaid days as', async () => {
    const item = await payItem('FUNP');
    await owner.db.update(schema.leaveType).set({ code: 'FIC_BASE_EMERGENCY' }).where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, 'EMERGENCY')));
    await owner.db.delete(schema.leaveType).where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, 'UNPAID')));
    await addType({ code: 'EMERGENCY', name: 'Fictional Emergency Leave' });
    const id = await addType({ code: 'UNPAID', name: 'Fictional Unpaid Leave', paid: false, allowUnpaidLeave: false, unpaidPayItemId: item });
    const c = await cards(id), before = await everything(id);
    // It would become paid: the box HR cleared for No Balance says so.
    expect(await save(id, c.details({ code: 'UNPAID', entitlementType: 'none' }), c.unpaid(false, 'none'))).toMatchObject({ ok: false, errors: [{ index: 1, code: 'emergency_unpaid' }] });
    expect(await everything(id)).toBe(before);
    // It stays unpaid: a box nobody touched (only the pay item beside it) is carried over, as when the Entitlement Type is saved alone.
    expect(await save(id, c.details({ code: 'UNPAID', entitlementType: 'none' }), c.unpaid(false, 'balance', item))).toMatchObject({ ok: true, saved: 2 });
    expect(await type(id)).toMatchObject({ entitlementType: 'none', paid: false, allowUnpaidLeave: true });
    // Balance-Based is paid, whatever the box says: the Entitlement Type is named.
    const none = await everything(id);
    for (const ticked of [true, false])
      expect(await save(id, c.details({ code: 'UNPAID', entitlementType: 'balance' }), c.unpaid(ticked, 'none', item)), String(ticked)).toMatchObject({ ok: false, errors: [{ index: 0, code: 'emergency_unpaid' }] });
    expect(await everything(id)).toBe(none);
  });

  it('a page drawn before the Entitlement Type was changed is told so', async () => {
    const id = await addType({ entitlementType: 'none', paid: true }), c = await cards(id), { code } = await type(id);
    expect(await save(id, c.details({ code, entitlementType: 'none' }), c.unpaid(true, 'balance', ''))).toMatchObject({ ok: false, errors: [{ index: 1, code: 'page_changed' }] });
  });
});

describe('§5 · settings that cannot stand together are judged as the Save leaves them', () => {
  const EARNS: Partial<TypeRow> = { accrualMethod: 'earned_monthly', accrualDay: 1, earningChangedAt: new Date('2026-01-05T00:00:00Z') };

  it('from earning by the month to a quota, and back, with a card of another step before them', async () => {
    const id = await addType({ ...EARNS, yearCycleOverride: 'a2a' }), c = await cards(id), { code } = await type(id);
    const rename = (name: string) => c.details({ name, code });
    expect(await save(id, rename('Fictional One'), c.cycle('event'), c.earning(UP_FRONT))).toEqual({ ok: true, saved: 3 });
    expect(await type(id)).toMatchObject({ name: 'Fictional One', yearCycleOverride: 'event', accrualMethod: UP_FRONT });
    // The rename stands first, while the stored cycle is still the quota no earned method may have.
    expect(await save(id, rename('Fictional Two'), c.backdating('2'), c.cycle('a2a'), c.earning('earned_daily'))).toEqual({ ok: true, saved: 4 });
    expect(await type(id)).toMatchObject({ name: 'Fictional Two', yearCycleOverride: 'a2a', accrualMethod: 'earned_daily', backdatingLimitDays: 2 });
    // What the Save would leave is still refused, and nothing of it is saved.
    const before = await everything(id);
    expect(await save(id, rename('Fictional Three'), c.cycle('event'))).toMatchObject({ ok: false });
    expect(await everything(id)).toBe(before);
  });

  it('“Follow RL Credit” stands above the cycle: ticked while the quota goes, unticked while it comes', async () => {
    await setModule(b.tenantId, 'toil', 'active');
    hr = await entitledCtx(b);
    state.session = hr;
    await owner.db.delete(schema.leaveType).where(and(eq(schema.leaveType.tenantId, b.tenantId), eq(schema.leaveType.code, 'REPLACEMENT')));
    const id = await addType({ code: 'REPLACEMENT', role: 'replacement', name: 'Fictional Replacement', yearCycleOverride: 'event', eventDaysPerEvent: '3' });
    const c = await cards(id);
    expect(await save(id, c.followCredit(true)), 'the quota alone still refuses it').toMatchObject({ ok: false, errors: [{ index: 0, code: 'leave_cycle' }] });
    expect(await save(id, c.followCredit(true), c.cycle('a2a'))).toEqual({ ok: true, saved: 2 });
    expect(await type(id)).toMatchObject({ followReplacementCredit: true, yearCycleOverride: 'a2a' });
    expect(await save(id, c.backdating('3'), c.cycle('event')), 'it follows, so no quota').toMatchObject({ ok: false });
    expect(await save(id, c.backdating('3'), c.followCredit(false), c.cycle('event'))).toEqual({ ok: true, saved: 3 });
    expect(await type(id)).toMatchObject({ followReplacementCredit: false, yearCycleOverride: 'event', backdatingLimitDays: 3 });
  });
});

describe('§6 · the scheduler is saved last', () => {
  const on = (id: string) => saveLeaveTypeSchedule(hr, { leaveTypeId: id, enabled: true, hour: 0, existing: true, newJoiners: true });

  it('the earning method and the schedule in one Save, both directions; the scheduler\'s card is named where it cannot be on', async () => {
    const id = await addType({ accrualUnconfigured: new Date('2026-01-05T00:00:00Z') }), c = await cards(id);
    expect(await save(id, c.schedule(true)), 'without a method').toMatchObject({ ok: false, errors: [{ index: 0, code: 'no_method' }] });
    expect(await save(id, c.schedule(true), c.earning('earned_daily'))).toEqual({ ok: true, saved: 2 });
    expect(await stored(id)).toMatchObject({ enabled: true });
    expect(await save(id, c.schedule(true, 7), c.cycle('event'), c.earning(UP_FRONT)), 'a quota is on no schedule').toMatchObject({ ok: false, errors: [{ index: 0, code: 'event' }] });
    expect([(await type(id)).yearCycleOverride, (await stored(id))!.runHour]).toEqual([null, 0]);
    expect(await save(id, c.schedule(false), c.cycle('event'), c.earning(UP_FRONT))).toEqual({ ok: true, saved: 3 });
    expect(await stored(id), 'HR turned it off; the system says nothing').toMatchObject({ enabled: false, stoppedReason: null });
  });

  it('one HR did not touch is asked once, about the end: a state in between leaves it on, an end that cannot have it stops it', async () => {
    const id = await addType(), c = await cards(id);
    await on(id);
    const before = await stored(id);
    let at = await lastEvent();
    // The first card makes it a quota, the second a leave year again: no schedule could be on in between.
    expect(await save(id, c.cycle('event'), c.earning(UP_FRONT), c.cycle('a2a'))).toEqual({ ok: true, saved: 3 });
    expect(await stored(id)).toEqual(before);
    expect(await eventsSince(at)).not.toContain('leave-type.schedule-stopped');
    at = await lastEvent();
    expect(await save(id, c.cycle('event'), c.backdating('3'), c.notice('2'))).toEqual({ ok: true, saved: 3 });
    expect(await stored(id)).toMatchObject({ enabled: false, stoppedReason: 'event' });
    expect((await eventsSince(at)).filter((name) => name === 'leave-type.schedule-stopped')).toHaveLength(1);
  });

  it('No Balance in the same Save is what the schedule is asked about; the ticks stay for when days are given again', async () => {
    const id = await addType(), c = await cards(id), { code } = await type(id);
    await on(id);
    await save(id, c.proration(false, true));
    const before = await everything(id), none = c.details({ code, entitlementType: 'none' });
    // The page sends neither card with No Balance. A request that does is judged on the leave type it would leave.
    expect(await save(id, c.schedule(true, 7), none)).toMatchObject({ ok: false, errors: [{ index: 0, code: 'no_balance' }] });
    expect(await everything(id)).toBe(before);
    expect(await save(id, none)).toEqual({ ok: true, saved: 1 });
    expect(await stored(id)).toMatchObject({ enabled: false, stoppedReason: 'no_balance' });
    expect((await ticks(id)).at(-1)).toEqual([null, false, true]);
    // And back: it may be on a schedule again as soon as the Save makes it Balance-Based, whichever card is written first.
    expect(await save(id, c.schedule(true, 7), c.details({ code, entitlementType: 'balance' }))).toEqual({ ok: true, saved: 2 });
    expect(await stored(id)).toMatchObject({ enabled: true, runHour: 7, stoppedReason: null });
  });

  it('Allow proration: the last row has the new Leave Cycle and the new ticks, whichever card stands first, and a page without them writes none', async () => {
    const id = await addType(), c = await cards(id);
    expect(await save(id, c.cycle('c2c'), c.proration(true, false), c.notice('2'))).toEqual({ ok: true, saved: 3 });
    expect(await ticks(id)).toEqual([[null, true, true], ['c2c', true, true], ['c2c', true, false]]);
    expect(await save(id, c.proration(false, false), c.cycle('a2a'))).toEqual({ ok: true, saved: 2 });
    expect((await ticks(id)).at(-1)).toEqual(['a2a', false, false]);
    // Nothing is read from a tick that was not posted: not from the cards of other steps, and not from half a card.
    const rows = await ticks(id);
    expect(await save(id, c.backdating('3'), c.negative('2'))).toEqual({ ok: true, saved: 2 });
    expect(await ticks(id)).toEqual(rows);
    const before = await everything(id);
    for (const names of [['id'], ['id', 'prorateJoiners'], ['id', 'prorateLeavers']]) {
      const half = { ...c.proration(true, true), entries: c.proration(true, true).entries.filter(([name]) => names.includes(name)) };
      expect(await save(id, c.notice('5'), half), names.join()).toMatchObject({ ok: false });
    }
    expect(await everything(id)).toBe(before);
  });

  it('a refusal on another step leaves the ticks and the schedule as they were', async () => {
    const id = await addType(), c = await cards(id), page = await drawnPage(hr, id);
    const before = await everything(id), at = await lastEvent();
    expect(await savedFrom(id, page, c.schedule(true, 5), c.proration(false, false), c.backdating('-1'))).toMatchObject({ ok: false, errors: [{ index: 2 }] });
    expect(await everything(id)).toBe(before);
    expect(await eventsSince(at)).toEqual([]);
  });

  it('a refused Save stops nothing', async () => {
    const id = await addType(), c = await cards(id);
    await on(id);
    const before = await everything(id);
    expect(await save(id, c.cycle('event'), c.backdating('-1'))).toMatchObject({ ok: false, errors: [{ index: 1 }] });
    expect(await everything(id)).toBe(before);
  });
});

describe('§7 · who may, and a session that ended', () => {
  it('only an HR administrator, for a table and the ticks too', async () => {
    const id = await addType(), own = await table(id, 'Fictional Executive'), c = await cards(id);
    const before = await everything(id);
    for (const role of ['employee', 'manager'] as const) {
      state.session = { ...adminCtx(b), userId: await createAppUser(b.tenantId, null, role), roles: [role], grants: [{ role, companyId: null }] };
      for (const card of [c.table(own.lineageId, { name: 'Taken', days: 99, from: '2020-01-01' }), c.proration(false, false)])
        await expect(save(id, card), `${role}, ${card.kind}`).rejects.toThrow('NEXT_REDIRECT /');
    }
    expect(await everything(id)).toBe(before);
  });

  it('an ended session is an answer, not a page that is gone: the screen keeps what HR typed', async () => {
    const id = await addType(), c = await cards(id);
    state.ended = true;
    expect(await save(id, c.backdating('3'))).toEqual({
      ok: false,
      errors: [{ index: -1, code: 'session', error: 'You have been signed out, so nothing was saved. Your changes are still on this page: sign in again in another browser tab, then press Save.' }],
    });
    state.ended = false;
    expect(await save(id, c.backdating('3'))).toEqual({ ok: true, saved: 1 });
  });
});
