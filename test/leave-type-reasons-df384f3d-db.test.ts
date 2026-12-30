/**
 * Board df384f3d — THE REASONS OF A LEAVE TYPE (core/leave-type-reasons.ts, migration 10930), against a real database.
 * D1 to D7 are the decisions of the approved plan's revision 2; revision 3 (two settings, ticks for both) is named where it counts:
 *
 *   · a save makes a leave type Required or Optional with the reasons ticked, and changes nothing else (D7);
 *   · Optional offers the ticked reasons, and every active one while none is ticked (revision 3);
 *   · Required with no active reason ticked is refused (D1); so is any id that is not an active reason of the same account;
 *   · a type that was Required before any could be ticked offers every active reason, and an unrelated save goes through (D3);
 *   · ticks are kept from Required to Optional and back, a rename and every other card; a duplicate has them, a delete ends them;
 *   · Leave Reasons does not switch off the last active reason ticked for a leave type, and names the types (D4, revision 3);
 *   · two administrators at the same moment, in two real sessions: never a Required type left without an active reason;
 *   · the database itself: administrators write, the account reads, and a tick never joins two accounts.
 *
 * What an application may record is test/leave-type-reasons-df384f3d-applications.test.ts; what the pages post is
 * test/leave-type-reasons-df384f3d-actions.test.ts. All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { withTenant, type SessionContext, type Tx } from '../db/client';
import * as schema from '../db/schema';
import { archiveLeaveType, deleteLeaveType, duplicateLeaveType, updateLeaveType } from '../core/admin';
import { lockLeaveDependencyConfigurationTx } from '../core/leave-dependency-lock';
import { createLeaveReason, listActiveLeaveReasons, renameLeaveReason, setLeaveReasonActive } from '../core/leave-reason';
import { LeaveReasonNeededError, LeaveTypeReasonError, type LeaveTypeReasonChoice } from '../core/leave-type-reasons';
import { hireEmployee } from '../core/org';
import { listEligibleLeaveTypesFor, listLeaveTypeApplicationRules, listLeaveTypes } from '../core/read';
import { pgSqlState } from '../lib/db-error';
import { offeredLeaveReasons } from '../lib/leave-reason-choice';
import { adminCtx, closeAll, createAppUser, eventTypesFor, harnessSnapshot, latestEventPayload, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';

const NAMES = ['Family matters', 'Funeral', 'Medical appointment', 'Moving house', 'Wedding'] as const;
type Name = (typeof NAMES)[number];

let b: Base;
let hr: SessionContext;
let employee: { employmentId: string; ctx: SessionContext };
/** The account's reasons, all active to begin with. */
let r: Record<Name, string>;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  hr = adminCtx(b);
  const hired = await hireEmployee(hr, {
    person: { fullName: 'Fictional Applicant', primaryEmail: `reasons_${randomUUID().slice(0, 8)}@fixture.test` },
    companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2024-01-01',
  });
  employee = { employmentId: hired.employmentId, ctx: { tenantId: b.tenantId, personId: hired.personId, roles: ['employee'],
    userId: await createAppUser(b.tenantId, hired.personId, 'employee'), entitlements: harnessSnapshot(b.tenantId) } };
  r = await addReasons(b.tenantId, NAMES);
});

