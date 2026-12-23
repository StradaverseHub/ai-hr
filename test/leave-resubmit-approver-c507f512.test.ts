/**
 * c507f512 Stage 2 — what the person who decides a resubmission reads about the earlier application, against the database:
 * the reference always, and how it ended only as far as their own access to that earlier application goes. A manager who
 * may open it, HR of the company, a stand-in, an approver from outside the reporting line (during their turn, before it
 * and after it), and somebody with no part in it. All names are invented.
 */
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { adminCancelLeave, cancelOwnLeave, decideLeave, decideLeaveDates, getLeaveAttachment } from '../core/leave';
import { listLeaveRequests } from '../core/read';
import { requestRefOf } from '../lib/leave-credit-history';
import { leaveResubmissionNotes, outsideLeaveRequest, resubmitLeave } from '../packs/leave/service';
import { closeAll, migrateTestDb, owner, resetDb } from './harness';
import { addDays, APPLY_ON, MON, outsideApproverFixture, TODAY, type OutsideApproverFixture } from './helpers/outside-approver-fixture';

const REASON = 'Year-end stock count. Please choose other dates.';
const FILE = { fileName: 'clinic letter.pdf', mimeType: 'application/pdf', content: Buffer.from('%PDF-1.4 fictional clinic letter: tonsillitis') };
let f: OutsideApproverFixture;
beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => { await resetDb(); f = await outsideApproverFixture(); await f.levels(['direct_manager', 'hr_admin']); });

const again = async (originalId: string) => (await resubmitLeave(f.nurul.ctx, { originalId, leaveTypeId: f.b.annualLeaveTypeId,
  startDate: addDays(MON, 7), endDate: addDays(MON, 9), reason: 'My cousin\'s wedding', attachment: 'none', today: APPLY_ON })).leaveRequestId;
const note = async (who: SessionContext, id: string) => (await leaveResubmissionNotes(who, [id])).get(id);
const rejected = async (extra = {}) => {
  const id = await f.apply(f.nurul, 0, extra);
  await decideLeave(f.manager.ctx, { leaveRequestId: id, decision: 'rejected', rejectReason: REASON });
  return id;
};

