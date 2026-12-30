/**
 * Board df384f3d — WHAT AN APPLICATION MAY RECORD AS ITS REASON, by the Reason setting of the leave type the employee chose
 * (core/leave-reason.ts resolveLeaveReasonForApplicationTx, the one place it is decided), against a real database.
 *
 * Every case runs through each of the four ways an application is made with the list on the form: Apply for Leave, Request on
 * Behalf, editing a pending application, and edit & resubmit. The edited and the resubmitted application were made for ANOTHER
 * leave type, so the reason is decided again for the new one.
 *
 *   · Required: a reason ticked for the leave type, and one must be given; a remark never stands in for it (D2);
 *   · Optional: a reason ticked for the leave type, or none; with none ticked, any active reason or none (revision 3);
 *   · Required with none ticked: any active reason (D3); an account with no reasons: the typed box, as before.
 *
 * Then: a caller that has no list (the mobile app, the assistant) as before (D6); an application already submitted is never
 * judged again; Emergency Leave and per-date approval keep the reason that was given; an application a rule converts is judged
 * by Emergency Leave's setting (559b2b0e).
 *
 * All names are invented. Dates: one day each, from the Monday of test/helpers/leave-booking-frame.ts.
 */
import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { updateLeaveType } from '../core/admin';
import { cancelOwnLeave, decideLeave, decideLeaveDate, editLeaveRequest, LeaveRemarkRequiredError, requestLeave } from '../core/leave';
import {
  LeaveReasonNotListedError, LeaveReasonRequiredError, LeaveReasonUnavailableError, renameLeaveReason, setLeaveReasonActive,
} from '../core/leave-reason';
import type { LeaveTypeReasonChoice } from '../core/leave-type-reasons';
import { resubmitLeave } from '../core/leave-resubmission';
import { closeAll, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { addDays, APPLY_ON, MON, outsideApproverFixture, type OutsideApproverFixture } from './helpers/outside-approver-fixture';

const NAMES = ['Family matters', 'Funeral', 'Moving house', 'Wedding'] as const;
type Name = (typeof NAMES)[number];

let f: OutsideApproverFixture;
/** The account's reasons, all active to begin with. */
let r: Record<Name, string>;
/** The leave type under test, and the one an edited or resubmitted application was made for. */
let type: string, earlier: string;
let used = 0;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  f = await outsideApproverFixture();
  await f.levels(['direct_manager']);
  type = f.b.annualLeaveTypeId;
  earlier = await addType('FICT_EARLIER', 'Fictional Earlier Leave');
  r = await addReasons(NAMES);
  used = 0;
});

async function addReasons<N extends string>(names: readonly N[], tenantId = f.b.tenantId): Promise<Record<N, string>> {
  const rows = await owner.db.insert(schema.leaveReason).values(names.map((name) => ({ tenantId, name }))).returning({ id: schema.leaveReason.id, name: schema.leaveReason.name });
  return Object.fromEntries(rows.map((row) => [row.name, row.id])) as Record<N, string>;
}
const addType = async (code: string, name: string, over: Partial<typeof schema.leaveType.$inferInsert> = {}) => (await owner.db.insert(schema.leaveType)
  .values({ tenantId: f.b.tenantId, code, name, paid: true, allowNegativeBalance: true, ...over }).returning({ id: schema.leaveType.id }))[0]!.id;
const nameOf = async (id: string) => (await owner.db.select({ name: schema.leaveType.name }).from(schema.leaveType).where(eq(schema.leaveType.id, id)))[0]!.name;
/** HR's save of the Reason field. */
const save = async (leaveReason: LeaveTypeReasonChoice, id = type) => updateLeaveType(f.hr, { id, name: await nameOf(id), leaveReason });
const required = (...names: Name[]): LeaveTypeReasonChoice => ({ setting: 'required', reasonIds: names.map((name) => r[name]) });
const optional = (...names: Name[]): LeaveTypeReasonChoice => ({ setting: 'optional', reasonIds: names.map((name) => r[name]) });
/** Required from before reasons could be ticked: the flag, and no tick. */
const requiredFromBefore = (id = type) => owner.db.update(schema.leaveType).set({ employeeRemarkRequired: true }).where(eq(schema.leaveType.id, id));

