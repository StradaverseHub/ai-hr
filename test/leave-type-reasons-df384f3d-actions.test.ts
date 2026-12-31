/**
 * Board df384f3d — THE REASONS OF A LEAVE TYPE THROUGH THE WEB ACTIONS, with the posts a browser makes and the ones it never
 * would. The rules themselves are in test/leave-type-reasons-df384f3d-db.test.ts (settings) and
 * test/leave-type-reasons-df384f3d-applications.test.ts (applications); here:
 *
 *   · the card saves the setting and the ticks, for Required and for Optional, by the tab's Save and by the single card's own;
 *   · refusals name the card and say what is wrong in words; nothing on the tab is saved with one;
 *   · a page opened before the setting existed, and a card about something else, leave both as stored; a page opened before revision
 *     3 that posts Not shown, or Optional without its list, is refused whole and asked to reload;
 *   · someone who is not an HR administrator is sent away before anything runs;
 *   · switching off the last reason a leave type has: the message names the leave types (D4);
 *   · each of the six actions that send an application asks for a reason and refuses one that is not offered, whatever the
 *     post claims about the form it came from.
 *
 * The messages are the real English ones. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ session: undefined as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'x-pathname': '/leave' }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => undefined, delete: () => undefined }),
}));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { readFileSync } = await import('node:fs');
  const messages = JSON.parse(readFileSync('messages/en.json', 'utf8'));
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
import { setLeaveReasonActiveAction } from '../app/admin/leave-config/reasons/actions';
import { saveLeaveTypeTabAction, updateLeaveTypeAction, type LeaveTypeTabCard } from '../app/admin/actions';
import { editLeaveAction, requestLeaveAction } from '../app/leave/actions';
import { requestLeaveOnBehalfAction } from '../app/leave/on-behalf/actions';
import { leaveResubmissionFormAction, resubmitLeaveAction } from '../app/leave/resubmit-actions';
import { myEditLeave, myRequestLeave } from '../app/me/actions';
import { updateLeaveType } from '../core/admin';
import { cancelOwnLeave, requestLeave } from '../core/leave';
import type { LeaveTypeReasonChoice } from '../core/leave-type-reasons';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { addDays, APPLY_ON, MON, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

let f: OutsideApproverFixture;
let hana: Person;
let r: Record<'Family matters' | 'Funeral' | 'Wedding', string>;
let used = 0;
const type = () => f.b.annualLeaveTypeId;

// The clock stands on the fixture's application day, so nothing here depends on the real date.
beforeAll(async () => { vi.useFakeTimers({ now: new Date(`${APPLY_ON}T02:00:00Z`), toFake: ['Date'] }); await migrateTestDb(); });
afterAll(async () => { vi.useRealTimers(); await closeAll(); });
beforeEach(async () => {
  used = 0;
  await resetDb();
  f = await outsideApproverFixture();
  await f.levels(['direct_manager']);
  hana = await f.hire('Hana Rahman', 'hr_admin');
  const rows = await owner.db.insert(schema.leaveReason).values(['Family matters', 'Funeral', 'Wedding'].map((name) => ({ tenantId: f.b.tenantId, name })))
    .returning({ id: schema.leaveReason.id, name: schema.leaveReason.name });
  r = Object.fromEntries(rows.map((row) => [row.name, row.id])) as typeof r;
  state.session = f.hr;
});

const choose = (leaveReason: LeaveTypeReasonChoice) => updateLeaveType(f.hr, { id: type(), name: 'Annual Leave', leaveReason });
/** The setting and the ticks as stored. */
const stored = async () => {
  const [row] = await owner.db.select({ required: schema.leaveType.employeeRemarkRequired }).from(schema.leaveType).where(eq(schema.leaveType.id, type()));
  const ticks = await owner.db.select({ name: schema.leaveReason.name }).from(schema.leaveTypeReason).innerJoin(schema.leaveReason, eq(schema.leaveReason.id, schema.leaveTypeReason.leaveReasonId))
    .where(eq(schema.leaveTypeReason.leaveTypeId, type())).orderBy(schema.leaveReason.name);
  return { ...row!, ticked: ticks.map(({ name }) => name) };
};
const wholeType = async () => (await owner.db.execute<{ j: Record<string, unknown> }>(sql`select to_jsonb(t) as j from public.leave_type t where t.id=${type()}::uuid`))[0]!.j;
/** Where an action went, or that it went nowhere. */
const destination = async (work: Promise<unknown>) => {
  try { await work; } catch (e) { if (String((e as Error).message).startsWith('NEXT_REDIRECT ')) return decodeURIComponent((e as Error).message.slice('NEXT_REDIRECT '.length).replace(/\+/g, ' ')); throw e; }
  return 'nowhere';
};

