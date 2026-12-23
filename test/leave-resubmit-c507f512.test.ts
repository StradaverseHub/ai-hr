/**
 * c507f512 Stage 2 (migration 10580) — EDIT & RESUBMIT, against the database: a rejected or cancelled application sent
 * again as a new one.
 *
 *  1. the earlier application, its events and its file stay byte for byte what they were;
 *  2. the new one is what the same employee would have got from Apply for Leave with the same input: the same row, the
 *     same approval levels from the first, the same balance;
 *  3. every current rule refuses it as it refuses a new application, and a refusal leaves no row, no event and no file;
 *  4. one resubmission per application, two presses at the same moment included, by the database's own rule;
 *  5. only the signed-in person's own; anything else answers like an id that does not exist.
 * All names are invented.
 */
import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import { withTenant, type SessionContext } from '../db/client';
import {
  adminCancelLeave, cancelOwnLeave, decideLeave, decideLeaveCancellation, decideLeaveDates, DuplicateLeaveApplicationError, getLeaveAttachment,
  InsufficientLeaveBalanceOnSubmitError, LeaveAdvanceNoticeRequiredError, LeaveBackdatingNotAllowedError, LeaveDocumentRequiredError, LeaveDocumentSizeError,
  LeaveDocumentTypeError, LeaveDurationNotAllowedError, LeaveMinDaysPerApplicationError, LeaveOverrideConsentRequiredError, LeaveResubmissionRefusedError,
  LeaveTypeApplicationTooLongError, LeaveTypeNotOfferedError, requestLeave, type LeaveResubmissionRefusal,
} from '../core/leave';
import { leaveOverrideConsentToken } from '../core/leave-override';
import { leaveResubmissionFactsTx, leaveResubmissionForm, resubmitLeave, type ResubmitLeaveInput } from '../packs/leave/service';
import { closeAll, createAppUser, harnessSnapshot, latestEventPayload, ledgerBalance, migrateTestDb, owner, resetDb, seedBase } from './harness';
import { addDays, APPLY_ON, MON, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

const PDF = Buffer.from('%PDF-1.4 fictional clinic letter: tonsillitis');
const FILE = { fileName: 'clinic letter.pdf', mimeType: 'application/pdf', content: PDF };
const WEEK = (n: number) => ({ startDate: addDays(MON, 7 * n), endDate: addDays(MON, 7 * n + 2) });
let f: OutsideApproverFixture;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => { await resetDb(); f = await outsideApproverFixture(); await f.levels(['direct_manager', 'hr_admin']); });

const annual = () => f.b.annualLeaveTypeId;
const setType = (values: Partial<typeof schema.leaveType.$inferInsert>, id = annual()) => owner.db.update(schema.leaveType).set(values).where(eq(schema.leaveType.id, id));
const newType = async (values: Partial<typeof schema.leaveType.$inferInsert> = {}) => (await owner.db.insert(schema.leaveType).values({
  tenantId: f.b.tenantId, code: `FX${randomUUID().slice(0, 6).toUpperCase()}`, name: 'Fictional Study Leave', paid: true, allowNegativeBalance: true, ...values,
} as typeof schema.leaveType.$inferInsert).returning({ id: schema.leaveType.id }))[0]!.id;
/** An adjustment of Nurul's 20 days. */
const leaveDays = (days: string) => owner.db.insert(schema.leaveLedger).values({ tenantId: f.b.tenantId, employmentId: f.nurul.employmentId, leaveTypeId: annual(), entryType: 'adjustment', days, effectiveOn: APPLY_ON });
const reject = (id: string, rejectReason = 'Year-end stock count. Please choose other dates.') => decideLeave(f.manager.ctx, { leaveRequestId: id, decision: 'rejected', rejectReason });
const approveAll = async (id: string) => {
  await decideLeave(f.manager.ctx, { leaveRequestId: id, decision: 'approved' });
  await decideLeave(f.hr, { leaveRequestId: id, decision: 'approved' });
};
const applyWithFile = (who = f.nurul, week = 0) => f.apply(who, week, { document: FILE });
/** An application of Nurul's with a file on it, rejected by the manager. */
const rejected = async (week = 0) => { const id = await applyWithFile(f.nurul, week); await reject(id); return id; };
const input = (originalId: string, over: Partial<ResubmitLeaveInput> = {}): ResubmitLeaveInput =>
  ({ originalId, leaveTypeId: annual(), ...WEEK(1), reason: 'My cousin\'s wedding', attachment: 'keep', today: APPLY_ON, ...over });