async function addReasons<N extends string>(tenantId: string, names: readonly N[]): Promise<Record<N, string>> {
  const rows = await owner.db.insert(schema.leaveReason).values(names.map((name) => ({ tenantId, name }))).returning({ id: schema.leaveReason.id, name: schema.leaveReason.name });
  return Object.fromEntries(rows.map((row) => [row.name, row.id])) as Record<N, string>;
}
const annual = () => b.annualLeaveTypeId;
const addType = async (values: Partial<typeof schema.leaveType.$inferInsert> = {}) => (await owner.db.insert(schema.leaveType).values({
  tenantId: b.tenantId, code: `FX${randomUUID().slice(0, 6).toUpperCase()}`, name: 'Fictional Study Leave', paid: true, ...values,
}).returning({ id: schema.leaveType.id }))[0].id;
const nameOf = async (id: string) => (await owner.db.select({ name: schema.leaveType.name }).from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0].name;
/** The save of a leave type with only its Reason field. */
const save = async (leaveReason: LeaveTypeReasonChoice, id = annual(), ctx = hr) => updateLeaveType(ctx, { id, name: await nameOf(id), leaveReason });
const required = (...names: Name[]): LeaveTypeReasonChoice => ({ setting: 'required', reasonIds: names.map((name) => r[name]) });
const optional = (...names: Name[]): LeaveTypeReasonChoice => ({ setting: 'optional', reasonIds: names.map((name) => r[name]) });
const switchOff = (name: Name, ctx = hr) => setLeaveReasonActive(ctx, { id: r[name], active: false });
const refusal = async (work: Promise<unknown>): Promise<Error> => work.then(() => { throw new Error('expected a refusal, and it went through'); }, (e: unknown) => e as Error);

/** The names ticked for a leave type, as the owner reads them. */
const ticked = async (id = annual()) => (await owner.db.select({ name: schema.leaveReason.name }).from(schema.leaveTypeReason)
  .innerJoin(schema.leaveReason, eq(schema.leaveReason.id, schema.leaveTypeReason.leaveReasonId)).where(eq(schema.leaveTypeReason.leaveTypeId, id)))
  .map((row) => row.name).sort();
/** Every column of a leave type as Postgres renders it. */
const columns = async (id = annual()) => (await owner.db.execute<{ j: Record<string, unknown> }>(sql`select to_jsonb(t) as j from public.leave_type t where t.id = ${id}::uuid`))[0].j;
const stored = async (id = annual()) => {
  const row = await columns(id);
  return { required: row.employee_remark_required, ticked: await ticked(id) };
};
const changedColumns = (before: Record<string, unknown>, after: Record<string, unknown>) =>
  Object.keys(after).filter((key) => JSON.stringify(after[key]) !== JSON.stringify(before[key])).sort();
/** What the employee's application form offers for a leave type: the setting, and the names in the list. */
async function offered(id = annual(), ctx = employee.ctx) {
  const type = (await listEligibleLeaveTypesFor(ctx, employee.employmentId)).find((one) => one.id === id)!;
  return { setting: type.reasonRule.setting, reasons: offeredLeaveReasons(type.reasonRule, await listActiveLeaveReasons(ctx)).map((one) => one.name) };
}