describe('the Application Fields card', () => {
  /** What the card of a page from before acf8325b posts. Since then the attachment and the reason are a card each, read by the
   *  same action: both ways are saved to the same row in test/application-rules-save-acf8325b.test.ts. */
  const fields = (setting?: string, ids?: readonly string[], more: [string, string][] = []): LeaveTypeTabCard => ({
    kind: 'type',
    entries: [['id', type()], ['name', 'Annual Leave'], ['applicationFields', '1'], ['requiresDocumentValue', 'optional'],
      ...(setting === undefined ? [] : [['leaveReasonSetting', setting] as [string, string]]), ...(ids === undefined ? [] : [['leaveTypeReasonIds', ids.join(',')] as [string, string]]), ...more],
  });
  const maxDays = (): LeaveTypeTabCard => ({ kind: 'type', entries: [['id', type()], ['name', 'Annual Leave'], ['maxConsecutive', '1'], ['maxConsecutiveDays', '6'], ['maxConsecutiveUnit', 'working_days']] });
  const save = (...cards: LeaveTypeTabCard[]) => saveLeaveTypeTabAction({ leaveTypeId: type(), cards, tab: 'application' });

  it('saves Required and Optional, each with the ticked reasons, and Optional with none', async () => {
    expect(await save(fields('required', [r.Wedding, r.Funeral]))).toMatchObject({ ok: true });
    expect(await stored()).toEqual({ required: true, ticked: ['Funeral', 'Wedding'] });
    expect(await save(fields('optional', [r.Wedding, r['Family matters']]))).toMatchObject({ ok: true });
    expect(await stored()).toEqual({ required: false, ticked: ['Family matters', 'Wedding'] });
    expect(await save(fields('optional', []))).toMatchObject({ ok: true });
    expect(await stored()).toEqual({ required: false, ticked: [] });
  });

  it.each([
    ['none ticked', () => fields('required', []), 'chooseOne', 'Choose at least one reason.'],
    ['only separators', () => fields('required', ['', '']), 'chooseOne', 'Choose at least one reason.'],
    ['a made-up reason', () => fields('required', [r.Wedding, randomUUID()]), 'unavailable', 'A chosen reason is no longer active. Refresh the page and choose again.'],
    ['a malformed reason', () => fields('required', ["x' or true --"]), 'unavailable', 'A chosen reason is no longer active. Refresh the page and choose again.'],
    ['a made-up reason, Optional', () => fields('optional', [randomUUID()]), 'unavailable', 'A chosen reason is no longer active. Refresh the page and choose again.'],
  ])('refuses %s, on its card, and saves nothing of the tab', async (_name, card, code, error) => {
    const before = await wholeType();
    expect(await save(maxDays(), card())).toEqual({ ok: false, errors: [{ index: 1, code, error }] });
    expect(await wholeType()).toEqual(before);
    expect((await stored()).ticked).toEqual([]);
  });

  it.each([
    ['Not shown', () => fields('hidden')],
    ['Not shown, with a list', () => fields('hidden', [r.Wedding])],
    ['Optional without its list', () => fields('optional')],
    ['a setting there never was', () => fields('anything', [r.Funeral])],
  ])('a page opened before revision 3 that posts %s is refused by both saves, and nothing of the tab is saved', async (_name, card) => {
    const reload = 'This page has changed since you opened it. Nothing was saved. Reload the page and try again.';
    await choose({ setting: 'required', reasonIds: [r.Wedding] });
    const [before, kept] = [await wholeType(), await stored()];
    expect(await save(maxDays(), card())).toEqual({ ok: false, errors: [{ index: 1, code: 'pageChanged', error: reload }] });
    const form = new FormData();
    for (const [name, value] of (card().entries as [string, string][])) form.set(name, value);
    expect(await destination(updateLeaveTypeAction(form))).toContain(reload);
    expect(await wholeType()).toEqual(before);
    expect(await stored()).toEqual(kept);
  });

  it('a page opened before the setting existed, a list without the setting and another card leave the setting and the ticks', async () => {
    await choose({ setting: 'required', reasonIds: [r.Wedding] });
    const kept = await stored();
    // The older card posted its own Required / Optional; which reasons apply is not known to it.
    for (const card of [fields(undefined, undefined, [['employeeRemarkRequiredValue', 'optional']]), fields(), fields(undefined, [r.Funeral]), maxDays()]) {
      expect(await save(card), JSON.stringify(card.entries)).toMatchObject({ ok: true });
      expect(await stored()).toEqual(kept);
    }
    // D3: the same for a leave type that was Required before any reason could be ticked.
    await owner.db.delete(schema.leaveTypeReason).where(eq(schema.leaveTypeReason.leaveTypeId, type()));
    expect(await save(fields('required', []))).toMatchObject({ ok: true });
    expect(await stored()).toEqual({ required: true, ticked: [] });
  });

  it('the single card\'s own Save refuses in the same words', async () => {
    const form = new FormData();
    for (const [name, value] of (fields('required', []).entries as [string, string][])) form.set(name, value);
    expect(await destination(updateLeaveTypeAction(form))).toContain('Choose at least one reason.');
    expect(await stored()).toEqual({ required: false, ticked: [] });
  });

  it('an employee and a manager are sent away before anything runs', async () => {
    const before = await wholeType();
    for (const who of [f.nurul, f.manager]) {
      state.session = who.ctx;
      expect(await destination(save(fields('optional', [r.Wedding])))).toBe('/');
      const off = new FormData();
      off.set('id', r.Wedding); off.set('active', 'false');
      expect(await destination(setLeaveReasonActiveAction(off))).toBe('/');
    }
    expect(await wholeType()).toEqual(before);
    expect(await owner.db.select({ id: schema.leaveReason.id }).from(schema.leaveReason).where(eq(schema.leaveReason.active, false))).toEqual([]);
  });

  it('D4: the last reason of a leave type stays on, Required or Optional, and the message names every leave type that needs it', async () => {
    const [old] = await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code: 'FICT_OLD', name: 'Fictional Old Leave', paid: true, employeeRemarkRequired: true, archivedAt: new Date('2026-01-05T00:00:00Z') }).returning({ id: schema.leaveType.id });
    await owner.db.insert(schema.leaveTypeReason).values({ tenantId: f.b.tenantId, leaveTypeId: old!.id, leaveReasonId: r.Wedding });
    await choose({ setting: 'optional', reasonIds: [r.Wedding] });
    const switchOff = (id: string) => { const form = new FormData(); form.set('id', id); form.set('active', 'false'); return destination(setLeaveReasonActiveAction(form)); };
    expect(await switchOff(r.Wedding)).toContain('"Wedding" is the last active reason employees can choose for Annual Leave, Fictional Old Leave (inactive). Choose another reason there first.');
    expect(await switchOff(r.Funeral)).toContain('Reason deactivated.');
    const off = await owner.db.select({ id: schema.leaveReason.id }).from(schema.leaveReason).where(eq(schema.leaveReason.active, false));
    expect(off).toEqual([{ id: r.Funeral }]);
  });
});