const resubmit = (originalId: string, over: Partial<ResubmitLeaveInput> = {}, ctx: SessionContext = f.nurul.ctx) => resubmitLeave(ctx, input(originalId, over));

/** Every stored byte of one application: its row, levels, dates, events and files. */
const stored = async (id: string) => (await owner.db.execute<{ value: Record<string, unknown> }>(sql`select jsonb_build_object(
  'row',(select to_jsonb(r) from leave_request r where r.id=${id}::uuid),
  'steps',(select jsonb_agg(to_jsonb(s) order by s.step_index) from leave_approval_step s where s.leave_request_id=${id}::uuid),
  'dates',(select jsonb_agg(to_jsonb(d) order by d.leave_date) from leave_request_date d where d.leave_request_id=${id}::uuid),
  'events',(select jsonb_agg(to_jsonb(e) order by e.sequence) from domain_event e where e.aggregate_id=${id}::uuid),
  'files',(select jsonb_agg(to_jsonb(a) order by a.id) from leave_request_attachment a where a.leave_request_id=${id}::uuid)) as value`))[0]!.value as {
    row: Record<string, unknown>; steps: Record<string, unknown>[] | null; dates: unknown[] | null; events: { event_type: string; payload: Record<string, unknown> }[] | null; files: Record<string, unknown>[] | null };
const counted = async () => (await owner.db.execute<Record<string, number>>(sql`select (select count(*)::int from leave_request) as requests,
  (select count(*)::int from leave_request_attachment) as files,(select count(*)::int from leave_approval_step) as steps,
  (select count(*)::int from leave_ledger) as ledger,(select count(*)::int from domain_event) as events`))[0]!;
const facts = (id: string, who: Person = f.nurul) => withTenant(who.ctx, async (tx) => (await leaveResubmissionFactsTx(tx, [id], [who.employmentId])).get(id));
const refusal = async (attempt: Promise<unknown>) => {
  const error = await attempt.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(LeaveResubmissionRefusedError);
  return error as LeaveResubmissionRefusedError;
};
/** The attempt is refused for this reason, and nothing at all is left behind. */
const refused = async (attempt: () => Promise<unknown>, why: LeaveResubmissionRefusal) => {
  const before = await counted();
  const error = await refusal(attempt());
  expect(error.refusal).toBe(why);
  expect(await counted()).toEqual(before);
  return error;
};

