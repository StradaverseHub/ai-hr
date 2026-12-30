import type { LeaveWorkflowField } from '@/lib/leave-workflow-order';

/**
 * 86f2a191 — the fourteen fields of "Who it applies to", in the order of the approved picture, each with the key of its name in
 * `attendanceWorkflow`, which names the same things. `null`: Employee(s), named in `leaveApprovalTemplates.workflows.who.employees`.
 * A plain module: the form is a client component and the View page is not.
 */
export const WHO_MAIN_FIELDS = [
  ['departmentIds', 'department'], ['businessUnitIds', 'businessUnit'], ['gradeIds', 'grade'], ['positionIds', 'position'], ['employmentTypes', 'employmentType'], ['employeeIds', null],
] as const satisfies readonly (readonly [LeaveWorkflowField, string | null])[];
export const WHO_MORE_FIELDS = [
  ['orgDivision', 'division'], ['orgBranch', 'branch'], ['orgRegion', 'region'], ['orgLine', 'line'], ['orgSection', 'section'], ['orgTeam', 'team'], ['orgBase', 'base'], ['employmentCategory', 'category'],
] as const satisfies readonly (readonly [LeaveWorkflowField, string])[];
