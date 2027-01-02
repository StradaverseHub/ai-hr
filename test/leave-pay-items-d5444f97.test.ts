/** Board d5444f97 against a real database (all names invented): the pay items for leave transactions.
 *  - each choice takes only its own kind of pay item: an archived, statutory, BASIC, wrong-kind, unknown or other-tenant id
 *    is refused on the server, and nothing is saved;
 *  - a leave type whose days may be unpaid needs a pay item: asked when Allow Unpaid Leave is changed, and by no save of anything else;
 *  - the setting and its pay item are one card and one save: Unpaid Leave, and Negative Balance (its pay item is optional, and
 *    kept as saved while a negative balance is not allowed); any refusal keeps nothing of the tab;
 *  - the two pay items for a resignation are optional, on Annual Leave only: both, one or none is saved, a saved one is taken away
 *    again, and one chosen that may not be used keeps the other back too;
 *  - a page opened before the pay items moved to Leave Policy is told that it changed, or saves as it did;
 *  - a payslip names the days a balance did not cover under the pay item, and its amounts are the same with and without it;
 *  - "Leavers this period" names the pay item by the sign of the balance, and no figure moves;
 *  - payslips are the same before and after they are chosen, for a run with unpaid leave and a leaver.
 * The saves drive the real action (`saveLeaveTypeTabAction`) with the posts the cards send. */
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
    const t = (key: string, values?: Record<string, unknown>) => `${namespace ? namespace + '.' : ''}${key}${values ? JSON.stringify(values) : ''}`;
    return Object.assign(t, { rich: t, markup: t, raw: (key: string) => key, has: () => true });
  };
  return {
    getLocale: async () => 'en',
    getTranslations: async (arg?: string | { namespace?: string }) => translator(typeof arg === 'string' ? arg : arg?.namespace),
  };
});
vi.mock('next/cache', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/cache')>()), revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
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

import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { saveLeaveTypeTabAction, type LeaveTypeTabCard } from '../app/admin/actions';
import { createLeaveType, duplicateLeaveType, updateLeaveType } from '../core/admin';
import { setCompensation } from '../core/comp';
import { decideLeave, requestLeave } from '../core/leave';
import {
  LeavePayItemError, leaveTypePayItems, NegativeBalanceNotAllowedError, NotAnnualLeaveError, setLeaveTypeNegativePayItem,
  setLeaveTypeResignationPayItems, setLeaveTypeUnpaidPayItem,
} from '../core/leave-unpaid-pay-item';
import { decideResignation, submitResignation } from '../core/offboarding';
import { hireEmployee } from '../core/org';
import { createBatch, generatePayslips, leaverAdvisory } from '../core/payroll';
import { setStatutoryProfileMY } from '../localization/my/statutory';
import { adminCtx, closeAll, createAppUser, harnessSnapshot, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const ITEMS = 'admin.leaveConfigTypes.payrollItems';
let b: Base;
let hr: SessionContext;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  hr = adminCtx(b);
  state.session = hr;
});

type Kind = 'deduction' | 'allowance';
async function payItem(code: string, kind: Kind, tenantId = b.tenantId): Promise<string> {
  const [row] = await owner.db.insert(schema.payComponent)
    .values({ tenantId, code, name: `Fictional ${code}`, kind } as typeof schema.payComponent.$inferInsert)
    .returning({ id: schema.payComponent.id });
  return row.id;
}
const switchOff = (id: string) => owner.db.update(schema.payComponent).set({ archivedAt: new Date('2026-06-01T00:00:00Z') }).where(eq(schema.payComponent.id, id));
async function newType(name: string, paid = true) {
  return (await createLeaveType(hr, { counting: 'calendar_days', category: 'operational', code: `FIC_${randomUUID().slice(0, 6).toUpperCase()}`, name, paid })).id;
}
const typeRow = async (id: string) => (await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0];
const chosenOn = async (id: string) => {
  const { unpaidPayItemId, encashmentPayItemId, overtakenPayItemId, negativePayItemId } = await typeRow(id);
  return { unpaidPayItemId, encashmentPayItemId, overtakenPayItemId, negativePayItemId };
};
/** A pay item as an event names it. */
const item = (id: string, code: string) => ({ id, code, name: `Fictional ${code}` });
const NOTHING = { unpaidPayItemId: null, encashmentPayItemId: null, overtakenPayItemId: null, negativePayItemId: null };
const events = async (id: string, eventType: string) =>
  owner.db.select({ payload: schema.domainEvent.payload }).from(schema.domainEvent)
    .where(and(eq(schema.domainEvent.aggregateId, id), eq(schema.domainEvent.eventType, eventType))).orderBy(schema.domainEvent.sequence);

/** What the three cards post. `item` left out: the pay item was not on the page. `under`: the Entitlement Type of the page. */
const unpaidCard = (id: string, ticked: boolean, item?: string, under: 'balance' | 'none' = 'balance'): LeaveTypeTabCard => ({
  kind: 'unpaidLeave',
  entries: [
    ['id', id], ['name', 'As drawn'], ['allowUnpaidUnder', under], ['allowUnpaid', ticked ? 'yes' : 'no'],
    ...(item === undefined ? [] : ([['unpaidPayItemId', item]] as [string, string][])),
  ],
});
/** The same card of a page opened before the section had one box (revision 3): "This leave type is unpaid" and Allow Unpaid Leave.
 *  A No Balance page had the first alone, ticked. */
const twoBoxCard = (id: string, on: { unpaid?: boolean; allowed?: boolean }, item?: string): LeaveTypeTabCard => ({
  kind: 'unpaidLeave',
  entries: [
    ['id', id], ['name', 'As drawn'], ['paidSetting', '1'], ...(on.unpaid ? ([['unpaid', 'on']] as [string, string][]) : []),
    ...(on.allowed === undefined ? [] : ([['allowUpl', '1'], ['allowUnpaidLeaveValue', on.allowed ? 'yes' : 'no']] as [string, string][])),
    ...(item === undefined ? [] : ([['unpaidPayItemId', item]] as [string, string][])),
  ],
});
const negativeCard = (id: string, maximum: string | null, item?: string): LeaveTypeTabCard => ({
  kind: 'negativeBalance',
  entries: [
    ['id', id], ['name', 'As drawn'], ['negativeBalance', '1'], ['allowNegativeBalanceValue', maximum === null ? 'no' : 'yes'], ['maxNegativeBalance', maximum ?? ''],
    ...(item === undefined ? [] : ([['negativePayItemId', item]] as [string, string][])),
  ],
});
const resignationCard = (encashment: string, overtaken: string): LeaveTypeTabCard => ({
  kind: 'resignationPayItems', entries: [['encashmentPayItemId', encashment], ['overtakenPayItemId', overtaken]],
});
/** A card of Application Rules, and one of Leave Policy, that say nothing about unpaid leave. */
const backdatingCard = (id: string, days: string): LeaveTypeTabCard => ({ kind: 'type', entries: [['id', id], ['name', 'As drawn'], ['backdating', '1'], ['backdatingLimitDays', days]] });

