'use client';

import { createContext, useContext, useId, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';

import { btnGhost, inputCls } from '@/components/ui';
import { cn } from '@/lib/utils';
// 4a1abc4a — the shared day formatter. Only the three DAY columns use it; From/To Year(s) are years.
import { DAY_DASH, normalizeDayText } from '@/lib/day-format';
// a4c7243d stage 1 — the Service Duration wording, the writer's own range rule and the "Not used yet" notice, shared
// with the table cards so the editor and the cards say the same thing about the same tier.
import {
  maxBalanceBelowEntitlement,
  serviceBandRangeProblem,
  serviceDurationHelpMessage,
  serviceDurationMessage,
  tierProblems,
  type LeaveTypeOwnTierRules,
  type ServiceBandRangeProblem,
} from '@/app/admin/leave/entitlements/templates/entitlement-tier-display';
import { TierSettingsNotUsedNotice } from '@/app/admin/leave/entitlements/templates/tier-settings-notice';

/**
 * 6e9a126e RELEASE TWO — THE ENTITLEMENT TABLE EDITOR (the reporter's Step 1, verbatim).
 *
 * The request tabulated five columns and this component is those five columns and nothing else:
 *
 *   | From Year(s) | To Year(s) | Entitled Days | Max Brought Forward | Max Entitled + Brought Forward |
 *
 * a4c7243d stage 1 renamed the last two "Carry Forward Days" and "Maximum Balance" (a separate limit, NOT entitlement
 * plus carry forward), and put From and To in one Service Duration cell with a "No upper limit" tick and a line saying
 * which employees the range covers. The stored shape is unchanged.
 *
 * They map onto the SHARED `ServiceBand` shape — `fromYears`, `toYears`, `days`, `carryForwardDays`,
 * `maxBalanceDays` — which `scheme_leave_entitlement` and `leave_policy.accrual` already use and which
 * `bandFor` / `isWellFormedBands` already resolve. Carried forward unchanged on purpose: a new band shape
 * would fork the one piece of this area that is already right.
 *
 * ⚠️ IT IS NOT A REBUILD OF THE THREE-TIER MATRIX in components/benefit-scheme-config.tsx. That editor
 * offers exactly the bands <2y / 2-5y / 5y+ across a grade × scheme grid, which is the hardcoded shape the
 * reporter asked to be rid of ("allow HR to define their own service ranges"). This one has no fixed
 * cutoffs and no grid; the population is a separate step now.
 *
 * ⚠️ TO YEAR(S) BLANK MEANS "NO LIMIT", AND THE LAST ROW MUST BE BLANK. `isWellFormedBands` requires the
 * final band to be open-ended and the set to be contiguous from 0 — a table that fails it resolves to NO
 * BAND, i.e. the employee falls through to the scheme/policy with nothing on screen to say why. The client
 * cannot be the guard (a post can bypass it), so `validateServiceBands` refuses it server-side with a real
 * message; this only makes the shape obvious while typing.
 *
 * POSTS ONE HIDDEN `serviceBands` JSON FIELD, which is the convention the existing band editors in
 * components/benefit-scheme-config.tsx already use, so the server action's reader is the same shape.
 *
 * ef42c78b — ONE STATE, THREE PARTS. The table form has six sections, and a range's days, its carry forward days and its
 * maximum balance stand in three of them. `EntitlementBandsEditor` still holds every range and posts the one hidden field;
 * `EntitlementRangeDays`, `EntitlementRangeCarry` and `EntitlementRangeMaximum` draw their own columns from it wherever the
 * form puts them. Without children the editor draws the three parts one below the other.
 *
 * 1472380d — the page that creates a table draws `EntitlementTiers` instead of `EntitlementRangeDays`: the same boxes, with each
 * problem beside its own box, and reads the ranges for its review (`useEntitlementRanges`).
 */
export type EditableBand = {
  fromYears: string;
  toYears: string;
  days: string;
  carryForwardDays: string;
  maxBalanceDays: string;
  /** a4c7243d — the "No upper limit" tick. Absent ⇒ derived from a blank To (every row `toEditable` builds), so a
   *  saved open-ended tier opens ticked. Ticked ⇒ the tier posts `toYears: null`, whatever the To box held. */
  noUpperLimit?: boolean;
};

/** Is this row the open-ended tier? The tick when it has been touched, otherwise a blank To. */
export const isNoUpperLimit = (r: EditableBand): boolean => r.noUpperLimit ?? r.toYears.trim() === '';

const BLANK: EditableBand = { fromYears: '', toYears: '', days: '', carryForwardDays: '', maxBalanceDays: '' };

/** A blank first table: one open-ended band from 0, which is the smallest well-formed set. */
export const DEFAULT_BANDS: EditableBand[] = [{ ...BLANK, fromYears: '0' }];

/**
 * The stored JSONB the form actually posts. Blank optional cells are OMITTED rather than sent as 0:
 * `bandCarryMax` reads a finite number >= 0 as an OVERRIDE of the policy-level cap, so a blank box
 * persisted as 0 would silently mean "carry nothing" instead of "not set on this band".
 *
 * ⚠️ 4a1abc4a — A BLANK ENTITLED DAYS POSTS `null`, NOT 0, and that one character is a data-loss fix.
 * It used to be `Number(r.days || 0)`: a blank box became a confident zero, `validateServiceBands`
 * accepted it as "zero days is a legal entitlement", `updateEntitlementTemplate` closed the running
 * version and opened a successor granting nothing, and the operator got a green "Saved". A template
 * holding 18 days was observed becoming 0 that way. Blank now reaches the server as null and is REFUSED
 * by name. A deliberately typed 0 is still legal — "this range grants nothing" is a real rule, and the
 * whole point is that the two stop looking alike.
 */
export function toStoredBands(rows: EditableBand[]) {
  return rows.map((r) => {
    const num = (v: string) => (v.trim() === '' ? null : Number(v));
    const out: Record<string, number | null> = {
      fromYears: Number(r.fromYears || 0),
      toYears: isNoUpperLimit(r) ? null : num(r.toYears),
      days: num(r.days),
    };
    const carry = num(r.carryForwardDays);
    if (carry != null) out.carryForwardDays = carry;
    const maxBal = num(r.maxBalanceDays);
    if (maxBal != null) out.maxBalanceDays = maxBal;
    return out;
  });
}

const numOrNull = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v));

