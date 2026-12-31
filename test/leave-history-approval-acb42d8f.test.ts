/** Board acb42d8f — Leave Management › Leave History, the approval history of one application against the database.
 *
 * One fictional tenant with two companies (test/helpers/outside-approver-fixture.ts). Every application is made, decided,
 * changed and cancelled through the real leave services, so what is read here is what they record. The reader is an HR
 * administrator of the first company alone; one of the approvers works in the second.
 *
 *  - each level with who decided it and their own remark, also when the approver works in another company, when somebody
 *    decided for the approver, and when only the event knows who it was; a name nobody recorded is not made up. An application
 *    whose one level is the Direct Superior has no recorded levels (requiresApprovalSteps): it has one decision;
 *  - the note of whoever decided on behalf of the approver, which Approve on Behalf asked for before revision 2 of 8c6b510b: as
 *    the remark of an approval, at the last level too, and next to the reason of a rejection; a decision without one, and an
 *    approver's own approval, have no remark;
 *  - dates decided one by one, with the reason of each;
 *  - an application that was changed, withdrawn, cancelled in part, cancelled by HR, and a refused or closed cancellation.
 * The rules alone: test/leave-history-view-acb42d8f.test.ts. Expected values are written here, not read back. */
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import type { HistoryTabData } from '../app/admin/leave-config/leave-management/history-data';
import { readReportTabTx } from '../app/admin/leave-config/leave-management/tab-data';
import { addLeaveAttachment, adminCancelLeave, cancelOwnLeave, decideLeave, decideLeaveCancellation, decideLeaveDates, decideLeaveOnBehalf, editLeaveRequest, getLeaveAttachment } from '../core/leave';
import { leaveInquirySnapshot } from '../core/leave-inquiry';
import { InquiryQueryError, parseInquiryQuery } from '../lib/leave-inquiry-query';
import type { HistoryEntry } from '../lib/leave-history-view';
import { closeAll, migrateTestDb, resetDb, owner } from './harness';
import { APPLY_ON, MON, TODAY, addDays, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

let f: OutsideApproverFixture;
/** HR administrators, each of one company. */
let firstHr: SessionContext, secondHr: SessionContext;
const id: Record<string, string> = {};
/** Whose application each one is. */
const owners: Record<string, Person> = {};
const day = (week: number, n = 0) => addDays(MON, 7 * week + n);
const PDF = Buffer.from('%PDF-1.4 fictional');

async function hr(name: string, companyId: string, at: 'first' | 'second'): Promise<SessionContext> {
  const who = await f.hire(name, 'hr_admin', at);
  await owner.db.execute(sql`update public.role_assignment set company_id=${companyId}::uuid where app_user_id=${who.ctx.userId}::uuid`);
  return { ...who.ctx, grants: [{ role: 'hr_admin', companyId }] };
}

beforeAll(async () => {
  await migrateTestDb();
  await resetDb();
  f = await outsideApproverFixture();
  firstHr = await hr('Hana First HR', f.b.companyId, 'first');
  secondHr = await hr('Sulaiman Second HR', f.secondCompanyId, 'second');
  const [aina, ben, chen, dina] = [await f.hire('Aina Contoh'), await f.hire('Ben Contoh'), await f.hire('Chen Contoh'), await f.hire('Dina Contoh')], siva = await f.hire('Siva Standin'), priya = await f.hire('Priya Contoh', 'manager');
  for (const who of [aina, ben, chen, dina]) await f.line(who, f.manager);
  const apply = async (key: string, who: Person, week: number) => { owners[key] = who; return (id[key] = await f.apply(who, week)); };
  const yes = (who: SessionContext, leaveRequestId: string) => decideLeave(who, { leaveRequestId, decision: 'approved' });
  /** A decision on behalf as it was recorded before revision 2 of 8c6b510b: with the note, on every event that says how it was taken. */
  const withNote = async (leaveRequestId: string, note: string) => {
    const changed = await owner.db.execute(sql`update domain_event set payload = payload || jsonb_build_object('actingNote', ${note}::text)
      where aggregate_id = ${leaveRequestId}::uuid and payload ->> 'actingMode' = 'on_behalf' returning id`);
    expect([...changed], 'the decision and the notice').toHaveLength(2);
  };

  await f.levels(['direct_manager', f.named(f.daniel)]);
  await addLeaveAttachment(f.nurul.ctx, { leaveRequestId: await apply('rejectedAtTwo', f.nurul, 0), fileName: 'fictional invitation.pdf', mimeType: 'application/pdf', content: PDF });
  await yes(f.manager.ctx, id.rejectedAtTwo!);
  await decideLeave(f.daniel.ctx, { leaveRequestId: id.rejectedAtTwo!, decision: 'rejected', rejectReason: 'Year-end closing' });
  await yes(f.manager.ctx, await apply('approvedByBoth', f.nurul, 1));
  await yes(f.daniel.ctx, id.approvedByBoth!);
  await f.levels(['direct_manager', f.named(priya)]);
  await yes(f.manager.ctx, await apply('onBehalfAtLast', f.nurul, 2));
  await decideLeaveOnBehalf(firstHr, { leaveRequestId: id.onBehalfAtLast!, onBehalfOfEmploymentId: priya.employmentId, decision: 'approved', expectedStepIndex: 1 });
  await withNote(id.onBehalfAtLast!, 'Priya is on a flight');
  await decideLeaveOnBehalf(firstHr, { leaveRequestId: await apply('rejectedOnBehalf', f.nurul, 3), onBehalfOfEmploymentId: f.manager.employmentId, decision: 'rejected', rejectReason: 'Stock count that week', expectedStepIndex: 0 });
  await withNote(id.rejectedOnBehalf!, 'Marcus asked me by telephone');

  await f.levels(['direct_manager', 'hr_admin']);
  await decideLeaveOnBehalf(firstHr, { leaveRequestId: await apply('onBehalf', aina, 1), onBehalfOfEmploymentId: f.manager.employmentId, decision: 'approved', expectedStepIndex: 0 });
  await withNote(id.onBehalf!, 'Marcus is travelling');
  await decideLeaveOnBehalf(firstHr, { leaveRequestId: await apply('onBehalfNoNote', dina, 1), onBehalfOfEmploymentId: f.manager.employmentId, decision: 'approved', expectedStepIndex: 0 });
  await decideLeaveOnBehalf(firstHr, { leaveRequestId: await apply('rejectedOnBehalfNoNote', dina, 2), onBehalfOfEmploymentId: f.manager.employmentId, decision: 'rejected', rejectReason: 'Stock count that week', expectedStepIndex: 0 });
  await cancelOwnLeave(aina.ctx, { leaveRequestId: await apply('withdrawn', aina, 2) });
  await yes(f.manager.ctx, await apply('changed', aina, 3));
  await editLeaveRequest(aina.ctx, { leaveRequestId: id.changed!, leaveTypeId: f.b.annualLeaveTypeId, startDate: day(3), endDate: day(3, 1), reason: 'Two days are enough', today: APPLY_ON });
  await f.coverFor(f.manager, siva);
  await yes(siva.ctx, await apply('standIn', aina, 0));
  // Marcus's own superior stands in too, and unlike Siva sees Marcus.
  await f.line(f.manager, priya);
  await f.coverFor(f.manager, priya);
  await yes(priya.ctx, await apply('superiorStandIn', dina, 0));

  await f.levels(['direct_manager']);
  const decideCancellation = (cancellationRequestId: string, decision: 'approved' | 'rejected') => decideLeaveCancellation(f.manager.ctx, { cancellationRequestId, decision });
  for (const [week, key] of ['partlyCancelled', 'cancelledByHr', 'cancellationRefused', 'cancellationClosed'].entries()) await yes(f.manager.ctx, await apply(key, ben, week));
  await decideCancellation(await f.cancel(ben, id.partlyCancelled!, [day(0, 2)]), 'approved');
  await adminCancelLeave(firstHr, { leaveRequestId: id.cancelledByHr!, reason: 'Entered twice' });
  await decideCancellation(await f.cancel(ben, id.cancellationRefused!, [day(2)]), 'rejected');
  await f.cancel(ben, id.cancellationClosed!, [day(3), day(3, 1), day(3, 2)]);
  await adminCancelLeave(firstHr, { leaveRequestId: id.cancellationClosed!, reason: 'Office move' });

  // Decided before the level kept who it was: the event still knows, or nothing does.
  await f.levels(['direct_manager', f.named(f.daniel)]);
  await yes(f.manager.ctx, await apply('nameOnTheEvent', chen, 0));
  await yes(f.daniel.ctx, id.nameOnTheEvent!);
  await owner.db.update(schema.leaveApprovalStep).set({ decidedByEmploymentId: null, decidedByUserId: null }).where(eq(schema.leaveApprovalStep.leaveRequestId, id.nameOnTheEvent!));
  const [old] = await owner.db.insert(schema.leaveRequest).values({ tenantId: f.b.tenantId, employmentId: chen.employmentId, leaveTypeId: f.b.annualLeaveTypeId, startDate: day(1), endDate: day(1, 2), days: '3', status: 'approved', decidedAt: new Date() }).returning({ id: schema.leaveRequest.id });
  id.nameNowhere = old!.id;
  owners.nameNowhere = chen;
  await owner.db.insert(schema.leaveApprovalStep).values({ tenantId: f.b.tenantId, leaveRequestId: old!.id, subjectEmploymentId: chen.employmentId, stepIndex: 0, approverKind: 'direct_manager', status: 'approved', decidedAt: new Date() });

  await f.levels(['direct_manager']);
  await f.dateByDate(true);
  const byDate = async (key: string, week: number, reasons: (string | null)[]) => decideLeaveDates(f.manager.ctx, { leaveRequestId: await apply(key, chen, week), deciderEmploymentId: f.manager.employmentId,
    decisions: reasons.map((reason, n) => ({ leaveDate: day(week, n), decision: reason ? 'rejected' as const : 'approved' as const, rejectReason: reason ?? undefined })) });
  await byDate('someDates', 2, [null, 'Audit day', null]);
  await f.levels([f.named(f.manager)]);
  await byDate('noDates', 3, ['Stock count', 'Audit day', 'Stock count']);
  await f.dateByDate(false);
}, 600_000);
afterAll(closeAll);

const YEAR = MON.slice(0, 4);
async function tab(key: string, open = true, as = firstHr, companyIds = [f.b.companyId]): Promise<HistoryTabData> {
  const query = parseInquiryQuery({ emp: owners[key]!.employmentId }, 'balances');
  const data = await leaveInquirySnapshot(as, companyIds, query, (tx, scope) => readReportTabTx(tx, as, scope, query, { tab: 'history', sp: { year: YEAR, ...(open ? { open: id[key] } : {}) }, today: TODAY, locale: 'en' }));
  if (data.kind !== 'history') throw new Error(data.kind);
  return data;
}
const details = async (key: string, as = firstHr) => { const found = (await tab(key, true, as)).open?.details; if (!found) throw new Error(`${key} is not open`); return found; };
/** One entry as a line of words: what, level, outcome, who, for whom, remark. */
const say = (e: HistoryEntry) => [e.kind, e.level, e.outcome, e.who, e.onBehalfOf, e.remark].map((v) => v ?? '-').join(' | ');
const history = async (key: string) => (await details(key)).history.entries;
const told = async (key: string) => (await history(key)).map(say);

describe('the levels', () => {
  it('each have their own approver, time and remark, also an approver of the other company', async () => {
    expect(await told('rejectedAtTwo')).toEqual(['submitted | - | - | Nurul Aina | - | -', 'level | 1 | approved | Marcus Manager | - | -', 'level | 2 | rejected | Daniel Lim | - | Year-end closing']);
    expect(await told('approvedByBoth')).toEqual(['submitted | - | - | Nurul Aina | - | -', 'level | 1 | approved | Marcus Manager | - | -', 'level | 2 | approved | Daniel Lim | - | -']);
    const times = (await history('rejectedAtTwo')).map((e) => e.at);
    expect(times.every((at) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(at!)), String(times)).toBe(true);
    expect([...times].sort()).toEqual(times);
    // An administrator of the whole group reads the same.
    expect((await details('rejectedAtTwo', f.hr)).history).toEqual((await details('rejectedAtTwo')).history);
  });

  it('say for whom somebody else decided', async () => {
    expect(await told('superiorStandIn')).toEqual(['submitted | - | - | Dina Contoh | - | -', 'level | 1 | approved | Priya Contoh | Marcus Manager | -', 'level | 2 | pending | - | - | -']);
    expect(await told('onBehalf')).toEqual(['submitted | - | - | Aina Contoh | - | -', 'level | 1 | approved | Hana First HR | Marcus Manager | Marcus is travelling', 'level | 2 | pending | - | - | -']);
    expect([(await history('superiorStandIn'))[1]!.actingMode, (await history('onBehalf'))[1]!.actingMode]).toEqual(['delegate', 'on_behalf']);
  });

  it('say that a stand-in decided, and not for whom when that was not recorded', async () => {
    // Siva may not see Marcus, so the decision was recorded as a stand-in's without the approver (ordinaryLeaveActingTx).
    const [level] = await owner.db.select({ mode: schema.leaveApprovalStep.actingMode, approver: schema.leaveApprovalStep.onBehalfOfEmploymentId }).from(schema.leaveApprovalStep)
      .where(and(eq(schema.leaveApprovalStep.leaveRequestId, id.standIn!), eq(schema.leaveApprovalStep.stepIndex, 0)));
    expect(level).toEqual({ mode: 'delegate', approver: null });
    expect(await told('standIn')).toEqual(['submitted | - | - | Aina Contoh | - | -', 'level | 1 | approved | Siva Standin | - | -', 'level | 2 | pending | - | - | -']);
    expect((await history('standIn'))[1]!.actingMode).toBe('delegate');
  });

  it('have the note of whoever decided on behalf of the approver, also at the last level, and next to the reason of a rejection', async () => {
    // The last level has no approval event of its own: its note is on the approval of the whole application.
    const approvals = await owner.db.execute<{ type: string; note: string | null }>(sql`select event_type as type, payload ->> 'actingNote' as note from domain_event
      where aggregate_id = ${id.onBehalfAtLast!}::uuid and event_type in ('leave-request.step.approved', 'leave-request.approved') order by sequence`);
    expect([...approvals]).toEqual([{ type: 'leave-request.step.approved', note: null }, { type: 'leave-request.approved', note: 'Priya is on a flight' }]);
    expect(await told('onBehalfAtLast')).toEqual(['submitted | - | - | Nurul Aina | - | -', 'level | 1 | approved | Marcus Manager | - | -', 'level | 2 | approved | Hana First HR | Priya Contoh | Priya is on a flight']);
    expect(await told('rejectedOnBehalf')).toEqual(['submitted | - | - | Nurul Aina | - | -', 'level | 1 | rejected | Hana First HR | Marcus Manager | Stock count that week', 'level | 2 | notReached | - | - | -']);
    // Two texts, never joined. On an approval the note is the remark itself, so it is not said twice.
    const second = async (key: string) => (await history(key)).map((e) => e.actingNote);
    expect([await second('rejectedOnBehalf'), await second('onBehalfAtLast'), await second('onBehalf'), await second('rejectedAtTwo')])
      .toEqual([[null, 'Marcus asked me by telephone', null], [null, null, null], [null, null, null], [null, null, null]]);
  });

  it('say who decided on behalf of the approver without a note, as every decision since then: both names, and no second text', async () => {
    expect(await told('onBehalfNoNote')).toEqual(['submitted | - | - | Dina Contoh | - | -', 'level | 1 | approved | Hana First HR | Marcus Manager | -', 'level | 2 | pending | - | - | -']);
    expect(await told('rejectedOnBehalfNoNote')).toEqual(['submitted | - | - | Dina Contoh | - | -', 'level | 1 | rejected | Hana First HR | Marcus Manager | Stock count that week', 'level | 2 | notReached | - | - | -']);
    for (const key of ['onBehalfNoNote', 'rejectedOnBehalfNoNote']) {
      const entries = await history(key);
      expect(entries.map((e) => e.actingNote)).toEqual([null, null, null]);
      expect([entries[1]!.actingMode, entries[1]!.at]).toEqual(['on_behalf', expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/)]);
    }
  });

  it('take the name from their own event when they do not have it, and none when nobody recorded it', async () => {
    // The last level's name is on the approval of the whole application; its approver works in the other company.
    expect(await told('nameOnTheEvent')).toEqual(['submitted | - | - | Chen Contoh | - | -', 'level | 1 | approved | Marcus Manager | - | -', 'level | 2 | approved | Daniel Lim | - | -']);
    // Its approver decided other applications at about the same time: that is no reason to name them here.
    expect(await told('nameNowhere')).toEqual(['submitted | - | - | - | - | -', 'level | 1 | approved | - | - | -']);
    expect((await history('nameNowhere')).some((e) => e.automatic)).toBe(false);
  });

  it('list the dates they rejected one by one with their reasons', async () => {
    const some = await history('someDates'), none = await history('noDates');
    // Working days are counted against a holiday calendar that is not complete here. That warning is recorded on the
    // application for HR, and is not a part of its history.
    const warned = await owner.db.execute<{ id: string }>(sql`select aggregate_id as id from domain_event where event_type = 'holiday.completeness.warned' and aggregate_id in (${id.someDates!}::uuid, ${id.noDates!}::uuid)`);
    expect(new Set([...warned].map((e) => e.id))).toEqual(new Set([id.someDates, id.noDates]));
    // The first had the Direct Superior alone, so no recorded level; the second a named approver, so one.
    expect(some.map(say)).toEqual(['submitted | - | - | Chen Contoh | - | -', 'decision | - | approved | Marcus Manager | - | -']);
    expect(some[1]!.rejectedDates).toEqual([{ date: day(2, 1), reason: 'Audit day' }]);
    expect(none.map(say)).toEqual(['submitted | - | - | Chen Contoh | - | -', 'level | 1 | rejected | Marcus Manager | - | -']);
    expect(none[1]!.rejectedDates).toEqual([{ date: day(3), reason: 'Stock count' }, { date: day(3, 1), reason: 'Audit day' }, { date: day(3, 2), reason: 'Stock count' }]);
  });
});

