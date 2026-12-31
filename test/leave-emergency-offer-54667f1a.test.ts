/**
 * Boards 54667f1a and 559b2b0e — THE BOX "When the minimum advance notice is not met, submit as Emergency Leave", from HR's
 * tick to the application that is saved. The rule it stores is the one of 56910869 and 65f466e2
 * (test/leave-override-rules.test.ts); here, with the rule as the box saves it:
 *
 *   · too little notice: ONE application, filed as Emergency Leave, with the balance and the approval of Emergency Leave. The
 *     form is told, nobody is asked, and nothing the caller posts keeps the leave type that was chosen;
 *   · not ticked, or unticked again: the ordinary refusal, and the form announces nothing;
 *   · the Emergency Leave type made inactive afterwards: a refusal that names the setting, for HR as well; the rule stays
 *     stored and converts again once the type is active;
 *   · applying for somebody else: HR, a Super Admin and a manager are held to it as the employee is.
 *
 * What the screens may save is in test/leave-policy-removed-cards-54667f1a.test.ts; every other way in, and what a converted
 * application is judged by, in test/leave-short-notice-559b2b0e.test.ts. Fixed clock, fictional data only.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as schema from '../db/schema';
import { archiveLeaveType, updateLeaveType } from '../core/admin';
import { LeaveAdvanceNoticeRequiredError, LeaveNoticeConversionUnavailableError, leaveSubmissionApprovalFlow, previewLeaveDeduction, requestLeave } from '../core/leave';
import { assignApprovalTemplate, createApprovalTemplate } from '../core/leave-approval-template';
import { leaveOverrideConsentToken } from '../core/leave-override';
import { closeAll, latestEventPayload, migrateTestDb, owner, resetDb } from './harness';
import { addDays, APPLY_ON, MON, outsideApproverFixture, type OutsideApproverFixture, type Person } from './helpers/outside-approver-fixture';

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
  it('the form is told and nobody is asked; whatever is posted, Emergency Leave is saved', async () => {
    expect(await offers(f.nurul)).toEqual(OFFERED);
    expect((await previewLeaveDeduction(f.nurul.ctx, application(f.nurul))).overrides!.map((o) => o.needsConsent)).toEqual([false]);
    for (const [index, overrideConsent] of [undefined, [], [AGREED], [leaveOverrideConsentToken('insufficient_balance', 'split_unpaid')]].entries()) {
      const day = addDays(MON, index);
      await requestLeave(f.nurul.ctx, application(f.nurul, { startDate: day, endDate: day, overrideConsent }));
    }
    expect((await filed(f.nurul)).map((r) => r.type)).toEqual([emergency, emergency, emergency, emergency]);
  });

  it('one application, filed as Emergency Leave, approved by the approvers of Emergency Leave', async () => {
    const { id: workflow } = await createApprovalTemplate(f.hr, { name: 'Fictional emergency approval', description: null, levels: [f.named(f.daniel)] });
    await assignApprovalTemplate(f.hr, { templateId: workflow, companyIds: [f.b.companyId], leaveTypeIds: [emergency] });
    // Shown before it is sent, and written when it is.
    const flow = await leaveSubmissionApprovalFlow(f.nurul.ctx, { employmentId: f.nurul.employmentId, leaveTypeId: type, startDate: MON, endDate: MON, durationType: 'full_day', days: 1, today: APPLY_ON });
    expect(JSON.stringify(flow)).toContain('Daniel Lim');
    const { leaveRequestId } = await requestLeave(f.nurul.ctx, application(f.nurul));
    expect(await filed(f.nurul)).toEqual([{ id: leaveRequestId, type: emergency, status: 'pending', days: '1.00' }]);
    const steps = await owner.db.select({ approver: schema.leaveApprovalStep.approverEmploymentId }).from(schema.leaveApprovalStep).where(eq(schema.leaveApprovalStep.leaveRequestId, leaveRequestId));
    expect(steps).toEqual([{ approver: f.daniel.employmentId }]);
    expect(await latestEventPayload(f.b.tenantId, leaveRequestId, 'leave-request.submitted')).toMatchObject({
      leaveOverrideApplied: true, overrideTrigger: 'advance_notice_not_met', overrideAction: 'convert_to_emergency', convertedBy: 'rule', convertedFromLeaveTypeId: type, minAdvanceDays: 60 });
  });

  it('enough notice: an ordinary application of the leave type', async () => {
    await updateLeaveType(f.hr, { id: type, name: NAME, minAdvanceDays: 1, minAdvanceDayType: 'calendar_days' });
    expect(await offers(f.nurul)).toEqual([]);
    await requestLeave(f.nurul.ctx, application(f.nurul));
    expect((await filed(f.nurul)).map((r) => r.type)).toEqual([type]);
  });
});

describe('54667f1a · not converted', () => {
  const refused = async (who: Person, announced: unknown[] = [], kind: new (...args: never[]) => Error = LeaveAdvanceNoticeRequiredError) => {
    expect(await offers(who)).toEqual(announced);
    for (const overrideConsent of [undefined, [AGREED]]) {
      const refusal = await requestLeave(who.ctx, application(who, { overrideConsent })).catch((e: unknown) => e);
      expect((refusal as Error).constructor).toBe(kind);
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

  it('while the Emergency Leave type is inactive: refused for everyone, by the setting; the box stays saved and converts again once it is active', async () => {
    const stored = async () => (await owner.db.select({ rules: schema.leaveType.overrideRules }).from(schema.leaveType).where(eq(schema.leaveType.id, type)))[0]!.rules;
    const saved = await stored();
    expect(saved).toEqual([{ trigger: 'advance_notice_not_met', action: 'convert_to_emergency', enabled: true, targetLeaveTypeId: emergency }]);
    const UNAVAILABLE = [['convert_to_emergency', AGREED, null, 60]];
    await archiveLeaveType(f.hr, { id: emergency, archived: true });
    await refused(f.nurul, UNAVAILABLE, LeaveNoticeConversionUnavailableError);
    // HR passes the notice of a leave type without the box, and does not pass this.
    await expect(requestLeave(f.hr, application(f.nurul))).rejects.toThrow(/"When the minimum advance notice is not met, submit as Emergency Leave"/);
    expect(await filed(f.nurul)).toEqual([]);
    expect(await stored()).toEqual(saved);
    // Another active leave type never takes its place, not even one with the role.
    const [other] = await owner.db.insert(schema.leaveType).values({ tenantId: f.b.tenantId, code: 'EL_NEW', name: 'Fictional New Emergency Leave', role: 'emergency', paid: true, counting: 'calendar_days' }).returning({ id: schema.leaveType.id });
    await refused(f.nurul, UNAVAILABLE, LeaveNoticeConversionUnavailableError);
    await owner.db.delete(schema.leaveType).where(and(eq(schema.leaveType.id, other!.id), eq(schema.leaveType.tenantId, f.b.tenantId)));
    await archiveLeaveType(f.hr, { id: emergency, archived: false });
    expect(await offers(f.nurul)).toEqual(OFFERED);
    await requestLeave(f.nurul.ctx, application(f.nurul));
    expect((await filed(f.nurul)).map((r) => r.type)).toEqual([emergency]);
  });
});

describe('54667f1a · an application for somebody else', () => {
  it.each(['hr_admin', 'super_admin'] as const)('a login with %s follows the box too, and passes the notice where it is not ticked', async (role) => {
    const login = { ...f.hr, roles: [role] };
    const { overrides } = await previewLeaveDeduction(login, application(f.nurul));
    expect(overrides).toMatchObject([{ action: 'convert_to_emergency', toTypeName: 'Emergency Leave', needsConsent: false }]);
    await requestLeave(login, application(f.nurul));
    expect((await filed(f.nurul)).map((r) => r.type)).toEqual([emergency]);

    await box(false);
    expect((await previewLeaveDeduction(login, application(f.daniel))).overrides ?? []).toEqual([]);
    await requestLeave(login, application(f.daniel));
    expect((await filed(f.daniel)).map((r) => r.type)).toEqual([type]);
  });

  it('a manager who may apply for the team: Emergency Leave, as when the employee applies', async () => {
    await owner.db.insert(schema.payrollPermissionGrant).values({ tenantId: f.b.tenantId, role: 'manager', permissionKey: 'leave.apply_on_behalf', allowed: true });
    await requestLeave(f.manager.ctx, application(f.nurul));
    expect((await filed(f.nurul)).map((r) => r.type)).toEqual([emergency]);
  });
});