describe('a new application, and the earlier one as it was', () => {
  it('a rejected one: linked, its file copied, waiting at the first level', async () => {
    const original = await rejected();
    const before = await stored(original);
    const { leaveRequestId: id } = await resubmit(original);
    expect(id).not.toBe(original);
    expect(await stored(original)).toEqual(before);

    const after = await stored(id);
    expect(after.row).toMatchObject({ status: 'pending', resubmitted_from_id: original, employment_id: f.nurul.employmentId, start_date: WEEK(1).startDate, decided_at: null, decided_by_employment_id: null });
    expect(after.steps!.map((s) => [s.approver_kind, s.status])).toEqual([['direct_manager', 'pending'], ['hr_admin', 'pending']]);
    expect(await latestEventPayload(f.b.tenantId, id, 'leave-request.submitted')).toMatchObject({ resubmittedFromRequestId: original });
    // The copy is the file, on the new application; its event names neither the file nor what is in it.
    const [file] = after.files!;
    expect(after.files).toHaveLength(1);
    expect(file).toMatchObject({ content: before.files![0]!.content, file_name: FILE.fileName, mime_type: FILE.mimeType, size_bytes: PDF.byteLength, employment_id: f.nurul.employmentId, uploaded_by_user_id: f.nurul.ctx.userId });
    expect(file!.id).not.toBe(before.files![0]!.id);
    expect(await latestEventPayload(f.b.tenantId, id, 'leave-request.document.attached')).toEqual({ copiedFromRequestId: original, sizeBytes: PDF.byteLength });
    expect(JSON.stringify(after.events)).not.toContain(FILE.fileName);
  });

  it('one withdrawn, one HR cancelled after full approval, and a day given back: each starts again from the first level', async () => {
    const withdrawn = await applyWithFile(f.nurul, 0);
    await cancelOwnLeave(f.nurul.ctx, { leaveRequestId: withdrawn });
    const byHr = await applyWithFile(f.nurul, 1);
    await approveAll(byHr);
    await adminCancelLeave(f.hr, { leaveRequestId: byHr, reason: 'internal note' });
    const kept = await applyWithFile(f.nurul, 2);
    await approveAll(kept);
    const given = await f.cancel(f.nurul, kept, [addDays(MON, 16)]);
    await decideLeaveCancellation(f.manager.ctx, { cancellationRequestId: given, decision: 'approved' });
    await decideLeaveCancellation(f.hr, { cancellationRequestId: given, decision: 'approved' });
    const [givenBack] = await owner.db.select({ id: schema.leaveRequest.id }).from(schema.leaveRequest)
      .where(sql`${schema.leaveRequest.employmentId}=${f.nurul.employmentId} and ${schema.leaveRequest.status}='cancelled' and ${schema.leaveRequest.startDate}=${addDays(MON, 16)}`);

    const before = await ledgerBalance(f.nurul.employmentId, annual());
    for (const original of [withdrawn, byHr, givenBack!.id]) {
      const [was, files] = [await stored(original), (await stored(original)).files];
      const { leaveRequestId: id } = await resubmit(original, { ...WEEK(0), attachment: files ? 'keep' : 'none' });
      expect(await stored(original), 'the earlier application is untouched').toEqual(was);
      const made = await stored(id);
      expect(made.steps!.map((s) => s.status), 'an earlier approval is worth nothing here').toEqual(['pending', 'pending']);
      expect(made.row.parent_group_id, 'the split group is not carried over').toBeNull();
      expect(await ledgerBalance(f.nurul.employmentId, annual()), 'no day is taken until it is approved').toBe(before);
    }
    // Decided like any other: the last level takes the days.
    const child = (await facts(byHr))!.resubmittedAs!.id;
    await decideLeave(f.manager.ctx, { leaveRequestId: child, decision: 'approved' });
    expect(await f.status(child)).toBe('pending');
    await decideLeave(f.hr, { leaveRequestId: child, decision: 'approved' });
    expect(await f.status(child)).toBe('approved');
    expect(before - await ledgerBalance(f.nurul.employmentId, annual())).toBe(3);
  });

  it('is the same application a colleague gets from Apply for Leave with the same input', async () => {
    const amir = await f.hire('Amir Colleague');
    await f.line(amir, f.manager);
    const original = await rejected();
    const same = { ...WEEK(1), leaveTypeId: annual(), reason: 'Moving house', employeeRemark: 'Two days are enough', today: APPLY_ON };
    const { leaveRequestId: resubmitted } = await resubmit(original, { ...same, attachment: FILE });
    const { leaveRequestId: fresh } = await requestLeave(amir.ctx, { ...same, employmentId: amir.employmentId, document: FILE });
    const comparable = async (id: string) => {
      const { row, steps, dates, events } = await stored(id);
      const drop = (o: Record<string, unknown>, keys: string[]) => Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
      const ids = ['id', 'employment_id', 'created_at', 'updated_at', 'resubmitted_from_id', 'subject_employment_id', 'leave_request_id'];
      return { row: drop(row, ids), steps: steps!.map((s) => drop(s, ids)), dates: (dates ?? []).map((d) => drop(d as Record<string, unknown>, ids)),
        events: events!.map((e) => ({ type: e.event_type, payload: drop(e.payload, ['resubmittedFromRequestId', 'employmentId', 'parentGroupId']) })) };
    };
    expect(await comparable(resubmitted)).toEqual(await comparable(fresh));
    expect((await stored(fresh)).row.resubmitted_from_id).toBeNull();
    expect((await stored(fresh)).events![0]!.payload).not.toHaveProperty('resubmittedFromRequestId');
    expect(await ledgerBalance(f.nurul.employmentId, annual())).toBe(await ledgerBalance(amir.employmentId, annual()));
  });

  it('uses today’s approval set-up, not the one the earlier application went through', async () => {
    const original = await rejected();
    await f.levels(['hr_admin', f.named(f.daniel)]);
    const { leaveRequestId: id } = await resubmit(original);
    expect((await stored(id)).steps!.map((s) => s.approver_kind)).toEqual(['hr_admin', 'specific_employee']);
  });

  it('the file: kept, replaced or left out, and never another application’s', async () => {
    const [a, c, d] = [await rejected(0), await rejected(0), await rejected(0)];
    expect((await getLeaveAttachment(f.nurul.ctx, (await resubmit(a)).leaveRequestId))!.content.equals(PDF)).toBe(true);
    const other = { fileName: 'booking.png', mimeType: 'image/png', content: Buffer.from('fictional booking') };
    const replaced = await getLeaveAttachment(f.nurul.ctx, (await resubmit(c, { attachment: other })).leaveRequestId);
    expect([replaced!.fileName, replaced!.content.toString()]).toEqual([other.fileName, 'fictional booking']);
    expect(await getLeaveAttachment(f.nurul.ctx, (await resubmit(d, { attachment: 'none' })).leaveRequestId)).toBeNull();
    // "Keep" on an application that has no file is a changed file, not an application without one.
    const bare = await f.apply(f.nurul, 2); await reject(bare);
    await refused(() => resubmit(bare), 'document_changed');
  });

  it('is opened by exactly the people who open the original: the employee, the manager and HR', async () => {
    const original = await rejected();
    const { leaveRequestId: id } = await resubmit(original);
    const colleague = await f.hire('Cody Colleague'), standIn = await f.hire('Sara Standin');
    await f.coverFor(f.manager, standIn);
    const opens = (who: SessionContext) => Promise.all([original, id].map(async (r) => (await getLeaveAttachment(who, r)) !== null));
    for (const who of [f.nurul.ctx, f.manager.ctx, f.hr]) expect(await opens(who)).toEqual([true, true]);
    for (const who of [colleague.ctx, standIn.ctx, f.daniel.ctx]) expect(await opens(who)).toEqual([false, false]);
  });
});

