import type { LeaveRequestRow, listPendingLeaveCancellations } from '@/core/read';
import type { OutsideLeaveCancellation, OutsideLeaveRequest } from '@/packs/leave/service';

/**
 * The rows of the two leave tables on /approvals. A table lists what the viewer's own access returns and, beside it, the
 * requests that wait for them while the employee is outside their reporting line (migration 10420). Those carry the
 * approved fields only and `outsideCompany`, the employee's company, which the table prints under the name; it also tells
 * the table to leave out the profile link, the document link and everything else that approver does not get.
 */
export type LeaveApprovalRow = Pick<LeaveRequestRow,
  | 'id' | 'personId' | 'employmentId' | 'employee' | 'employeeCode' | 'leaveType' | 'typeCode' | 'appliedOn' | 'startDate' | 'endDate' | 'days'
  | 'unpaidDays' | 'durationType' | 'halfDayEdge' | 'hours' | 'fromTime' | 'toTime' | 'isEmergencyGroup' | 'allowanceEligible' | 'maternityReason'
  | 'hasDocument' | 'currentStepKind' | 'currentStepIndex' | 'stepCount' | 'openStepKinds' | 'openLevel' | 'submittedByName' | 'reason' | 'employeeRemark'
> & {
  outsideCompany?: string;
  /** a57a182b — the leave type's tick; not told to an approver from outside the reporting line, whose answer comes another way. */
  replacesAnnualLeave?: boolean;
  /** The earlier application's id, when the viewer reads this request through their own access (c507f512). */
  resubmittedFromId?: string | null;
  /** Its short Application ID, all an approver from outside the reporting line is given. */
  resubmittedFrom?: string | null;
};
type ListedCancellation = Awaited<ReturnType<typeof listPendingLeaveCancellations>>[number];
export type LeaveCancellationApprovalRow = ListedCancellation & { outsideCompany?: string };

/** This approver is told about their own step only. */
const kindsOf = (r: { currentStepKind: string | null }) => (r.currentStepKind ? [r.currentStepKind] : []);

export const outsideLeaveRow = (r: OutsideLeaveRequest): LeaveApprovalRow => ({
  id: r.id, personId: r.personId, employmentId: r.employmentId, employee: r.employee, employeeCode: r.employeeCode, leaveType: r.leaveType,
  typeCode: r.typeCode, appliedOn: new Date(r.createdAt), startDate: r.startDate, endDate: r.endDate, days: r.days, durationType: r.durationType ?? 'full_day',
  halfDayEdge: r.halfDayEdge, hours: r.hours, fromTime: r.fromTime, toTime: r.toTime, hasDocument: r.hasDocument, currentStepKind: r.currentStepKind,
  currentStepIndex: r.currentStepIndex, stepCount: r.stepCount, openStepKinds: kindsOf(r), openLevel: r.openLevel ?? null, reason: r.reason, employeeRemark: r.employeeRemark, outsideCompany: r.company,
  resubmittedFrom: r.resubmittedFrom,
  // Not read for this approver.
  unpaidDays: null, isEmergencyGroup: false, allowanceEligible: null, maternityReason: null, submittedByName: null,
});
export const outsideCancellationRow = (r: OutsideLeaveCancellation): LeaveCancellationApprovalRow => ({
  id: r.id, leaveRequestId: r.leaveRequestId, employmentId: r.employmentId, personId: r.personId, employee: r.employee, employeeCode: r.employeeCode,
  leaveType: r.leaveType, typeCode: r.typeCode, originalStart: r.originalStart, originalEnd: r.originalEnd, cancelDates: r.cancelDates,
  remainingDates: r.remainingDates, requestedDays: r.requestedDays, reason: r.reason, createdAt: new Date(r.createdAt),
  currentStepKind: r.currentStepKind, currentStepIndex: r.currentStepIndex, stepCount: r.stepCount, openStepKinds: kindsOf(r), openLevel: r.openLevel ?? null, outsideCompany: r.company,
});