/** The next free working day of the frame. */
const nextDay = () => { const n = used++; const day = addDays(MON, 7 * Math.floor(n / 5) + (n % 5)); return { startDate: day, endDate: day }; };
type Given = { reason?: string; leaveReasonId?: string; employeeRemark?: string };
type Attempt = (given: Given) => Promise<string>;
/** What the web forms say of themselves (lib/leave-reason-form.ts), set on the server. */
const LISTED = { listedReasonOnly: true } as const;

/** The four ways, each making an application for `type` with what the form gave. Resolves to the application's id. */
const WAYS: Record<string, Attempt> = {
  'Apply for Leave': async (given) => (await requestLeave(f.nurul.ctx, {
    employmentId: f.nurul.employmentId, leaveTypeId: type, ...nextDay(), today: APPLY_ON, ...LISTED, ...given })).leaveRequestId,
  'Request on Behalf': async (given) => (await requestLeave(f.hr, {
    employmentId: f.nurul.employmentId, leaveTypeId: type, ...nextDay(), today: APPLY_ON, ...LISTED, ...given })).leaveRequestId,
  'editing a pending application': async (given) => {
    const day = nextDay();
    const { leaveRequestId } = await requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: earlier, ...day, reason: 'Typed earlier', today: APPLY_ON });
    await editLeaveRequest(f.nurul.ctx, { leaveRequestId, leaveTypeId: type, ...day, today: APPLY_ON, ...LISTED, ...given });
    return leaveRequestId;
  },
  'edit & resubmit': async (given) => {
    const day = nextDay();
    const { leaveRequestId: originalId } = await requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: earlier, ...day, reason: 'Typed earlier', today: APPLY_ON });
    await cancelOwnLeave(f.nurul.ctx, { leaveRequestId: originalId });
    return (await resubmitLeave(f.nurul.ctx, { originalId, leaveTypeId: type, ...day, attachment: 'none', today: APPLY_ON, ...LISTED, ...given })).leaveRequestId;
  },
};
const recorded = async (id: string) => (await owner.db.select({ reason: schema.leaveRequest.reason, leaveReasonId: schema.leaveRequest.leaveReasonId, remark: schema.leaveRequest.employeeRemark })
  .from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id)))[0]!;
/** How many applications the leave type under test has. */
const applicationsFor = async () => (await owner.db.select({ id: schema.leaveRequest.id }).from(schema.leaveRequest).where(eq(schema.leaveRequest.leaveTypeId, type))).length;
const refusal = async (work: Promise<unknown>): Promise<Error> => work.then(() => { throw new Error('expected a refusal, and it went through'); }, (e: unknown) => e as Error);

