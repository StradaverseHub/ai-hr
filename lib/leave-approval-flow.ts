/**
 * The approvers a leave application would have, as the leave form shows them before it is submitted (board 4ba2e127).
 *
 * Client-safe: the shapes that cross from the server actions to the form, and nothing else. No employment id and no reason
 * for a refusal is part of them. What an application's levels are is decided in core/leave.ts, by the same functions that
 * write its steps.
 */

/** A level that asks a role rather than a person. The role is named, not its holders. */
export type LeaveFlowRole = 'hr_admin' | 'hr_manager' | 'payroll' | 'custom_role';

export type LeaveFlowApprover =
  | { type: 'person'; name: string; employeeCode: string | null; position: string | null }
  | { type: 'role'; role: LeaveFlowRole }
  /** Somebody who is asked but cannot act: they left, for example. The form does not say which. */
  | { type: 'unavailable' };

/** One level of the application. More than one approver: any one of them is enough, or, with `everyone` (board bf9cab9e),
 *  all of them are asked at the same time and every one must approve. */
export type LeaveFlowLevel = { approvers: LeaveFlowApprover[]; everyone?: true };

export type LeaveFlowPart = {
  /** Emergency Leave that is split into applications with different approvers: which application this is. */
  heading: { leaveType: string; days: number } | null;
  levels: LeaveFlowLevel[];
  /** The approver kinds that nobody holds for this employee, so the application goes on without them. */
  skipped: string[];
};

export type LeaveApprovalFlow =
  /** The applications depend on dates that are not entered yet, or have no working day in them. */
  | { state: 'dates_needed' }
  | { state: 'flow'; parts: LeaveFlowPart[] };

/** What the form asks. Everything is checked again on the server; an own application sends no employment. */
export type LeaveApprovalFlowQuestion = {
  employmentId: string;
  leaveTypeId: string;
  /** The days the form has counted; null while there is no count, and one day is then assumed. */
  days: number | null;
  durationType: 'full_day' | 'half_day_am' | 'half_day_pm' | 'hourly';
  halfDayEdge?: 'first' | 'last' | 'both';
  startDate?: string;
  endDate?: string;
  fromTime?: string;
  toTime?: string;
  reasonCategory?: string;
};
export type LeaveApprovalFlowAction = (question: LeaveApprovalFlowQuestion) => Promise<LeaveApprovalFlow | null>;