describe('a save of the Reason field', () => {
  it('Required, with the ticked reasons: they are what the employee is offered, and nothing else of the leave type moves', async () => {
    const before = await columns();
    await save(required('Wedding', 'Family matters'));
    expect(await stored()).toEqual({ required: true, ticked: ['Family matters', 'Wedding'] });
    expect(changedColumns(before, await columns())).toEqual(['employee_remark_required', 'rule_version']);
    expect(await offered()).toEqual({ setting: 'required', reasons: ['Family matters', 'Wedding'] });
    // Who ticked them is on the row, and the leave type's history says what changed, by name.
    const rows = await owner.db.select().from(schema.leaveTypeReason).where(eq(schema.leaveTypeReason.leaveTypeId, annual()));
    expect(rows.map((row) => [row.tenantId, row.createdBy])).toEqual([[b.tenantId, hr.userId], [b.tenantId, hr.userId]]);
    expect(await latestEventPayload(b.tenantId, annual(), 'leave-type.updated')).toMatchObject({
      before: { reasonField: 'optional', reasonsToChoose: null }, after: { reasonField: 'required', reasonsToChoose: 'Family matters, Wedding' },
    });

    await save(required('Wedding', 'Funeral'));
    expect(await ticked()).toEqual(['Funeral', 'Wedding']);
    expect(await latestEventPayload(b.tenantId, annual(), 'leave-type.updated')).toMatchObject({
      before: { reasonField: 'required', reasonsToChoose: 'Family matters, Wedding' }, after: { reasonField: 'required', reasonsToChoose: 'Funeral, Wedding' },
    });
  });

  it('Optional, with the ticked reasons: only they are offered; with none ticked, every active one', async () => {
    await switchOff('Moving house');
    await save(optional('Wedding', 'Funeral'));
    expect(await stored()).toEqual({ required: false, ticked: ['Funeral', 'Wedding'] });
    expect(await offered()).toEqual({ setting: 'optional', reasons: ['Funeral', 'Wedding'] });
    expect(await latestEventPayload(b.tenantId, annual(), 'leave-type.updated')).toMatchObject({
      before: { reasonField: 'optional', reasonsToChoose: null }, after: { reasonField: 'optional', reasonsToChoose: 'Funeral, Wedding' },
    });
    await save(optional());
    expect(await stored()).toEqual({ required: false, ticked: [] });
    expect(await offered()).toEqual({ setting: 'optional', reasons: ['Family matters', 'Funeral', 'Medical appointment', 'Wedding'] });
  });

  it('from Required to Optional and back the ticks stay, and mean the same', async () => {
    await save(required('Wedding'));
    for (const setting of ['optional', 'required'] as const) {
      await save({ setting });
      expect(await stored()).toEqual({ required: setting === 'required', ticked: ['Wedding'] });
      expect(await offered()).toEqual({ setting, reasons: ['Wedding'] });
    }
  });

  it('the settings card reads every reason of the account with whether it is ticked, and the setting is each leave type\'s own', async () => {
    const other = await addType({ name: 'Fictional Other Leave' });
    await save(required('Wedding'));
    await switchOff('Funeral');
    const rows = await listLeaveTypeApplicationRules(hr, { reasonsFor: annual() });
    expect(rows.find((row) => row.id === annual())!.reasonOptions).toEqual(NAMES.map((name) => ({ id: r[name], name, active: name !== 'Funeral', ticked: name === 'Wedding' })));
    expect(rows.find((row) => row.id === other)!.reasonOptions).toBeNull();
    expect((await listLeaveTypes(hr, {})).filter((type) => [annual(), other].includes(type.id)).map((type) => [type.id === other, type.reasonRule]).sort()).toEqual([
      [false, { setting: 'required', reasonIds: [r.Wedding] }], [true, { setting: 'optional', reasonIds: [] }],
    ]);
  });
});

describe('what is refused, with nothing saved', () => {
  /** Refused for this reason; the row, the ticks and the history are as they were. */
  async function refused(choice: LeaveTypeReasonChoice, why: LeaveTypeReasonError['reason'], id = annual()) {
    const [row, before, events] = [await columns(id), await stored(id), await eventTypesFor(b.tenantId, id)];
    const error = await refusal(save(choice, id));
    expect(error).toBeInstanceOf(LeaveTypeReasonError);
    expect((error as LeaveTypeReasonError).reason).toBe(why);
    expect(await columns(id)).toEqual(row);
    expect(await stored(id)).toEqual(before);
    expect(await eventTypesFor(b.tenantId, id)).toEqual(events);
  }

  it('D1: Required with none ticked, from Optional and by taking the last one away', async () => {
    await refused(required(), 'chooseOne');
    await refused({ setting: 'required' }, 'chooseOne');
    await save(required('Wedding'));
    await refused(required(), 'chooseOne');
    // Kept ticks do not count while none of them is active: Leave Reasons no longer lets that come about, older data may have it.
    await save({ setting: 'optional' });
    await owner.db.update(schema.leaveReason).set({ active: false }).where(eq(schema.leaveReason.id, r.Wedding));
    await refused({ setting: 'required' }, 'chooseOne');
    expect(await offered(), 'and Optional then offers every active one').toEqual({ setting: 'optional', reasons: ['Family matters', 'Funeral', 'Medical appointment', 'Moving house'] });
  });

  it('an account with no active reason is told so, whether it has none at all or none left on', async () => {
    for (const name of NAMES) await switchOff(name);
    await refused(required(), 'noneToChoose');
    await owner.db.delete(schema.leaveReason).where(eq(schema.leaveReason.tenantId, b.tenantId));
    await refused(required(), 'noneToChoose');
  });

  it('an id that is made up, malformed, another account\'s or switched off, also beside a good one', async () => {
    const other = await seedBase();
    const foreign = (await addReasons(other.tenantId, ['Fictional other account reason']))['Fictional other account reason'];
    await switchOff('Funeral');
    for (const id of [randomUUID(), 'not-an-id', ' ', foreign, r.Funeral]) {
      for (const setting of ['required', 'optional'] as const) {
        await refused({ setting, reasonIds: [id] }, 'unavailable');
        await refused({ setting, reasonIds: [r.Wedding, id] }, 'unavailable');
      }
    }
    await save({ setting: 'required', reasonIds: [r.Wedding.toUpperCase(), ` ${r.Wedding} `] });
    expect(await ticked(), 'non-vacuous: the good one alone is saved, once').toEqual(['Wedding']);
  });

  it('a switched off reason that was ticked already may stay, and may be taken away, but not ticked again', async () => {
    await save(required('Wedding', 'Funeral'));
    await switchOff('Funeral');
    await save(required('Wedding', 'Funeral', 'Moving house'));
    expect(await ticked()).toEqual(['Funeral', 'Moving house', 'Wedding']);
    expect(await offered(), 'and it is not offered').toEqual({ setting: 'required', reasons: ['Moving house', 'Wedding'] });
    await refused(required('Funeral'), 'chooseOne');
    await save(required('Wedding'));
    await refused(required('Wedding', 'Funeral'), 'unavailable');
  });

  it('a leave type of another account cannot be saved from here', async () => {
    const other = await seedBase();
    await save(required('Wedding'), other.annualLeaveTypeId).catch(() => undefined);
    expect(await stored(other.annualLeaveTypeId)).toEqual({ required: false, ticked: [] });
  });
});