type DayColumn = 'days' | 'carryForwardDays' | 'maxBalanceDays';

type RangesCtx = {
  rows: EditableBand[];
  maxBands: number;
  ownTierRules: LeaveTypeOwnTierRules | null;
  problem: ServiceBandRangeProblem | null;
  set: (i: number, key: Exclude<keyof EditableBand, 'noUpperLimit'>, v: string) => void;
  setNoUpperLimit: (i: number, on: boolean) => void;
  /** Sets where a range ends, and where the next one starts as long as that is still where this one ended. */
  setEnd: (i: number, v: string) => void;
  add: (blank?: Partial<EditableBand>) => void;
  remove: (i: number) => void;
};

const Ranges = createContext<RangesCtx | null>(null);

function useRanges(): RangesCtx {
  const c = useContext(Ranges);
  if (!c) throw new Error('Entitlement ranges: mount this inside <EntitlementBandsEditor>');
  return c;
}

/** The ranges as they are typed, for the form that stands around them. */
export const useEntitlementRanges = (): readonly EditableBand[] => useRanges().rows;

/** The range a row stands for once both ends are typed, else null. */
function typedRange(r: EditableBand): { fromYears: number; toYears: number | null } | null {
  const from = numOrNull(r.fromYears);
  const to = isNoUpperLimit(r) ? null : numOrNull(r.toYears);
  return from == null || (!isNoUpperLimit(r) && (to == null || to <= from)) ? null : { fromYears: from, toYears: to };
}

