/** Board d5444f97 against a real database (all names invented): the pay items for leave transactions.
 *  - each choice takes only its own kind of pay item: an archived, statutory, BASIC, wrong-kind, unknown or other-tenant id
 *    is refused on the server, and nothing is saved;
 *  - a leave type marked as unpaid needs a pay item (D2), asked by every Payroll Impact save and by no other tab;
 *  - the three pay items for a resignation are saved together or not at all (D3), on Annual Leave only (D1), and a section
 *    never filled in stops no other Payroll Impact setting;
 *  - "Leavers this period" names the pay item by the sign of the balance, and no figure moves;
 *  - payslips are the same before and after the three are chosen, for a run with unpaid leave and a leaver.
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
import { createLeaveType, duplicateLeaveType } from '../core/admin';
import { setCompensation } from '../core/comp';
import { decideLeave, requestLeave } from '../core/leave';
import {
  LeavePayItemError, leaveTypePayItems, NotAnnualLeaveError, setLeaveTypeResignationPayItems, setLeaveTypeUnpaidPayItem,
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
  return (await createLeaveType(hr, { category: 'operational', code: `FIC_${randomUUID().slice(0, 6).toUpperCase()}`, name, paid })).id;
}
const typeRow = async (id: string) => (await owner.db.select().from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0];
const chosenOn = async (id: string) => {
  const { unpaidPayItemId, encashmentPayItemId, overtakenPayItemId, negativePayItemId } = await typeRow(id);
  return { unpaidPayItemId, encashmentPayItemId, overtakenPayItemId, negativePayItemId };
};
const NOTHING = { unpaidPayItemId: null, encashmentPayItemId: null, overtakenPayItemId: null, negativePayItemId: null };
const events = async (id: string, eventType: string) =>
  owner.db.select({ payload: schema.domainEvent.payload }).from(schema.domainEvent)
    .where(and(eq(schema.domainEvent.aggregateId, id), eq(schema.domainEvent.eventType, eventType)));

/** What the two cards and "Send to payroll module" post. */
const unpaidCard = (id: string, unpaid: boolean, item?: string): LeaveTypeTabCard => ({
  kind: 'unpaidLeave',
  entries: [['id', id], ['name', 'As drawn'], ['paidSetting', '1'], ...(unpaid ? ([['unpaid', 'on'], ['unpaidPayItemId', item ?? '']] as [string, string][]) : [])],
});
const resignationCard = (encashment: string, overtaken: string, negative: string): LeaveTypeTabCard => ({
  kind: 'resignationPayItems',
  entries: [['encashmentPayItemId', encashment], ['overtakenPayItemId', overtaken], ['negativePayItemId', negative]],
});
const sendToPayroll = (id: string): LeaveTypeTabCard => ({
  kind: 'type', entries: [['id', id], ['name', 'As drawn'], ['payrollImpact', '1'], ['sendToPayroll', 'on']],
});
const save = (leaveTypeId: string, cards: LeaveTypeTabCard[], tab: string | undefined = 'payroll') => saveLeaveTypeTabAction({ leaveTypeId, cards, tab });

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

  it.each(['encashment', 'overtaken', 'negative'] as const)('%s: refused with the reason, and none of the three is saved', async (use) => {
    const c = await catalogue();
    const good = { encashment: c.earning, overtaken: c.deduction, negative: c.deduction };
    const bad = c.bad[use === 'encashment' ? 'allowance' : 'deduction'];
    for (const [reason, payItemId] of [...Object.entries(bad), ['notFound', randomUUID()], ['notFound', 'not-an-id'], ['required', '']]) {
      const refused = await setLeaveTypeResignationPayItems(hr, { leaveTypeId: b.annualLeaveTypeId, payItemIds: { ...good, [use]: payItemId } })
        .then(() => null, (e: unknown) => e);
      expect(refused, `${use} ${reason}`).toBeInstanceOf(LeavePayItemError);
      expect((refused as LeavePayItemError).problems).toMatchObject([{ use, reason }]);
    }
    expect(await chosenOn(b.annualLeaveTypeId)).toEqual(NOTHING);
    expect(await events(b.annualLeaveTypeId, 'leave-type.resignation-pay-items-set')).toHaveLength(0);
  });

  it("another tenant's leave type is not found", async () => {
    const c = await catalogue();
    const theirs = c.other.annualLeaveTypeId;
    await expect(setLeaveTypeUnpaidPayItem(hr, { leaveTypeId: theirs, payItemId: c.deduction })).rejects.toThrow('Leave type not found.');
    await expect(setLeaveTypeResignationPayItems(hr, { leaveTypeId: theirs, payItemIds: { encashment: c.earning, overtaken: c.deduction, negative: c.deduction } }))
      .rejects.toThrow('Leave type not found.');
    expect(await chosenOn(theirs)).toEqual(NOTHING);
    expect((await leaveTypePayItems(hr, theirs)).saved).toEqual({ unpaid: null, encashment: null, overtaken: null, negative: null });
  });
});