describe('D3: a leave type that was Required before any reason could be ticked', () => {
  beforeEach(async () => { await owner.db.update(schema.leaveType).set({ employeeRemarkRequired: true }).where(eq(schema.leaveType.id, annual())); });

  it('offers every active reason until HR ticks some', async () => {
    expect(await offered()).toEqual({ setting: 'required', reasons: [...NAMES] });
    await save(required('Funeral'));
    expect(await offered()).toEqual({ setting: 'required', reasons: ['Funeral'] });
  });

  it('is saved by any card, its own included, without ticking one', async () => {
    await updateLeaveType(hr, { id: annual(), name: 'Annual Leave', minAdvanceDays: 2, minAdvanceDayType: 'calendar_days' });
    // The attachment setting is on the same card, which posts Required and no reason with it.
    await updateLeaveType(hr, { id: annual(), name: 'Annual Leave', requiresDocument: true, leaveReason: required() });
    expect(await columns()).toMatchObject({ min_advance_days: 2, requires_document: true });
    expect(await stored()).toEqual({ required: true, ticked: [] });
  });

  it('with none ticked, every reason may still be switched off, and employees type again', async () => {
    for (const name of NAMES) await switchOff(name);
    expect(await offered()).toEqual({ setting: 'required', reasons: [] });
  });
});

describe('what leaves the ticks alone', () => {
  it('a rename of a reason, a rename of the leave type and every other setting', async () => {
    await save(required('Wedding', 'Funeral'));
    await renameLeaveReason(hr, { id: r.Wedding, name: 'Wedding of a child' });
    expect(await offered()).toEqual({ setting: 'required', reasons: ['Funeral', 'Wedding of a child'] });
    await updateLeaveType(hr, { id: annual(), name: 'Annual Leave (renamed)' });
    await updateLeaveType(hr, { id: annual(), name: 'Annual Leave (renamed)', requiresDocument: true, minAdvanceDays: 3, minAdvanceDayType: 'calendar_days', minDaysPerApplication: 1, counting: 'working_days' });
    expect(await stored()).toEqual({ required: true, ticked: ['Funeral', 'Wedding of a child'] });
    expect(await columns(), 'non-vacuous: they were saved').toMatchObject({ requires_document: true, min_advance_days: 3 });
    // And their history does not mention the Reason field.
    expect(JSON.stringify(await latestEventPayload(b.tenantId, annual(), 'leave-type.updated'))).not.toMatch(/reasonField|reasonsToChoose/);
  });

  it('switching a leave type off and on, and adding a reason', async () => {
    const id = await addType();
    await save(required('Wedding'), id);
    await archiveLeaveType(hr, { id, archived: true });
    await archiveLeaveType(hr, { id, archived: false });
    await createLeaveReason(hr, { name: 'Examination' });
    expect(await stored(id)).toEqual({ required: true, ticked: ['Wedding'] });
  });
});