describe.each(Object.keys(WAYS))('%s', (way) => {
  const submit = WAYS[way]!;
  /** Refused with this error, and the leave type has no application more. */
  async function refused(given: Given, why: new (...args: never[]) => Error) {
    const before = await applicationsFor();
    expect(await refusal(submit(given)), JSON.stringify(given)).toBeInstanceOf(why);
    expect(await applicationsFor()).toBe(before);
  }

  it('Required: records a ticked reason by its name today, and refuses none, a remark alone, and anything not ticked', async () => {
    const other = await seedBase();
    const foreign = (await addReasons(['Fictional other account reason'], other.tenantId))['Fictional other account reason'];
    await save(required('Wedding', 'Funeral'));
    await setLeaveReasonActive(f.hr, { id: r.Funeral, active: false });
    await renameLeaveReason(f.hr, { id: r.Wedding, name: 'Wedding of a child' });
    expect(await recorded(await submit({ leaveReasonId: r.Wedding, employeeRemark: 'Back on Thursday' })))
      .toEqual({ reason: 'Wedding of a child', leaveReasonId: r.Wedding, remark: 'Back on Thursday' });

    await refused({}, LeaveReasonRequiredError);
    await refused({ reason: '   ' }, LeaveReasonRequiredError);
    await refused({ employeeRemark: 'A remark is not a reason' }, LeaveReasonRequiredError);
    // Not ticked, ticked but switched off, made up, malformed, another account's.
    for (const leaveReasonId of [r['Moving house'], r.Funeral, randomUUID(), 'not-an-id', foreign]) await refused({ leaveReasonId }, LeaveReasonUnavailableError);
    await refused({ reason: 'Typed by hand' }, LeaveReasonNotListedError);
    await refused({ reason: 'Wedding of a child' }, LeaveReasonNotListedError);
  });

  it('Optional: a ticked reason or none, and refuses anything not ticked', async () => {
    const other = await seedBase();
    const foreign = (await addReasons(['Fictional other account reason'], other.tenantId))['Fictional other account reason'];
    await save(optional('Wedding', 'Funeral'));
    await setLeaveReasonActive(f.hr, { id: r.Funeral, active: false });
    expect(await recorded(await submit({ leaveReasonId: r.Wedding }))).toEqual({ reason: 'Wedding', leaveReasonId: r.Wedding, remark: null });
    expect(await recorded(await submit({ employeeRemark: 'Back on Thursday' }))).toEqual({ reason: null, leaveReasonId: null, remark: 'Back on Thursday' });
    // Not ticked, ticked but switched off, made up, malformed, another account's.
    for (const leaveReasonId of [r['Moving house'], r.Funeral, randomUUID(), 'not-an-id', foreign]) await refused({ leaveReasonId }, LeaveReasonUnavailableError);
    await refused({ reason: 'Typed by hand' }, LeaveReasonNotListedError);
  });

  it('Optional with none ticked: any active reason or none, although others were ticked before', async () => {
    await save(required('Wedding'));
    await save(optional());
    await setLeaveReasonActive(f.hr, { id: r.Funeral, active: false });
    expect(await recorded(await submit({ leaveReasonId: r['Moving house'] }))).toEqual({ reason: 'Moving house', leaveReasonId: r['Moving house'], remark: null });
    expect(await recorded(await submit({}))).toEqual({ reason: null, leaveReasonId: null, remark: null });
    for (const leaveReasonId of [r.Funeral, randomUUID(), 'not-an-id']) await refused({ leaveReasonId }, LeaveReasonUnavailableError);
    await refused({ reason: 'Typed by hand' }, LeaveReasonNotListedError);
  });

  it('Required from before reasons could be ticked: any active reason, and one must be given', async () => {
    await requiredFromBefore();
    await setLeaveReasonActive(f.hr, { id: r.Funeral, active: false });
    expect(await recorded(await submit({ leaveReasonId: r['Moving house'] }))).toMatchObject({ reason: 'Moving house', leaveReasonId: r['Moving house'] });
    await refused({}, LeaveReasonRequiredError);
    await refused({ leaveReasonId: r.Funeral }, LeaveReasonUnavailableError);
  });

  it('an account with no reasons types them, as before: Required asks for one, Optional does not', async () => {
    await owner.db.delete(schema.leaveReason).where(eq(schema.leaveReason.tenantId, f.b.tenantId));
    await requiredFromBefore();
    expect(await recorded(await submit({ reason: 'Typed by hand' }))).toEqual({ reason: 'Typed by hand', leaveReasonId: null, remark: null });
    await refused({}, LeaveReasonRequiredError);
    await refused({ employeeRemark: 'A remark is not a reason' }, LeaveReasonRequiredError);
    await save({ setting: 'optional' });
    expect(await recorded(await submit({}))).toMatchObject({ reason: null });
    expect(await recorded(await submit({ reason: 'Typed by hand' }))).toMatchObject({ reason: 'Typed by hand' });
  });
});