describe('the earlier application, to the person who decides the new one', () => {
  it('a rejected one: the manager and HR read when and why, because they may open it', async () => {
    const original = await rejected(), id = await again(original);
    for (const who of [f.manager.ctx, f.hr]) {
      expect(await note(who, id)).toEqual({ resubmittedFromId: original, outcome: { status: 'rejected', on: TODAY, reason: REASON, dates: [] } });
      expect((await listLeaveRequests(who)).find((r) => r.id === id)?.resubmittedFromId).toBe(original);
    }
    // An application that is not a resubmission has no line, and asking for none reads nothing.
    expect(await note(f.manager.ctx, original)).toBeUndefined();
    expect((await leaveResubmissionNotes(f.manager.ctx, [])).size).toBe(0);
    expect((await leaveResubmissionNotes(f.manager.ctx, ['not-an-id'])).size).toBe(0);
  });

  it('one HR cancelled: by whom, never the internal note HR wrote; one the employee withdrew: by the employee', async () => {
    const hana = await f.hire('Hana Resources', 'hr_admin');
    const byHr = await f.apply(f.nurul, 0);
    await adminCancelLeave(hana.ctx, { leaveRequestId: byHr, reason: 'Internal: under investigation' });
    const seen = await note(f.manager.ctx, await again(byHr));
    expect(seen).toEqual({ resubmittedFromId: byHr, outcome: { status: 'cancelled', on: TODAY, byName: 'Hana Resources', automatic: false } });
    expect(JSON.stringify(seen)).not.toContain('investigation');
    const own = await f.apply(f.nurul, 0);
    await cancelOwnLeave(f.nurul.ctx, { leaveRequestId: own });
    expect((await note(f.manager.ctx, await again(own)))!.outcome).toEqual({ status: 'cancelled', on: TODAY, byName: 'Nurul Aina', automatic: false });
  });

  it('one rejected date by date: each date with its own reason', async () => {
    await f.levels(['direct_manager']);
    await f.dateByDate(true);
    const original = await f.apply(f.nurul);
    await decideLeaveDates(f.manager.ctx, { leaveRequestId: original, decisions: [0, 1, 2].map((n) => ({ leaveDate: addDays(MON, n), decision: 'rejected' as const, rejectReason: `Audit ${n}` })) });
    expect((await note(f.manager.ctx, await again(original)))!.outcome)
      .toEqual({ status: 'rejected', on: TODAY, reason: null, dates: [0, 1, 2].map((n) => ({ date: addDays(MON, n), reason: `Audit ${n}` })) });
  });

  it('a stand-in reads that it was rejected or cancelled, and neither the reason nor a name; not the file', async () => {
    const standIn = await f.hire('Sara Standin');
    await f.coverFor(f.manager, standIn);
    const first = await rejected({ document: FILE }), a = await again(first);
    const second = await f.apply(f.nurul, 0);
    await adminCancelLeave(f.hr, { leaveRequestId: second, reason: 'Internal: under investigation' });
    const c = await again(second);
    const notes = await leaveResubmissionNotes(standIn.ctx, [a, c]);
    expect(notes.get(a)).toEqual({ resubmittedFromId: first, outcome: { status: 'rejected', on: TODAY, reason: null, dates: [] } });
    expect(notes.get(c)).toMatchObject({ resubmittedFromId: second, outcome: { status: 'cancelled', byName: null } });
    expect(JSON.stringify([...notes])).not.toMatch(/stock count|investigation/);
    expect(await getLeaveAttachment(standIn.ctx, first)).toBeNull();
  });

  it('an approver from outside the reporting line reads the reference during their turn only, and never how it ended', async () => {
    const original = await rejected({ document: FILE });
    await f.levels(['direct_manager', f.named(f.daniel), 'hr_admin']);
    const id = await again(original);
    expect(await outsideLeaveRequest(f.daniel.ctx, id), 'not their turn yet').toBeNull();
    await decideLeave(f.manager.ctx, { leaveRequestId: id, decision: 'approved' });

    const turn = await outsideLeaveRequest(f.daniel.ctx, id);
    expect(turn).toMatchObject({ id, resubmittedFrom: requestRefOf(original) });
    expect(JSON.stringify(turn)).not.toMatch(/stock count|clinic|tonsil/);
    expect(JSON.stringify(turn), 'not the id, which other addresses take').not.toContain(original);
    expect(await outsideLeaveRequest(f.daniel.ctx, original), 'the earlier application stays closed to them').toBeNull();
    expect((await leaveResubmissionNotes(f.daniel.ctx, [id, original])).size).toBe(0);
    expect(await getLeaveAttachment(f.daniel.ctx, original)).toBeNull();

    await decideLeave(f.daniel.ctx, { leaveRequestId: id, decision: 'approved' });
    expect(await outsideLeaveRequest(f.daniel.ctx, id), 'their turn is over').toBeNull();
    // HR, who decides after them, still reads it all.
    expect((await note(f.hr, id))!.outcome).toMatchObject({ status: 'rejected', reason: REASON });
  });

  it('a colleague, a manager of somebody else and another company’s manager read nothing', async () => {
    const id = await again(await rejected());
    const colleague = await f.hire('Cody Colleague'), other = await f.hire('Olga Other', 'manager'), report = await f.hire('Rina Report');
    await f.line(report, other);
    // A person with reports already opens everybody of their own department, so this manager works in another one.
    await owner.db.update(schema.assignment).set({ departmentId: f.b.deptB }).where(inArray(schema.assignment.employmentId, [other.employmentId, report.employmentId]));
    for (const who of [colleague, other, f.daniel]) expect((await leaveResubmissionNotes(who.ctx, [id])).size).toBe(0);
    // Moved under a new manager, the employee's applications move with them: both are open to that manager, as today.
    await owner.db.update(schema.reportingLine).set({ managerEmploymentId: other.employmentId }).where(eq(schema.reportingLine.subordinateEmploymentId, f.nurul.employmentId));
    expect((await note(other.ctx, id))!.outcome).toMatchObject({ status: 'rejected', reason: REASON });
    expect((await leaveResubmissionNotes(f.manager.ctx, [id])).size).toBe(0);
  });
});