/** What the cards of a Payroll Impact page opened before the move post: "Unpaid leave" alone, and the pay item of a negative
 *  balance alone. */
const oldUnpaidCard = (id: string, unpaid: boolean, item?: string): LeaveTypeTabCard => ({
  kind: 'unpaidLeave',
  entries: [['id', id], ['name', 'As drawn'], ['paidSetting', '1'], ...(unpaid ? ([['unpaid', 'on'], ['unpaidPayItemId', item ?? '']] as [string, string][]) : [])],
});
const oldNegativeCard = (item: string): LeaveTypeTabCard => ({ kind: 'negativePayItem', entries: [['negativePayItemId', item]] });
/** What the two cards of a Leave Policy page opened before the move post. */
const oldAllowUnpaid = (id: string, value: 'yes' | 'no'): LeaveTypeTabCard => ({ kind: 'type', entries: [['id', id], ['name', 'As drawn'], ['allowUpl', '1'], ['allowUnpaidLeaveValue', value]] });
const oldNegativeSetting = (id: string, maximum: string | null): LeaveTypeTabCard => ({ ...negativeCard(id, maximum), kind: 'type' });
/** What the cards of a page opened before revision 2 post. */
const oldSendToPayroll = (id: string): LeaveTypeTabCard => ({
  kind: 'type', entries: [['id', id], ['name', 'As drawn'], ['payrollImpact', '1'], ['sendToPayroll', 'on']],
});
const oldResignationCard = (encashment: string, overtaken: string, negative: string): LeaveTypeTabCard => ({
  kind: 'resignationPayItems',
  entries: [['encashmentPayItemId', encashment], ['overtakenPayItemId', overtaken], ['negativePayItemId', negative]],
});
/** HR allows a negative balance on Leave Policy, or stops it. */
const allowNegative = async (id: string, allowed: boolean) =>
  updateLeaveType(hr, { id, name: (await typeRow(id)).name, allowNegativeBalance: allowed, maxNegativeBalance: allowed ? 5 : null });
const save = (leaveTypeId: string, cards: LeaveTypeTabCard[], tab: string | undefined = 'policy') => saveLeaveTypeTabAction({ leaveTypeId, cards, tab });

describe('d5444f97 · each choice takes only its own kind of pay item', () => {
  /** The ids no choice may take, and why; plus the good one of each kind. */
  async function catalogue() {
    const other = await seedBase();
    const archived = async (code: string, kind: Kind) => { const id = await payItem(code, kind); await switchOff(id); return id; };
    return {
      earning: await payItem('ENC', 'allowance'), deduction: await payItem('DED', 'deduction'),
      bad: {
        deduction: {
          wrongKind: await payItem('EARN2', 'allowance'), inactive: await archived('DOLD', 'deduction'), reserved: await payItem('PCB', 'deduction'),
          notFound: await payItem('DFOR', 'deduction', other.tenantId),
        },
        allowance: {
          wrongKind: await payItem('DED2', 'deduction'), inactive: await archived('EOLD', 'allowance'), reserved: await payItem('BASIC', 'allowance'),
          notFound: await payItem('EFOR', 'allowance', other.tenantId),
        },
      },
      other,
    };
  }

  it('Unpaid Leave: a deduction item, active, of this tenant; the list offers no other', async () => {
    const c = await catalogue();
    const id = await newType('Fictional Unpaid', false);
    for (const [reason, payItemId] of [...Object.entries(c.bad.deduction), ['notFound', randomUUID()], ['notFound', 'not-an-id'], ['required', ''], ['required', null]] as [string, string | null][]) {
      const refused = await setLeaveTypeUnpaidPayItem(hr, { leaveTypeId: id, payItemId }).then(() => null, (e: unknown) => e);
      expect(refused, `${reason} ${payItemId}`).toBeInstanceOf(LeavePayItemError);
      expect((refused as LeavePayItemError).problems).toMatchObject([{ use: 'unpaid', reason }]);
    }
    expect(await chosenOn(id)).toEqual(NOTHING);
    await setLeaveTypeUnpaidPayItem(hr, { leaveTypeId: id, payItemId: c.deduction });
    expect(await chosenOn(id)).toEqual({ ...NOTHING, unpaidPayItemId: c.deduction });

    const offered = await leaveTypePayItems(hr, id);
    expect(offered.deductions.map((x) => x.code).sort()).toEqual(['DED', 'DED2']);
    expect(offered.earnings.map((x) => x.code).sort()).toEqual(['EARN2', 'ENC']);
    expect(offered.saved).toEqual({ unpaid: { id: c.deduction, code: 'DED', name: 'Fictional DED', active: true }, encashment: null, overtaken: null, negative: null });
    // A saved item that was switched off is still named, marked, and no longer offered.
    await switchOff(c.deduction);
    const later = await leaveTypePayItems(hr, id);
    expect(later.saved.unpaid).toMatchObject({ code: 'DED', active: false });
    expect(later.deductions.map((x) => x.code)).toEqual(['DED2']);
  });

  it.each(['encashment', 'overtaken'] as const)('%s: one that may not be used is refused with the reason, beside a good one or an empty one, and neither of the two is saved', async (use) => {
    const c = await catalogue();
    const good = { encashment: c.earning, overtaken: c.deduction };
    const bad = c.bad[use === 'encashment' ? 'allowance' : 'deduction'];
    for (const [reason, payItemId] of [...Object.entries(bad), ['notFound', randomUUID()], ['notFound', 'not-an-id']]) {
      for (const other of [good, { encashment: null, overtaken: null }]) {
        const refused = await setLeaveTypeResignationPayItems(hr, { leaveTypeId: b.annualLeaveTypeId, payItemIds: { ...other, [use]: payItemId } })
          .then(() => null, (e: unknown) => e);
        expect(refused, `${use} ${reason}`).toBeInstanceOf(LeavePayItemError);
        expect((refused as LeavePayItemError).problems).toMatchObject([{ use, reason }]);
      }
    }
    // Both wrong: HR reads both at once.
    const both = await setLeaveTypeResignationPayItems(hr, {
      leaveTypeId: b.annualLeaveTypeId, payItemIds: { encashment: c.bad.allowance.inactive, overtaken: c.bad.deduction.wrongKind },
    }).then(() => null, (e: unknown) => e);
    expect((both as LeavePayItemError).problems).toMatchObject([{ use: 'encashment', reason: 'inactive' }, { use: 'overtaken', reason: 'wrongKind' }]);
    expect(await chosenOn(b.annualLeaveTypeId)).toEqual(NOTHING);
    expect(await events(b.annualLeaveTypeId, 'leave-type.resignation-pay-items-set')).toHaveLength(0);
  });

  it('Negative Leave: a deduction item, active, of this tenant; refused with the reason, and nothing is saved', async () => {
    const c = await catalogue();
    const id = await newType('Fictional Sabbatical');
    await allowNegative(id, true);
    for (const [reason, payItemId] of [...Object.entries(c.bad.deduction), ['notFound', randomUUID()], ['notFound', 'not-an-id']]) {
      const refused = await setLeaveTypeNegativePayItem(hr, { leaveTypeId: id, payItemId }).then(() => null, (e: unknown) => e);
      expect(refused, `${reason} ${payItemId}`).toBeInstanceOf(LeavePayItemError);
      expect((refused as LeavePayItemError).problems).toMatchObject([{ use: 'negative', reason }]);
      const posted = await save(id, [negativeCard(id, '3', payItemId)]);
      expect(posted, `posted: ${reason} ${payItemId}`).toMatchObject({ ok: false, errors: [{ index: 0, code: 'payItem' }] });
    }
    expect(await typeRow(id), 'the setting beside it is not saved either').toMatchObject({ ...NOTHING, maxNegativeBalance: '5.00' });
    expect(await events(id, 'leave-type.negative-pay-item-set')).toHaveLength(0);
  });

  it("another tenant's leave type is not found", async () => {
    const c = await catalogue();
    const theirs = c.other.annualLeaveTypeId;
    await expect(setLeaveTypeUnpaidPayItem(hr, { leaveTypeId: theirs, payItemId: c.deduction })).rejects.toThrow('Leave type not found.');
    await expect(setLeaveTypeResignationPayItems(hr, { leaveTypeId: theirs, payItemIds: { encashment: c.earning, overtaken: c.deduction } }))
      .rejects.toThrow('Leave type not found.');
    await expect(setLeaveTypeNegativePayItem(hr, { leaveTypeId: theirs, payItemId: c.deduction })).rejects.toThrow('Leave type not found.');
    expect(await chosenOn(theirs)).toEqual(NOTHING);
    expect((await leaveTypePayItems(hr, theirs)).saved).toEqual({ unpaid: null, encashment: null, overtaken: null, negative: null });
  });
});

