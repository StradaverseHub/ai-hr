/**
 * Board fda51b37 — PER-LEVEL MODE AND SEQUENTIAL SOURCES, against a real database.
 *
 * A sequential level is compiled to consecutive leave_approval_step rows when a request is submitted. Pinned here: the
 * rows each combination writes, that they are decided one after another by the right people, that somebody missing skips
 * only their own source, that a request in flight keeps its steps and CC through a template edit, and that escalation,
 * per-date approval, consolidation, Preview and the save action treat such a level correctly. All names are invented.
 */
import { and, asc, eq, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionContext } from '../db/client';
import * as schema from '../db/schema';
import { hireEmployee, setReportingLine } from '../core/org';
import {
  decideLeave, decideLeaveDates, previewApprovalChain, previewApprovalTemplate, previewLeaveTypeApproval, requestLeave,
} from '../core/leave';
import {
  ApprovalTemplateRefusedError, assignApprovalTemplate, createApprovalTemplate, getApprovalTemplate, updateApprovalTemplate,
} from '../core/leave-approval-template';
import { convertLegacyApprovalRules } from '../core/leave-approval-consolidation';
import { sweepLeaveApprovalEscalations } from '../core/leave-escalation';
import { sanitizeApprovalLevels } from '../lib/leave-approval-kinds';
import { todayInKualaLumpur } from '../lib/hr-date';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { createStoredTemplate } from './helpers/older-approval-sources';

let SESSION: SessionContext;
vi.mock('@/lib/session', () => ({ getSession: async () => SESSION }));
vi.mock('next-intl/server', () => ({ getLocale: async () => 'en', getTranslations: async (ns: string) => (key: string) => `${ns}.${key}` }));
import { saveApprovalTemplateAction } from '../app/admin/leave-approval/actions';

type Hired = { personId: string; employmentId: string };
let b: Base;
let subject: Hired, unlinked: Hired, manager: Hired, aina: Hired, daniel: Hired;
let mgrCtx: SessionContext, ainaCtx: SessionContext, danielCtx: SessionContext, employeeCtx: SessionContext;
const ctx = () => adminCtx(b);
const year = todayInKualaLumpur().slice(0, 4);
/** The nth weekday of the year's second half, so no test depends on which year it runs in. */
const day = (n: number) => Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(Number(year), 6, 1 + i)))
  .filter((d) => d.getUTCDay() >= 1 && d.getUTCDay() <= 5)[n].toISOString().slice(0, 10);

const hire = (name: string) => hireEmployee(ctx(), {
  person: { fullName: name, primaryEmail: `fda5m_${randomUUID().slice(0, 8)}@t.local` },
  companyId: b.companyId, departmentId: b.deptA, employmentType: 'full_time', hiredOn: '2020-01-01',
});
const session = async (who: Hired, role: 'employee' | 'manager'): Promise<SessionContext> =>
  ({ tenantId: b.tenantId, userId: await createAppUser(b.tenantId, who.personId, role), personId: who.personId, roles: [role] });
const person = (who: Hired, source: number) => ({ kind: 'specific_employee', employmentId: who.employmentId, source });
/** Direct Superior first, then Aina and Daniel as one source. */
const inOrder = (mode?: 'all_required') => ({
  kind: 'direct_manager', employmentId: null, source: 1, alternates: [person(aina, 2), person(daniel, 2)], sequentialSources: true, ...(mode ? { mode } : {}),
});
const useTemplate = async (levels: unknown[], cc: unknown[] = []) => {
  const { id } = await createStoredTemplate(ctx(), { name: `T ${randomUUID().slice(0, 6)}`, description: null, levels, cc });
  await assignApprovalTemplate(ctx(), { templateId: id, companyIds: [b.companyId], leaveTypeIds: [b.annualLeaveTypeId] });
  return id;
};
const request = (who: Hired, startDate: string, endDate = startDate) =>
  requestLeave(ctx(), { employmentId: who.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate, endDate });
const step = schema.leaveApprovalStep;
const stepsOf = async (leaveRequestId: string) => (await owner.db
  .select({ i: step.stepIndex, kind: step.approverKind, approver: step.approverEmploymentId, alternates: step.approverAlternates, status: step.status })
  .from(step).where(eq(step.leaveRequestId, leaveRequestId)).orderBy(asc(step.stepIndex)))
  .map((s) => [s.i, s.kind, s.approver, s.alternates, s.status]);