describe('Duplicate and Delete', () => {
  it.each([
    ['required', { required: true }],
    ['optional', { required: false }],
  ] as const)('a duplicate has the setting and the ticks: %s', async (setting, columnsOfIt) => {
    await save(required('Wedding', 'Funeral'));
    await save({ setting });
    const copy = await duplicateLeaveType(hr, { sourceId: annual(), code: 'ANNUAL_COPY', name: 'Fictional Copy' });
    expect(await stored(copy.id)).toEqual({ ...columnsOfIt, ticked: ['Funeral', 'Wedding'] });
    // Its own from now on.
    await owner.db.update(schema.leaveType).set({ archivedAt: null }).where(eq(schema.leaveType.id, copy.id));
    await save(required('Moving house'), copy.id);
    expect([await ticked(copy.id), await ticked()]).toEqual([['Moving house'], ['Funeral', 'Wedding']]);
  });

  it('a duplicate of a leave type with none ticked has none', async () => {
    const copy = await duplicateLeaveType(hr, { sourceId: annual(), code: 'ANNUAL_COPY', name: 'Fictional Copy' });
    expect(await stored(copy.id)).toEqual({ required: false, ticked: [] });
  });

  it('deleting a leave type nobody used ends its ticks and no reason', async () => {
    const id = await addType();
    await save(required('Wedding'), id);
    await deleteLeaveType(hr, { id });
    expect(await owner.db.select().from(schema.leaveTypeReason).where(eq(schema.leaveTypeReason.leaveTypeId, id))).toEqual([]);
    expect((await listActiveLeaveReasons(hr)).map((one) => one.name)).toEqual([...NAMES]);
    await switchOff('Wedding');
  });
});

describe('D4: the last active reason ticked for a leave type is not switched off', () => {
  const active = async (name: Name) => (await owner.db.select({ active: schema.leaveReason.active }).from(schema.leaveReason).where(eq(schema.leaveReason.id, r[name])))[0].active;

  it('is refused with the names of the leave types, active and not, and nothing is written', async () => {
    const retired = await addType({ name: 'Fictional Old Leave' }), free = await addType({ name: 'Fictional Free Leave' });
    await save(required('Wedding'));
    await save(required('Wedding', 'Funeral'), retired);
    await save(required('Wedding', 'Moving house'), free);
    await switchOff('Funeral');
    await archiveLeaveType(hr, { id: retired, archived: true });
    const events = await eventTypesFor(b.tenantId, r.Wedding);
    const error = await refusal(switchOff('Wedding'));
    expect(error).toBeInstanceOf(LeaveReasonNeededError);
    expect(error).toMatchObject({ reasonName: 'Wedding', leaveTypes: [{ name: 'Annual Leave', inactive: false }, { name: 'Fictional Old Leave', inactive: true }] });
    expect(await active('Wedding')).toBe(true);
    expect(await eventTypesFor(b.tenantId, r.Wedding)).toEqual(events);

    // Another reason ticked for each of them, and it goes.
    await save(required('Wedding', 'Family matters'));
    await save(required('Wedding', 'Family matters'), retired);
    await switchOff('Wedding');
    expect(await active('Wedding')).toBe(false);
    expect(await offered()).toEqual({ setting: 'required', reasons: ['Family matters'] });
    expect(await refusal(switchOff('Family matters')), 'it is the last one now').toMatchObject({ reasonName: 'Family matters', leaveTypes: [{ name: 'Annual Leave' }, { name: 'Fictional Old Leave' }] });
    // Switched on again it is offered again: its tick was kept.
    await setLeaveReasonActive(hr, { id: r.Wedding, active: true });
    expect(await offered()).toEqual({ setting: 'required', reasons: ['Family matters', 'Wedding'] });
  });

  it('revision 3: an Optional leave type keeps its last one too, or its short list would become the whole list', async () => {
    const strict = await addType({ name: 'Fictional Strict Leave' });
    await save(optional('Wedding', 'Funeral'));
    await save(required('Wedding', 'Moving house'), strict);
    await switchOff('Funeral');
    expect(await refusal(switchOff('Wedding'))).toMatchObject({ name: 'LeaveReasonNeededError', reasonName: 'Wedding', leaveTypes: [{ name: 'Annual Leave', inactive: false }] });
    expect(await active('Wedding')).toBe(true);
    expect(await offered()).toEqual({ setting: 'optional', reasons: ['Wedding'] });
    // None ticked is a choice of its own: every active reason is offered, and any of them may go.
    await save(optional());
    await switchOff('Wedding');
    expect(await active('Wedding')).toBe(false);
  });

  it('the ticks of another account hold nothing', async () => {
    const other = await seedBase();
    const theirs = (await addReasons(other.tenantId, ['Wedding'])).Wedding;
    await updateLeaveType(adminCtx(other), { id: other.annualLeaveTypeId, name: 'Annual Leave', leaveReason: { setting: 'required', reasonIds: [theirs] } });
    await switchOff('Wedding');
    expect(await active('Wedding')).toBe(false);
  });
});

