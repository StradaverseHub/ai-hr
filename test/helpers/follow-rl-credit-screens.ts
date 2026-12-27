/** b3a88b4c — a fictional Replacement Leave type as the leave type screens receive it, for the DOM and browser tests. */
import type { LeaveTypeTabsData } from '../../app/admin/leave-config/types/leave-type-tabs';

export const RL = '0aaaaaaa-0000-4000-8000-0000b3a88b4c';

export const replacementLeaveType = (over: Partial<LeaveTypeTabsData> = {}): LeaveTypeTabsData => ({
  id: RL, name: 'Replacement Leave', code: 'REPLACEMENT', description: null, paid: true, aiSensitive: false, eligibility: null, durations: null, requiresDocument: false, mandatoryAfterDays: null,
  allowedMimeTypes: null, maxDocBytes: 10 * 1024 * 1024, employeeRemarkRequired: false, hrRemarkRequired: false, backdatingLimitDays: null, maxDaysPerLeaveYear: null, maxDaysPeriod: null,
  maxConsecutiveDays: null, maxConsecutiveUnit: null, minAdvanceDays: null, minAdvanceDayType: null, customMessages: null, dayTypeInclusion: null, color: null, icon: null, leaveUnit: 'day',
  yearCycleOverride: null, probationEligibility: null, role: 'replacement', counting: 'working_days', perDateApproval: false, duplicateApplicationPolicy: 'allow', overrideRules: null,
  allowNegativeBalance: false, maxNegativeBalance: null, balanceSourceTypeId: null, allowUnpaidLeave: false, employeeCancelApproved: false, cancelNoticeDays: 0, cancelAutoApprove: false,
  cancelNotify: false, sendToPayroll: false, rules: {}, ...over,
});
