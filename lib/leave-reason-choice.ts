/**
 * df384f3d (migration 10930) — THE REASON FIELD OF ONE LEAVE TYPE: Required, Optional or Not shown, and which reasons of
 * Settings > Leave Reasons the application form offers for it. Pure, so the settings card, the three application forms and
 * the services answer it alike. The one reader of the stored pair (leave_type.employee_remark_required, reason_shown).
 *
 *  · Required: the employee must choose a reason, from the ones ticked for the leave type. A type that was Required before
 *    any could be ticked offers every active reason until HR ticks some (D3); otherwise nobody could apply.
 *  · Optional: every active reason, or none. Ticks kept from an earlier Required decide nothing.
 *  · Not shown: no field, and nothing is recorded. It wins over the Required flag, whatever wrote the two.
 */
export const LEAVE_REASON_SETTINGS = ['required', 'optional', 'hidden'] as const;
export type LeaveReasonSetting = (typeof LEAVE_REASON_SETTINGS)[number];

export const isLeaveReasonSetting = (value: unknown): value is LeaveReasonSetting =>
  LEAVE_REASON_SETTINGS.some((setting) => setting === value);

/** The two columns a leave type stores for its Reason field. */
export type StoredLeaveReasonSetting = { employeeRemarkRequired: boolean; reasonShown: boolean };

export function leaveReasonSettingOf(type: StoredLeaveReasonSetting): LeaveReasonSetting {
  if (!type.reasonShown) return 'hidden';
  return type.employeeRemarkRequired ? 'required' : 'optional';
}

export const storedLeaveReasonSetting = (setting: LeaveReasonSetting): StoredLeaveReasonSetting =>
  ({ employeeRemarkRequired: setting === 'required', reasonShown: setting !== 'hidden' });

/** What an application form needs to draw the Reason field of one leave type. `reasonIds`: the ticked reasons, switched off
 *  ones included, while the type is Required; empty otherwise. */
export type LeaveReasonRule = { setting: LeaveReasonSetting; reasonIds: readonly string[] };

export const leaveReasonRuleOf = (type: StoredLeaveReasonSetting & { tickedReasonIds: readonly string[] | null }): LeaveReasonRule => {
  const setting = leaveReasonSettingOf(type);
  return { setting, reasonIds: setting === 'required' ? (type.tickedReasonIds ?? []) : [] };
};

/** The reasons the form offers for this leave type, out of the account's active ones, in their order. */
export function offeredLeaveReasons<Reason extends { id: string }>(rule: LeaveReasonRule, active: readonly Reason[]): readonly Reason[] {
  if (rule.setting === 'hidden') return [];
  if (rule.setting === 'optional') return active;
  const ticked = new Set(rule.reasonIds);
  const offered = active.filter((reason) => ticked.has(reason.id));
  return offered.length > 0 ? offered : active;
}

/**
 * Why a choice cannot be saved, or null. Asked by the settings card before it posts and by the service under the lock, so
 * both say the same.
 *  · D1: a leave type is not made Required, and its ticks are not changed, so that no active reason is ticked.
 *  · D3: a type that is Required already and whose ticks stay as they are is never refused, whatever it holds.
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