const requestRow = async (id: string) => (await owner.db.select({ status: schema.leaveRequest.status, cc: schema.leaveRequest.approvalCc })
  .from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id)))[0];

/** A refusal of the person, not "not found": they can see the request and it is somebody else's step. */
const NOT_THEIR_TURN = /Only .* can decide/;

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  subject = await hire('Fictional Applicant');
  unlinked = await hire('Fictional Unlinked Applicant');
  manager = await hire('Fictional Superior');
  aina = await hire('Fictional Aina');
  daniel = await hire('Fictional Daniel');
  mgrCtx = await session(manager, 'manager');
  ainaCtx = await session(aina, 'manager');
  danielCtx = await session(daniel, 'manager');
  employeeCtx = await session(await hire('Fictional Colleague'), 'employee');
  SESSION = ctx();
  // Aina and Daniel sit above the superior. A named approver outside the applicant's reporting line cannot see the
  // request at all and leaves it to HR (pinned by test/r293-approval-builder.test.ts, unchanged by this item).
  for (const [below, above] of [[subject, manager], [manager, aina], [aina, daniel]]) {
    await setReportingLine(ctx(), { subordinateEmploymentId: below.employmentId, managerEmploymentId: above.employmentId, lineType: 'administrative', validFrom: '2020-01-01' });
  }
  await owner.db.insert(schema.leaveLedger).values([subject, unlinked].map((who) => ({
    tenantId: b.tenantId, employmentId: who.employmentId, leaveTypeId: b.annualLeaveTypeId, entryType: 'accrual' as const, days: '30.00', effectiveOn: `${year}-01-01`,
  })));
});

describe('fda51b37 — the steps a request writes', () => {
  it('one approval per source, in order: anyone of a source clears it, and nobody goes early', async () => {
    await useTemplate([inOrder()]);
    const { leaveRequestId } = await request(subject, day(0));
    const danielStored = [{ kind: 'specific_employee', employmentId: daniel.employmentId }];
    expect(await stepsOf(leaveRequestId)).toEqual([
      [0, 'direct_manager', null, null, 'pending'],
      [1, 'specific_employee', aina.employmentId, danielStored, 'pending'],
    ]);
    // Daniel belongs to the second source; the superior has not decided yet.
    await expect(decideLeave(danielCtx, { leaveRequestId, decision: 'approved' })).rejects.toThrow(NOT_THEIR_TURN);
    expect((await stepsOf(leaveRequestId)).map((s) => s[4])).toEqual(['pending', 'pending']);
    expect(await decideLeave(mgrCtx, { leaveRequestId, decision: 'approved' })).toMatchObject({ status: 'pending', advancedTo: 'specific_employee' });
    expect((await requestRow(leaveRequestId)).status).toBe('pending');
    expect(await decideLeave(danielCtx, { leaveRequestId, decision: 'approved' })).toEqual({ status: 'approved' });
    expect((await stepsOf(leaveRequestId)).map((s) => s[4])).toEqual(['approved', 'approved']);
  });

  it('All Approvers: every person is a step of their own, in the listed order', async () => {
    await useTemplate([inOrder('all_required'), 'hr_admin']);
    const { leaveRequestId } = await request(subject, day(0));
    expect(await stepsOf(leaveRequestId)).toEqual([
      [0, 'direct_manager', null, null, 'pending'],
      [1, 'specific_employee', aina.employmentId, null, 'pending'],
      [2, 'specific_employee', daniel.employmentId, null, 'pending'],
      [3, 'hr_admin', null, null, 'pending'],
    ]);
    await decideLeave(mgrCtx, { leaveRequestId, decision: 'approved' });
    await expect(decideLeave(danielCtx, { leaveRequestId, decision: 'approved' })).rejects.toThrow(NOT_THEIR_TURN);
    await decideLeave(ainaCtx, { leaveRequestId, decision: 'approved' });
    await decideLeave(danielCtx, { leaveRequestId, decision: 'approved' });
    expect((await requestRow(leaveRequestId)).status).toBe('pending');
    expect(await decideLeave(ctx(), { leaveRequestId, decision: 'approved' })).toEqual({ status: 'approved' });
  });

  it('one rejection inside a sequential level rejects the request', async () => {
    await useTemplate([inOrder('all_required')]);
    const { leaveRequestId } = await request(subject, day(0));
    await decideLeave(mgrCtx, { leaveRequestId, decision: 'approved' });
    await decideLeave(ainaCtx, { leaveRequestId, decision: 'rejected', rejectReason: 'Fictional reason' });
    expect((await requestRow(leaveRequestId)).status).toBe('rejected');
  });

  it('somebody missing skips their own source only, and the steps stay consecutive', async () => {
    await useTemplate([inOrder('all_required')]);
    const { leaveRequestId } = await request(unlinked, day(0));
    expect((await stepsOf(leaveRequestId)).map((s) => s.slice(0, 3))).toEqual([
      [0, 'specific_employee', aina.employmentId],
      [1, 'specific_employee', daniel.employmentId],
    ]);
  });

  it('a request in flight keeps its steps and its CC through a template edit; the next one follows the edit', async () => {
    const id = await useTemplate([inOrder()], [{ kind: 'direct_manager' }, { kind: 'specific_employee', employmentId: daniel.employmentId }]);
    const { leaveRequestId } = await request(subject, day(0));
    const before = { steps: await stepsOf(leaveRequestId), cc: (await requestRow(leaveRequestId)).cc };
    expect(before.steps).toHaveLength(2);
    expect(before.cc).toHaveLength(2);
    await updateApprovalTemplate(ctx(), id, { name: 'Edited', description: null, levels: [inOrder('all_required')], cc: [{ kind: 'specific_employee', employmentId: aina.employmentId }] });
    expect({ steps: await stepsOf(leaveRequestId), cc: (await requestRow(leaveRequestId)).cc }).toEqual(before);
    // Still two decisions, and either named person may give the second.
    await decideLeave(mgrCtx, { leaveRequestId, decision: 'approved' });
    expect(await decideLeave(danielCtx, { leaveRequestId, decision: 'approved' })).toEqual({ status: 'approved' });
    const next = await request(subject, day(1));
    expect(await stepsOf(next.leaveRequestId)).toHaveLength(3);
    expect((await requestRow(next.leaveRequestId)).cc).toHaveLength(1);
  });
});