describe('d5444f97 · the Payroll Impact tab saves them', () => {
  it('sends anyone who is not an HR administrator away: a posted card changes nothing', async () => {
    const [enc, ded] = [await payItem('ENC', 'allowance'), await payItem('DED', 'deduction')];
    const before = await typeRow(b.annualLeaveTypeId);
    for (const role of ['employee', 'manager'] as const) {
      state.session = { tenantId: b.tenantId, userId: b.adminUserId, roles: [role] } satisfies SessionContext;
      await expect(save(b.annualLeaveTypeId, [resignationCard(enc, ded, ded)]), role).rejects.toThrow('NEXT_REDIRECT /');
      await expect(save(b.annualLeaveTypeId, [unpaidCard(b.annualLeaveTypeId, true, ded)]), role).rejects.toThrow('NEXT_REDIRECT /');
    }
    expect(await typeRow(b.annualLeaveTypeId)).toEqual(before);
  });

  it('D2: ticking Unpaid leave without a pay item saves nothing; with one, both are saved, each on its own event', async () => {
    const ded = await payItem('DED', 'deduction');
    const id = await newType('Fictional Study');
    const refused = await save(id, [unpaidCard(id, true), sendToPayroll(id)]);
    expect(refused).toMatchObject({ ok: false, errors: [{ index: 0, code: 'payItem' }] });
    expect(refused.ok === false && refused.errors[0].error).toContain(`${ITEMS}.chooseFor`);
    expect(await typeRow(id)).toMatchObject({ paid: true, unpaidPayItemId: null, sendToPayroll: false });

    const updated = (await events(id, 'leave-type.updated')).length;
    expect(await save(id, [unpaidCard(id, true, ded)])).toEqual({ ok: true, saved: 1 });
    expect(await typeRow(id)).toMatchObject({ name: 'Fictional Study', paid: false, unpaidPayItemId: ded });
    expect(await events(id, 'leave-type.updated')).toHaveLength(updated + 1);
    expect((await events(id, 'leave-type.unpaid-pay-item-set')).map((e) => e.payload)).toEqual([
      { before: { unpaidPayItemId: null }, after: { unpaidPayItemId: ded, code: 'DED', name: 'Fictional DED' } },
    ]);
    // Another pay item alone: the Paid setting is not written again.
    const ded2 = await payItem('DED2', 'deduction');
    expect(await save(id, [unpaidCard(id, true, ded2)])).toEqual({ ok: true, saved: 1 });
    expect(await events(id, 'leave-type.updated')).toHaveLength(updated + 1);
    // Not ticked: nothing about the pay item is sent, and it stays as saved.
    expect(await save(id, [unpaidCard(id, false)])).toEqual({ ok: true, saved: 1 });
    expect(await typeRow(id)).toMatchObject({ paid: true, unpaidPayItemId: ded2 });
  });

  it('D2: a leave type already marked as unpaid with no pay item is asked for one by its next Payroll Impact save, and by no other tab', async () => {
    const id = await newType('Fictional Unpaid', false);
    const refused = await save(id, [sendToPayroll(id)]);
    expect(refused).toMatchObject({ ok: false, errors: [{ index: -1, code: 'payItem' }] });
    expect((await typeRow(id)).sendToPayroll).toBe(false);
    const policy: LeaveTypeTabCard = { kind: 'type', entries: [['id', id], ['name', 'As drawn'], ['backdating', '1'], ['backdatingLimitDays', '4']] };
    expect(await save(id, [policy], 'policy')).toEqual({ ok: true, saved: 1 });
    expect(await save(id, [unpaidCard(id, true, await payItem('DED', 'deduction')), sendToPayroll(id)])).toEqual({ ok: true, saved: 2 });
    expect(await typeRow(id)).toMatchObject({ sendToPayroll: true, backdatingLimitDays: 4 });
  });

  it('D3: some of the three are refused, naming each one missing; a section never filled in stops nothing else', async () => {
    const [enc, ded] = [await payItem('ENC', 'allowance'), await payItem('DED', 'deduction')];
    const id = b.annualLeaveTypeId;
    expect(await save(id, [sendToPayroll(id)]), 'nothing chosen for a resignation yet').toEqual({ ok: true, saved: 1 });

    const refused = await save(id, [resignationCard(enc, '', '')]);
    expect(refused).toMatchObject({ ok: false, errors: [{ index: 0, code: 'payItem' }] });
    const words = refused.ok ? '' : refused.errors[0].error;
    expect(words).toContain(`${ITEMS}.use.overtaken`);
    expect(words).toContain(`${ITEMS}.use.negative`);
    expect(words).not.toContain(`${ITEMS}.use.encashment`);
    expect(await chosenOn(id)).toEqual(NOTHING);

    // D4: one item for two of them, because HR chose it twice.
    expect(await save(id, [resignationCard(enc, ded, ded)])).toEqual({ ok: true, saved: 1 });
    expect(await chosenOn(id)).toEqual({ unpaidPayItemId: null, encashmentPayItemId: enc, overtakenPayItemId: ded, negativePayItemId: ded });
    // Saved again as it is: no second event. Replaced: the names before and after.
    expect(await setLeaveTypeResignationPayItems(hr, { leaveTypeId: id, payItemIds: { encashment: enc, overtaken: ded, negative: ded } })).toEqual({ changed: false });
    const neg = await payItem('NEG', 'deduction');
    expect(await save(id, [resignationCard(enc, ded, neg)])).toEqual({ ok: true, saved: 1 });
    const item = (itemId: string, code: string) => ({ id: itemId, code, name: `Fictional ${code}` });
    expect((await events(id, 'leave-type.resignation-pay-items-set')).map((e) => e.payload)).toEqual([
      { before: { encashment: null, overtaken: null, negative: null }, after: { encashment: item(enc, 'ENC'), overtaken: item(ded, 'DED'), negative: item(ded, 'DED') } },
      { before: { encashment: item(enc, 'ENC'), overtaken: item(ded, 'DED'), negative: item(ded, 'DED') }, after: { encashment: item(enc, 'ENC'), overtaken: item(ded, 'DED'), negative: item(neg, 'NEG') } },
    ]);
    // One of the saved ones switched off since: the section has to be given another before it saves again.
    await switchOff(ded);
    const stale = await save(id, [resignationCard(await payItem('ENC2', 'allowance'), ded, neg)]);
    expect(stale.ok === false && stale.errors[0].error).toContain(`${ITEMS}.inactive`);
  });

  it('D1: the three are refused on every leave type but Annual Leave, by its role and not by the code ANNUAL', async () => {
    const [enc, ded] = [await payItem('ENC', 'allowance'), await payItem('DED', 'deduction')];
    const other = await newType('Fictional Study');
    const refused = await save(other, [resignationCard(enc, ded, ded)]);
    expect(refused).toMatchObject({ ok: false, errors: [{ index: 0, error: `${ITEMS}.annualOnly`, code: 'payItem' }] });
    expect(await chosenOn(other)).toEqual(NOTHING);

    // The tenant recoded its Annual Leave: ANNUAL is archived, and the active one has another code.
    await owner.db.update(schema.leaveType).set({ archivedAt: new Date('2026-06-15T00:00:00Z') }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    const [al] = await owner.db.insert(schema.leaveType).values({ tenantId: b.tenantId, code: 'AL', name: 'Annual Leave', role: 'annual', paid: true })
      .returning({ id: schema.leaveType.id });
    const payItemIds = { encashment: enc, overtaken: ded, negative: ded };
    await expect(setLeaveTypeResignationPayItems(hr, { leaveTypeId: b.annualLeaveTypeId, payItemIds })).rejects.toBeInstanceOf(NotAnnualLeaveError);
    expect(await setLeaveTypeResignationPayItems(hr, { leaveTypeId: al.id, payItemIds })).toEqual({ changed: true });
  });

  it('a copy of Annual Leave keeps its unpaid pay item and none of the three; a deleted pay item reads as not set', async () => {
    const [enc, ded, upl] = [await payItem('ENC', 'allowance'), await payItem('DED', 'deduction'), await payItem('UPL', 'deduction')];
    await setLeaveTypeResignationPayItems(hr, { leaveTypeId: b.annualLeaveTypeId, payItemIds: { encashment: enc, overtaken: ded, negative: ded } });
    await setLeaveTypeUnpaidPayItem(hr, { leaveTypeId: b.annualLeaveTypeId, payItemId: upl });
    const copy = await duplicateLeaveType(hr, { sourceId: b.annualLeaveTypeId, code: 'FICCOPY', name: 'Fictional copy' });
    expect(await chosenOn(copy.id)).toEqual({ ...NOTHING, unpaidPayItemId: upl });
    await owner.db.delete(schema.payComponent).where(eq(schema.payComponent.id, enc));
    expect(await chosenOn(b.annualLeaveTypeId)).toEqual({ unpaidPayItemId: upl, encashmentPayItemId: null, overtakenPayItemId: ded, negativePayItemId: ded });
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
    return e;
  }

  it('days left: Leave Encashment. Below zero: Negative Leave. None: nothing needed. Not set and switched off are said, and no figure moves', async () => {
    const plus = await leaver('Fictional Plus', '8.00');
    const minus = await leaver('Fictional Minus', '-2.00');
    const level = await leaver('Fictional Level', '0');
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
    expect(before.figures.map((r) => [r.name, r.terminatedOn, r.basic, r.annualBalance, r.suggested])).toEqual([
      ['Fictional Level', '2026-07-15', 2600, 0, 0], ['Fictional Minus', '2026-07-15', 2600, -2, 0], ['Fictional Plus', '2026-07-15', 2600, 8, 800],
    ]);
    expect(before.items).toEqual({
      [plus.employmentId]: { use: 'encashment', leaveTypeId, item: null },
      [minus.employmentId]: { use: 'negative', leaveTypeId, item: null },
      [level.employmentId]: { use: 'none' },
    });

    const [enc, over, neg] = [await payItem('ENC', 'allowance'), await payItem('OVR', 'deduction'), await payItem('NEG', 'deduction')];
    await setLeaveTypeResignationPayItems(hr, { leaveTypeId, payItemIds: { encashment: enc, overtaken: over, negative: neg } });
    await switchOff(neg);
    const after = await read();
    expect(after.items).toEqual({
      [plus.employmentId]: { use: 'encashment', leaveTypeId, item: { code: 'ENC', name: 'Fictional ENC', active: true } },
      [minus.employmentId]: { use: 'negative', leaveTypeId, item: { code: 'NEG', name: 'Fictional NEG', active: false } },
      [level.employmentId]: { use: 'none' },
    });
    expect(after.figures).toEqual(before.figures);
  });

  it('every payslip is the same before and after the three are chosen, for a run with unpaid leave and a leaver', async () => {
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
      payItemIds: { encashment: await payItem('ENC', 'allowance'), overtaken: await payItem('OVR', 'deduction'), negative: await payItem('NEG', 'deduction') },
    });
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