describe('two administrators at the same moment, each in a session of their own', () => {
  /** A transaction held open until `release`, with its outcome. */
  function hold<T>(work: (tx: Tx) => Promise<T>) {
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const inside = new Promise<void>((resolve) => { entered = resolve; });
    const done = withTenant(hr, async (tx) => { const out = await work(tx); entered(); await gate; return out; });
    done.catch(() => entered());
    return { inside, release, done };
  }
  const busy = { name: 'LeaveDependencyUnavailable', reason: 'busy' };

  it('while a leave type is being made Required, its only reason cannot be switched off; afterwards the rule says why', async () => {
    const saving = hold(async (tx) => {
      await lockLeaveDependencyConfigurationTx(tx, b.tenantId);
      await tx.update(schema.leaveType).set({ employeeRemarkRequired: true }).where(eq(schema.leaveType.id, annual()));
      await tx.insert(schema.leaveTypeReason).values({ leaveTypeId: annual(), leaveReasonId: r.Wedding, tenantId: b.tenantId });
    });
    await saving.inside;
    expect(await refusal(switchOff('Wedding'))).toMatchObject(busy);
    saving.release();
    await saving.done;
    expect(await refusal(switchOff('Wedding'))).toBeInstanceOf(LeaveReasonNeededError);
    expect(await offered()).toEqual({ setting: 'required', reasons: ['Wedding'] });
  });

  it('while a reason is being switched off, no leave type can be saved with it; afterwards it is not one to tick', async () => {
    const switching = hold(async (tx) => {
      await lockLeaveDependencyConfigurationTx(tx, b.tenantId);
      await tx.update(schema.leaveReason).set({ active: false }).where(eq(schema.leaveReason.id, r.Wedding));
    });
    await switching.inside;
    expect(await refusal(save(required('Wedding')))).toMatchObject(busy);
    switching.release();
    await switching.done;
    expect(await refusal(save(required('Wedding')))).toMatchObject({ name: 'LeaveTypeReasonError', reason: 'unavailable' });
    expect(await stored()).toEqual({ required: false, ticked: [] });
  });

  it('one takes the other reasons away while the other switches the remaining one off: never both', async () => {
    let saved = 0, switched = 0;
    for (let round = 0; round < 12; round++) {
      await owner.db.update(schema.leaveReason).set({ active: true }).where(eq(schema.leaveReason.tenantId, b.tenantId));
      await save(required('Wedding', 'Funeral'));
      const keepOne = () => save(required('Wedding')), off = () => switchOff('Wedding');
      const both = await Promise.allSettled(round % 2 ? [keepOne(), off()] : [off(), keepOne()]);
      expect(both.filter((one) => one.status === 'fulfilled').length, 'never both').toBeLessThanOrEqual(1);
      // The rule itself, read by the owner: a Required leave type has an active reason ticked.
      const left = Array.from(await owner.db.execute<{ name: string }>(sql`select reason.name from public.leave_type_reason ticked
        join public.leave_reason reason on reason.id = ticked.leave_reason_id and reason.active where ticked.leave_type_id = ${annual()}::uuid order by 1`)).map((row) => row.name);
      expect(left.length, `round ${round}: ${left.join(', ')}`).toBeGreaterThan(0);
      if (left.join() === 'Wedding') saved++;
      if (left.join() === 'Funeral') switched++;
    }
    expect(saved + switched, 'one of the two did happen').toBeGreaterThan(0);
  }, 120_000);

  it('two leave types saved at once each keep their own list', async () => {
    const other = await addType();
    for (let round = 0; round < 6; round++) {
      const both = await Promise.allSettled([save(required('Wedding')), save(required('Funeral', 'Moving house'), other)]);
      for (const one of both) if (one.status === 'rejected') expect(one.reason).toMatchObject(busy);
    }
    await save(required('Wedding'));
    await save(required('Funeral', 'Moving house'), other);
    expect([await ticked(), await ticked(other)]).toEqual([['Wedding'], ['Funeral', 'Moving house']]);
  });
});