describe('the leave type changed while the application is edited or sent again', () => {
  it('the earlier reason is not carried to a leave type that does not offer it, nor kept on one that asks again', async () => {
    await save(required('Wedding'));
    const day = nextDay();
    const { leaveRequestId } = await requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: earlier, ...day, leaveReasonId: r.Funeral, today: APPLY_ON, ...LISTED });
    const edit = (given: { keepReason?: boolean; leaveReasonId?: string }, leaveTypeId = type) => editLeaveRequest(f.nurul.ctx, { leaveRequestId, leaveTypeId, ...day, today: APPLY_ON, ...LISTED, ...given });
    expect(await refusal(edit({ keepReason: true }))).toBeInstanceOf(LeaveReasonUnavailableError);
    expect(await refusal(edit({ leaveReasonId: r.Funeral }))).toBeInstanceOf(LeaveReasonUnavailableError);
    expect(await recorded(leaveRequestId), 'nothing was saved').toMatchObject({ reason: 'Funeral', leaveReasonId: r.Funeral });
    await edit({ leaveReasonId: r.Wedding });
    expect(await recorded(leaveRequestId)).toMatchObject({ reason: 'Wedding', leaveReasonId: r.Wedding });
    // To an Optional leave type that does not offer it either: refused there too, and it may be left empty.
    await save(optional('Funeral'), earlier);
    expect(await refusal(edit({ leaveReasonId: r.Wedding }, earlier))).toBeInstanceOf(LeaveReasonUnavailableError);
    expect(await recorded(leaveRequestId), 'nothing was saved').toMatchObject({ reason: 'Wedding', leaveReasonId: r.Wedding });
    await edit({}, earlier);
    expect(await recorded(leaveRequestId)).toMatchObject({ reason: null, leaveReasonId: null });
  });
});

describe('an application already submitted is not judged again when the setting changes', () => {
  const submitted = async (given: Given = { leaveReasonId: r.Funeral }) => {
    const day = nextDay();
    const { leaveRequestId } = await requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: type, ...day, today: APPLY_ON, ...LISTED, ...given });
    return { leaveRequestId, edit: (over: { keepReason?: boolean; leaveReasonId?: string; reason?: string }) => editLeaveRequest(f.nurul.ctx, { leaveRequestId, leaveTypeId: type, ...day, today: APPLY_ON, ...LISTED, ...over }) };
  };

  it('it is approved as it stands, with the reason it recorded', async () => {
    const one = await submitted(), none = await submitted({});
    await save(required('Wedding'));
    for (const { leaveRequestId } of [one, none]) await decideLeave(f.manager.ctx, { leaveRequestId, decision: 'approved' });
    expect([await f.status(one.leaveRequestId), await f.status(none.leaveRequestId)]).toEqual(['approved', 'approved']);
    await save(optional('Wedding'));
    expect(await recorded(one.leaveRequestId)).toMatchObject({ reason: 'Funeral', leaveReasonId: r.Funeral });
    expect(await recorded(none.leaveRequestId)).toMatchObject({ reason: null, leaveReasonId: null });
  });

  it('its owner may edit it and keep a reason that is no longer ticked; one without a reason is asked for one', async () => {
    const one = await submitted(), none = await submitted({});
    await save(required('Wedding'));
    await one.edit({ keepReason: true });
    expect(await recorded(one.leaveRequestId)).toMatchObject({ reason: 'Funeral', leaveReasonId: r.Funeral });
    expect(await refusal(one.edit({ leaveReasonId: r.Funeral })), 'chosen anew it is a new choice').toBeInstanceOf(LeaveReasonUnavailableError);
    expect(await refusal(none.edit({ keepReason: true }))).toBeInstanceOf(LeaveReasonRequiredError);
    await none.edit({ leaveReasonId: r.Wedding });
    expect(await recorded(none.leaveRequestId)).toMatchObject({ reason: 'Wedding' });
  });

  it('the same on an Optional leave type: the recorded reason may be kept or taken away, and is not one to choose anew', async () => {
    const one = await submitted();
    await save(optional('Wedding'));
    await one.edit({ keepReason: true });
    expect(await recorded(one.leaveRequestId)).toMatchObject({ reason: 'Funeral', leaveReasonId: r.Funeral });
    expect(await refusal(one.edit({ leaveReasonId: r.Funeral }))).toBeInstanceOf(LeaveReasonUnavailableError);
    expect(await recorded(one.leaveRequestId), 'nothing was saved').toMatchObject({ reason: 'Funeral', leaveReasonId: r.Funeral });
    await one.edit({});
    expect(await recorded(one.leaveRequestId)).toMatchObject({ reason: null, leaveReasonId: null });
  });
});