describe('fda51b37 — what already works on steps works on compiled ones', () => {
  it('escalation chases the source that is waiting, then the next one', async () => {
    await owner.db.update(schema.company).set({
      escalationEnabled: true, escalateAfterDays: 2, escalationTarget: 'next_level', escalationTargetRole: null, escalationUpdatedAt: new Date('2020-01-01T00:00:00Z'),
    }).where(eq(schema.company.id, b.companyId));
    await useTemplate([inOrder()]);
    const { leaveRequestId } = await request(subject, '2026-08-20');
    await owner.db.update(schema.leaveRequest).set({ createdAt: new Date('2026-08-03T04:00:00Z') }).where(eq(schema.leaveRequest.id, leaveRequestId)); // Monday
    expect((await sweepLeaveApprovalEscalations(ctx(), { today: '2026-08-05' })).escalated).toBe(1);
    await owner.db.update(step).set({ status: 'approved', decidedAt: new Date('2026-08-05T04:00:00Z') })
      .where(and(eq(step.leaveRequestId, leaveRequestId), eq(step.stepIndex, 0)));
    expect((await sweepLeaveApprovalEscalations(ctx(), { today: '2026-08-06' })).escalated).toBe(0);
    expect((await sweepLeaveApprovalEscalations(ctx(), { today: '2026-08-07' })).escalated).toBe(1);
    const events = await owner.db.select({ payload: schema.domainEvent.payload }).from(schema.domainEvent)
      .where(and(eq(schema.domainEvent.tenantId, b.tenantId), eq(schema.domainEvent.eventType, 'leave-request.escalation-due')));
    const payloads = events.map((e) => e.payload as Record<string, unknown>).sort((x, y) => Number(x.stepIndex) - Number(y.stepIndex));
    expect(payloads).toHaveLength(2);
    expect(payloads[0]).toMatchObject({
      stepIndex: 0, currentKind: 'direct_manager', nextKind: 'specific_employee', targetEmploymentId: aina.employmentId,
      targetAlternates: [{ kind: 'specific_employee', employmentId: daniel.employmentId }],
    });
    expect(payloads[1]).toMatchObject({ stepIndex: 1, currentKind: 'specific_employee', nextKind: null });
  });

  it('per-date approval stays for a request with one step, and is not offered to a one-level template that needs two', async () => {
    await owner.db.update(schema.leaveType).set({ counting: 'working_days', perDateApproval: true }).where(eq(schema.leaveType.id, b.annualLeaveTypeId));
    const datesOf = (id: string) => owner.db.select({ leaveDate: schema.leaveRequestDate.leaveDate }).from(schema.leaveRequestDate)
      .where(eq(schema.leaveRequestDate.leaveRequestId, id)).orderBy(schema.leaveRequestDate.leaveDate);
    // The same three approvers as alternatives: one step, decided date by date as before.
    const id = await useTemplate([{ kind: 'direct_manager', alternates: [person(aina, 1), person(daniel, 1)].map(({ kind, employmentId }) => ({ kind, employmentId })) }]);
    const single = await request(subject, day(0), day(1));
    const dates = await datesOf(single.leaveRequestId);
    expect(dates.length).toBeGreaterThanOrEqual(2);
    await decideLeaveDates(ainaCtx, { leaveRequestId: single.leaveRequestId, expectedStepIndex: 0, decisions: dates.map((d) => ({ leaveDate: d.leaveDate, decision: 'approved' as const })) });
    expect((await requestRow(single.leaveRequestId)).status).toBe('approved');
    // In order they are two steps, like any two-level template: the whole request goes through both.
    await updateApprovalTemplate(ctx(), id, { name: 'In order', description: null, levels: [inOrder()] });
    const chained = await request(subject, day(5), day(6));
    expect(await stepsOf(chained.leaveRequestId)).toHaveLength(2);
    expect(await datesOf(chained.leaveRequestId)).toEqual([]);
  });

  it('converting an old rule never reuses a template that only looks alike', async () => {
    const levels = ['direct_manager', 'hr_admin'];
    const both = (flags: object) => [{ kind: 'direct_manager', employmentId: null, source: 1, alternates: [{ kind: 'hr_admin', source: 2 }], ...flags }];
    const lookalikes = [
      await createApprovalTemplate(ctx(), { name: 'Either of them', levels: [{ kind: 'direct_manager', employmentId: null, alternates: ['hr_admin'] }] }),
      await createStoredTemplate(ctx(), { name: 'One of each, in order', levels: both({ sequentialSources: true }) }),
      await createStoredTemplate(ctx(), { name: 'Everyone, in order', levels: both({ sequentialSources: true, mode: 'all_required' }) }),
    ];
    await owner.db.insert(schema.leaveApprovalPolicy).values({ tenantId: b.tenantId, companyId: b.companyId, leaveTypeId: b.annualLeaveTypeId, levels });
    const report = await convertLegacyApprovalRules(ctx(), { apply: true });
    expect(report.applied).toBe(true);
    const [rule] = await owner.db.select({ templateId: schema.leaveApprovalPolicy.templateId }).from(schema.leaveApprovalPolicy)
      .where(and(eq(schema.leaveApprovalPolicy.companyId, b.companyId), eq(schema.leaveApprovalPolicy.active, true), eq(schema.leaveApprovalPolicy.leaveTypeId, b.annualLeaveTypeId)));
    expect(rule.templateId).toBeTruthy();
    expect(lookalikes.map((t) => t.id)).not.toContain(rule.templateId);
    expect((await getApprovalTemplate(ctx(), rule.templateId!))!.levels.map((l) => l.kind)).toEqual(levels);
  });
});

