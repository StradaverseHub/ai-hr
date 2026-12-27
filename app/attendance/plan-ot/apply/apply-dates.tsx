'use client';

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { AttendanceSubmissionButton } from '@/components/attendance-submission-form';
import { plannedOvertimeMinutes } from '@/lib/overtime-duration';
import {
  overtimeDateSelectable,
  overtimeDateTickedAtFirst,
  overtimeOverlap,
  overtimeStartPrefill,
  overtimeTimesFor,
  positionedOvertime,
  shiftEndStart,
  type OvertimeApplicationRow,
  type OvertimeOverlap,
  type OvertimeTimesEdit,
  type OvertimeWindow,
} from '@/lib/overtime-application';
import type { OvertimeRecordSummary } from '@/lib/overtime-records';
import { monthOf } from '@/lib/roster-month';
import { useApplyRefusal } from './apply-form';

/**
 * Board 9f7e15ef, stage 2 — what the person has chosen in the form: the times above, the ticks, and the times of single dates.
 * The fields, the table and the Submit button read it from here, so they cannot show different things.
 *
 * The table's facts come from the server (packs/attendance/overtime-application.ts) and are never worked out here. When Submit
 * is refused the server sends the range again as it stands now, and that takes the place of what the page was drawn with until
 * another range is chosen. A tick belongs to the day as the person saw it (`seen`): when a date has another shift or day type
 * now, it starts again as it would on a fresh page.
 */
export type ApplyMonth = {
  /** YYYY-MM, and how the page writes it. */
  month: string;
  label: string;
  /** Overtime already recorded, plus approved and not yet counted, in this month. */
  committed: OvertimeRecordSummary;
  /** The statutory monthly ceiling in minutes (104 hours). */
  capMinutes: number;
};
export type ApplyDateItem = {
  row: OvertimeApplicationRow;
  selectable: boolean;
  ticked: boolean;
  changed: boolean;
  /** The person typed times on this date itself. */
  edited: boolean;
  window: OvertimeWindow;
  minutes: number | null;
  endsNextDay: boolean;
  followsShift: boolean;
  overlap: OvertimeOverlap | null;
};
type Dates = {
  oneDate: boolean;
  items: ApplyDateItem[];
  ticked: ApplyDateItem[];
  months: readonly ApplyMonth[];
  /** The Start Time above: null while nobody typed in it. */
  typedStart: string | null;
  start: string;
  end: string;
  setStart: (value: string | null) => void;
  setEnd: (value: string) => void;
  toggle: (item: ApplyDateItem) => void;
  edit: (date: string, edit: OvertimeTimesEdit | null) => void;
};
const Context = createContext<Dates | null>(null);
export function useApplyDates(): Dates {
  const dates = useContext(Context);
  if (!dates) throw new Error('The overtime dates render inside <ApplyDatesProvider>.');
  return dates;
}

export function ApplyDatesProvider({ rows: served, months, startAsked, endAsked, children }: {
  rows: OvertimeApplicationRow[];
  months: readonly ApplyMonth[];
  /** AI v2 W2 — the window a chat card asked for (HH:MM), opened by its Edit button: the person's own choice. */
  startAsked?: string;
  endAsked?: string;
  children: ReactNode;
}) {
  const refusal = useApplyRefusal();
  const [taken, setTaken] = useState<{ refusal: typeof refusal; served: typeof served }>({ refusal: null, served });
  if (taken.refusal !== refusal) setTaken({ refusal, served });
  const refused = refusal && taken.refusal === refusal && taken.served === served ? refusal : null;

  // NULL means "the employee has not touched this box", which is not the same as "they emptied it".
  const [typedStart, setStart] = useState<string | null>(startAsked ?? null);
  const [end, setEnd] = useState(endAsked ?? '');
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [edits, setEdits] = useState<Record<string, OvertimeTimesEdit>>({});

  const value = useMemo((): Dates => {
    const rows = refused?.rows ?? served, oneDate = rows.length === 1, prefill = overtimeStartPrefill(rows);
    const first = rows.map((row): ApplyDateItem => {
      const selectable = overtimeDateSelectable(row, oneDate);
      const window = overtimeTimesFor(row, { start: typedStart, end }, prefill, oneDate ? undefined : edits[row.date]);
      const at = positionedOvertime(window, { start: row.shiftStart, end: row.shiftEnd });
      return {
        row, selectable, window,
        ticked: selectable && (oneDate || (ticks[`${row.date}|${row.seen}`] ?? overtimeDateTickedAtFirst(row, oneDate))),
        changed: refused?.changed.includes(row.date) ?? false,
        edited: !oneDate && edits[row.date] !== undefined,
        minutes: plannedOvertimeMinutes(window.start, window.end),
        endsNextDay: at !== null && at.to >= 1440,
        followsShift: !oneDate && typedStart === null && edits[row.date]?.start === undefined && shiftEndStart(row) !== '' && shiftEndStart(row) !== prefill,
        overlap: null,
      };
    });
    const items = first.map((item, i) => {
      const next = first[i + 1];
      return item.ticked ? { ...item, overlap: overtimeOverlap(item.row, item.window, next?.ticked ? { window: next.window, shift: { start: next.row.shiftStart, end: next.row.shiftEnd } } : undefined) } : item;
    });
    return {
      oneDate, items, ticked: items.filter((item) => item.ticked), months, typedStart, start: typedStart ?? prefill, end, setStart, setEnd,
      toggle: (item) => setTicks((was) => ({ ...was, [`${item.row.date}|${item.row.seen}`]: !item.ticked })),
      edit: (date, edit) => setEdits(({ [date]: own, ...others }) => (edit === null ? others : { ...others, [date]: { ...own, ...edit } })),
    };
  }, [refused, served, months, typedStart, end, ticks, edits]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

/** The minutes the ticked dates add to one month. */
export const minutesInMonth = (ticked: readonly ApplyDateItem[], month: string) =>
  ticked.filter((item) => monthOf(item.row.date) === month).reduce((sum, item) => sum + (item.minutes ?? 0), 0);

/** Says how many dates it sends. Its width does not follow the number, so Cancel beside it stays where it is. */
export function ApplySubmitButton({ available }: { available: boolean }) {
  const t = useTranslations('me');
  const { oneDate, ticked } = useApplyDates();
  return (
    <AttendanceSubmissionButton type="submit" size="sm" className="min-w-36 shrink-0 tabular-nums" disabled={!available || ticked.length === 0}>
      {oneDate ? t('otSubmitPlan') : t('otRangeSubmit', { count: ticked.length })}
    </AttendanceSubmissionButton>
  );
}