describe('D6: a caller without the list (the mobile app, the assistant, the leave tools) is asked what it was asked before', () => {
  const submit = async (given: Given) => (await requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: type, ...nextDay(), today: APPLY_ON, ...given })).leaveRequestId;

  it('Required is met by a typed reason or by a remark, and by nothing less', async () => {
    await save(required('Wedding'));
    expect(await recorded(await submit({ reason: 'Typed on the phone' }))).toEqual({ reason: 'Typed on the phone', leaveReasonId: null, remark: null });
    expect(await recorded(await submit({ employeeRemark: 'Childcare' }))).toEqual({ reason: null, leaveReasonId: null, remark: 'Childcare' });
    const before = await applicationsFor();
    for (const given of [{}, { reason: '  ' }, { employeeRemark: '  ' }]) expect(await refusal(submit(given)), JSON.stringify(given)).toBeInstanceOf(LeaveRemarkRequiredError);
    // Should it name a reason after all, that is held to the list like anyone's.
    expect(await refusal(submit({ leaveReasonId: r.Funeral }))).toBeInstanceOf(LeaveReasonUnavailableError);
    expect(await applicationsFor()).toBe(before);
  });

  it('Optional records what was typed, ticked reasons or not; an edit follows the same rule', async () => {
    for (const choice of [optional(), optional('Wedding')]) {
      await save(choice);
      expect(await recorded(await submit({ reason: 'Typed on the phone' }))).toMatchObject({ reason: 'Typed on the phone', leaveReasonId: null });
      expect(await recorded(await submit({}))).toMatchObject({ reason: null });
    }
    const day = nextDay();
    const { leaveRequestId } = await requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: type, ...day, today: APPLY_ON });
    await save(required('Wedding'));
    const edit = (given: Given) => editLeaveRequest(f.nurul.ctx, { leaveRequestId, leaveTypeId: type, ...day, today: APPLY_ON, ...given });
    expect(await refusal(edit({}))).toBeInstanceOf(LeaveRemarkRequiredError);
    await edit({ employeeRemark: 'Childcare' });
    expect(await recorded(leaveRequestId)).toEqual({ reason: null, leaveReasonId: null, remark: 'Childcare' });
    await edit({ reason: 'Typed on the phone' });
    expect(await recorded(leaveRequestId)).toEqual({ reason: 'Typed on the phone', leaveReasonId: null, remark: null });
  });
});