describe('every current rule is checked again, and a refusal leaves nothing', () => {
  type Case = [name: string, arrange: () => Promise<unknown>, over: () => Partial<ResubmitLeaveInput>, error: new (...args: never[]) => Error];
  const cases: Case[] = [
    ['not enough balance', async () => { await setType({ allowNegativeBalance: false }); await leaveDays('-18.00'); }, () => ({}), InsufficientLeaveBalanceOnSubmitError],
    ['another application on the same dates', async () => { await setType({ duplicateApplicationPolicy: 'restrict_any' }); await f.apply(f.nurul, 1); }, () => ({}), DuplicateLeaveApplicationError],
    ['too little notice', () => setType({ minAdvanceDays: 90 }), () => ({}), LeaveAdvanceNoticeRequiredError],
    ['too long ago', () => setType({ backdatingLimitDays: 3 }), () => ({ startDate: addDays(APPLY_ON, -10), endDate: addDays(APPLY_ON, -10) }), LeaveBackdatingNotAllowedError],
    ['a duration the type no longer allows', () => setType({ durations: ['full_day'] }), () => ({ durationType: 'half_day_am', endDate: WEEK(1).startDate }), LeaveDurationNotAllowedError],
    ['more days than one application may have', () => setType({ maxConsecutiveDays: '2', maxConsecutiveUnit: 'calendar_days' }), () => ({}), LeaveTypeApplicationTooLongError],
    ['fewer days than one application must have', () => setType({ minDaysPerApplication: '5' }), () => ({}), LeaveMinDaysPerApplicationError],
    ['a kept file larger than allowed today', () => setType({ maxDocBytes: 10 }), () => ({}), LeaveDocumentSizeError],
    ['a kept file of a kind no longer allowed', () => setType({ allowedMimeTypes: ['image/png'] }), () => ({}), LeaveDocumentTypeError],
    ['a required document removed', () => setType({ requiresDocument: true }), () => ({ attachment: 'none' }), LeaveDocumentRequiredError],
  ];
  it.each(cases)('%s', async (_name, arrange, over, error) => {
    const original = await rejected();
    await arrange();
    const [before, was] = [await counted(), await stored(original)];
    await expect(resubmit(original, over())).rejects.toBeInstanceOf(error);
    expect(await counted()).toEqual(before);
    expect(await stored(original)).toEqual(was);
    // The attempt did not use up the one resubmission.
    expect((await facts(original))!.resubmittedAs).toBeNull();
  });

  it('a type that is archived, or not offered to this person, or does not exist', async () => {
    const original = await rejected();
    const women = await newType({ eligibility: { gender: 'female' } }), archived = await newType({ archivedAt: new Date('2026-01-05T00:00:00Z') });
    for (const leaveTypeId of [women, '']) await refused(() => resubmit(original, { leaveTypeId }), 'type_unavailable');
    // An inactive type, and one that no longer exists, get the refusal every other application gets for them.
    await setType({ archivedAt: new Date('2026-01-05T00:00:00Z') });
    const before = await counted();
    for (const leaveTypeId of [archived, randomUUID(), undefined]) {
      await expect(resubmit(original, leaveTypeId ? { leaveTypeId } : {})).rejects.toBeInstanceOf(LeaveTypeNotOfferedError);
    }
    expect(await counted()).toEqual(before);
    expect((await resubmit(original, { leaveTypeId: await newType() })).leaveRequestId).toMatch(/-/);
  });

  it('a type that becomes several applications, chosen or by HR’s own rule', async () => {
    const emergency = await newType({ code: 'EMERGENCY', name: 'Emergency Leave', counting: 'calendar_days' });
    await newType({ code: 'UNPAID', name: 'Unpaid Leave', paid: false });
    const original = await rejected();
    await refused(() => resubmit(original, { leaveTypeId: emergency, unpaidConsent: true }), 'type_is_split');
    await setType({ minAdvanceDays: 90, overrideRules: [{ trigger: 'advance_notice_not_met', action: 'convert_to_emergency', enabled: true }] } as never);
    // The consent of the earlier application is never carried over: the employee is asked again.
    const before = await counted();
    await expect(resubmit(original)).rejects.toBeInstanceOf(LeaveOverrideConsentRequiredError);
    expect(await counted()).toEqual(before);
    await refused(() => resubmit(original, { overrideConsent: [leaveOverrideConsentToken('advance_notice_not_met', 'convert_to_emergency')] }), 'type_is_split');
  });
});