describe('the six actions that send an application', () => {
  const nextDay = () => addDays(MON, 7 * Math.floor(used / 5) + (used++ % 5));
  type Sent = Record<string, string>;
  const form = (given: Sent, more: Sent = {}) => {
    const day = nextDay(), data = new FormData();
    for (const [name, value] of Object.entries({ leaveTypeId: type(), durationType: 'full_day', startDate: day, endDate: day, startHalf: '', endHalf: '', employeeRemark: '', ...more, ...given })) data.set(name, value);
    return data;
  };
  /** An application of the employee's own, made for a leave type that asks for nothing. */
  const earlier = async (status: 'pending' | 'cancelled') => {
    const [other] = await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code: `F${randomUUID().slice(0, 7).toUpperCase()}`, name: 'Fictional Earlier Leave', paid: true, allowNegativeBalance: true }).returning({ id: schema.leaveType.id });
    const day = nextDay();
    const { leaveRequestId } = await requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: other!.id, startDate: day, endDate: day, today: APPLY_ON });
    if (status === 'cancelled') await cancelOwnLeave(f.nurul.ctx, { leaveRequestId });
    return leaveRequestId;
  };
  /** Each action with what the form gives: what it answered, as one text. */
  const ACTIONS: Record<string, (given: Sent) => Promise<string>> = {
    requestLeaveAction: async (given) => destination(requestLeaveAction(form(given))),
    'requestLeaveAction from the pop-up': async (given) => JSON.stringify(await requestLeaveAction(form(given), true)),
    requestLeaveOnBehalfAction: async (given) => { state.session = hana.ctx; return JSON.stringify(await requestLeaveOnBehalfAction(form(given, { employmentId: f.nurul.employmentId }))); },
    editLeaveAction: async (given) => destination(editLeaveAction(form(given, { leaveRequestId: await earlier('pending') }))),
    resubmitLeaveAction: async (given) => JSON.stringify(await resubmitLeaveAction(form(given, { originalId: await earlier('cancelled'), attachment: 'none', leaveOrigin: 'history' }))),
    myRequestLeave: async (given) => destination(myRequestLeave(form(given))),
    myEditLeave: async (given) => destination(myEditLeave(form(given, { leaveRequestId: await earlier('pending') }))),
  };
  const applications = async () => owner.db.select({ reason: schema.leaveRequest.reason, id: schema.leaveRequest.leaveReasonId, remark: schema.leaveRequest.employeeRemark })
    .from(schema.leaveRequest).where(eq(schema.leaveRequest.leaveTypeId, type()));

  it.each(Object.keys(ACTIONS))('%s: Required asks for a reason that is offered, whatever the post says of its form', async (name) => {
    await choose({ setting: 'required', reasonIds: [r.Wedding] });
    const send = (given: Sent) => { state.session = f.nurul.ctx; return ACTIONS[name]!(given); };
    const asked = 'A reason is required for Annual Leave.';
    expect(await send({ leaveReasonId: '' })).toContain(asked);
    expect(await send({ leaveReasonId: 'none' })).toContain(asked);
    // The two fields left out altogether; and what a caller without the list would say of itself.
    expect(await send({ employeeRemark: 'A remark is not a reason' })).toContain(asked);
    expect(await send({ employeeRemark: 'A remark is not a reason', listedReasonOnly: 'false', listedOnly: '' })).toContain(asked);
    expect(await send({ reason: 'Typed by hand', listedReasonOnly: 'false' })).toContain('Choose a reason from the list.');
    expect(await send({ leaveReasonId: r.Funeral })).toContain('The selected reason is no longer available. Choose another reason.');
    expect(await send({ leaveReasonId: randomUUID() })).toContain('The selected reason is no longer available. Choose another reason.');
    expect(await applications(), 'nothing was recorded').toEqual([]);
    await send({ leaveReasonId: r.Wedding, employeeRemark: 'Back on Thursday' });
    expect(await applications()).toEqual([{ reason: 'Wedding', id: r.Wedding, remark: 'Back on Thursday' }]);
  });

  it.each(Object.keys(ACTIONS))('%s: Optional may be left empty, takes a ticked reason and refuses any other', async (name) => {
    const send = (given: Sent) => { state.session = f.nurul.ctx; return ACTIONS[name]!(given); };
    await choose({ setting: 'optional', reasonIds: [r.Wedding] });
    expect(await send({ leaveReasonId: r.Funeral })).toContain('The selected reason is no longer available. Choose another reason.');
    expect(await send({ reason: 'Typed by hand', listedReasonOnly: 'false' })).toContain('Choose a reason from the list.');
    expect(await applications(), 'nothing was recorded').toEqual([]);
    await send({ leaveReasonId: 'none' });
    await send({ leaveReasonId: '' });
    expect(await applications()).toEqual(Array.from({ length: 2 }, () => ({ reason: null, id: null, remark: null })));
    await send({ leaveReasonId: r.Wedding });
    expect((await applications()).filter((one) => one.id !== null)).toEqual([{ reason: 'Wedding', id: r.Wedding, remark: null }]);
  });

  it('the resubmit form opens with each leave type\'s rule, read with the leave types', async () => {
    await choose({ setting: 'required', reasonIds: [r.Wedding] });
    state.session = f.nurul.ctx;
    const answer = await leaveResubmissionFormAction(await earlier('cancelled'));
    if ('error' in answer) throw new Error(answer.error);
    expect(answer.opening.types.find((row) => row.id === type())!.reasonRule).toEqual({ setting: 'required', reasonIds: [r.Wedding] });
    expect(answer.opening.types.filter((row) => row.id !== type()).map((row) => row.reasonRule)).toEqual([{ setting: 'optional', reasonIds: [] }]);
  });
});