describe('fda51b37 — Preview for one employee', () => {
  const preview = (who: Hired, levels: unknown[]) => previewApprovalTemplate(ctx(), { employmentId: who.employmentId, levels: sanitizeApprovalLevels(levels), cc: [] });
  it('says the mode, the order, who each source reaches and how many steps the level adds', async () => {
    const [level] = (await preview(subject, [inOrder('all_required')]))!.levels;
    expect(level).toMatchObject({ kept: true, mode: 'all_required', sequential: true, steps: 3 });
    expect(level.sources.map((s) => s.map((a) => a.person?.name))).toEqual([['Fictional Superior'], ['Fictional Aina', 'Fictional Daniel']]);
    expect((await preview(subject, [inOrder()]))!.levels[0]).toMatchObject({ mode: 'any_one', sequential: true, steps: 2 });
    expect((await preview(subject, ['hr_admin']))!.levels[0]).toMatchObject({ mode: 'any_one', sequential: false, steps: 1 });
  });
  it('names the reason a source reaches nobody, and a level with no approver at all', async () => {
    const result = (await preview(unlinked, [inOrder('all_required'), 'department_head', 'hr_admin']))!;
    expect(result.levels.map((l) => [l.kept, l.droppedBecause, l.steps])).toEqual([[true, null, 2], [false, 'no_department_head', 0], [true, null, 1]]);
    expect(result.levels[0].sources.map((s) => s.map((a) => a.droppedBecause))).toEqual([['no_manager'], [null, null]]);
  });
  it('agrees with the steps a real request writes, on the template page and on the leave type tab', async () => {
    await useTemplate([inOrder('all_required')]);
    for (const [who, count] of [[subject, 3], [unlinked, 2]] as const) {
      const { leaveRequestId } = await request(who, day(0));
      expect(await stepsOf(leaveRequestId)).toHaveLength(count);
      const tab = await previewLeaveTypeApproval(ctx(), { employmentId: who.employmentId, leaveTypeId: b.annualLeaveTypeId, days: 1 });
      expect(tab!.preview.levels.map((l) => l.steps)).toEqual([count]);
      const chain = await previewApprovalChain(ctx(), { employmentId: who.employmentId, leaveTypeId: b.annualLeaveTypeId });
      expect(chain!.levels.filter((l) => l.kept)).toHaveLength(count);
      expect(chain!.multiStep).toBe(true);
    }
  });
});

