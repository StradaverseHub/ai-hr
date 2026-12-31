/**
 * df384f3d — THE REASON FIELD OF ONE LEAVE TYPE: Required or Optional, and which reasons of Settings > Leave Reasons the
 * application form offers for it. Pure, so the settings card, the three application forms and the services answer it alike.
 * The one reader of the stored setting (leave_type.employee_remark_required) and of what the ticks mean (leave_type_reason).
 *
 *  · Required: the employee must choose a reason. Optional: the employee may leave it empty.
 *  · Both offer the reasons ticked for the leave type. While none of them is active, both offer every active reason (D1). HR
 *    cannot save Required that way; it is what a type has that was Required before any reason could be ticked.
 *
 * There was a third setting, Not shown, until 11140. Its column (leave_type.reason_shown) is neither read nor written any more.
 */
export const LEAVE_REASON_SETTINGS = ['required', 'optional'] as const;
export type LeaveReasonSetting = (typeof LEAVE_REASON_SETTINGS)[number];

export const isLeaveReasonSetting = (value: unknown): value is LeaveReasonSetting =>
  LEAVE_REASON_SETTINGS.some((setting) => setting === value);

/** The column a leave type stores its setting in. */
export type StoredLeaveReasonSetting = { employeeRemarkRequired: boolean };

export const leaveReasonSettingOf = (type: StoredLeaveReasonSetting): LeaveReasonSetting =>
  (type.employeeRemarkRequired ? 'required' : 'optional');

export const storedLeaveReasonSetting = (setting: LeaveReasonSetting): StoredLeaveReasonSetting =>
  ({ employeeRemarkRequired: setting === 'required' });

/** What an application form needs to draw the Reason field of one leave type. `reasonIds`: the ticked reasons, switched off
 *  ones included. */
export type LeaveReasonRule = { setting: LeaveReasonSetting; reasonIds: readonly string[] };

export const leaveReasonRuleOf = (type: StoredLeaveReasonSetting & { tickedReasonIds: readonly string[] }): LeaveReasonRule =>
  ({ setting: leaveReasonSettingOf(type), reasonIds: type.tickedReasonIds });

/** The reasons the form offers for this leave type, out of the account's active ones, in their order. */
export function offeredLeaveReasons<Reason extends { id: string }>(rule: LeaveReasonRule, active: readonly Reason[]): readonly Reason[] {
  const ticked = new Set(rule.reasonIds);
  const offered = active.filter((reason) => ticked.has(reason.id));
  return offered.length > 0 ? offered : active;
}

/**
 * Why a choice cannot be saved, or null. Asked by the settings card before it posts and by the service under the lock, so
 * both say the same.
 *  · A leave type is not made Required, and the ticks of a Required one are not changed, so that no active reason is ticked.
 *  · A type that is Required already and whose ticks stay as they are is never refused, whatever it holds.
 *  · Optional may have none ticked: then it offers every active reason.
 */
export function leaveReasonChoiceRefusal(p: {
  before: LeaveReasonSetting;
  after: LeaveReasonSetting;
  /** The ticks change with this save. */
  ticksChange: boolean;
  /** The reasons ticked after this save. */
  ticked: readonly { active: boolean }[];
  /** The account has an active reason. */
  anyActive: boolean;
}): 'chooseOne' | 'noneToChoose' | null {
  if (p.after !== 'required' || (p.before === 'required' && !p.ticksChange)) return null;
  if (p.ticked.some((reason) => reason.active)) return null;
  return p.anyActive ? 'chooseOne' : 'noneToChoose';
}