describe('one resubmission per application', () => {
  it('two presses at the same moment create one application, on a type that allows overlapping leave', async () => {
    await setType({ duplicateApplicationPolicy: 'allow' });
    const original = await rejected();
    const results = await Promise.allSettled([resubmit(original), resubmit(original)]);
    const made = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value.leaveRequestId] : []));
    const errors = results.flatMap((r) => (r.status === 'rejected' ? [r.reason as LeaveResubmissionRefusedError] : []));
    expect(made).toHaveLength(1);
    expect(errors.map((e) => [e.name, e.refusal, e.resubmittedAs])).toEqual([['LeaveResubmissionRefusedError', 'already_resubmitted', made[0]]]);
    expect((await owner.db.select({ id: schema.leaveRequest.id }).from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, f.nurul.employmentId))).map((r) => r.id).sort()).toEqual([original, made[0]!].sort());
    expect((await counted()).files, 'the file was copied once').toBe(2);
  });

  it('a writer that takes no lock meets the database’s rule, and the person reads the same message', async () => {
    const original = await rejected();
    let release!: () => void;
    const held = new Promise<void>((yes) => { release = yes; });
    let child = '';
    let inserted!: () => void;
    const ready = new Promise<void>((yes) => { inserted = yes; });
    const other = owner.db.transaction(async (tx) => {
      const [row] = await tx.insert(schema.leaveRequest).values({ tenantId: f.b.tenantId, employmentId: f.nurul.employmentId, leaveTypeId: annual(), ...WEEK(2), days: '3.00', resubmittedFromId: original }).returning({ id: schema.leaveRequest.id });
      child = row!.id;
      inserted();
      await held;
    });
    await ready;
    const attempt = refusal(resubmit(original));
    let waiting = false;
    for (let n = 0; n < 500 && !waiting; n++) {
      const [row] = await owner.db.execute<{ waiting: boolean }>(sql`select exists(select 1 from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query ilike '%insert into "leave_request"%') as waiting`);
      waiting = row!.waiting;
      if (!waiting) await new Promise((yes) => setTimeout(yes, 10));
    }
    release();
    await other;
    const error = await attempt;
    expect(waiting, 'the second writer reached the index before the first had finished').toBe(true);
    expect([error.refusal, error.resubmittedAs]).toEqual(['already_resubmitted', child]);
    expect((await counted()).files, 'no copy of the file stayed behind').toBe(1);
  });

  it('a second attempt is refused with where to continue; the new one, once rejected, may be resubmitted itself', async () => {
    const first = await rejected();
    const { leaveRequestId: second } = await resubmit(first);
    expect((await refused(() => resubmit(first), 'already_resubmitted')).resubmittedAs).toBe(second);
    await refused(() => resubmit(second), 'not_finished');
    await reject(second, 'Audit week');
    const { leaveRequestId: third } = await resubmit(second, WEEK(2));
    expect([(await facts(first))!.resubmittedAs, (await facts(second))!.resubmittedAs, (await facts(third))!.resubmittedFromId])
      .toEqual([{ id: second, status: 'rejected' }, { id: third, status: 'pending' }, second]);
    // A withdrawn resubmission still counts: the employee continues from it, not from the first.
    await cancelOwnLeave(f.nurul.ctx, { leaveRequestId: third });
    expect((await refused(() => resubmit(second), 'already_resubmitted')).resubmittedAs).toBe(third);
  });

  it('the database itself refuses a second link, a link to somebody else’s application, and a changed link', async () => {
    const original = await rejected();
    const { leaveRequestId: id } = await resubmit(original);
    const amir = await f.hire('Amir Colleague');
    const row = (employmentId: string, resubmittedFromId: string) => owner.db.insert(schema.leaveRequest).values({ tenantId: f.b.tenantId, employmentId, leaveTypeId: annual(), ...WEEK(3), days: '3.00', resubmittedFromId });
    const cause = async (p: Promise<unknown>) => { const e = await p.then(() => null, (x: unknown) => x) as { cause?: { code?: string; constraint_name?: string } } | null; return [e?.cause?.code, e?.cause?.constraint_name]; };
    expect(await cause(row(f.nurul.employmentId, original))).toEqual(['23505', 'leave_request_resubmitted_from_uq']);
    expect(await cause(row(amir.employmentId, id))).toEqual(['23503', 'leave_request_resubmitted_from_fk']);
    const app = (query: ReturnType<typeof sql>) => cause(withTenant(f.hr, (tx) => tx.execute(query)));
    expect((await app(sql`update leave_request set resubmitted_from_id=null where id=${id}::uuid`))[0]).toBe('42501');
    expect((await app(sql`update leave_request set resubmitted_from_id=${id}::uuid where id=${original}::uuid`))[0]).toBe('42501');
    expect((await facts(id))!.resubmittedFromId).toBe(original);
  });
});

