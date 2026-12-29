/** The answers drawn by the two rendered tests of board 4ba2e127, after the approved mock-ups. Names are examples only. */
import type { LeaveApprovalFlow, LeaveFlowApprover, LeaveFlowLevel } from '../../lib/leave-approval-flow';

export const person = (name: string, employeeCode: string | null, position: string | null = null): LeaveFlowApprover => ({ type: 'person', name, employeeCode, position });
export const HR: LeaveFlowApprover = { type: 'role', role: 'hr_admin' };
const level = (...approvers: LeaveFlowApprover[]): LeaveFlowLevel => ({ approvers });
const FARID = person('Farid Osman', 'CHCE0103', 'Operations Manager');
const AINAA = person('Nur Ainaa', 'CHCE0080', 'Finance Manager');
const flow = (levels: LeaveFlowLevel[], skipped: string[] = []): LeaveApprovalFlow => ({ state: 'flow', parts: [{ heading: null, levels, skipped }] });

export const EXAMPLES = {
  /** Two levels, which most workflows have. */
  usual: flow([level(FARID), level(HR)]),
  /** The chosen employee's own approvers on Request on Behalf. */
  onBehalf: flow([level(person('Siti Hajar', 'CHCE0047', 'Store Manager')), level(person('Lim Wei Han', 'CHCE0012', 'Regional Manager')), level(HR)]),
  hrDecides: flow([level(HR)]),
  skipped: flow([level(HR)], ['direct_manager']),
  anyOne: flow([level(FARID, AINAA), level(HR)]),
  /** bf9cab9e: everyone in the first level is asked at once, and every one must approve. */
  everyone: flow([{ ...level(FARID, AINAA), everyone: true }, level(HR)]),
  unavailable: flow([level(FARID), level({ type: 'unavailable' })]),
  split: { state: 'flow', parts: [
    { heading: { leaveType: 'Annual Leave', days: 2 }, levels: [level(FARID), level(HR)], skipped: [] },
    { heading: { leaveType: 'Unpaid Leave', days: 1 }, levels: [level(AINAA), level(HR)], skipped: [] },
  ] } as LeaveApprovalFlow,
  datesNeeded: { state: 'dates_needed' } as LeaveApprovalFlow,
  /** Everything that can be long at once, and every kind of approver that has words of its own. */
  long: flow([
    level(person('Muhammad Hafizuddin Shahrul Nizam bin Abdul Rahman Al-Haj', 'CHCE-OPERATIONS-000103', 'Senior Regional Operations and Business Development Manager (Northern Region)'), AINAA),
    level({ type: 'role', role: 'hr_manager' }), level({ type: 'role', role: 'payroll' }), level({ type: 'role', role: 'custom_role' }), level({ type: 'unavailable' }), level(HR),
  ], ['direct_manager', 'manager_manager', 'third_level_manager', 'fourth_level_manager', 'fifth_level_manager', 'department_head', 'business_unit_head']),
} satisfies Record<string, LeaveApprovalFlow>;