export function EntitlementBandsEditor({
  initial,
  maxBands,
  ownTierRules = null,
  children,
}: {
  initial: EditableBand[];
  /** `MAX_SERVICE_BANDS`, passed in from the server so the ceiling has ONE definition (core/leave-compute). */
  maxBands: number;
  /** a4c7243d stage 1 — the leave type's own carry forward / maximum balance when it has rules of its own (the tier
   *  values are then not read), else null. Plain data from the server; drives the "Not used yet" notice only. */
  ownTierRules?: LeaveTypeOwnTierRules | null;
  /** The form around the three parts, which read the ranges held here. Without it they stand one below the other. */
  children?: ReactNode;
}) {
  const [rows, setRows] = useState<EditableBand[]>(initial.length ? initial : DEFAULT_BANDS);

  const stored = toStoredBands(rows);
  // a4c7243d — the writer's own range rule, asked while typing, so the message on screen is the refusal the save
  // would give. Only once every From / To is a number: half-typed rows are not yet a table to judge.
  const ranges = stored.map((b) => ({ fromYears: Number(b.fromYears), toYears: b.toYears }));
  const rangesTyped = rows.every((r, i) => r.fromYears.trim() !== '' && (isNoUpperLimit(r) || (r.toYears.trim() !== '' && Number.isFinite(ranges[i].toYears))));

  const value: RangesCtx = {
    rows,
    maxBands,
    ownTierRules,
    problem: rangesTyped ? serviceBandRangeProblem(ranges) : null,
    set: (i, key, v) => setRows((prev) => prev.map((r, ix) => (ix === i ? { ...r, [key]: v } : r))),
    // Ticking clears the To box: an open-ended tier has no "to", and a stale number left behind would read as one.
    setNoUpperLimit: (i, on) =>
      setRows((prev) => prev.map((r, ix) => (ix === i ? { ...r, noUpperLimit: on, toYears: on ? '' : r.toYears } : r))),
    setEnd: (i, v) =>
      setRows((prev) =>
        prev.map((r, ix) =>
          ix === i ? { ...r, toYears: v } : ix === i + 1 && (r.fromYears.trim() === '' || r.fromYears === prev[i].toYears) ? { ...r, fromYears: v } : r,
        ),
      ),
    add: (blank = { noUpperLimit: true }) =>
      setRows((prev) => [
        ...prev,
        // A new row starts where the previous one ended, which is the only contiguous choice. It is the new
        // final tier, so it opens ticked; a previous tier left open is then named by the range message.
        { ...BLANK, fromYears: prev[prev.length - 1]?.toYears || '', ...blank },
      ]),
    remove: (i) => setRows((prev) => prev.filter((_, ix) => ix !== i)),
  };

  return (
    <Ranges.Provider value={value}>
      {children ?? (
        <div className="space-y-4">
          <EntitlementRangeDays />
          <EntitlementRangeCarry />
          <EntitlementRangeMaximum />
        </div>
      )}
      <input type="hidden" name="serviceBands" value={JSON.stringify(stored)} />
    </Ranges.Provider>
  );
}

const faultCls = 'border-destructive! ring-1 ring-destructive/30';
const tableCls = 'w-full text-left text-sm [&_td]:px-2! [&_td]:py-1! [&_th]:px-2!';
const headCls = 'bg-muted/50 text-xs text-muted-foreground';
const wrapCls = 'relative overflow-x-auto rounded-md border border-border';

/**
 * One day figure of one range.
 *
 * 4a1abc4a — tidied to 2dp when the operator clicks away, so "12.5" and the "12.50" that gets saved are the same thing on
 * screen. ONLY the three day columns get this: From / To are years of service, and "0.00 years" would be a new and wrong
 * claim about what that column measures.
 *
 * A BLANK CELL MUST STAY BLANK, which `normalizeDayText` guarantees and which matters more here than anywhere else on the
 * screen: `toStoredBands` OMITS a blank Carry Forward Days / Maximum Balance cell, and `bandCarryMax` reads that omission
 * as "not set on this band, use the policy cap". A blur handler that wrote "0.00" into an empty box would silently turn
 * every untouched row into "carry nothing".
 */
function DayBox({ i, column, label, describedBy, invalid, className }: { i: number; column: DayColumn; label: string; describedBy?: string; invalid?: boolean; className?: string }) {
  const { rows, set } = useRanges();
  return (
    <input
      className={cn(inputCls, 'max-w-32', className, invalid && faultCls)}
      aria-invalid={invalid || undefined}
      type="number"
      min={0}
      step="0.5"
      value={rows[i][column]}
      onChange={(e) => set(i, column, e.target.value)}
      onBlur={(e) => {
        const next = normalizeDayText(e.currentTarget.value);
        if (next !== e.currentTarget.value) set(i, column, next);
      }}
      aria-label={label}
      aria-describedby={describedBy}
    />
  );
}