describe('d5444f97 · Leave Policy saves them', () => {
  it('sends anyone who is not an HR administrator away: a posted card changes nothing', async () => {
    const [enc, ded] = [await payItem('ENC', 'allowance'), await payItem('DED', 'deduction')];
    const id = b.annualLeaveTypeId;
    const before = await typeRow(id);
    for (const role of ['employee', 'manager'] as const) {
      state.session = { tenantId: b.tenantId, userId: b.adminUserId, roles: [role] } satisfies SessionContext;
      for (const card of [resignationCard(enc, ded), negativeCard(id, '2', ded), unpaidCard(id, true, ded), oldNegativeCard(ded)]) {
        await expect(save(id, [card]), `${role} ${card.kind}`).rejects.toThrow('NEXT_REDIRECT /');
      }
    }
    expect(await typeRow(id)).toEqual(before);
  });

  it('Unpaid Leave without a pay item saves nothing of the tab; with one, the setting and the item are saved in one go', async () => {
    const ded = await payItem('DED', 'deduction');
    const id = await newType('Fictional Study');
    for (const posted of ['', undefined]) {
      const before = await typeRow(id);
      const refused = await save(id, [negativeCard(id, '2', ded), unpaidCard(id, true, posted)]);
      // An empty field is refused at its card; one that was not on the page at all, by the check after the cards.
      expect(refused, String(posted)).toMatchObject({ ok: false, errors: [{ index: posted === '' ? 1 : -1, code: 'payItem' }] });
      expect(refused.ok === false && refused.errors[0].error).toContain(`${ITEMS}.chooseFor`);
      expect(await typeRow(id), 'not even the card that was right').toEqual(before);
    }

    const updated = (await events(id, 'leave-type.updated')).length;
    expect(await save(id, [unpaidCard(id, true, ded)])).toEqual({ ok: true, saved: 1 });
    expect(await typeRow(id), 'the days within the balance stay paid').toMatchObject({ name: 'Fictional Study', paid: true, allowUnpaidLeave: true, unpaidPayItemId: ded });
    expect(await events(id, 'leave-type.updated'), 'one event for the settings').toHaveLength(updated + 1);
    expect((await events(id, 'leave-type.unpaid-pay-item-set')).map((e) => e.payload)).toEqual([
      { before: { unpaidPayItemId: null }, after: { unpaidPayItemId: ded, code: 'DED', name: 'Fictional DED' } },
    ]);
    // Another pay item alone: the setting is not written again.
    const ded2 = await payItem('DED2', 'deduction');
    expect(await save(id, [unpaidCard(id, true, ded2)])).toEqual({ ok: true, saved: 1 });
    expect(await events(id, 'leave-type.updated')).toHaveLength(updated + 1);
    // Cleared: the pay item is not on the page, and it stays as saved.
    expect(await save(id, [unpaidCard(id, false)])).toEqual({ ok: true, saved: 1 });
    expect(await typeRow(id)).toMatchObject({ paid: true, allowUnpaidLeave: false, unpaidPayItemId: ded2 });
    expect(await events(id, 'leave-type.unpaid-pay-item-set')).toHaveLength(2);
    // Ticked again: what is stored counts, so a page without the field is not refused for it.
    expect(await save(id, [unpaidCard(id, true)])).toEqual({ ok: true, saved: 1 });
  });

  it.each([['is unpaid with a balance', { paid: false }], ['allows unpaid leave', { allowUnpaidLeave: true }]] as const)('a leave type that %s and has no pay item is asked for one by its next Unpaid Leave save, and by nothing else', async (_, stored) => {
    const [enc, ded, neg] = [await payItem('ENC', 'allowance'), await payItem('DED', 'deduction'), await payItem('NEG', 'deduction')];
    const id = b.annualLeaveTypeId;
    await owner.db.update(schema.leaveType).set(stored).where(eq(schema.leaveType.id, id));
    expect(await save(id, [negativeCard(id, '3', neg), resignationCard(enc, ded)])).toEqual({ ok: true, saved: 2 });
    expect(await save(id, [backdatingCard(id, '4')], 'application')).toEqual({ ok: true, saved: 1 });
    expect(await save(id, [unpaidCard(id, true, '')])).toMatchObject({ ok: false, errors: [{ index: 0, code: 'payItem' }] });
    expect(await typeRow(id)).toMatchObject({ paid: true, allowUnpaidLeave: false, ...stored, unpaidPayItemId: null });
    expect(await save(id, [unpaidCard(id, true, ded)])).toEqual({ ok: true, saved: 1 });
    expect(await typeRow(id), 'the older kind stays unpaid').toMatchObject({
      paid: true, ...stored, allowUnpaidLeave: true, unpaidPayItemId: ded, negativePayItemId: neg, maxNegativeBalance: '3.00', backdatingLimitDays: 4,
    });
    // Cleared: the older kind is still unpaid, so its pay item is still on the page and may be replaced.
    const ded2 = await payItem('DED2', 'deduction');
    expect(await save(id, [unpaidCard(id, false, 'paid' in stored ? ded2 : undefined)])).toEqual({ ok: true, saved: 1 });
    expect(await typeRow(id)).toMatchObject({ paid: !('paid' in stored), allowUnpaidLeave: false, unpaidPayItemId: 'paid' in stored ? ded2 : ded });
  });

  it('No Balance: ticked makes every day unpaid and needs the pay item; cleared makes every day paid and keeps the item as saved', async () => {
    const ded = await payItem('DED', 'deduction');
    const id = await newType('Fictional No Balance');
    await owner.db.update(schema.leaveType).set({ entitlementType: 'none' }).where(eq(schema.leaveType.id, id));
    expect(await save(id, [unpaidCard(id, true, '', 'none')])).toMatchObject({ ok: false, errors: [{ index: 0, code: 'payItem' }] });
    expect(await typeRow(id)).toMatchObject({ paid: true, allowUnpaidLeave: false });
    expect(await save(id, [unpaidCard(id, true, ded, 'none')])).toEqual({ ok: true, saved: 1 });
    expect(await typeRow(id), 'both columns say it').toMatchObject({ paid: false, allowUnpaidLeave: true, entitlementType: 'none', unpaidPayItemId: ded });
    expect(await save(id, [unpaidCard(id, false, undefined, 'none')])).toEqual({ ok: true, saved: 1 });
    expect(await typeRow(id)).toMatchObject({ paid: true, allowUnpaidLeave: false, entitlementType: 'none', unpaidPayItemId: ded });
  });

  it.each([['balance', 'none'], ['none', 'balance']] as const)('a page drawn while the leave type was %s is refused once it is %s, whatever its box says', async (under, now) => {
    const ded = await payItem('DED', 'deduction');
    const id = await newType('Fictional Study');
    await owner.db.update(schema.leaveType).set({ entitlementType: now, unpaidPayItemId: ded }).where(eq(schema.leaveType.id, id));
    const before = await typeRow(id);
    for (const ticked of [true, false]) {
      expect(await save(id, [unpaidCard(id, ticked, ded, under)]), String(ticked)).toMatchObject({
        ok: false, errors: [{ index: 0, error: 'admin.leaveConfigTypes.saveBar.pageChanged' }],
      });
    }
    expect(await typeRow(id)).toEqual(before);
  });

  it('a page with the two boxes: what it leaves as stored is saved, and "This leave type is unpaid" itself can no longer be changed', async () => {
    const [ded, ded2] = [await payItem('DED', 'deduction'), await payItem('DED2', 'deduction')];
    // Balance-Based and paid: its Allow Unpaid Leave means what the box means now.
    const study = await newType('Fictional Study');
    expect(await save(study, [twoBoxCard(study, { allowed: true }, ded)])).toEqual({ ok: true, saved: 1 });
    expect(await typeRow(study)).toMatchObject({ paid: true, allowUnpaidLeave: true, unpaidPayItemId: ded });
    // No Balance and unpaid: its box was locked, so only the pay item can have changed.
    const unpaid = await newType('Fictional No Balance', false);
    await owner.db.update(schema.leaveType).set({ entitlementType: 'none', allowUnpaidLeave: true }).where(eq(schema.leaveType.id, unpaid));
    expect(await save(unpaid, [twoBoxCard(unpaid, { unpaid: true }, '')])).toMatchObject({ ok: false, errors: [{ index: 0, code: 'payItem' }] });
    expect(await save(unpaid, [twoBoxCard(unpaid, { unpaid: true }, ded)])).toEqual({ ok: true, saved: 1 });
    expect(await typeRow(unpaid)).toMatchObject({ paid: false, entitlementType: 'none', allowUnpaidLeave: true, unpaidPayItemId: ded });
    // The other box ticked, or left ticked on a type that became paid since: refused, and nothing is saved.
    await owner.db.update(schema.leaveType).set({ paid: true, allowUnpaidLeave: false }).where(eq(schema.leaveType.id, unpaid));
    for (const id of [study, unpaid]) {
      const before = await typeRow(id);
      expect(await save(id, [twoBoxCard(id, { unpaid: true }, ded2)])).toMatchObject({ ok: false, errors: [{ index: 0, error: 'admin.leaveConfigTypes.saveBar.pageChanged' }] });
      expect(await typeRow(id)).toEqual(before);
    }
  });

  it('resignation: both, one or none is saved, and a saved one is taken away again; each change is one event with both values', async () => {
    const [enc, ded, over, neg] = [await payItem('ENC', 'allowance'), await payItem('DED', 'deduction'), await payItem('OVR', 'deduction'), await payItem('NEG', 'deduction')];
    const id = b.annualLeaveTypeId;
    expect(await save(id, [negativeCard(id, '5', neg)]), 'nothing chosen for a resignation yet').toEqual({ ok: true, saved: 1 });
    const kept = { ...NOTHING, negativePayItemId: neg };

    for (const [encashment, overtaken] of [['', ''], [enc, ''], ['', ded], [enc, ded], [enc, over], ['', over], ['', '']]) {
      expect(await save(id, [resignationCard(encashment, overtaken)]), `${encashment ? 'one' : 'none'}, ${overtaken ? 'one' : 'none'}`).toEqual({ ok: true, saved: 1 });
      expect(await chosenOn(id), 'and the pay item for a negative balance is not touched').toEqual({ ...kept, encashmentPayItemId: encashment || null, overtakenPayItemId: overtaken || null });
      // Saved again as it is: no second event.
      expect(await setLeaveTypeResignationPayItems(hr, { leaveTypeId: id, payItemIds: { encashment, overtaken } })).toEqual({ changed: false });
    }
    const [E, D, O] = [item(enc, 'ENC'), item(ded, 'DED'), item(over, 'OVR')];
    expect((await events(id, 'leave-type.resignation-pay-items-set')).map((e) => e.payload), 'none chosen on a section with none is no change').toEqual([
      { before: { encashment: null, overtaken: null }, after: { encashment: E, overtaken: null } },
      { before: { encashment: E, overtaken: null }, after: { encashment: null, overtaken: D } },
      { before: { encashment: null, overtaken: D }, after: { encashment: E, overtaken: D } },
      { before: { encashment: E, overtaken: D }, after: { encashment: E, overtaken: O } },
      { before: { encashment: E, overtaken: O }, after: { encashment: null, overtaken: O } },
      { before: { encashment: null, overtaken: O }, after: { encashment: null, overtaken: null } },
    ]);
  });

  it('resignation: a saved one switched off since is replaced or taken away before the section saves again', async () => {
    const [enc, over] = [await payItem('ENC', 'allowance'), await payItem('OVR', 'deduction')];
    const id = b.annualLeaveTypeId;
    expect(await save(id, [resignationCard('', over)])).toEqual({ ok: true, saved: 1 });
    await switchOff(over);
    const stale = await save(id, [resignationCard(enc, over)]);
    expect(stale.ok === false && stale.errors[0].error).toContain(`${ITEMS}.inactive`);
    expect(await chosenOn(id)).toEqual({ ...NOTHING, overtakenPayItemId: over });
    expect(await save(id, [resignationCard(enc, '')])).toEqual({ ok: true, saved: 1 });
    expect(await chosenOn(id)).toEqual({ ...NOTHING, encashmentPayItemId: enc });
  });

  it('resignation: a posted card that lacks one of the two fields is not read as "take it away"', async () => {
    const [enc, ded] = [await payItem('ENC', 'allowance'), await payItem('DED', 'deduction')];
    const id = b.annualLeaveTypeId;
    expect(await save(id, [resignationCard(enc, ded)])).toEqual({ ok: true, saved: 1 });
    for (const [field, value] of [['encashmentPayItemId', enc], ['overtakenPayItemId', ded]]) {
      expect(await save(id, [{ kind: 'resignationPayItems', entries: [[field, value]] }])).toEqual({ ok: false, errors: [{ index: -1, error: 'admin.leaveConfigTypes.saveBar.invalid' }] });
    }
    expect(await chosenOn(id)).toEqual({ ...NOTHING, encashmentPayItemId: enc, overtakenPayItemId: ded });
  });

  it('negative balance: allowed, the maximum and the pay item in one save; replaced and cleared, each on its own event', async () => {
    const [neg, neg2] = [await payItem('NEG', 'deduction'), await payItem('NEG2', 'deduction')];
    const id = await newType('Fictional Sabbatical');
    expect(await typeRow(id)).toMatchObject({ allowNegativeBalance: false, maxNegativeBalance: null });
    const updated = (await events(id, 'leave-type.updated')).length;
    for (const [posted, saved] of [[neg, neg], [neg, neg], [neg2, neg2], ['', null], ['', null]] as const) {
      expect(await save(id, [negativeCard(id, '2.5', posted)])).toEqual({ ok: true, saved: 1 });
      expect(await typeRow(id)).toMatchObject({ ...NOTHING, allowNegativeBalance: true, maxNegativeBalance: '2.50', negativePayItemId: saved });
    }
    expect((await events(id, 'leave-type.negative-pay-item-set')).map((e) => e.payload), 'one event for each change').toEqual([
      { before: { negative: null }, after: { negative: item(neg, 'NEG') } },
      { before: { negative: item(neg, 'NEG') }, after: { negative: item(neg2, 'NEG2') } },
      { before: { negative: item(neg2, 'NEG2') }, after: { negative: null } },
    ]);
    expect(await events(id, 'leave-type.updated'), 'the setting is written once, when it changed').toHaveLength(updated + 1);
  });

  it('negative balance: refused on the server where the leave type does not allow one, and on a No Balance type', async () => {
    const neg = await payItem('NEG', 'deduction');
    const id = await newType('Fictional Study');
    expect(await typeRow(id)).toMatchObject({ allowNegativeBalance: false, entitlementType: 'balance' });
    // No Balance keeps the stored Allow Negative Balance, unread.
    const noBalance = await newType('Fictional No Balance', false);
    await owner.db.update(schema.leaveType).set({ entitlementType: 'none', allowNegativeBalance: true, unpaidPayItemId: await payItem('UPL', 'deduction') }).where(eq(schema.leaveType.id, noBalance));
    for (const typeId of [id, noBalance]) {
      const before = await typeRow(typeId);
      for (const posted of [neg, '']) {
        expect(await save(typeId, [oldNegativeCard(posted)])).toMatchObject({ ok: false, errors: [{ index: 0, error: `${ITEMS}.negativeNotAllowed`, code: 'payItem' }] });
        await expect(setLeaveTypeNegativePayItem(hr, { leaveTypeId: typeId, payItemId: posted })).rejects.toBeInstanceOf(NegativeBalanceNotAllowedError);
      }
      // Posted with the setting saying no: the pay item is not read.
      expect(await save(id, [negativeCard(id, null, neg)])).toEqual({ ok: true, saved: 1 });
      expect(await typeRow(typeId)).toEqual(before);
      expect(await events(typeId, 'leave-type.negative-pay-item-set')).toHaveLength(0);
    }
  });

  it('negative balance: switched off later, the saved pay item is kept, named, and stops no other save, even once inactive', async () => {
    const [enc, ded, neg] = [await payItem('ENC', 'allowance'), await payItem('DED', 'deduction'), await payItem('NEG', 'deduction')];
    const id = b.annualLeaveTypeId;
    expect(await save(id, [negativeCard(id, '5', neg)])).toEqual({ ok: true, saved: 1 });
    expect(await save(id, [negativeCard(id, null)])).toEqual({ ok: true, saved: 1 });
    expect(await typeRow(id)).toMatchObject({ allowNegativeBalance: false, maxNegativeBalance: null, negativePayItemId: neg });
    await switchOff(neg);
    expect(await save(id, [resignationCard(enc, ded), unpaidCard(id, true, ded)])).toEqual({ ok: true, saved: 2 });
    expect(await chosenOn(id)).toEqual({ unpaidPayItemId: ded, encashmentPayItemId: enc, overtakenPayItemId: ded, negativePayItemId: neg });
    expect((await leaveTypePayItems(hr, id)).saved.negative).toEqual({ ...item(neg, 'NEG'), active: false });
    // Allowed again: the inactive one is refused until another is chosen or it is cleared.
    const stale = await save(id, [negativeCard(id, '5', neg)]);
    expect(stale.ok === false && stale.errors[0].error).toContain(`${ITEMS}.inactive`);
    expect((await typeRow(id)).allowNegativeBalance, 'nothing of it is kept').toBe(false);
    expect(await save(id, [negativeCard(id, '5', '')])).toEqual({ ok: true, saved: 1 });
    expect((await chosenOn(id)).negativePayItemId).toBeNull();
  });

  it('a page opened before the pay items moved: what lacks a field now needed is told that the page changed, and the rest saves as it did', async () => {
    const [enc, ded, neg] = [await payItem('ENC', 'allowance'), await payItem('DED', 'deduction'), await payItem('NEG', 'deduction')];
    const id = b.annualLeaveTypeId;
    const before = await typeRow(id);
    for (const [old, index] of [
      [[oldSendToPayroll(id)], 0], [[oldResignationCard(enc, ded, ded)], 0], [[oldUnpaidCard(id, true, ded), oldSendToPayroll(id)], 1],
      [[oldNegativeSetting(id, '4'), oldAllowUnpaid(id, 'yes')], 1],
    ] as const) {
      expect(await save(id, [...old])).toEqual({ ok: false, errors: [{ index, error: 'admin.leaveConfigTypes.saveBar.pageChanged', code: 'pageChanged' }] });
    }
    expect(await typeRow(id)).toEqual(before);

    // Payroll Impact of an older unpaid type, still open: its Unpaid leave card says nothing about Allow Unpaid Leave, which stays as it is.
    await owner.db.update(schema.leaveType).set({ paid: false, allowUnpaidLeave: true, allowNegativeBalance: true, maxNegativeBalance: '5' }).where(eq(schema.leaveType.id, id));
    expect(await save(id, [oldUnpaidCard(id, true, ded), oldNegativeCard(neg)], 'payroll')).toEqual({ ok: true, saved: 2 });
    expect(await typeRow(id)).toMatchObject({ paid: false, allowUnpaidLeave: true, unpaidPayItemId: ded, negativePayItemId: neg });
    // Leave Policy, still open: Allow Unpaid Leave off and the setting of a negative balance.
    expect(await save(id, [oldNegativeSetting(id, '4'), oldAllowUnpaid(id, 'no')])).toEqual({ ok: true, saved: 2 });
    expect(await typeRow(id)).toMatchObject({ paid: false, allowUnpaidLeave: false, maxNegativeBalance: '4.00', unpaidPayItemId: ded, negativePayItemId: neg });
  });

  it('the two for a resignation are refused on every leave type but Annual Leave, by its role and not by the code ANNUAL', async () => {
    const [enc, ded] = [await payItem('ENC', 'allowance'), await payItem('DED', 'deduction')];
    const other = await newType('Fictional Study');
    const refused = await save(other, [resignationCard(enc, ded)]);
    expect(refused).toMatchObject({ ok: false, errors: [{ index: 0, error: `${ITEMS}.annualOnly`, code: 'payItem' }] });
    expect(await chosenOn(other)).toEqual(NOTHING);

    // The tenant recoded its Annual Leave: ANNUAL is archived, and the active one has another code.
    await owner.db.update(schema.leaveType).set({ archivedAt: new Date('2026-06-15T00:00:00Z') }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    const [al] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'AL', name: 'Annual Leave', role: 'annual', paid: true })
      .returning({ id: schema.leaveType.id });
    const payItemIds = { encashment: enc, overtaken: ded };
    await expect(setLeaveTypeResignationPayItems(hr, { leaveTypeId: b.annualLeaveTypeId, payItemIds })).rejects.toBeInstanceOf(NotAnnualLeaveError);
    expect(await setLeaveTypeResignationPayItems(hr, { leaveTypeId: al.id, payItemIds })).toEqual({ changed: true });
  });

  it('a copy of Annual Leave keeps its pay items for unpaid leave and a negative balance, not the two for a resignation; a deleted pay item reads as not set', async () => {
    const [enc, ded, upl, neg] = [await payItem('ENC', 'allowance'), await payItem('DED', 'deduction'), await payItem('UPL', 'deduction'), await payItem('NEG', 'deduction')];
    await setLeaveTypeResignationPayItems(hr, { leaveTypeId: b.annualLeaveTypeId, payItemIds: { encashment: enc, overtaken: ded } });
    await setLeaveTypeNegativePayItem(hr, { leaveTypeId: b.annualLeaveTypeId, payItemId: neg });
    await setLeaveTypeUnpaidPayItem(hr, { leaveTypeId: b.annualLeaveTypeId, payItemId: upl });
    const copy = await duplicateLeaveType(hr, { sourceId: b.annualLeaveTypeId, code: 'FICCOPY', name: 'Fictional copy' });
    expect(await chosenOn(copy.id)).toEqual({ ...NOTHING, unpaidPayItemId: upl, negativePayItemId: neg });
    expect((await typeRow(copy.id)).allowNegativeBalance, 'the setting it belongs to is copied too').toBe(true);
    await owner.db.delete(schema.payComponent).where(eq(schema.payComponent.id, enc));
    expect(await chosenOn(b.annualLeaveTypeId)).toEqual({ unpaidPayItemId: upl, encashmentPayItemId: null, overtakenPayItemId: ded, negativePayItemId: neg });
  });
});