describe('fda51b37 — saving', () => {
  const post = (levels: unknown[], name = `P ${randomUUID().slice(0, 6)}`) => {
    const fd = new FormData();
    fd.set('name', name);
    fd.set('levels', JSON.stringify(levels));
    fd.set('cc', '[]');
    return saveApprovalTemplateAction(fd);
  };
  const stored = async () => (await owner.db.select({ levels: sql<string>`${schema.leaveApprovalTemplate.levels}::text` }).from(schema.leaveApprovalTemplate)
    .where(eq(schema.leaveApprovalTemplate.tenantId, b.tenantId))).map((r) => r.levels);

  it('stores the mode, the order and the grouping, and an unchanged save leaves the column alone', async () => {
    const saved = await post([inOrder('all_required')]);
    expect(saved.ok).toBe(true);
    const [text] = await stored();
    expect(JSON.parse(text)).toEqual([inOrder('all_required')]);
    const id = (saved as { id: string }).id;
    await updateApprovalTemplate(ctx(), id, { name: 'Same levels', description: null, levels: (await getApprovalTemplate(ctx(), id))!.levels });
    expect(await stored()).toEqual([text]);
  });

  it('refuses a post the screen would not send, and writes nothing', async () => {
    const people = await Promise.all(Array.from({ length: 21 }, (_, i) => hire(`Fictional Many ${i}`)));
    const bad: unknown[][] = [
      // All Approvers without an order between sources: any one of them could otherwise approve alone.
      [{ kind: 'direct_manager', alternates: ['hr_admin'], mode: 'all_required' }],
      [{ ...person(aina, 1), alternates: [person(daniel, 1)], sequentialSources: true, mode: 'all_required' }],
      [{ ...inOrder(), mode: 'all_any_order' }],
      [{ ...inOrder(), alternates: [person(aina, 2), person(aina, 3)] }],
      [{ ...inOrder(), alternates: people.map((p) => person(p, 2)), mode: 'all_required' }],
    ];
    for (const levels of bad) expect(await post(levels), JSON.stringify(levels).slice(0, 120)).toMatchObject({ ok: false });
    await expect(createApprovalTemplate(ctx(), { name: 'Bad', levels: bad[0] })).rejects.toBeInstanceOf(ApprovalTemplateRefusedError);
    expect(await stored()).toEqual([]);
  });

  it('refuses a manager and an employee who forge the post', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      for (const who of [mgrCtx, employeeCtx]) {
        SESSION = who;
        const outcome = await post([inOrder()]).catch(() => ({ ok: false as const }));
        expect(outcome.ok).toBe(false);
      }
    } finally {
      log.mockRestore();
    }
    expect(await stored()).toEqual([]);
  });
});
