/**
 * 0daeb440 — what the leave settings are busy with, and the sentence that says so. Safe for the browser: the selection panel
 * words it beside HR's own choice, the server actions word it for a page's message (app/admin/leave-config/leave-busy-text.ts).
 *
 * The sentence has to be true. Figures are given only for the reader's own running work; whatever cannot be told is `other`.
 */
export type LeaveSettingsBusy =
  /** The reader's own running work: balances worked out again after a change, or leave added by a run. */
  | { work: 'recalculating' | 'adding'; done: number; total: number }
  /** An Automatic Entitlement Scheduler (board dea9ee30) is on its run. Nobody started it, so it has no figures here. */
  | { work: 'automatic' }
  | { work: 'other' };

/** `t` reads `admin.leaveSettingsBusy`. */
export function leaveBusyWork(t: (key: string, values?: Record<string, number>) => string, busy: LeaveSettingsBusy): string {
  if (busy.work === 'other' || busy.work === 'automatic') return t(busy.work);
  return busy.total > 0 ? t(busy.work, { done: busy.done, total: busy.total }) : t(`${busy.work}NoFigures`);
}
