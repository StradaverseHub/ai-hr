'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * 66b9acc6 (stage 1) — the Holiday Group page's tick list, ONE SECTION PER YEAR.
 *
 * The list used to be one long table with every holiday of every year in it. It is now grouped by the year of the
 * holiday date, oldest year first; each year folds open and shut, says "8 of 14 selected", and has its own Select
 * all / Deselect all. Those two buttons are CLIENT-SIDE HELPERS ONLY: they set the ticks of that year's rows and
 * nothing else, and the form still posts exactly what it posted before — one `holidayIds` per ticked holiday row —
 * to the same createHolidayGroupAction / updateHolidayGroupAction, so the service and the junction table are
 * unchanged (ticks are stored per holiday, which is what keeps one year's choices from touching another's, and why
 * a newly loaded year arrives unticked).
 *
 * THE POSTED FIELDS LIVE OUTSIDE THE FOLDING SECTIONS. A folded year must still save its ticks, so the visible
 * checkboxes carry no name; one hidden `holidayIds` input per ticked row id is rendered at the root, always mounted
 * (the MultiSelectPopover form contract, components/ui/multi-select-popover.tsx).
 *
 * A HOLIDAY FOR SEVERAL STATES IS ONE LINE (2f9fa1de: one row per state tied by holiday_set_id). Its tick box ticks
 * or unticks every row of the set. A set that is only PARTLY ticked (possible from the old flat list) shows as
 * indeterminate and, until someone clicks it, posts exactly the rows that were ticked — nothing selected before is
 * dropped by opening and saving the page.
 *
 * 66b9acc6 (stage 2) — A YEAR IS WHAT IS TICKED IN IT. A year with nothing ticked is not set up: it says so and names
 * what its employees follow meanwhile (the group's older automatic rule, owner decision D1), and the moment one box
 * is ticked that text goes, because saving makes the year exactly its ticks. A year with ticks but fewer than 11
 * public holiday dates carries the s.60D warning (it does not block saving).
 *
 * Presentation only: every word arrives translated from the server form (components/holiday-group-form.tsx).
 */

export type HolidayGroupPickerLine = {
  /** Stable key: the set id, or the row id for a set of one. */
  key: string;
  /** Every holiday row id of the set, in listHolidays order. */
  ids: string[];
  holidayDate: string;
  name: string;
  /** "National", the states of the set, or a company / holiday-group scope — resolved on the server. */
  scopeLabel: string;
  typeLabel: string;
  /** 66b9acc6 (stage 2) — a Public Holiday line: counts toward the s.60D minimum of 11 dates a year. */
  isPublic?: boolean;
};

export type HolidayGroupPickerYear = { year: string; lines: HolidayGroupPickerLine[] };

export type HolidayGroupPickerLabels = {
  selectCol: string;
  dateCol: string;
  holidayNameCol: string;
  nationalStateCol: string;
  typeCol: string;
  selectAll: string;
  deselectAll: string;
  /** "{selected} of {total} selected" with both placeholders left in; filled here. */
  selectedOfTemplate: string;
  /** "Select all holidays of {year}" etc. — accessible names for the year buttons, placeholder filled here. */
  selectAllYearTemplate: string;
  deselectAllYearTemplate: string;
  /** 66b9acc6 (stage 2) — shown on a year with nothing ticked: "Not set up yet: employees follow …". */
  notSetUp?: string;
  /** "Only {count} public holidays are ticked for {year} …" with both placeholders left in; filled here. */
  fewPublicTemplate?: string;
};

/** s.60D: at least 11 gazetted public holidays a year. */
export const MINIMUM_PUBLIC_HOLIDAYS = 11;

export function HolidayGroupYearPicker({
  years,
  initialSelectedIds,
  defaultOpenYears,
  labels,
}: {
  years: readonly HolidayGroupPickerYear[];
  initialSelectedIds: readonly string[];
  defaultOpenYears: readonly string[];
  labels: HolidayGroupPickerLabels;
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(initialSelectedIds));
  const [open, setOpen] = useState<Set<string>>(() => new Set(defaultOpenYears));

  const setIds = (ids: readonly string[], on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });

  // Posted in a stable order (the lines' order), whatever order they were ticked in.
  const posted = useMemo(
    () => years.flatMap((y) => y.lines.flatMap((l) => l.ids)).filter((id) => selected.has(id)),
    [years, selected],
  );
  // A ticked id that is no longer on the list (cannot happen from the page today) is still posted, never dropped.
  const offList = useMemo(() => {
    const listed = new Set(years.flatMap((y) => y.lines.flatMap((l) => l.ids)));
    return [...selected].filter((id) => !listed.has(id));
  }, [years, selected]);

  return (
    <div data-testid="holiday-group-years">
      {[...posted, ...offList].map((id) => (
        <input key={id} type="hidden" name="holidayIds" value={id} />
      ))}
      <div className="divide-y divide-border">
        {years.map((y) => {
          const yearIds = y.lines.flatMap((l) => l.ids);
          const picked = y.lines.filter((l) => l.ids.some((id) => selected.has(id))).length;
          const isOpen = open.has(y.year);
          const panelId = `holiday-group-year-${y.year}`;
          const publicDates = new Set(
            y.lines.filter((l) => l.isPublic && l.ids.some((id) => selected.has(id))).map((l) => l.holidayDate),
          ).size;
          return (
            <section key={y.year} data-testid={`holiday-group-year-${y.year}`} aria-label={y.year}>
              <div className="flex flex-wrap items-center gap-3 bg-muted/30 px-4 py-2.5">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() =>
                    setOpen((prev) => {
                      const next = new Set(prev);
                      if (next.has(y.year)) next.delete(y.year);
                      else next.add(y.year);
                      return next;
                    })
                  }
                  className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-foreground"
                >
                  <ChevronDown
                    aria-hidden
                    className={cn('size-4 text-muted-foreground transition-transform', !isOpen && '-rotate-90')}
                  />
                  {y.year}
                </button>
                <span className="text-xs text-muted-foreground" data-testid="holiday-group-year-count">
                  {labels.selectedOfTemplate.replace('{selected}', String(picked)).replace('{total}', String(y.lines.length))}
                </span>
                <div className="ml-auto flex items-center gap-3 text-xs">
                  <button
                    type="button"
                    aria-label={labels.selectAllYearTemplate.replace('{year}', y.year)}
                    onClick={() => setIds(yearIds, true)}
                    className="cursor-pointer font-medium text-primary hover:underline"
                  >
                    {labels.selectAll}
                  </button>
                  <button
                    type="button"
                    aria-label={labels.deselectAllYearTemplate.replace('{year}', y.year)}
                    onClick={() => setIds(yearIds, false)}
                    className="cursor-pointer font-medium text-muted-foreground hover:text-foreground hover:underline"
                  >
                    {labels.deselectAll}
                  </button>
                </div>
              </div>
              {picked === 0 && labels.notSetUp ? (
                <p className="px-4 py-2 text-xs text-muted-foreground" data-testid="holiday-group-year-not-set-up">
                  {labels.notSetUp}
                </p>
              ) : picked > 0 && publicDates < MINIMUM_PUBLIC_HOLIDAYS && labels.fewPublicTemplate ? (
                <p
                  role="status"
                  className="px-4 py-2 text-xs text-amber-700 dark:text-amber-400"
                  data-testid="holiday-group-year-few-public"
                >
                  {labels.fewPublicTemplate.replace('{count}', String(publicDates)).replace('{year}', y.year)}
                </p>
              ) : null}
              <div id={panelId} hidden={!isOpen} className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-muted/40 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      <th className="w-16 px-4 py-2">{labels.selectCol}</th>
                      <th className="px-4 py-2">{labels.dateCol}</th>
                      <th className="px-4 py-2">{labels.holidayNameCol}</th>
                      <th className="px-4 py-2">{labels.nationalStateCol}</th>
                      <th className="px-4 py-2">{labels.typeCol}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {y.lines.map((l) => (
                      <PickerRow key={l.key} line={l} selected={selected} onToggle={setIds} />
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function PickerRow({
  line,
  selected,
  onToggle,
}: {
  line: HolidayGroupPickerLine;
  selected: ReadonlySet<string>;
  onToggle: (ids: readonly string[], on: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const count = line.ids.filter((id) => selected.has(id)).length;
  const all = count === line.ids.length;
  const some = count > 0 && !all;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some;
  }, [some]);
  const boxId = `holiday-group-line-${line.key}`;
  return (
    <tr>
      <td className="px-4 py-2">
        <input
          ref={ref}
          id={boxId}
          type="checkbox"
          checked={all}
          aria-checked={some ? 'mixed' : all}
          onChange={() => onToggle(line.ids, !all)}
          className="size-4"
          data-holiday-ids={line.ids.join(',')}
        />
      </td>
      <td className="whitespace-nowrap px-4 py-2 font-mono tabular-nums text-muted-foreground">{line.holidayDate}</td>
      <td className="px-4 py-2 font-medium text-foreground">
        <label htmlFor={boxId} className="cursor-pointer">
          {line.name}
        </label>
      </td>
      <td className="px-4 py-2 text-muted-foreground" data-testid="holiday-group-line-scope">
        {line.scopeLabel}
      </td>
      <td className="whitespace-nowrap px-4 py-2 text-muted-foreground">{line.typeLabel}</td>
    </tr>
  );
}