describe('what is not resubmitted', () => {
  it('a pending and an approved one', async () => {
    const pending = await f.apply(f.nurul, 0), approved = await f.apply(f.nurul, 1);
    await approveAll(approved);
    for (const id of [pending, approved]) await refused(() => resubmit(id, { attachment: 'none' }), 'not_finished');
  });

  it('imported history, and an application of a previous employment', async () => {
    const [imported] = await owner.db.insert(schema.leaveRequest).values({ tenantId: f.b.tenantId, employmentId: f.nurul.employmentId, leaveTypeId: annual(), ...WEEK(0), days: '3.00', status: 'cancelled', importedHistory: true, externalReference: 'LV/2023/00418' }).returning({ id: schema.leaveRequest.id });
    await refused(() => resubmit(imported!.id, { attachment: 'none' }), 'apply_for_leave');
    const [earlier] = await owner.db.insert(schema.employment).values({ tenantId: f.b.tenantId, personId: f.nurul.personId, companyId: f.b.companyId, hiredOn: '2015-01-01', terminatedOn: '2017-12-31' }).returning({ id: schema.employment.id });
    const [old] = await owner.db.insert(schema.leaveRequest).values({ tenantId: f.b.tenantId, employmentId: earlier!.id, leaveTypeId: annual(), startDate: '2016-05-03', endDate: '2016-05-04', days: '2.00', status: 'rejected' }).returning({ id: schema.leaveRequest.id });
    await refused(() => resubmit(old!.id, { attachment: 'none' }), 'apply_for_leave');
  });

  it('a part of split Emergency Leave, although another cancelled part shares its group; an ordinary split is not one', async () => {
    await f.levels(['direct_manager']);
    const emergency = await newType({ code: 'EMERGENCY', name: 'Emergency Leave', counting: 'calendar_days' });
    await newType({ code: 'UNPAID', name: 'Unpaid Leave', paid: false, counting: 'calendar_days' });
    await leaveDays('-19.00');
    const made = await requestLeave(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: emergency, ...WEEK(0), today: APPLY_ON, unpaidConsent: true });
    expect(made.children.length, 'the days were split').toBeGreaterThan(1);
    // Only HR takes such a part back; the employee cannot withdraw one.
    for (const child of made.children) await adminCancelLeave(f.hr, { leaveRequestId: child.id });
    expect(await facts(made.children[0]!.id)).toMatchObject({ status: 'cancelled', emergencyPart: true });
    for (const child of made.children) await refused(() => resubmit(child.id, { attachment: 'none' }), 'apply_for_leave');
  });

  it('a partly approved one, and a day of it given back later', async () => {
    await f.levels(['direct_manager']);
    await f.dateByDate(true);
    const id = await f.apply(f.nurul);
    await decideLeaveDates(f.manager.ctx, { leaveRequestId: id, decisions: [{ leaveDate: MON, decision: 'approved' }, { leaveDate: addDays(MON, 1), decision: 'approved' }, { leaveDate: addDays(MON, 2), decision: 'rejected', rejectReason: 'Audit' }] });
    await refused(() => resubmit(id, { attachment: 'none' }), 'not_finished');
    await adminCancelLeave(f.hr, { leaveRequestId: id });
    expect((await facts(id))!).toMatchObject({ status: 'cancelled', partlyApproved: true });
    await refused(() => resubmit(id, { attachment: 'none' }), 'partly_approved');
    // Every date rejected is a rejected application like any other.
    const none = await f.apply(f.nurul, 1);
    await decideLeaveDates(f.manager.ctx, { leaveRequestId: none, decisions: [0, 1, 2].map((n) => ({ leaveDate: addDays(MON, 7 + n), decision: 'rejected' as const, rejectReason: 'Audit' })) });
    expect(await facts(none)).toMatchObject({ status: 'rejected', partlyApproved: false });
    expect((await resubmit(none, { attachment: 'none', ...WEEK(2) })).leaveRequestId).toMatch(/-/);
  });
});