describe('what happened after', () => {
  it('a change starts the levels again and keeps the approval given before it', async () => {
    expect(await told('changed')).toEqual(['submitted | - | - | Aina Contoh | - | -', 'earlierLevel | 1 | approved | Marcus Manager | - | -', 'edited | - | - | Aina Contoh | - | -',
      'level | 1 | pending | - | - | -', 'level | 2 | pending | - | - | -']);
  });

  it('a withdrawal leaves the levels nobody reached', async () => {
    expect(await told('withdrawn')).toEqual(['submitted | - | - | Aina Contoh | - | -', 'level | 1 | notReached | - | - | -', 'level | 2 | notReached | - | - | -', 'withdrawn | - | - | Aina Contoh | - | -']);
  });

  it('a cancellation is told once, with its dates, its reason and the answer to it', async () => {
    const [partly, refused, closed] = [await history('partlyCancelled'), await history('cancellationRefused'), await history('cancellationClosed')];
    const asked = 'cancellation | - | - | Ben Contoh | - | The wedding moved', before = ['submitted | - | - | Ben Contoh | - | -', 'decision | - | approved | Marcus Manager | - | -'];
    expect(partly.map(say)).toEqual([...before, asked]);
    expect(partly[2]).toMatchObject({ dates: [day(0, 2)], decided: { outcome: 'approved', who: 'Marcus Manager' } });
    expect(refused.map(say)).toEqual([...before, asked]);
    expect(refused[2]).toMatchObject({ dates: [day(2)], decided: { outcome: 'rejected', who: 'Marcus Manager' } });
    expect(closed.map(say)).toEqual([...before, asked, 'cancelledByHr | - | - | Hana First HR | - | Office move']);
    expect(closed[2]).toMatchObject({ dates: [day(3), day(3, 1), day(3, 2)], decided: { outcome: 'closed' } });
    expect(await told('cancelledByHr')).toEqual([...before, 'cancelledByHr | - | - | Hana First HR | - | Entered twice']);
  });

  it('shows as the status of its one line, and in the days of the panel', async () => {
    const lines = async (key: string) => (await tab(key, false)).page.lines.map((line) => [Object.keys(id).find((k) => id[k] === line.requestId), line.status, line.hasRemark]);
    expect(await lines('partlyCancelled')).toEqual([['cancellationClosed', 'cancelled', false], ['cancellationRefused', 'approved', false], ['cancelledByHr', 'cancelled', false], ['partlyCancelled', 'partiallyCancelled', false]]);
    expect(await lines('withdrawn')).toEqual([['standIn', 'pending', false], ['changed', 'pending', false], ['withdrawn', 'withdrawn', false], ['onBehalf', 'pending', true]]);
    // A remark is offered where a decision has one, an older note of a decision on behalf included, and only there.
    expect(await lines('onBehalfNoNote')).toEqual([['superiorStandIn', 'pending', false], ['rejectedOnBehalfNoNote', 'rejected', true], ['onBehalfNoNote', 'pending', false]]);
    expect(await lines('rejectedAtTwo')).toEqual([['rejectedOnBehalf', 'rejected', true], ['onBehalfAtLast', 'approved', true], ['approvedByBoth', 'approved', false], ['rejectedAtTwo', 'rejected', true]]);
    expect(await lines('someDates')).toEqual([['noDates', 'rejected', true], ['someDates', 'approved', true], ['nameNowhere', 'approved', false], ['nameOnTheEvent', 'approved', false]]);
    expect((await details('partlyCancelled')).days).toMatchObject({ taken: { dates: [] }, notYetTaken: { amounts: [{ unit: 'day', amount: 2 }], dates: [day(0), day(0, 1)] },
      cancelled: { amounts: [{ unit: 'day', amount: 1 }], periods: [{ from: day(0, 2), to: day(0, 2) }] }, deductedFrom: [{ leaveType: 'Annual Leave', unit: 'day', amount: 2 }] });
    expect((await details('cancelledByHr')).days).toMatchObject({ taken: 'notCounted', cancelled: { amounts: [{ unit: 'day', amount: 3 }] }, deductedFrom: [] });
  });
});