describe('d5444f97 · "Leavers this period" and the run itself', () => {
  async function employee(name: string) {
    const e = await hireEmployee(hr, {
      person: { fullName: name, primaryEmail: `${randomUUID()}@leaver.test` }, companyId: b.companyId, departmentId: b.deptA,
      employmentType: 'full_time', hiredOn: '2020-01-01',
    });
    await setCompensation(hr, { employmentId: e.employmentId, basicSalary: 2600, monthlyAllowance: 0, effectiveFrom: '2020-01-01' });
    return e;
  }
  /** An employee whose resignation, with last day 15 July 2026, was accepted, holding `days` of Annual Leave. */
  async function leaver(name: string, days: string) {
    const e = await employee(name);
    if (Number(days) !== 0) {
      await owner.db.insert(schema.leaveLedger).values({
        tenantId: b.tenantId, employmentId: e.employmentId, leaveTypeId: b.annualLeaveTypeId, entryType: 'adjustment', days, effectiveOn: '2026-01-01',
      });
    }
    const userId = await createAppUser(b.tenantId, e.personId, 'employee');
    const self: SessionContext = { tenantId: b.tenantId, userId, roles: ['employee'], personId: e.personId, entitlements: harnessSnapshot(b.tenantId) };
    const { requestId } = await submitResignation(self, { employmentId: e.employmentId, lastWorkingDay: '2026-07-15', today: '2026-07-03' });
    await decideResignation(hr, { requestId, decision: 'accepted' });
    return { ...e, requestId };
  }

  it('days left: Leave Encashment. Below zero: Overtaken Leave. None: nothing needed. Not set and switched off are said, and no figure moves', async () => {
    const plus = await leaver('Fictional Plus', '8.00');
    const minus = await leaver('Fictional Minus', '-2.00');
    const level = await leaver('Fictional Level', '0');
    // Two whose balance was frozen when the resignation was accepted: the frozen figure decides, for the pay item too.
    const frozen = await leaver('Fictional Frozen', '-3.00');
    const adjusted = await leaver('Fictional Adjusted', '4.00');
    for (const [who, days, overrideDays] of [[frozen, '5.00', null], [adjusted, '4.00', '-1.00']] as const) {
      await owner.db.insert(schema.leaveEncashmentSnapshot).values({
        tenantId: b.tenantId, employmentId: who.employmentId, resignationRequestId: who.requestId, leaveTypeId: b.annualLeaveTypeId,
        balanceDays: days, encashableDays: days, overrideDays, calculatedAsOf: '2026-07-03', status: 'frozen',
      });
    }
    const { batchId } = await createBatch(hr, { companyId: b.companyId, payPeriod: '2026-07' });
    const read = async () => {
      const rows = (await leaverAdvisory(hr, batchId)).sort((x, y) => x.name.localeCompare(y.name));
      return {
        items: Object.fromEntries(rows.map((r) => [r.employmentId, r.payItem])),
        figures: rows.map(({ payItem: _payItem, ...figures }) => figures),
      };
    };
    const leaveTypeId = b.annualLeaveTypeId;
    const before = await read();
    // One line, to be compared with the same line of the code before revision 2.
    console.info(`LEAVERS_D5444F97 ${JSON.stringify(before.figures.map(({ employmentId: _id, ...row }) => row))}`);
    // The figures revision 1 showed: RM 2,600 / 26 = RM 100 a day, paid for days left and never for a balance below zero.
    expect(before.figures.map((r) => [r.name, r.terminatedOn, r.basic, r.annualBalance, r.suggested, r.encashmentSource])).toEqual([
      ['Fictional Adjusted', '2026-07-15', 2600, -1, 0, 'frozen_snapshot'],
      ['Fictional Frozen', '2026-07-15', 2600, 5, 500, 'frozen_snapshot'],
      ['Fictional Level', '2026-07-15', 2600, 0, 0, 'live_balance'],
      ['Fictional Minus', '2026-07-15', 2600, -2, 0, 'live_balance'],
      ['Fictional Plus', '2026-07-15', 2600, 8, 800, 'live_balance'],
    ]);
    const expected = (encashment: object | null, overtaken: object | null) => ({
      [plus.employmentId]: { use: 'encashment', leaveTypeId, item: encashment }, [frozen.employmentId]: { use: 'encashment', leaveTypeId, item: encashment },
      [minus.employmentId]: { use: 'overtaken', leaveTypeId, item: overtaken }, [adjusted.employmentId]: { use: 'overtaken', leaveTypeId, item: overtaken },
      [level.employmentId]: { use: 'none' },
    });
    expect(before.items).toEqual(expected(null, null));

    // The pay item for a negative balance alone changes nothing here: this list does not read it.
    const [enc, over, neg] = [await payItem('ENC', 'allowance'), await payItem('OVR', 'deduction'), await payItem('NEG', 'deduction')];
    await setLeaveTypeNegativePayItem(hr, { leaveTypeId, payItemId: neg });
    expect(await read()).toEqual(before);

    const [E, O] = [{ code: 'ENC', name: 'Fictional ENC', active: true }, { code: 'OVR', name: 'Fictional OVR', active: true }];
    // One of the two: the other reads "Not set", and no figure moves.
    for (const [encashment, overtaken] of [[enc, null], [null, over], [enc, over]]) {
      await setLeaveTypeResignationPayItems(hr, { leaveTypeId, payItemIds: { encashment, overtaken } });
      const chosen = await read();
      expect(chosen.items).toEqual(expected(encashment ? E : null, overtaken ? O : null));
      expect(chosen.figures).toEqual(before.figures);
    }
    await switchOff(over);
    const after = await read();
    expect(after.items).toEqual(expected(E, { ...O, active: false }));
    expect(after.figures).toEqual(before.figures);
    // Both taken away again: the list as it was before any was chosen.
    await setLeaveTypeResignationPayItems(hr, { leaveTypeId, payItemIds: { encashment: null, overtaken: null } });
    expect(await read()).toEqual(before);
  });

  it('Allow Unpaid Leave: the payslip shows the days the balance did not cover under the pay item, and every amount is the same without it', async () => {
    const short = await employee('Fictional Short');
    await setStatutoryProfileMY(hr, { personId: short.personId, icNumber: '920101015205' });
    const study = await newType('Fictional Study');
    const ded = await payItem('UPL', 'deduction');
    await owner.db.update(schema.leaveType).set({ allowUnpaidLeave: true, counting: 'working_days' }).where(eq(schema.leaveType.id, study));
    // One day left; three working days are applied for.
    await owner.db.insert(schema.leaveLedger).values({
      tenantId: b.tenantId, employmentId: short.employmentId, leaveTypeId: study, entryType: 'adjustment', days: '1.00', effectiveOn: '2026-01-01',
    });
    const req = await requestLeave(hr, {
      employmentId: short.employmentId, leaveTypeId: study, startDate: '2026-07-06', endDate: '2026-07-08', today: '2026-06-01',
    });
    await decideLeave(hr, { leaveRequestId: req.leaveRequestId, decision: 'approved' });
    const [stored] = await owner.db.select({ days: schema.leaveRequest.days, unpaidDays: schema.leaveRequest.unpaidDays }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, req.leaveRequestId));
    expect(stored).toEqual({ days: '3.00', unpaidDays: '2.00' });

    const { batchId } = await createBatch(hr, { companyId: b.companyId, payPeriod: '2026-07', scope: { employmentIds: [short.employmentId] } });
    await generatePayslips(hr, { batchId });
    const slip = async () => (await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batchId)))[0];
    const amounts = (s: Awaited<ReturnType<typeof slip>>) => {
      const statutory = Object.fromEntries(Object.entries((s.statutory ?? {}) as Record<string, unknown>).filter(([key]) => /^(epf|socso|eis|pcb|unpaidLeaveDeduction)/i.test(key)));
      return { basic: s.basicSalary, gross: s.grossPay, net: s.netPay, other: s.otherDeductions, statutory };
    };
    const without = await slip();
    expect(Object.keys(amounts(without).statutory).length, 'non-vacuous').toBeGreaterThan(2);
    expect((without.statutory as { unpaidLeave?: { parts?: unknown } }).unpaidLeave?.parts, 'no pay item: no name').toBeUndefined();

    expect(await save(study, [unpaidCard(study, true, ded)])).toEqual({ ok: true, saved: 1 });
    await generatePayslips(hr, { batchId, reprocessSubset: { employmentIds: [short.employmentId], reason: 'Fictional rerun with the pay item chosen' } });
    const named = await slip();
    expect(amounts(named)).toEqual(amounts(without));
    const shown = (named.statutory as { unpaidLeave: { days: number; amount: number; parts: { code: string; name: string; days: number; amount: number }[] } }).unpaidLeave;
    // Two of July's 31 days: RM 2,600 / 31 x 2.
    expect(shown).toMatchObject({ days: 2, amount: 167.74, parts: [{ code: 'UPL', name: 'Fictional UPL', days: 2, amount: 167.74 }] });
  });

  it('every payslip is the same before and after they are chosen, for a run with unpaid leave and a leaver', async () => {
    const away = await employee('Fictional Away');
    await setStatutoryProfileMY(hr, { personId: away.personId, icNumber: '900101015201' });
    const going = await leaver('Fictional Going', '8.00');
    await setStatutoryProfileMY(hr, { personId: going.personId, icNumber: '910101015203' });
    const [upl] = await owner.db.insert(schema.leaveType).values({
      tenantId: b.tenantId, code: 'FUPL', name: 'Fictional unpaid', paid: false, counting: 'working_days', allowNegativeBalance: true, maxNegativeBalance: '30',
    }).returning({ id: schema.leaveType.id });
    await setLeaveTypeUnpaidPayItem(hr, { leaveTypeId: upl.id, payItemId: await payItem('UPL', 'deduction') });
    const req = await requestLeave(hr, { employmentId: away.employmentId, leaveTypeId: upl.id, startDate: '2026-07-06', endDate: '2026-07-08', today: '2026-06-01' });
    await decideLeave(hr, { leaveRequestId: req.leaveRequestId, decision: 'approved' });

    const employmentIds = [away.employmentId, going.employmentId];
    const { batchId } = await createBatch(hr, { companyId: b.companyId, payPeriod: '2026-07', scope: { employmentIds } });
    await generatePayslips(hr, { batchId });
    const slips = async () => {
      const rows = await owner.db.select().from(schema.payslip).where(eq(schema.payslip.batchId, batchId));
      return employmentIds.map((id) => {
        const { statutory, ...slip } = rows.find((r) => r.employmentId === id)! as Record<string, unknown>;
        return { ...slip, ...Object.fromEntries(Object.entries((statutory ?? {}) as object).map(([k, v]) => [`statutory.${k}`, v])) } as Record<string, unknown>;
      });
    };
    const lines = async () => {
      const rows = await owner.db.execute<{ n: number }>(sql`select count(*)::int as n from payroll_individual_txn where tenant_id = ${b.tenantId}::uuid`);
      return rows[0].n;
    };
    const rerun = (reason: string) => generatePayslips(hr, { batchId, reprocessSubset: { employmentIds, reason } });
    const first = await slips();
    const keyed = await lines();
    await rerun('Fictional rerun without a change');
    const second = await slips();
    await setLeaveTypeResignationPayItems(hr, {
      leaveTypeId: b.annualLeaveTypeId,
      payItemIds: { encashment: await payItem('ENC', 'allowance'), overtaken: await payItem('OVR', 'deduction') },
    });
    await setLeaveTypeNegativePayItem(hr, { leaveTypeId: b.annualLeaveTypeId, payItemId: await payItem('NEG', 'deduction') });
    await rerun('Fictional rerun with the pay items chosen');
    const third = await slips();

    expect(first).toHaveLength(2);
    expect((first[0]['statutory.unpaidLeave'] as { days?: number } | undefined)?.days, 'the run really has unpaid leave').toBe(3);
    for (const [i, slip] of first.entries()) {
      // What moves on any rerun (ids, times, revision counters) is found by the rerun that changed nothing.
      const steady = Object.keys(slip).filter((k) => JSON.stringify(slip[k]) === JSON.stringify(second[i][k]));
      expect(steady).toEqual(expect.arrayContaining(['netPay', 'grossPay', 'statutory.unpaidLeave'].filter((k) => k in slip)));
      expect(steady).toContain('netPay');
      const kept = (s: Record<string, unknown>) => Object.fromEntries(steady.map((k) => [k, s[k]]));
      expect(kept(third[i])).toEqual(kept(slip));
      expect(Number(slip.netPay)).toBeGreaterThan(0);
    }
    expect(await lines(), 'payroll adds no line by itself').toBe(keyed);
  });
});