/** Section 3: the ranges themselves, and the entitled days of each. */
export function EntitlementRangeDays() {
  const t = useTranslations('admin.entitlementTemplates');
  const { rows, maxBands, problem, set, setNoUpperLimit, add, remove } = useRanges();
  const problemText = (p: ServiceBandRangeProblem) =>
    p.code === 'overlap' || p.code === 'gap'
      ? `${t(p.code === 'overlap' ? 'rangeOverlap' : 'rangeGap')} ${t('rangeNextStart', { years: p.startAt })}`
      : t(p.code === 'openNotLast' ? 'rangeOpenNotLast' : p.code === 'firstNotZero' ? 'rangeFirstNotZero' : 'rangeLastNotOpen');
  return (
    <div className="space-y-2">
      <div className={wrapCls}>
        <table className={tableCls} data-wrap-headings data-testid="entitlement-range-days">
          <thead className={headCls}>
            <tr>
              {/* The second column says "No upper limit" in its box: it gets the room for that. */}
              <th className="w-[17%] py-2 font-medium">{t('bandFrom')}</th>
              <th className="w-[35%] py-2 font-medium">{t('bandTo')}</th>
              <th className="w-[25%] py-2 font-medium">{t('entitledDays')}</th>
              <th className="py-2">
                <span className="sr-only">{t('bandRemove')}</span>
              </th>
            </tr>
          </thead>
          {rows.map((r, i) => {
            const range = typedRange(r);
            const help = range ? serviceDurationHelpMessage(range) : null;
            return (
              <tbody key={i} className="border-t border-border">
                <tr>
                  <td className="border-0! align-top">
                    <input
                      className={`${inputCls} max-w-24`}
                      type="number"
                      min={0}
                      value={r.fromYears}
                      onChange={(e) => set(i, 'fromYears', e.target.value)}
                      aria-label={t('bandFrom')}
                    />
                  </td>
                  <td className="border-0! align-top">
                    <input
                      className={`${inputCls} max-w-36`}
                      type="number"
                      min={0}
                      value={isNoUpperLimit(r) ? '' : r.toYears}
                      disabled={isNoUpperLimit(r)}
                      required={!isNoUpperLimit(r)}
                      placeholder={isNoUpperLimit(r) ? t('tierNoUpperLimit') : undefined}
                      onChange={(e) => set(i, 'toYears', e.target.value)}
                      aria-label={t('bandTo')}
                    />
                  </td>
                  <td className="border-0! align-top">
                    <DayBox i={i} column="days" label={t('entitledDays')} />
                  </td>
                  <td className="border-0! text-right align-top">
                    <button
                      type="button"
                      className={btnGhost}
                      // The last remaining row is not removable: an empty table is not a well-formed band
                      // set, and the server would refuse the save with a message the operator would then
                      // have to decode. Refusing the removal is the same rule stated earlier.
                      disabled={rows.length <= 1}
                      onClick={() => remove(i)}
                    >
                      {t('bandRemove')}
                    </button>
                  </td>
                </tr>
                {/* Who the range covers, in words. The line keeps its place while a range is half typed. */}
                <tr>
                  <td colSpan={4} className="border-0! pb-2! pt-0!">
                    <div className="flex min-h-5 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
                      {/* The tick is offered on the final tier, and on any tier that is still open-ended so it can
                          be unticked — "Only the final entitlement tier can have no upper limit" must be fixable. */}
                      {i === rows.length - 1 || isNoUpperLimit(r) ? (
                        <label className="flex items-center gap-1 text-foreground">
                          <input
                            type="checkbox"
                            checked={isNoUpperLimit(r)}
                            onChange={(e) => setNoUpperLimit(i, e.target.checked)}
                            aria-label={t('tierNoUpperLimit')}
                          />
                          {t('tierNoUpperLimit')}
                        </label>
                      ) : null}
                      {help ? <span data-testid={`tier-help-${i}`}>{t(help.key, help.values)}</span> : null}
                    </div>
                  </td>
                </tr>
              </tbody>
            );
          })}
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={btnGhost} disabled={rows.length >= maxBands} onClick={() => add()}>
          {t('bandAdd')}
        </button>
        {/* The ceiling is quoted, not just enforced: a disabled button with no explanation reads as a bug.
            `bandCeiling` carries a {max} placeholder, so it is formatted with the value — a plain t() here
            would throw FORMATTING_ERROR at render behind a 200. */}
        <span className="text-xs text-muted-foreground">{t('bandCeiling', { max: maxBands })}</span>
      </div>
      {problem ? (
        <p className="text-sm text-destructive" role="alert" data-testid="tier-range-problem">
          {problemText(problem)}
        </p>
      ) : null}
    </div>
  );
}