describe('the application itself', () => {
  it('has the reason, and the document sent with it without an entry of its own', async () => {
    const found = await details('rejectedAtTwo');
    expect(found.reason).toBe('My cousin\'s wedding');
    expect(found.documents.map((d) => d.fileName)).toEqual(['fictional invitation.pdf']);
    expect(found.history.entries.map((e) => e.kind)).not.toContain('document');
  });

  it('is refused to HR of the other company, to the superior and to the employee; the document keeps its own rule', async () => {
    expect((await getLeaveAttachment(firstHr, id.rejectedAtTwo!))?.fileName).toBe('fictional invitation.pdf');
    for (const [name, as, companyIds] of [['HR of the other company', secondHr, [f.secondCompanyId]], ['the superior', f.manager.ctx, [f.b.companyId]], ['the employee', f.nurul.ctx, [f.b.companyId]], ['a colleague', owners.changed!.ctx, [f.b.companyId]]] as const)
      for (const open of [true, false]) await expect(tab('rejectedAtTwo', open, as, [...companyIds]), `${name} ${open}`).rejects.toBeInstanceOf(InquiryQueryError);
    for (const as of [secondHr, owners.changed!.ctx]) expect(await getLeaveAttachment(as, id.rejectedAtTwo!)).toBeNull();
  });
});
