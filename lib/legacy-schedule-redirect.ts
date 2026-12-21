/** Fixed legacy Schedule destinations. Feedback is text, never a navigation authority. */
import {
  SCHEDULE, COMPANY_POLICY, ATTENDANCE_SETTINGS, STATUTORY_OVERTIME, REGISTERED_DEVICES,
  COMPANY_POLICY_ANCHOR, WORK_SCHEDULE_OVERTIME_ANCHOR,
} from '../app/admin/attendance-policy/schedule-panel';

export type LegacyScheduleFeedback = Readonly<Record<string, string | readonly string[] | undefined>>;
const targets = new Map([
  ['#' + COMPANY_POLICY_ANCHOR, COMPANY_POLICY],
  // a7d320fa — the page these three opened is removed; each opens the screen that holds its content now.
  ['#' + WORK_SCHEDULE_OVERTIME_ANCHOR, ATTENDANCE_SETTINGS],
  ['#overtime-rates', STATUTORY_OVERTIME],
  ['#backup-shift-coverage', COMPANY_POLICY],
  ['#registered-devices', REGISTERED_DEVICES],
]);
const MAX_FEEDBACK_LENGTH = 1024;

/** First duplicate wins, matching URLSearchParams.get and the app's feedback consumer.
 * Empty, oversized or control-character values are omitted, rather than truncated into another message.
 * Unknown parameters, including returnTo/target/auth values, never cross the redirect.
 */
function feedbackQuery(input: URLSearchParams | LegacyScheduleFeedback): string {
  const result = new URLSearchParams();
  for (const key of ['error', 'toast'] as const) {
    const raw = input instanceof URLSearchParams
      ? input.get(key)
      : Object.prototype.hasOwnProperty.call(input, key) ? input[key] : undefined;
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value === 'string' && value.trim() && value.length <= MAX_FEEDBACK_LENGTH && !/[\u0000-\u001f\u007f]/.test(value)) result.set(key, value);
  }
  return result.toString();
}

export function legacyScheduleAnchorRedirect(anchor: string, input: URLSearchParams | LegacyScheduleFeedback = {}): string | null {
  const target = targets.get(anchor);
  if (!target) return null;
  const query = feedbackQuery(input);
  // Attendance Settings is a page of cards: the removed card has no element there to land on.
  return target + (query ? '?' + query : '') + (target === ATTENDANCE_SETTINGS ? '' : anchor);
}

/** a7d320fa — the removed Work Schedule & Overtime Rates address: its first part, the overtime rates, in Payroll. */
export function removedWorkScheduleOvertimeRedirect(input: LegacyScheduleFeedback = {}): string {
  return legacyScheduleAnchorRedirect('#overtime-rates', input)!;
}

/** Old server address has no request fragment; retain its existing canonical default anchor. */
export function legacyWorkScheduleRedirect(input: LegacyScheduleFeedback = {}): string {
  return legacyScheduleAnchorRedirect('#' + WORK_SCHEDULE_OVERTIME_ANCHOR, input)!;
}

/** Root feedback waits for this exact alias to forward, so navigation does not compete or toast twice. */
export function hasPendingLegacyScheduleRedirect(pathname: string, anchor: string): boolean {
  return pathname === SCHEDULE && targets.has(anchor);
}

/** Preserve only a known card fragment at its fixed destination during feedback cleanup. */
export function legacyScheduleDestinationHash(pathname: string, anchor: string): string {
  return targets.get(anchor) === pathname ? anchor : '';
}
