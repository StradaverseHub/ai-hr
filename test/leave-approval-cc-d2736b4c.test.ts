/**
 * d2736b4c (approved plan, part 1) — leave approval CC, and the template guards that came with it.
 *
 *  - A template stores its CC sources (the applicant's Direct Superior and/or named employees), strictly validated.
 *  - Submission FREEZES the resolved people on the request (leave_request.approval_cc), like the approval steps: a
 *    later template edit never changes who a pending request copies. The applicant is never copied.
 *  - Migration 8970's trigger queues one email row per frozen recipient when a level approves or rejects, and when the
 *    request is withdrawn (self-cancelled) or cancelled by HR. The message is a fixed allowlist: never the reason.
 *    Nothing is queued for a submission, and nothing for a recipient with no login.
 *  - The organisation default template cannot be made inactive or deleted (it would leave every unassigned leave
 *    type pointing at nothing); a CC employee must be one the administrator can see.
 * All names are invented.
 */
import { asc, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../db/schema';
import type { SessionContext } from '../db/client';
import { hireEmployee, setReportingLine } from '../core/org';
import { adminCancelLeave, cancelOwnLeave, decideLeave, requestLeave } from '../core/leave';
import {
  ApprovalTemplateRefusedError,
  assignApprovalTemplate,
  createApprovalTemplate,
  deleteApprovalTemplate,
  getApprovalTemplate,
  setApprovalTemplateActive,
  setTenantDefaultTemplate,
  updateApprovalTemplate,
} from '../core/leave-approval-template';
import { adminCtx, closeAll, createAppUser, migrateTestDb, owner, resetDb, seedBase, type Base } from './harness';
import { createStoredTemplate } from './helpers/older-approval-sources';

let b: Base;
type Hired = { personId: string; employmentId: string };
let subject: Hired, manager: Hired, watcher: Hired, noLogin: Hired;
let mgrCtx: SessionContext, subjectCtx: SessionContext;
const ctx = () => adminCtx(b);

const hire = (name: string) =>
  hireEmployee(ctx(), {
    person: { fullName: name, primaryEmail: `d273cc_${randomUUID().slice(0, 8)}@t.local` },
    companyId: b.companyId,
    departmentId: b.deptA,
    employmentType: 'full_time',
    hiredOn: '2024-01-01',
  });
const sessionFor = async (who: Hired, role: 'employee' | 'manager'): Promise<SessionContext> => {
  const userId = await createAppUser(b.tenantId, who.personId, role);
  return { tenantId: b.tenantId, userId, personId: who.personId, roles: [role] };
};
const useTemplate = async (levels: unknown[], cc: unknown[]) => {
  const { id } = await createStoredTemplate(ctx(), { name: `CC ${randomUUID().slice(0, 6)}`, description: null, levels, cc });
  await assignApprovalTemplate(ctx(), { templateId: id, companyIds: [b.companyId], leaveTypeIds: [b.annualLeaveTypeId] });
  return id;
};
const request = (start: string) =>
  requestLeave(ctx(), { employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId, startDate: start, endDate: start });
const frozenCc = async (id: string) =>
  (await owner.db.select({ cc: schema.leaveRequest.approvalCc }).from(schema.leaveRequest).where(eq(schema.leaveRequest.id, id)))[0].cc;
type Row = { recipient: string; message: { action: string; level: number | null; reference: string } };
const deliveries = async (id: string): Promise<Row[]> =>
  Array.from(
    await owner.client.unsafe(
      `select recipient_employment_id as recipient, message from leave_approval_cc_delivery where leave_request_id = $1 order by source_sequence, recipient_employment_id`,
      [id],
    ),
  ) as unknown as Row[];

beforeAll(migrateTestDb);
afterAll(closeAll);
beforeEach(async () => {
  await resetDb();
  b = await seedBase();
  subject = await hire('Fictional Applicant');
  manager = await hire('Fictional Superior');
  watcher = await hire('Fictional Watcher');
  noLogin = await hire('Fictional No Login');
  mgrCtx = await sessionFor(manager, 'manager');
  subjectCtx = await sessionFor(subject, 'employee');
  await createAppUser(b.tenantId, watcher.personId, 'employee');
  await setReportingLine(ctx(), {
    subordinateEmploymentId: subject.employmentId,
    managerEmploymentId: manager.employmentId,
    lineType: 'administrative',
    validFrom: '2024-01-01',
  });
  await owner.db.insert(schema.leaveLedger).values({
    tenantId: b.tenantId, employmentId: subject.employmentId, leaveTypeId: b.annualLeaveTypeId,
    entryType: 'accrual', days: '20.00', effectiveOn: '2026-01-01',
  });
});

describe('d2736b4c — a template stores its CC sources, strictly', () => {
  it('stores Direct Superior and named employees, de-duplicated, and copies them with the template', async () => {
    const { id } = await createApprovalTemplate(ctx(), {
      name: 'Fictional CC template', levels: ['direct_manager'],
      cc: [{ kind: 'direct_manager' }, { kind: 'specific_employee', employmentId: watcher.employmentId }, { kind: 'direct_manager' }],
    });
    expect((await getApprovalTemplate(ctx(), id))?.cc).toEqual([{ kind: 'direct_manager' }, { kind: 'specific_employee', employmentId: watcher.employmentId }]);
    await updateApprovalTemplate(ctx(), id, { name: 'Fictional CC template', levels: ['direct_manager'], cc: [] });
    expect((await getApprovalTemplate(ctx(), id))?.cc).toEqual([]);
  });

  it('refuses an unknown kind, a missing employee, too many sources, and an employee the administrator cannot see', async () => {
    const make = (cc: unknown[]) => createApprovalTemplate(ctx(), { name: `Bad ${randomUUID().slice(0, 6)}`, levels: ['direct_manager'], cc });
    await expect(make([{ kind: 'custom_email', address: 'x@example.com' }])).rejects.toBeInstanceOf(ApprovalTemplateRefusedError);
    await expect(make([{ kind: 'specific_employee' }])).rejects.toBeInstanceOf(ApprovalTemplateRefusedError);
    await expect(make([{ kind: 'specific_employee', employmentId: randomUUID() }])).rejects.toBeInstanceOf(ApprovalTemplateRefusedError);
    const many = await Promise.all(Array.from({ length: 21 }, (_, i) => hire(`Fictional Many ${i}`)));
    await expect(make(many.map((h) => ({ kind: 'specific_employee', employmentId: h.employmentId })))).rejects.toBeInstanceOf(ApprovalTemplateRefusedError);
    expect(await owner.db.select({ id: schema.leaveApprovalTemplate.id }).from(schema.leaveApprovalTemplate)
      .where(eq(schema.leaveApprovalTemplate.tenantId, b.tenantId))).toEqual([]);
  });
});

describe('d2736b4c — submission freezes the CC recipients on the request', () => {
  it('resolves Direct Superior and named employees, never the applicant, and keeps them through a template edit', async () => {
    const id = await useTemplate(['direct_manager', 'hr_admin'], [
      { kind: 'direct_manager' },
      { kind: 'specific_employee', employmentId: watcher.employmentId },
      { kind: 'specific_employee', employmentId: subject.employmentId },
    ]);
    const { leaveRequestId } = await request('2026-08-03');
    const expected = [
      { source: 'direct_manager', employmentId: manager.employmentId },
      { source: 'specific_employee', employmentId: watcher.employmentId },
    ];
    expect(await frozenCc(leaveRequestId)).toEqual(expected);
    await updateApprovalTemplate(ctx(), id, { name: 'Edited', levels: ['direct_manager', 'hr_admin'], cc: [] });
    expect(await frozenCc(leaveRequestId), 'a template edit does not re-route a pending request').toEqual(expected);
    // Nothing is queued for a submission.
    expect(await deliveries(leaveRequestId)).toEqual([]);
  });
});

describe('d2736b4c — one CC email row per frozen recipient for each decision', () => {
  it('a level approved, then the final approval: two rows each, with the level, and never for the applicant', async () => {
    await useTemplate(['direct_manager', 'hr_admin'], [{ kind: 'specific_employee', employmentId: watcher.employmentId }]);
    const { leaveRequestId } = await request('2026-08-04');
    await decideLeave(mgrCtx, { leaveRequestId, decision: 'approved' });
    await decideLeave(ctx(), { leaveRequestId, decision: 'approved' });
    const rows = await deliveries(leaveRequestId);
    expect(rows.map((r) => [r.recipient, r.message.action, r.message.level])).toEqual([
      [watcher.employmentId, 'approved', 1],
      [watcher.employmentId, 'approved', 2],
    ]);
    expect(rows.every((r) => r.message.reference === leaveRequestId)).toBe(true);
    expect(rows.some((r) => r.recipient === subject.employmentId)).toBe(false);
  });

  it('a rejection is copied without its reason', async () => {
    await useTemplate(['hr_admin'], [{ kind: 'direct_manager' }, { kind: 'specific_employee', employmentId: watcher.employmentId }]);
    const { leaveRequestId } = await request('2026-08-05');
    await decideLeave(ctx(), { leaveRequestId, decision: 'rejected', rejectReason: 'FICTIONAL-PRIVATE-REASON' });
    const rows = await deliveries(leaveRequestId);
    expect(rows.map((r) => [r.recipient, r.message.action, r.message.level]).sort()).toEqual(
      [[manager.employmentId, 'rejected', 1], [watcher.employmentId, 'rejected', 1]].sort(),
    );
    expect(JSON.stringify(rows)).not.toContain('FICTIONAL-PRIVATE-REASON');
  });

  it('a withdrawal by the applicant and a cancellation by HR are copied as such', async () => {
    await useTemplate(['direct_manager', 'hr_admin'], [{ kind: 'specific_employee', employmentId: watcher.employmentId }]);
    const withdrawn = (await request('2026-08-06')).leaveRequestId;
    await cancelOwnLeave(subjectCtx, { leaveRequestId: withdrawn });
    expect((await deliveries(withdrawn)).map((r) => [r.recipient, r.message.action])).toEqual([[watcher.employmentId, 'withdrawn']]);
    const cancelled = (await request('2026-08-07')).leaveRequestId;
    await adminCancelLeave(ctx(), { leaveRequestId: cancelled, reason: 'Fictional' });
    expect((await deliveries(cancelled)).map((r) => [r.recipient, r.message.action])).toEqual([[watcher.employmentId, 'cancelled']]);
  });

  it('a recipient with no login is frozen on the request but not queued (nothing could be sent)', async () => {
    await useTemplate(['hr_admin'], [{ kind: 'specific_employee', employmentId: noLogin.employmentId }]);
    const { leaveRequestId } = await request('2026-08-10');
    expect(await frozenCc(leaveRequestId)).toEqual([{ source: 'specific_employee', employmentId: noLogin.employmentId }]);
    await decideLeave(ctx(), { leaveRequestId, decision: 'approved' });
    expect(await deliveries(leaveRequestId)).toEqual([]);
  });

  it('a template without CC queues nothing (the behaviour before d2736b4c)', async () => {
    await useTemplate(['direct_manager', 'hr_admin'], []);
    const { leaveRequestId } = await request('2026-08-11');
    await decideLeave(mgrCtx, { leaveRequestId, decision: 'approved' });
    await decideLeave(ctx(), { leaveRequestId, decision: 'approved' });
    expect(await frozenCc(leaveRequestId)).toEqual([]);
    expect(await deliveries(leaveRequestId)).toEqual([]);
  });
});

describe('d2736b4c — the organisation default cannot be left pointing at nothing', () => {
  it('refuses to make the default inactive or delete it, and allows both once another template is the default', async () => {
    const first = await createApprovalTemplate(ctx(), { name: 'Fictional Default', levels: ['direct_manager'] });
    const second = await createStoredTemplate(ctx(), { name: 'Fictional Other', levels: ['hr_admin'] });
    await setTenantDefaultTemplate(ctx(), first.id);
    await expect(setApprovalTemplateActive(ctx(), first.id, false)).rejects.toThrow(/organisation default/i);
    await expect(deleteApprovalTemplate(ctx(), first.id)).rejects.toThrow(/organisation default/i);
    const still = await owner.db.select({ id: schema.leaveApprovalTemplate.id, active: schema.leaveApprovalTemplate.active })
      .from(schema.leaveApprovalTemplate).where(eq(schema.leaveApprovalTemplate.tenantId, b.tenantId)).orderBy(asc(schema.leaveApprovalTemplate.name));
    expect(still).toEqual([{ id: first.id, active: true }, { id: second.id, active: true }]);
    await setTenantDefaultTemplate(ctx(), second.id);
    await setApprovalTemplateActive(ctx(), first.id, false);
    await deleteApprovalTemplate(ctx(), first.id);
    expect(await getApprovalTemplate(ctx(), first.id)).toBeNull();
  });
});
