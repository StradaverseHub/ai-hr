'use client';

import { ActionButton } from '@/components/ui/action-button';
/**
 * The MONTHLY roster grid (item 23390097) — employees down, every date of the month across.
 *
 * It replaces the seven-day window that came before it. What did NOT change: pick a "brush" (a shift, a
 * rest day, or Clear) from the legend and click a cell to assign it; each click calls a server action and
 * optimistically updates. What is new:
 *
 *   · one column per DATE of the chosen month, horizontally scrollable, with the employee and their
 *     occupation pinned to the left and Saturday+Sunday tinted;
 *   · cells print the shift's short CODE (RD for a rostered rest day, OFF for a day the usual shift does
 *     not work) instead of the shift's long name — a 48-character name cut off mid-word told nobody
 *     anything;
 *   · an un-rostered date shows the person's USUAL shift in grey, so the month reads as covered without
 *     rostering every day by hand. The precedence is lib/roster-month.ts's, which mirrors the engine's;
 *   · an Edit link per row opens that person's month on ITS OWN SCREEN (a57f0584 rev 2 — see below);
 *   · a date today or earlier prompts the administrator to confirm before it saves;
 *   · 274894d1 — a rest day that moves a public holiday asks first, with the new date. That question and the
 *     past-date one are ONE dialog (components/roster-replacement-dialog.tsx). A cell with a public holiday or a
 *     replacement public holiday near it is painted once the server has saved it; every other cell is painted
 *     first, as before, and put back in the rare case that the server asks.
 *
 * WHO MAY CHANGE ANYTHING: only an HR administrator, and the grid now says so instead of implying
 * otherwise. Writing roster_assignment requires app.can_admin_employment → app.is_admin_for, so a
 * supervisor's write is refused by ROW-LEVEL SECURITY (PostgresError 42501) before any application check
 * runs. An earlier shape of this component greyed today-and-earlier for a supervisor and left tomorrow
 * onward CLICKABLE — a positive promise the database refuses; clicking tomorrow produced a toast carrying
 * a raw `Failed query: insert into "roster_assignment" …`. A supervisor now gets the month as READ-ONLY
 * TEXT — no brush, no bulk toolbar, no row Edit, no clickable cells — with one line saying a supervisor
 * views the roster and an HR administrator changes it. Widening that right is an RLS decision, not a
 * screen decision.
 *
 * THE s.59 CHECK CHANGED SHAPE, and it had to. The weekly grid asked "does EVERY visible day carry a
 * shift?" — on a 31-column month that is almost never true, so the warning would have silently stopped
 * firing at exactly the moment the screen got bigger. It is now the rolling any-seven-consecutive-days
 * form in lib/roster-month.ts#breachesRestDayRule.
 *
 * ── a57f0584 REV 2 — WHY THE PINNED BLOCK LOOKS DIFFERENT ──────────────────────────────────────────
 *
 * 1. THE OVERLAP WAS OURS, and it is the f728826a family: an offset derived from a width that nothing
 *    enforced. Every `<th>` took `sty(k)` — left + width + minWidth and NO maxWidth — while only some
 *    `<td>`s took `styTrunc(k)`. On a `border-collapse` table with no `table-layout`, a heading wider
 *    than its declared width GROWS the column, while every sticky `left` after it stays at the PINNED_W
 *    arithmetic; the frozen columns then paint on top of one another. It showed up while scrolling
 *    sideways and changed with the window size, which is why it read as a scrolling bug.
 *
 *    THE FIX IS THREE THINGS, and each of them alone is insufficient:
 *      · ONE accessor. `sty` and `styTrunc` are gone; `pinnedLayout().col()` is the only way to get a
 *        pinned cell's geometry and it always returns width, minWidth AND maxWidth (the f728826a
 *        three-way pin — a bare `width` is advisory on an auto-layout table). Header and body cannot
 *        take different halves of the contract because there are no longer two halves to take.
 *      · `table-layout: fixed` + a `<colgroup>` built from the SAME PINNED_W / DATE_W numbers, so the
 *        declared width is the used width and content can no longer widen a column at all.
 *      · `truncate` on every pinned cell INCLUDING the headings, so an over-long heading clips inside
 *        its own column instead of demanding room. A locale is what makes a heading long: "Employee"
 *        is eight characters in en and considerably more in ta and th.
 *
 * 2. ONE EMPLOYEE CELL. Employee No and Employee Name were two pinned columns saying one thing; they are
 *    now `AARON AZIZ (X003)` in a single cell. PINNED_W plus the two ORDER arrays remain the single
 *    source of the geometry, so this is ONE entry, not two.
 *    ⚠️ The parenthesised-code-AFTER-the-name order is the reporter's own words for this screen, and it
 *    runs the other way from `components/ui#EmployeeName` (38668d9b: id first, no brackets). The shared
 *    component is deliberately NOT used here for that reason; if the convention is ever reconciled, this
 *    is the call site that has to change with it.
 *
 * 3. COMPANY AND DEPARTMENT ARE GONE FROM THE ROSTER. ⚠️ THIS REVERSES r322's OWN PLAN, which said "A
 *    Company column appears whenever more than one company is on screen" — the reporter has since asked
 *    for both columns out. They are removed from PINNED_W and from both ORDER arrays rather than left as
 *    dead keys, because a key nothing renders is an offset nobody can check. `RosterMonthEmployee` keeps
 *    company / companyId (core/roster.ts): that read is shared with the export, whose columns are a
 *    separate decision nobody has asked about. A roster spanning every company no longer says whose
 *    employee a row is — the Company FILTER is the answer, and the plan said so before this was built.
 */
import { useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { paginateRows } from '@/lib/pagination';
import { ClientPager, useClientPageQuery } from '@/components/client-pager';

import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { assignCellAction, bulkAssignAction } from '@/app/roster/actions';
import { waitForRosterBulkJob } from '@/lib/roster-bulk-job-poll';
import { ROSTER_WRITE_FAILED } from '@/lib/roster-bulk-job';
import { useRosterReplacementQuestion } from '@/components/roster-replacement-dialog';
import { useRosterChangeFeedback } from '@/components/roster-replacement-feedback';
import type { RosterReplacementRow } from '@/lib/roster-replacement';
import { RosterLegend } from '@/components/roster-legend';
import { EmployeeCode } from '@/components/ui';
import { dayReferenceText, dayUsedText } from '@/lib/day-type-text';
import { shiftChipClass, shiftChipStyle } from '@/lib/shift-visual';
import {
  ROSTER_TEMPLATE_ID_COLUMNS,
  breachesRestDayRule,
  cellKey,
  rosterCellLabel,
  isWeekendDate,
  resolveRosterCell,
  shiftCodeOf,
  rosterDayUse,
  type AssignedCell,
  type ResolvedCell,
  type RosterHoliday,
  type UsualShift,
} from '@/lib/roster-month';

/** 6340aecb — `color` is the shift's own DISPLAY-ONLY colour token (lib/shift-visual.ts). OPTIONAL, and
 *  ABSENT/NULL IS THE LOAD-BEARING CASE: a shift with no colour keeps the rotating position-keyed palette
 *  below, so a roster whose shifts have never been coloured renders exactly as it does today. */
export type ShiftLite = {
  id: string;
  code: string | null;
  name: string;
  startTime: string | null;
  endTime: string | null;
  color?: string | null;
};
/** a57f0584 rev 2 — `department` and `company` are NOT on this type any more. The grid stopped drawing
 *  those columns, and a field the grid cannot render is a field the page would keep serialising into the
 *  RSC payload for nothing. The columns the EXPORT and the Excel template need are read from
 *  `RosterMonthEmployee`, which still carries all four. */
export type GridEmployee = {
  employmentId: string;
  name: string;
  code?: string | null;
  occupation?: string | null;
};
export type GridDate = { iso: string; dow: string; day: string };
type Brush = string; // shiftId | 'rest' | 'clear'

/** The AUTOMATIC palette: a shift with no configured colour is tinted by its POSITION in the list, which
 *  is what every shift on this screen has always been. 6340aecb only renamed it — the entries, the order
 *  and the modulo are untouched, so an uncoloured roster is pixel-identical to before. */
const AUTO_SHIFT_COLORS = [
  'bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-300',
  'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300',
  'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300',
  'bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300',
  'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300',
  'bg-violet-100 text-violet-800 dark:bg-violet-500/20 dark:text-violet-300',
];

const hhmm = (t:string|null) => t?.slice(0,5)??'—';

/**
 * The pinned block. Widths are explicit because sticky columns need a known left offset each, and THIS
 * OBJECT IS THE ONLY PLACE ANY OF THOSE NUMBERS IS WRITTEN — the offsets are the running sum of it and
 * the `<colgroup>` is built from it, so the three can never disagree (f728826a).
 *
 * a57f0584 rev 2: `no` + `name` merged into `employee`; `company` and `dept` removed outright.
 */
const PINNED_W = { check: 36, employee: 248, occ: 132, edit: 60 } as const;
type PinnedKey = keyof typeof PINNED_W;
const EDIT_ORDER: PinnedKey[] = ['check', 'employee', 'occ', 'edit'];
/** Read-only drops the two columns that exist only in order to change something. */
const VIEW_ORDER: PinnedKey[] = ['employee', 'occ'];
/** a57f0584 rev 2 — wider than the 78 it was, because a date heading now reads "01 Sep" rather than
 *  "01/09", and in ta / th / vi the localised short month is longer again. */
const DATE_W = 88;
const HEAD_CLS = 'truncate bg-muted px-2 py-2 text-left text-[11px] font-medium uppercase tracking-wide';
const CELL_MUTED = 'truncate bg-background px-2 py-1.5 text-xs text-muted-foreground';

type DayContext = Record<string, RosterHoliday & { approvedLeave?: 'full_day' | 'part_day' }>;
const NO_CONTEXT: DayContext = {};
/** 274894d1 — this many days either side of a cell are looked at for a public holiday before it is painted ahead of the server. It is
 *  only a guess about what to draw first; whether a public holiday moves is the server's answer, always. */
const HOLIDAY_REACH = 7;

/**
 * Sticky left offsets, recomputed rather than constant because the read-only grid has fewer columns.
 *
 * ONE ACCESSOR, ON PURPOSE (a57f0584 rev 2). There used to be two — `sty` without a maxWidth and
 * `styTrunc` with one — and the headers took the first while the body took the second. That drift IS the
 * overlap: the heading grew its column and every `left` after it stayed where the arithmetic put it. A
 * single `col()` that always pins width three ways makes the two halves unable to disagree, and
 * test/a57f0584-roster-rev2.test.ts asserts that no second accessor comes back.
 */
function pinnedLayout(canEdit: boolean) {
  const order = canEdit ? EDIT_ORDER : VIEW_ORDER;
  const left = {} as Record<PinnedKey, number>;
  let x = 0;
  for (const k of order) {
    left[k] = x;
    x += PINNED_W[k];
  }
  return {
    width: x,
    order,
    col: (k: PinnedKey) => ({ left: left[k], width: PINNED_W[k], minWidth: PINNED_W[k], maxWidth: PINNED_W[k] }),
  };
}

export function RosterGrid({
  dates,
  employees,
  shifts,
  initial,
  dayContext = NO_CONTEXT,
  usual,
  isAdmin,
  today,
  editQuery,
  serverPaged = false,
}: {
  dates: GridDate[];
  employees: GridEmployee[];
  shifts: ShiftLite[];
  initial: Record<string, AssignedCell>;
  dayContext?: DayContext;
  /** employmentId → the person's usual (default) shift, for the grey ghost cells. */
  usual: Record<string, UsualShift>;
  /** HR administrator. THE ONLY ROLE THAT MAY CHANGE ANYTHING HERE — see the file header. False renders
   *  the whole month read-only rather than offering cells whose write RLS refuses. */
  isAdmin: boolean;
  today: string;
  /** a57f0584 rev 2 — the roster's own query string (month + filters), so Edit opens on the same month
   *  and Back returns to the same narrowing. A STRING and not a href-builder: a server component may hand
   *  a client island data or a server action, never an ordinary function. */
  editQuery: string;
  /** The server already bounded employees and cell facts; never slice this page again. */
  serverPaged?: boolean;
}) {
  const t = useTranslations('roster');
  const tDay = useTranslations('dayType');
  const tJob = useTranslations('bulkJobs.roster');
  const [cells, setCells] = useState<Record<string, AssignedCell>>(initial);
  const [brush, setBrush] = useState<Brush>(shifts[0]?.id ?? 'rest');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [rosterPending, startTx] = useTransition();
  const router = useRouter();
  const { run, dialog } = useRosterReplacementQuestion();
  const { tellNotes, tellFailure } = useRosterChangeFeedback();
  /** Cells whose change is on its way, with the brush. The second press of a double click ends here. */
  const underWay = useRef(new Map<string, Brush>());
  /** Cells that wait for the server before they are painted. */
  const [checking, setChecking] = useState<ReadonlySet<string>>(new Set());
  const bulkUnderWay = useRef(false);
  /** Replacement public holidays given, moved or taken back on this screen, until the page is read again. */
  const [moved, setMoved] = useState<{ base: DayContext; days: Record<string, RosterHoliday> }>({ base: dayContext, days: {} });
  const holidayOf = (key: string): RosterHoliday | undefined => (moved.base === dayContext ? moved.days[key] : undefined) ?? dayContext[key];

  const shiftById = useMemo(() => new Map(shifts.map((s) => [s.id, s])), [shifts]);
  const shiftIndex = (id: string) => shifts.findIndex((s) => s.id === id);
  // 6340aecb — the shift's OWN colour wins on the Duty Roster (the reporter's point 7); a shift that has
  // never been given one falls back to the automatic position palette, i.e. today's appearance. An
  // unrecognised stored token also falls back rather than rendering an unstyled cell — shiftChipClass
  // returns null for anything outside the closed palette.
  const shiftColor = (id: string) =>
    shiftChipClass(shiftById.get(id)?.color) ?? AUTO_SHIFT_COLORS[Math.max(0, shiftIndex(id)) % AUTO_SHIFT_COLORS.length];
  const codeOf = (id: string) => shiftCodeOf(shiftById.get(id));
  const cellFromBrush = (br: Brush): AssignedCell =>
    br === 'rest' ? { kind: 'rest' } : br === 'clear' ? null : { kind: 'shift', shiftId: br };

  const resolve = (employmentId: string, iso: string): ResolvedCell =>
    resolveRosterCell(iso, cells[cellKey(employmentId, iso)] ?? null, usual[employmentId] ?? null);

  /** Only an HR administrator can change the roster AT ALL — the database, not this flag, is the guard. */
  const canEdit = isAdmin;
  const isPast = (iso: string) => iso <= today;
  const isHoliday = (key: string) => { const holiday = holidayOf(key); return !!holiday?.publicHoliday || !!holiday?.replacementHoliday; };
  const nearHoliday = (employmentId: string, iso: string) => {
    const at = dates.findIndex((d) => d.iso === iso);
    return dates.slice(Math.max(0, at - HOLIDAY_REACH), at + HOLIDAY_REACH + 1).some((d) => isHoliday(cellKey(employmentId, d.iso)));
  };
  const showMoved = (rows: readonly RosterReplacementRow[]) => {
    if (rows.length === 0) return;
    setMoved((m) => {
      const days = { ...(m.base === dayContext ? m.days : {}) };
      const change = (employmentId: string, iso: string, facts: RosterHoliday) => {
        const key = cellKey(employmentId, iso), { publicHoliday, movedTo, replacementHoliday } = days[key] ?? dayContext[key] ?? {};
        days[key] = { publicHoliday, movedTo, replacementHoliday, ...facts };
      };
      // One holiday can take the day another one leaves: first every day that is given up, then every new one.
      for (const row of rows) {
        if (row.from) change(row.employmentId, row.from, { replacementHoliday: undefined });
        change(row.employmentId, row.holidayDate, { movedTo: row.to ?? undefined });
      }
      for (const row of rows) if (row.to) change(row.employmentId, row.to, { replacementHoliday: true });
      return { base: dayContext, days };
    });
  };

  /**
   * One cell. A date today or earlier has always asked before it is overwritten (requirement 9: it has probably been
   * attended); 274894d1 made that question part of the one dialog and replaced `window.confirm`.
   *
   * WHAT IS PAINTED WHEN. Such a date, and a cell with a public holiday near it, is painted after the server answered.
   * Everything else is painted at once and saved behind it. Whatever goes wrong, the cell shows what it showed before.
   */
  const paint = (employmentId: string, iso: string) => {
    if (!canEdit) return;
    const key = cellKey(employmentId, iso);
    const past = isPast(iso) ? 1 : 0;
    const waits = past > 0 || nearHoliday(employmentId, iso);
    const before = underWay.current.get(key);
    if (before !== undefined && (waits || before === brush)) return;
    underWay.current.set(key, brush);
    const prev = cells[key] ?? null;
    const show = () => setCells((c) => ({ ...c, [key]: cellFromBrush(brush) }));
    const undo = () => setCells((c) => ({ ...c, [key]: prev }));
    const answered = () => setChecking((c) => { const n = new Set(c); n.delete(key); return n; });
    const end = () => { if (underWay.current.get(key) === brush) underWay.current.delete(key); answered(); };
    // Whether the cell shows the new day already. Its answer paints or takes back only its own press, never a later one's.
    let painted = !waits;
    if (painted) show();
    else setChecking((c) => new Set(c).add(key));
    startTx(() =>
      run({
        rest: brush === 'rest',
        past,
        ask: past > 0,
        post: (answer) => assignCellAction({ employmentId, shiftDate: iso, brush, ...answer }),
        asked: () => { if (painted) undo(); painted = false; answered(); },
        cancelled: end,
        settled: (r) => {
          end();
          if (!r.ok) {
            if (painted) undo();
            toast.error(r.error);
            return;
          }
          if (!painted) show();
          showMoved(r.rows ?? []);
          tellNotes(r.notes ?? []);
        },
        failed: (error) => {
          end();
          if (painted) undo();
          tellFailure(error);
        },
      }),
    );
  };

  const applyBulk = () => {
    if (!canEdit || selected.size === 0 || bulkUnderWay.current) return;
    bulkUnderWay.current = true;
    const empIds = [...selected];
    const isoDates = dates.map((d) => d.iso);
    const past = isoDates.filter(isPast).length;
    const waits = past > 0 || empIds.some((e) => isoDates.some((d) => isHoliday(cellKey(e, d))));
    const snapshot = cells;
    const show = () =>
      setCells((c) => {
        const n = { ...c };
        for (const e of empIds) for (const d of isoDates) n[cellKey(e, d)] = cellFromBrush(brush);
        return n;
      });
    const undo = () => setCells(snapshot);
    const end = () => { bulkUnderWay.current = false; };
    let painted = !waits;
    if (painted) show();
    startTx(() =>
      run({
        rest: brush === 'rest',
        past,
        ask: past > 0,
        post: (answer) => bulkAssignAction({ employmentIds: empIds, shiftDates: isoDates, brush, ...answer }),
        asked: () => { if (painted) undo(); painted = false; },
        cancelled: end,
        failed: (error) => {
          end();
          if (painted) undo();
          tellFailure(error);
        },
        settled: (r) => {
          if (!r.ok) {
            end();
            if (painted) undo();
            toast.error(r.error);
            return;
          }
          if (!painted) show();
          startTx(async () => {
            // The bar's writes run as a background roster job (app/roster/actions.ts bulkAssignAction): the brush stays
            // painted while it runs, and its outcome is reported exactly as the synchronous action's was.
            // A brush queued behind another roster job starts by itself when that one ends; say so once.
            let toldWaiting = false;
            const job = r.jobId ? await waitForRosterBulkJob('/roster/jobs', r.jobId, (j) => {
              if (j.waiting && !toldWaiting) { toldWaiting = true; toast(tJob('queuedBehind')); }
            }) : null;
            end();
            if (job && job.state !== 'completed') {
              undo();
              toast.error(job.error || ROSTER_WRITE_FAILED);
              return;
            }
            toast.success(t('bulkDone', { n: empIds.length }));
            tellNotes(r.notes ?? []);
            // What became of the replacement public holidays stands above the roster, with the names of employees who got another
            // day; the page is read again, so the days show where they are now.
            if (job?.replacements) router.replace(`/roster?${editQuery ? `${editQuery}&` : ''}replacementJob=${job.id}`, { scroll: false });
          });
        },
      }),
    );
  };

  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const q = useClientPageQuery();
  const { rows: localEmployees, state } = paginateRows(employees, q);
  const pageEmployees = serverPaged ? employees : localEmployees;
  // Selection covers the rows you can see, for the same reason as the feedback table: a brush applied
  // to "everyone" must mean everyone on screen, not everyone in the roster.
  const selectedOnPage = pageEmployees.filter((e) => selected.has(e.employmentId));
  const allSelected = pageEmployees.length > 0 && selectedOnPage.length === pageEmployees.length;

  const noRestDay = (employmentId: string) =>
    breachesRestDayRule(
      dates.map((d) => d.iso),
      (iso) => resolve(employmentId, iso),
    );

  /** a57f0584 rev 2 — Edit is a LINK to that person's own screen, not a panel toggled at the foot of this
   *  page. The month and the filters ride along so the screen opens on what is in front of the
   *  administrator, and its Back / Save both come back here. */
  const editHref = (employmentId: string) =>
    `/roster/edit/${employmentId}${editQuery ? `?${editQuery}` : ''}`;

  const legendEntries = [
    ...shifts.map(shift => ({ value: shift.id, code: shiftCodeOf(shift), name: shift.name, hint: `${hhmm(shift.startTime)}–${hhmm(shift.endTime)}`, className: shiftColor(shift.id), style: shiftChipStyle(shift.color) })),
    { value: 'rest', code: t('rdCode'), name: t('restDay'), hint: '', className: 'bg-muted text-muted-foreground' },
    { value: 'clear', code: t('clear'), name: t('clearHint'), hint: '', className: 'bg-background text-muted-foreground' },
    { value: null, code: t('offCode'), name: t('offHint'), hint: '', className: 'bg-background text-muted-foreground border-dashed' },
    { value: null, code: tDay('codes.public_holiday'), name: tDay('kinds.public_holiday'), hint: '', className: HOLIDAY_CELL },
    { value: null, code: tDay('codes.replacement_holiday'), name: tDay('kinds.replacement_holiday'), hint: '', className: HOLIDAY_CELL },
  ];

  const pinned = pinnedLayout(canEdit);

  return (
    <>
    {dialog}
    <div className="space-y-3" aria-busy={rosterPending} data-action-region>
      <RosterLegend entries={legendEntries} active={brush} onChoose={canEdit ? setBrush : undefined} />

      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {canEdit ? (
          <>
            <span>{t('selectedCount', { n: selected.size })}</span>
            <button
              type="button"
              onClick={applyBulk}
              disabled={selected.size === 0}
              className="rounded-md border border-border px-2 py-1 font-medium text-foreground enabled:hover:bg-muted disabled:opacity-40"
            >
              {t('applyToMonth')}
            </button>
          </>
        ) : (
          /* The one line of copy that stands in for every affordance a supervisor cannot use. */
          <span className="rounded-md border border-border bg-muted/40 px-2 py-1 font-medium text-foreground">{t('viewOnly')}</span>
        )}
        <span className="ml-auto">{t('ghostHint')}</span>
      </div>

      {!serverPaged && <ClientPager state={state} />}
      {/* Grid */}
      {/* On compact views the identity block can be wider than the viewport. Let every column pan there;
          retain the shared pinned geometry on desktop and expose the pan region to keyboard users. */}
      <div
        role="region"
        aria-label={t('title')}
        tabIndex={0}
        className="overflow-x-auto rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <table
          data-roster-grid
          className="border-collapse text-sm"
          style={{ tableLayout: 'fixed', minWidth: pinned.width + dates.length * DATE_W }}
        >
          {/* a57f0584 — THE HALF OF THE OVERLAP FIX A STYLE ATTRIBUTE CANNOT DO ALONE. On an auto-layout
              table the browser may still grow a column to fit its content; with `table-layout: fixed`
              these declared widths ARE the used widths, so a long heading or a long name clips instead of
              pushing every sticky offset after it out of place. Built from PINNED_W and DATE_W — the same
              numbers the offsets are summed from, never a second list. */}
          <colgroup>
            {pinned.order.map((k) => (
              <col key={k} style={{ width: PINNED_W[k] }} />
            ))}
            {dates.map((d) => (
              <col key={d.iso} style={{ width: DATE_W }} />
            ))}
          </colgroup>
          <thead>
            <tr className="bg-muted/50">
              {canEdit && (
                <th className={`sticky max-lg:static z-20 ${HEAD_CLS}`} style={pinned.col('check')}>
                  <input
                    type="checkbox"
                    aria-label={t('selectAll')}
                    checked={allSelected}
                    onChange={() => setSelected(allSelected ? new Set() : new Set(pageEmployees.map((e) => e.employmentId)))}
                  />
                </th>
              )}
              <th className={`sticky max-lg:static z-20 ${HEAD_CLS}`} style={pinned.col('employee')}>
                {t('colEmployee')}
              </th>
              <th className={`sticky max-lg:static z-20 ${HEAD_CLS} ${canEdit ? '' : 'border-r border-border'}`} style={pinned.col('occ')}>
                {t('colPosition')}
              </th>
              {canEdit && (
                <th className={`sticky max-lg:static z-20 border-r border-border ${HEAD_CLS}`} style={pinned.col('edit')}>
                  {t('colEdit')}
                </th>
              )}
              {dates.map((d) => {
                const weekend = isWeekendDate(d.iso);
                return (
                  <th
                    key={d.iso}
                    className={`px-1 py-2 text-center font-medium ${weekend ? 'bg-amber-50 dark:bg-amber-500/10' : ''}`}
                    style={{ width: DATE_W, minWidth: DATE_W, maxWidth: DATE_W }}
                  >
                    <div className="truncate text-[11px] tabular-nums">{d.day}</div>
                    <div className="truncate text-[10px] font-normal text-muted-foreground">{d.dow}</div>
                    {d.iso === today && (
                      <div className="truncate text-[9px] font-semibold uppercase text-primary">{t('todayLabel')}</div>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {pageEmployees.map((e) => (
              <tr key={e.employmentId} data-roster-employment-id={e.employmentId}>
                {canEdit && (
                  <td className="sticky max-lg:static z-10 truncate bg-background px-2 py-1.5" style={pinned.col('check')}>
                    <input
                      type="checkbox"
                      aria-label={e.name}
                      checked={selected.has(e.employmentId)}
                      onChange={() => toggle(e.employmentId)}
                    />
                  </td>
                )}
                {/* ONE cell for the person: AARON AZIZ (X003). See note 2 in the file header for why the
                    code reads after the name here and not before it as EmployeeName has it elsewhere. */}
                <td
                  className="sticky max-lg:static z-10 truncate bg-background px-2 py-1.5 font-medium"
                  style={pinned.col('employee')}
                  title={e.code ? `${e.name} (${e.code})` : e.name}
                >
                  <span className="flex min-w-0 items-baseline gap-1">
                    <span className="truncate">{e.name}</span>
                    {e.code && (
                      <span className="shrink-0 font-normal text-muted-foreground">
                        (<EmployeeCode code={e.code} />)
                      </span>
                    )}
                    {noRestDay(e.employmentId) && (
                      <span
                        title={t('noRestWarningHint')}
                        className="shrink-0 rounded-full bg-rose-100 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 dark:bg-rose-500/15 dark:text-rose-400"
                      >
                        {t('noRest')}
                      </span>
                    )}
                  </span>
                </td>
                <td
                  className={`sticky max-lg:static z-10 ${CELL_MUTED} ${canEdit ? '' : 'border-r border-border'}`}
                  style={pinned.col('occ')}
                  title={e.occupation ?? ''}
                >
                  {e.occupation ?? '—'}
                </td>
                {canEdit && (
                  <td className="sticky max-lg:static z-10 truncate border-r border-border bg-background px-2 py-1.5" style={pinned.col('edit')}>
                    <Link
                      href={editHref(e.employmentId)}
                      className="text-xs font-medium text-primary underline-offset-2 hover:underline"
                    >
                      {t('colEdit')}
                    </Link>
                  </td>
                )}
                {dates.map((d) => {
                  const cell = resolve(e.employmentId, d.iso);
                  const weekend = isWeekendDate(d.iso);
                  const key = cellKey(e.employmentId, d.iso);
                  const leave = dayContext[key]?.approvedLeave;
                  const leaveNote = leave ? t(leave === 'full_day' ? 'approvedLeave' : 'approvedPartLeave') : null;
                  // 274894d1 — the large label is the day type that counts; the other one true of the date stands small below it, and
                  // for a working day that is its shift. A date with one day type shows its shift, RD or OFF as before.
                  const day = rosterDayUse(d.iso, cell, usual[e.employmentId], holidayOf(key));
                  const holiday = day?.used === 'public_holiday' || day?.used === 'replacement_holiday';
                  // A rest day nobody rostered reads OFF, as it always has; where it counts instead of a public holiday it is named.
                  const shown: ResolvedCell = day?.used === 'rest_day' ? { kind: 'rest' } : cell;
                  const scheduled = rosterCellLabel(shown, codeOf, t('rdCode'), t('offCode'));
                  const label = day && holiday ? tDay(`codes.${day.used}`) : scheduled;
                  const small = !day?.also ? '' : day.also.kind === 'public_holiday' ? tDay('kinds.public_holiday') : day.also.kind === 'workday' ? scheduled : tDay(`kinds.${day.also.kind}`);
                  const words = day ? [dayUsedText(tDay, day.used), day.also && dayReferenceText(tDay, { used: day.used, also: day.also }, scheduled)].filter(Boolean).join('. ') : '';
                  const tint = cell.kind === 'shift' && !holiday ? shiftChipStyle(shiftById.get(cell.shiftId)?.color) : undefined;
                  const box = `min-h-[26px] w-full truncate rounded px-0.5 py-1 text-[11px] font-medium ${holiday ? HOLIDAY_CELL : cellClass(shown, shiftColor)}`;
                  return (
                    <td
                      key={d.iso}
                      title={[words, leaveNote].filter(Boolean).join(' · ') || undefined}
                      // 274894d1 — Atelier's wide cell padding would leave the small label no room: "Public holiday" is read whole.
                      className={`p-0.5 px-0.5! text-center ${weekend ? 'bg-amber-50 dark:bg-amber-500/10' : ''}`}
                      style={{ width: DATE_W, minWidth: DATE_W, maxWidth: DATE_W }}
                    >
                      {canEdit ? (
                        <button
                          type="button"
                          onClick={() => paint(e.employmentId, d.iso)}
                          aria-busy={checking.has(key) || undefined}
                          aria-label={words ? `${label}: ${words}` : undefined}
                          style={tint}
                          className={`${box} transition hover:ring-1 hover:ring-foreground/30 aria-busy:cursor-progress aria-busy:opacity-60`}
                        >
                          {label}
                        </button>
                      ) : (
                        // TEXT, not a disabled control. A supervisor is not momentarily blocked from
                        // painting this cell — a supervisor does not paint cells, and a greyed-out button
                        // says "not yet" where the truth is "not you".
                        <span style={tint} className={`${box} block`}>{label}</span>
                      )}
                      {/* One line, and there on every date with two day types: a day that moves keeps the height of its row. */}
                      {day && <span data-day-also className={`mt-0.5 block h-[18px] truncate rounded border px-0.5 text-[10px] leading-4 ${small ? `border-border bg-card text-foreground ${cell.kind === 'usual' && day.also?.kind === 'workday' ? 'italic' : ''}` : 'border-transparent'}`}>{small}</span>}
                      {leaveNote && <span className="mt-0.5 block whitespace-normal rounded border border-border bg-card px-0.5 py-0.5 text-[10px] leading-tight text-foreground">{leaveNote}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">{tDay('legend', { rd: t('rdCode'), ph: tDay('codes.public_holiday'), rph: tDay('codes.replacement_holiday') })} {t('dayContextHelp')}</p>
    </div>
    </>
  );
}

/** A date paid as a public holiday, on its own day or on its replacement. */
const HOLIDAY_CELL = 'bg-amber-100 text-amber-900 ring-1 ring-inset ring-amber-300 dark:bg-amber-500/25 dark:text-amber-200 dark:ring-amber-500/40';

function cellClass(cell: ResolvedCell, shiftColor: (id: string) => string): string {
  switch (cell.kind) {
    case 'shift':
      return shiftColor(cell.shiftId);
    case 'rest':
      return 'bg-muted text-muted-foreground';
    // The GHOST: same code, deliberately grey and un-filled, because nothing is stored for this date.
    case 'usual':
      return 'text-muted-foreground/70 italic';
    case 'off':
      return 'text-muted-foreground/50';
    default:
      return 'text-muted-foreground/30';
  }
}



/**
 * "Download Template" — the month as a REAL .xlsx workbook, built in the browser.
 *
 * Two properties earn the SheetJS round trip rather than a CSV:
 *   · every column is pre-formatted as TEXT, so Excel cannot turn `0012` into the number 12 the moment
 *     HR types it (the leading-zero destruction lib/import-template-xlsx.ts exists to document), and a
 *     shift code that happens to be all digits survives too;
 *   · a second Notes sheet spells out the cell vocabulary — blank means leave alone, RD is a rest day,
 *     OFF clears — so the file explains itself away from this screen.
 *
 * SheetJS is dynamically imported: the ~400 KB library never enters the initial bundle and never
 * reaches a server action. The rows are prepared on the SERVER (lib/roster-month#buildRosterTemplate)
 * and carry only the dates that are actually rostered — never the grey ghosts, which have no stored row
 * and must not be hardened into one by a round trip.
 *
 * IT TAKES `dates`, NOT A HEADER, ON PURPOSE. The four identity headings are the MACHINE header and are
 * built here from ROSTER_TEMPLATE_ID_COLUMNS, so no caller can hand this button `t('colEmployeeNo')`
 * again — which is exactly what made the download/upload round trip impossible in ms, zh, ta, th and vi.
 */
export function RosterTemplateButton({
  dates = [],
  rows = [],
  month,
  codes = [],
  source,
  label,
  notesTitle,
  notes,
  failedLabel,
}: {
  /** The ISO dates of the month, in order — the date half of the header. */
  dates?: string[];
  rows?: string[][];
  month: string;
  codes?: string[];
  /** Read the complete authorized template only after an explicit click. */
  source?: string;
  label: string;
  notesTitle: string;
  notes: string[];
  failedLabel: string;
}) {
  const [busy, setBusy] = useState(false);
  const download = async () => {
    setBusy(true);
    try {
      const [{ buildXlsx }, { buildInstructionRows }] = await Promise.all([
        import('@/lib/spreadsheet'),
        import('@/lib/import-template-xlsx'),
      ]);
      const payload = source ? await fetch(source, { cache: 'no-store' }).then(async response => {
        if (!response.ok) throw new Error('Template unavailable');
        const data = await response.json();
        if (!Array.isArray(data.dates) || !data.dates.every((v: unknown) => typeof v === 'string') ||
            !Array.isArray(data.rows) || !data.rows.every((row: unknown) => Array.isArray(row) && row.every(v => typeof v === 'string')) ||
            !Array.isArray(data.codes) || !data.codes.every((v: unknown) => typeof v === 'string')) throw new Error('Invalid template');
        return data as { dates: string[]; rows: string[][]; codes: string[] };
      }) : { dates, rows, codes };
      const header = [...ROSTER_TEMPLATE_ID_COLUMNS, ...payload.dates];
      const bytes = await buildXlsx(header, payload.rows, {
        sheetName: 'Roster',
        textColumns: header.map((_, i) => i),
        extraSheets: [
          { name: 'Notes', rows: buildInstructionRows(notesTitle, [...notes, payload.codes.join(', ') || '—']) },
        ],
      });
      const url = URL.createObjectURL(
        new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      );
      const a = document.createElement('a');
      a.href = url;
      a.download = `roster-${month}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      toast.error(failedLabel);
    } finally {
      setBusy(false);
    }
  };
  return (
    <ActionButton aria-busy={busy}
      type="button"
      disabled={busy}
      onClick={() => void download()}
      className="rounded-md border border-border px-2.5 py-1 text-sm text-foreground hover:bg-muted disabled:opacity-50"
    >
      {label}
    </ActionButton>
  );
}