/** A tier's box. On a phone its figure needs the room the arrows of a number box take, and its padding. */
const tierBox = 'block px-1 sm:px-3 max-sm:[appearance:textfield] max-sm:[&::-webkit-inner-spin-button]:appearance-none';

/**
 * 1472380d — the tiers of a table that is being created: a tier starts where the one above it ends, the last one has no upper limit
 * when its end is left empty, and what is wrong is said under the tier, with its box outlined. The line it is said on has its place
 * from the start, so nothing moves when it appears. Remove stands beside the boxes; on a phone it hangs from the end of their row onto
 * that line, so that the boxes have room for their figures. There an empty last box says nothing itself, as its words would be cut
 * short; the line under the tiers says them.
 */
export function EntitlementTiers() {
  const t = useTranslations('admin.entitlementTemplates');
  const tCreate = useTranslations('admin.entitlementSelection.create');
  const { rows, maxBands, set, setEnd, add, remove } = useRanges();
  const id = useId();
  const problems = tierProblems(rows);
  const last = rows.length - 1;
  return (
    <div className="space-y-3">
      <div className={wrapCls}>
        <table className={cn(tableCls, 'max-sm:[&_td:nth-child(4)]:px-0! max-sm:[&_th:nth-child(4)]:px-0!')} data-wrap-headings data-testid="entitlement-tiers">
          <thead className={headCls}>
            <tr>
              <th className="w-1/3 py-2 font-medium sm:w-[28%]">{t('bandFrom')}</th>
              <th className="w-1/3 py-2 font-medium sm:w-[30%]">{t('bandTo')}</th>
              <th className="w-1/3 py-2 font-medium sm:w-[25%]">{t('entitledDays')}</th>
              <th aria-hidden="true" className="w-0 sm:w-auto" />
            </tr>
          </thead>
          {rows.map((r, i) => {
            const problem = problems[i]?.code === 'missing' ? null : problems[i];
            const wrong = (field: 'fromYears' | 'toYears' | 'days') => problem?.field === field;
            const said = `${id}-${i}`;
            const years = (field: 'fromYears' | 'toYears', onChange: (v: string) => void) => (
              <input
                className={cn(inputCls, tierBox, 'max-sm:placeholder:text-transparent', field === 'toYears' ? 'max-w-48' : 'max-w-36', wrong(field) && faultCls)}
                type="number"
                min={0}
                step={1}
                value={r[field]}
                placeholder={field === 'toYears' && i === last ? t('tierNoUpperLimit') : undefined}
                onChange={(e) => onChange(e.target.value)}
                aria-label={tCreate('tierBox', { tier: i + 1, box: t(field === 'fromYears' ? 'bandFrom' : 'bandTo') })}
                aria-invalid={wrong(field) || undefined}
                aria-describedby={wrong(field) ? said : undefined}
              />
            );
            return (
              <tbody key={i} className="border-t border-border" data-testid={`entitlement-tier-${i + 1}`}>
                <tr>
                  <td className="border-0! align-top">{years('fromYears', (v) => set(i, 'fromYears', v))}</td>
                  <td className="border-0! align-top">{years('toYears', (v) => setEnd(i, v))}</td>
                  <td className="border-0! align-top">
                    <DayBox i={i} column="days" label={tCreate('tierBox', { tier: i + 1, box: t('entitledDays') })} invalid={wrong('days')} describedBy={wrong('days') ? said : undefined} className={tierBox} />
                  </td>
                  <td className="relative w-0 border-0! text-right align-top sm:w-auto">
                    {/* The last tier left cannot be removed: a table without one gives nobody any days. */}
                    <button
                      type="button"
                      className="h-9 whitespace-nowrap px-2 text-sm font-medium text-primary underline underline-offset-4 disabled:cursor-not-allowed disabled:no-underline disabled:opacity-50 max-sm:absolute max-sm:right-0 max-sm:top-full"
                      aria-label={tCreate('removeTier', { tier: i + 1 })}
                      disabled={rows.length <= 1}
                      onClick={() => remove(i)}
                    >
                      {t('bandRemove')}
                    </button>
                  </td>
                </tr>
                <tr>
                  <td colSpan={4} className="border-0! pb-1! pt-0!">
                    <p id={said} aria-live="polite" className="mr-20 h-12 overflow-y-auto text-xs leading-4 text-destructive sm:mr-0 sm:h-4" data-testid={`entitlement-tier-problem-${i + 1}`}>
                      {problem ? tCreate(`tierProblem.${problem.code}`, { years: problem.years ?? 0 }) : null}
                    </p>
                  </td>
                </tr>
              </tbody>
            );
          })}
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={btnGhost} disabled={rows.length >= maxBands} onClick={() => add({})} data-testid="entitlement-tier-add">
          + {tCreate('addTier')}
        </button>
        <span className="text-xs text-muted-foreground">{tCreate('tiersHelp', { max: maxBands })}</span>
      </div>
    </div>
  );
}