describe('the reason belongs to the leave type the employee chose', () => {
  it('Emergency Leave records it on every part, whatever the parts\' own leave types ask', async () => {
    const emergency = await addType('EMERGENCY', 'Fictional Emergency Leave', { counting: 'calendar_days' });
    const unpaid = await addType('UNPAID', 'Fictional Unpaid Leave', { paid: false, counting: 'calendar_days' });
    await addType('SICK', 'Fictional Sick Leave', { counting: 'calendar_days' });
    await owner.db.update(schema.leaveType).set({ counting: 'working_days' }).where(eq(schema.leaveType.id, type));
    // One day of Annual Leave left, so the rest is unpaid.
    await owner.db.insert(schema.leaveLedger).values({ tenantId: f.b.tenantId, employmentId: f.nurul.employmentId, leaveTypeId: type, entryType: 'adjustment', days: '-19.00', effectiveOn: APPLY_ON });
    await save(required('Funeral'), emergency);
    await save(optional('Moving house'));
    await save(required('Wedding'), unpaid);
    const submit = (given: Given) => requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: emergency, startDate: MON, endDate: addDays(MON, 2),
      reasonCategory: 'personal', unpaidConsent: true, today: APPLY_ON, ...LISTED, ...given });
    const parts = async () => owner.db.select({ type: schema.leaveRequest.leaveTypeId, reason: schema.leaveRequest.reason, id: schema.leaveRequest.leaveReasonId }).from(schema.leaveRequest)
      .where(eq(schema.leaveRequest.employmentId, f.nurul.employmentId)).orderBy(asc(schema.leaveRequest.startDate));
    expect(await refusal(submit({}))).toBeInstanceOf(LeaveReasonRequiredError);
    expect(await refusal(submit({ leaveReasonId: r.Wedding })), 'ticked for a part\'s leave type only').toBeInstanceOf(LeaveReasonUnavailableError);
    expect(await parts(), 'a refused one leaves no part').toEqual([]);
    await submit({ leaveReasonId: r.Funeral });
    expect(await parts()).toEqual([{ type, reason: 'Funeral', id: r.Funeral }, { type: unpaid, reason: 'Funeral', id: r.Funeral }]);
  });

  it('559b2b0e: an application that a rule files as Emergency Leave answers to Emergency Leave\'s setting and its list', async () => {
    const emergency = await addType('EMERGENCY', 'Fictional Emergency Leave', { counting: 'calendar_days', balanceSourceTypeId: type });
    const notice = await addType('FICT_NOTICE', 'Fictional Notice Leave', { counting: 'calendar_days', minAdvanceDays: 60,
      overrideRules: [{ trigger: 'advance_notice_not_met', action: 'convert_to_emergency', enabled: true }] });
    await save(required('Wedding'), notice);
    await save(required('Funeral'), emergency);
    const submit = async (given: Given, form: { listedReasonOnly?: true } = LISTED) => (await requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: notice, ...nextDay(), today: APPLY_ON, ...form, ...given })).leaveRequestId;
    const id = await submit({ leaveReasonId: r.Funeral });
    expect((await owner.db.select({ type: schema.leaveRequest.leaveTypeId }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id)))[0]).toEqual({ type: emergency });
    expect(await recorded(id)).toMatchObject({ reason: 'Funeral', leaveReasonId: r.Funeral });
    // The reason of the leave type that was chosen is not one of Emergency Leave's, and a remark stands in for none.
    expect(await refusal(submit({ leaveReasonId: r.Wedding }))).toBeInstanceOf(LeaveReasonUnavailableError);
    for (const given of [{}, { employeeRemark: 'My words' }]) expect(await refusal(submit(given))).toBeInstanceOf(LeaveReasonRequiredError);
    // A caller without the list (the mobile app, the assistant) types one, as before.
    expect(await recorded(await submit({ reason: 'Typed on the phone' }, {}))).toMatchObject({ reason: 'Typed on the phone', leaveReasonId: null });
    // Optional for Emergency Leave: it may be left empty although the chosen leave type requires one, and only Emergency Leave's
    // own reasons can be chosen.
    await save(optional('Funeral'), emergency);
    expect(await recorded(await submit({}))).toMatchObject({ reason: null, leaveReasonId: null });
    expect(await refusal(submit({ leaveReasonId: r.Wedding }))).toBeInstanceOf(LeaveReasonUnavailableError);
    expect(await recorded(await submit({ leaveReasonId: r.Funeral }))).toMatchObject({ reason: 'Funeral', leaveReasonId: r.Funeral });
  });

  it('approval date by date records it once, on the application, as before', async () => {
    await f.dateByDate(true);
    await save(required('Wedding'));
    const { leaveRequestId } = await requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: type, startDate: MON, endDate: addDays(MON, 1), today: APPLY_ON, ...LISTED, leaveReasonId: r.Wedding });
    const dates = await owner.db.select({ date: schema.leaveRequestDate.leaveDate }).from(schema.leaveRequestDate).where(eq(schema.leaveRequestDate.leaveRequestId, leaveRequestId)).orderBy(asc(schema.leaveRequestDate.leaveDate));
    expect(dates).toHaveLength(2);
    await save(required('Funeral'));
    for (const { date } of dates) await decideLeaveDate(f.manager.ctx, { leaveRequestId, leaveDate: date, decision: 'approved' });
    expect(await f.status(leaveRequestId)).toBe('approved');
    expect(await recorded(leaveRequestId)).toMatchObject({ reason: 'Wedding', leaveReasonId: r.Wedding });
  });
});
