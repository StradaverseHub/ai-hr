/**
 * Board 54667f1a (owner-approved plan, point 4) — THE BOX "Offer Emergency Leave when the notice is too short", from HR's tick
 * to the employee's answer. The rule it stores and the process it starts are the ones of 56910869 and 65f466e2
 * (test/leave-override-rules.test.ts); here, with the rule as the box saves it:
 *
 *   · too little notice: the employee is asked, and nothing is sent while they have not agreed;
 *   · agreed: ONE application, filed as Emergency Leave, with the balance and the approval of Emergency Leave;
 *   · not ticked, or unticked again: the ordinary refusal, and the form announces nothing;
 *   · the Emergency Leave type made inactive afterwards: the ordinary refusal, also for an employee who had the question on
 *     screen; the rule stays stored and offers again once the type is active;
 *   · applying for somebody else, and an HR administrator applying: as before the box, by the same rules.
 *
 * What the screens may save is in test/leave-policy-removed-cards-54667f1a.test.ts. Fixed clock, fictional data only.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema';
import { archiveLeaveType, updateLeaveType } from '../core/admin';
import { LeaveAdvanceNoticeRequiredError, leaveSubmissionApprovalFlow, LeaveOverrideConsentRequiredError, previewLeaveDeduction, requestLeave } from '../core/leave';
import { assignApprovalTemplate, createApprovalTemplate } from '../core/leave-approval-template';
import { leaveOverrideConsentToken } from '../core/leave-override';
import { closeAll, latestEventPayload, migrateTestDb, owner, resetDb } from './harness';
import { APPLY_ON, MON, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

const NAME = 'Fictional Family Leave';
const AGREED = leaveOverrideConsentToken('advance_notice_not_met', 'convert_to_emergency');
let f: OutsideApproverFixture;
let type: string;
let emergency: string;

beforeAll(async () => { vi.useFakeTimers({ now: new Date(`${APPLY_ON}T02:00:00Z`), toFake: ['Date'] }); await migrateTestDb(); });
afterAll(async () => { vi.useRealTimers(); await closeAll(); });
beforeEach(async () => {
  await resetDb();
  f = await outsideApproverFixture();
  const add = async (values: Partial<typeof schema.leaveType.$inferInsert> & { code: string; name: string }) =>
    (await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, paid: true, counting: 'calendar_days', minDaysPerApplication: '1.00', ...values }).returning({ id: schema.leaveType.id }))[0]!.id;
  type = await add({ code: 'FIC_FAMILY', name: NAME, allowNegativeBalance: true });
  // Emergency Leave takes its days from Annual Leave, of which everybody here has 20.
  emergency = await add({ code: 'EMERGENCY', name: 'Emergency Leave', balanceSourceTypeId: f.b.annualLeaveTypeId });
  // The first Monday is 21 days away (test/helpers/leave-booking-frame.ts), so 60 days of notice is always too much to ask.
  await box(true);
});

const box = (offerEmergencyLeave: boolean) => updateLeaveType(f.hr, { id: type, name: NAME, minAdvanceDays: 60, minAdvanceDayType: 'calendar_days', offerEmergencyLeave });
const application = (who: Person, more: Partial<Parameters<typeof requestLeave>[1]> = {}) =>
  ({ employmentId: who.employmentId, leaveTypeId: type, startDate: MON, endDate: MON, today: APPLY_ON, ...more });
const offers = async (who: Person) => ((await previewLeaveDeduction(who.ctx, application(who))).overrides ?? []).map((o) => [o.action, o.consentToken, o.toTypeName, o.minAdvanceDays]);
const OFFERED = [['convert_to_emergency', AGREED, 'Emergency Leave', 60]];
const filed = (who: Person) => owner.db.select({ id: schema.leaveRequest.id, type: schema.leaveRequest.leaveTypeId, status: schema.leaveRequest.status, days: schema.leaveRequest.days })
  .from(schema.leaveRequest).where(eq(schema.leaveRequest.employmentId, who.employmentId));

describe('54667f1a · the box is ticked and the notice is too short', () => {
  it('the employee is asked first; nothing is sent while they have not agreed, or agreed to something else', async () => {
    expect(await offers(f.nurul)).toEqual(OFFERED);
    for (const overrideConsent of [undefined, [], [leaveOverrideConsentToken('insufficient_balance', 'split_unpaid')]]) {
      const asked = await requestLeave(f.nurul.ctx, application(f.nurul, { overrideConsent })).catch((e: unknown) => e);
      expect(asked).toBeInstanceOf(LeaveOverrideConsentRequiredError);
      expect(asked).toMatchObject({ consentToken: AGREED, fromTypeName: NAME, toTypeName: 'Emergency Leave', minAdvanceDays: 60 });
    }
    expect(await filed(f.nurul)).toEqual([]);
  });

  it('agreed: one application, filed as Emergency Leave, approved by the approvers of Emergency Leave', async () => {
    const { id: workflow } = await createApprovalTemplate(f.hr, { name: 'Fictional emergency approval', description: null, levels: [f.named(f.daniel)] });
    await assignApprovalTemplate(f.hr, { templateId: workflow, companyIds: [f.b.companyId], leaveTypeIds: [emergency] });
    // Shown before it is sent, and written when it is.
    const flow = await leaveSubmissionApprovalFlow(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: type, startDate: MON, endDate: MON, durationType: 'full_day', days: 1, today: APPLY_ON });
    expect(JSON.stringify(flow)).toContain('Daniel Lim');
    const { leaveRequestId } = await requestLeave(f.nurul.ctx, application(f.nurul, { overrideConsent: [AGREED] }));
    expect(await filed(f.nurul)).toEqual([{ id: leaveRequestId, type: emergency, status: 'pending', days: '1.00' }]);
    const steps = await owner.db.select({ approver: schema.leaveApprovalStep.approverEmploymentId }).from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, leaveRequestId));
    expect(steps).toEqual([{ approver: f.daniel.employmentId }]);
    expect(await latestEventPayload(f.b.tenantId, leaveRequestId, 'leave-request.submitted')).toMatchObject({
      leaveOverrideApplied: true, overrideTrigger: 'advance_notice_not_met', overrideAction: 'convert_to_emergency', convertedFromLeaveTypeId: type, minAdvanceDays: 60 });
  });

  it('enough notice: an ordinary application of the leave type, and no question', async () => {
    await updateLeaveType(f.hr, { id: type, name: NAME, minAdvanceDays: 1, minAdvanceDayType: 'calendar_days' });
    expect(await offers(f.nurul)).toEqual([]);
    await requestLeave(f.nurul.ctx, application(f.nurul));
    expect((await filed(f.nurul)).map((r) => r.type)).toEqual([type]);
  });
});

describe('54667f1a · nothing is offered', () => {
  const refused = async (who: Person) => {
    expect(await offers(who)).toEqual([]);
    for (const overrideConsent of [undefined, [AGREED]]) {
      const refusal = await requestLeave(who.ctx, application(who, { overrideConsent })).catch((e: unknown) => e);
      expect(refusal).toBeInstanceOf(LeaveAdvanceNoticeRequiredError);
    }
    expect(await filed(who)).toEqual([]);
  };

  it('once the box is unticked: the ordinary refusal, also with an agreement in the post', async () => {
    await box(false);
    await refused(f.nurul);
  });

  it('by a stored rule that leads to the leave type itself: the form offers nothing either', async () => {
    await owner.db.update(schema.leaveType).set({ overrideRules: [{ trigger: 'advance_notice_not_met', action: 'convert_to_emergency', enabled: true, targetLeaveTypeId: type }] }).where(eq(schema.leaveType.id, type));
    await refused(f.nurul);
  });

  it('while the Emergency Leave type is inactive; the box stays saved and offers again once it is active', async () => {
    const stored = async () => (await owner.db.select({ rules: schema.leaveType.overrideRules }).from(schema.leaveType).where(eq(schema.leaveType.id, type)))[0]!.rules;
    const saved = await stored();
    expect(saved).toEqual([{ trigger: 'advance_notice_not_met', action: 'convert_to_emergency', enabled: true, targetLeaveTypeId: emergency }]);
    // The employee had the question on screen when HR made the type inactive: their "yes" files nothing.
    expect(await offers(f.nurul)).toEqual(OFFERED);
    await archiveLeaveType(f.hr, { id: emergency, archived: true });
    await refused(f.nurul);
    expect(await stored()).toEqual(saved);
    // Another active leave type never takes its place, not even one with the role.
    const [other] = await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code: 'EL_NEW', name: 'Fictional New Emergency Leave', role: 'emergency', paid: true, counting: 'calendar_days' }).returning({ id: schema.leaveType.id });
    await refused(f.nurul);
    await owner.db.delete(schema.leaveType).where(and(eq(schema.leaveType.id, other!.id), eq(schema.leaveType.tenantId, f.b.tenantId)));
    await archiveLeaveType(f.hr, { id: emergency, archived: false });
    expect(await offers(f.nurul)).toEqual(OFFERED);
    await requestLeave(f.nurul.ctx, application(f.nurul, { overrideConsent: [AGREED] }));
    expect((await filed(f.nurul)).map((r) => r.type)).toEqual([emergency]);
  });
});

describe('54667f1a · an application for somebody else', () => {
  it('an HR administrator is not held to the notice, so nothing is asked and the leave type stays the chosen one', async () => {
    const { overrides } = await previewLeaveDeduction(f.hr, application(f.nurul));
    expect(overrides ?? []).toEqual([]);
    await requestLeave(f.hr, application(f.nurul));
    expect((await filed(f.nurul)).map((r) => r.type)).toEqual([type]);
  });

  it('a manager who may apply for the team is asked as the employee is, and an agreement files Emergency Leave', async () => {
    await owner.db.insert(schema.payrollPermissionGrant).values({ tenantId: f.b.tenantId, role: 'manager', permissionKey: 'leave.apply_on_behalf', allowed: true });
    await expect(requestLeave(f.manager.ctx, application(f.nurul))).rejects.toBeInstanceOf(LeaveOverrideConsentRequiredError);
    expect(await filed(f.nurul)).toEqual([]);
    await requestLeave(f.manager.ctx, application(f.nurul, { overrideConsent: [AGREED] }));
    expect((await filed(f.nurul)).map((r) => r.type)).toEqual([emergency]);
  });
});