describe('only the signed-in person’s own', () => {
  it('a report’s, a colleague’s, another tenant’s, a made-up and a malformed id answer alike, for the form and the submission', async () => {
    const original = await rejected();
    const elsewhere = await seedBase();
    const tara = await f.hire('Tara Tenant', 'employee', 'first', elsewhere);
    const theirs = (await requestLeave(tara.ctx, { employmentId: tara.employmentId, leaveTypeId: elsewhere.annualLeaveTypeId, ...WEEK(0), today: APPLY_ON })).leaveRequestId;
    await cancelOwnLeave(tara.ctx, { leaveRequestId: theirs });
    const colleague = await f.hire('Cody Colleague');
    const attempts: [SessionContext, string][] = [[f.manager.ctx, original], [f.hr, original], [colleague.ctx, original], [f.nurul.ctx, theirs], [f.nurul.ctx, randomUUID()], [f.nurul.ctx, 'not-an-id'], [f.nurul.ctx, '']];
    const said = new Set<string>();
    for (const [ctx, id] of attempts) {
      said.add((await refused(() => resubmit(id, {}, ctx), 'not_available')).message);
      said.add((await refused(() => leaveResubmissionForm(ctx, id, { today: APPLY_ON }), 'not_available')).message);
    }
    expect(said.size, 'one answer for all of them').toBe(1);
    // An account without an employment owns nothing.
    const [lone] = await owner.db.insert(schema.person).values({ tenantId: f.b.tenantId, fullName: 'Nora Nobody', primaryEmail: `${randomUUID()}@outside.test` }).returning({ id: schema.person.id });
    const nobody: SessionContext = { tenantId: f.b.tenantId, userId: await createAppUser(f.b.tenantId, lone!.id, 'hr_admin'), personId: lone!.id, roles: ['hr_admin'], entitlements: harnessSnapshot(f.b.tenantId) };
    await refused(() => resubmit(original, {}, nobody), 'not_available');
  });
});