describe('the database, whatever the service does', () => {
  it('an employee reads the ticks and can neither add nor take one away; an administrator cannot change one in place', async () => {
    await save(required('Wedding'));
    expect(await withTenant(employee.ctx, (tx) => tx.select({ id: schema.leaveTypeReason.leaveReasonId }).from(schema.leaveTypeReason))).toEqual([{ id: r.Wedding }]);
    const added = await refusal(withTenant(employee.ctx, (tx) => tx.insert(schema.leaveTypeReason).values({ leaveTypeId: annual(), leaveReasonId: r.Funeral, tenantId: b.tenantId })));
    expect(pgSqlState(added)).toBe('42501');
    expect(await withTenant(employee.ctx, (tx) => tx.delete(schema.leaveTypeReason).where(eq(schema.leaveTypeReason.leaveTypeId, annual())).returning({ id: schema.leaveTypeReason.leaveReasonId }))).toEqual([]);
    const moved = await refusal(withTenant(hr, (tx) => tx.update(schema.leaveTypeReason).set({ leaveReasonId: r.Funeral }).where(eq(schema.leaveTypeReason.leaveTypeId, annual()))));
    expect(pgSqlState(moved)).toBe('42501');
    expect(await ticked()).toEqual(['Wedding']);
  });

  it('an employee cannot save the setting through the service either', async () => {
    await save(optional('Wedding'), annual(), employee.ctx).catch(() => undefined);
    await save(required('Wedding'), annual(), employee.ctx).catch(() => undefined);
    expect(await stored()).toEqual({ required: false, ticked: [] });
  });

  it('a tick never joins two accounts, for an administrator of either and for the owner', async () => {
    const other = await seedBase();
    const theirs = (await addReasons(other.tenantId, ['Fictional other account reason']))['Fictional other account reason'];
    const pairs = [
      { leaveTypeId: annual(), leaveReasonId: theirs, tenantId: b.tenantId }, { leaveTypeId: annual(), leaveReasonId: theirs, tenantId: other.tenantId },
      { leaveTypeId: other.annualLeaveTypeId, leaveReasonId: r.Wedding, tenantId: b.tenantId },
    ];
    for (const pair of pairs) {
      expect(['42501', '23503']).toContain(pgSqlState(await refusal(withTenant(hr, (tx) => tx.insert(schema.leaveTypeReason).values(pair)))));
      expect(pgSqlState(await refusal(Promise.resolve(owner.db.insert(schema.leaveTypeReason).values(pair)))), 'the keys, without row security').toBe('23503');
    }
    await updateLeaveType(adminCtx(other), { id: other.annualLeaveTypeId, name: 'Annual Leave', leaveReason: { setting: 'required', reasonIds: [theirs] } });
    expect(await withTenant(hr, (tx) => tx.select().from(schema.leaveTypeReason).where(eq(schema.leaveTypeReason.leaveTypeId, other.annualLeaveTypeId)))).toEqual([]);
  });
});