/** One day figure per range, beside the range in words: the shape sections 4 and 5 share. */
function RangeFigures({ column, heading, label, testId, note }: {
  column: 'carryForwardDays' | 'maxBalanceDays';
  heading: string;
  label: string;
  testId: string;
  note?: (r: EditableBand, i: number) => ReactNode;
}) {
  const t = useTranslations('admin.entitlementTemplates');
  const { rows } = useRanges();
  const id = useId();
  return (
    <div className={wrapCls}>
      <table className={tableCls} data-wrap-headings data-testid={testId}>
        <thead className={headCls}>
          <tr>
            <th className="w-1/2 py-2 font-medium">{t('yearsOfService')}</th>
            <th className="py-2 font-medium">{heading}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r, i) => {
            const range = typedRange(r);
            const duration = range ? serviceDurationMessage(range) : null;
            return (
              <tr key={i}>
                <td id={`${id}-${i}`}>{duration ? t(duration.key, duration.values) : DAY_DASH}</td>
                <td>
                  <DayBox i={i} column={column} label={label} describedBy={`${id}-${i}`} />
                  {note?.(r, i)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const figuresOf = (rows: readonly EditableBand[]) =>
  rows.map((r) => ({ carryForwardDays: numOrNull(r.carryForwardDays), maxBalanceDays: numOrNull(r.maxBalanceDays) }));

/** Section 4, under the table's own carry forward: the days a range carries instead of them. */
export function EntitlementRangeCarry() {
  const t = useTranslations('admin.entitlementTemplates');
  const { rows, ownTierRules } = useRanges();
  return (
    <div className="space-y-2">
      <RangeFigures column="carryForwardDays" heading={t('bandCarry')} label={t('bandCarry')} testId="entitlement-range-carry" />
      <TierSettingsNotUsedNotice own={ownTierRules} bands={figuresOf(rows)} part="carry" testId="tier-not-used-editor-carry" />
    </div>
  );
}

/** Section 5: the highest balance per range. */
export function EntitlementRangeMaximum() {
  const t = useTranslations('admin.entitlementTemplates');
  const { rows, ownTierRules } = useRanges();
  return (
    <div className="space-y-2">
      <RangeFigures
        column="maxBalanceDays"
        heading={t('bandMaxBalanceDays')}
        label={t('bandMaxBalance')}
        testId="entitlement-range-maximum"
        note={(r, i) =>
          maxBalanceBelowEntitlement({ days: numOrNull(r.days), maxBalanceDays: numOrNull(r.maxBalanceDays) }) ? (
            <p className="mt-1 text-xs text-amber-800 dark:text-amber-300" data-testid={`tier-max-below-${i}`}>
              {t('maxBelowDays')}
            </p>
          ) : null
        }
      />
      <p className="text-xs text-muted-foreground">{t('maxBalanceNote')}</p>
      <TierSettingsNotUsedNotice own={ownTierRules} bands={figuresOf(rows)} part="maxBalance" testId="tier-not-used-editor-max" />
    </div>
  );
}