describe('what the form opens with', () => {
  it('the earlier application as it was sent, its file by name, and what Apply for Leave offers today', async () => {
    await setType({ durations: ['full_day', 'half_day_am', 'half_day_pm'] });
    const id = await f.apply(f.nurul, 0, { durationType: 'half_day_am', endDate: MON, employeeRemark: 'Back by noon', document: FILE });
    await reject(id);
    const form = await leaveResubmissionForm(f.nurul.ctx, id, { today: APPLY_ON });
    expect(form).toMatchObject({
      originalId: id, employmentId: f.nurul.employmentId, typeState: 'offered', dateRefusal: null, attachment: { fileName: FILE.fileName, refused: null },
      original: { leaveTypeId: annual(), leaveTypeName: 'Annual Leave', durationType: 'half_day_am', startDate: MON, endDate: MON, reason: 'My cousin\'s wedding', employeeRemark: 'Back by noon' },
    });
    expect(form.types.find((t) => t.id === annual())).toMatchObject({ splits: false, eventQuota: null });
    // Nothing of the decision and no consent travels with it.
    expect(Object.keys(form.original).filter((k) => /consent|unpaid|decid|approv|status/i.test(k))).toEqual([]);
  });

  it('says why the type, the dates or the file can no longer be used', async () => {
    const id = await rejected();
    const read = () => leaveResubmissionForm(f.nurul.ctx, id, { today: APPLY_ON });
    await setType({ minAdvanceDays: 90 });
    expect((await read()).dateRefusal).toBeInstanceOf(LeaveAdvanceNoticeRequiredError);
    await setType({ minAdvanceDays: null, backdatingLimitDays: 0 });
    expect((await leaveResubmissionForm(f.nurul.ctx, id, { today: addDays(MON, 5) })).dateRefusal).toBeInstanceOf(LeaveBackdatingNotAllowedError);
    await setType({ backdatingLimitDays: null, maxDocBytes: 10 });
    expect((await read()).attachment).toMatchObject({ refused: expect.any(LeaveDocumentSizeError) });
    await setType({ eligibility: { gender: 'female' } });
    expect(await read()).toMatchObject({ typeState: 'not_offered', dateRefusal: null, original: { leaveTypeName: 'Annual Leave' } });
    await setType({ archivedAt: new Date('2026-01-05T00:00:00Z') });
    const archived = await read();
    expect(archived).toMatchObject({ typeState: 'archived', original: { leaveTypeName: 'Annual Leave' } });
    expect(archived.types.some((t) => t.id === annual())).toBe(false);
  });

  it('is refused for exactly what the submission refuses', async () => {
    const pending = await f.apply(f.nurul);
    await refused(() => leaveResubmissionForm(f.nurul.ctx, pending, { today: APPLY_ON }), 'not_finished');
    await reject(pending);
    const { leaveRequestId } = await resubmit(pending, { attachment: 'none' });
    expect((await refused(() => leaveResubmissionForm(f.nurul.ctx, pending, { today: APPLY_ON }), 'already_resubmitted')).resubmittedAs).toBe(leaveRequestId);
  });
});
