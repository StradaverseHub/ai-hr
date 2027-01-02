import { assertWindow, type Policy } from './model';

/** The Grade H parts with a window of their own. */
export type GradehWindow = 'gradeh_kpi' | 'gradeh_lm' | 'gradeh_ack' | 'gradeh_hod_pot' | 'gradeh_hod_perf' | 'gradeh_buceo';

/**
 * Why a Grade H part is shut, in words, or null while it is open. Every Grade H page and submit asks here.
 * Stricter than `assertWindow`: a cycle opens by date, so a part with no opening date has not opened.
 * The line manager's part goes by `partDates` alone: a cycle set up before it had dates keeps it open.
 */
export function gradehWindowShut(policy: Pick<Policy, 'windows' | 'opensByDate' | 'kind'>, cell: GradehWindow, now = new Date()): string | null {
  try {
    assertWindow(policy, cell, now);
  } catch (error) {
    return error instanceof Error ? error.message : 'This step is closed.';
  }
  return cell === 'gradeh_lm' || policy.windows[cell]?.opensAt ? null : 'This step has not opened yet.';
}
