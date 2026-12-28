/**
 * Board ff39792c — how a leave type looks on the Leave Calendar: the colour HR chose for it (Leave Settings > Leave types),
 * from the same seven as everywhere else (lib/leave-visual.ts). A type without a colour keeps the page's own neutral look: no
 * colour is made up for it. The code beside the name says the type as well, so the colour is never the only sign.
 *
 * `entry` is the text and the tint of a bar, `edge` the solid line at its start, `mark` the small square of the key and the
 * lists. test/leave-calendar-ff39792c-rendered.test.ts measures the text of every one at 4.5:1 and the marks at 3:1, light and dark.
 */
import { LEAVE_COLORS, isLeaveColorToken, type LeaveColorToken } from '@/lib/leave-visual';

export type CalendarColor = { entry: string; edge: string; mark: string };

const SOLID: Record<LeaveColorToken, Omit<CalendarColor, 'entry'>> = {
  blue: { edge: 'border-l-sky-700 dark:border-l-sky-300', mark: 'bg-sky-700 dark:bg-sky-300' },
  green: { edge: 'border-l-emerald-700 dark:border-l-emerald-300', mark: 'bg-emerald-700 dark:bg-emerald-300' },
  orange: { edge: 'border-l-amber-700 dark:border-l-amber-300', mark: 'bg-amber-700 dark:bg-amber-300' },
  purple: { edge: 'border-l-violet-700 dark:border-l-violet-300', mark: 'bg-violet-700 dark:bg-violet-300' },
  red: { edge: 'border-l-rose-700 dark:border-l-rose-300', mark: 'bg-rose-700 dark:bg-rose-300' },
  teal: { edge: 'border-l-teal-700 dark:border-l-teal-300', mark: 'bg-teal-700 dark:bg-teal-300' },
  grey: { edge: 'border-l-slate-600 dark:border-l-slate-300', mark: 'bg-slate-600 dark:bg-slate-300' },
};
const PLAIN: CalendarColor = { entry: 'bg-muted text-foreground', edge: 'border-l-foreground/60', mark: 'bg-foreground/60' };

export const calendarColor = (color: string | null | undefined): CalendarColor =>
  color && isLeaveColorToken(color) ? { entry: LEAVE_COLORS[color].chip, ...SOLID[color] } : PLAIN;
