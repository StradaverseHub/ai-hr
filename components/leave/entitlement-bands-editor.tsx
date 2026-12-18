'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';

import { btnGhost, inputCls } from '@/components/ui';
// 4a1abc4a — the shared day formatter. Only the three DAY columns use it; From/To Year(s) are years.
import { normalizeDayText } from '@/lib/day-format';
// a4c7243d stage 1 — the Service Duration wording, the writer's own range rule and the "Not used yet" notice, shared
// with the table cards so the editor and the cards say the same thing about the same tier.
import {
  maxBalanceBelowEntitlement,
  serviceBandRangeProblem,
  serviceDurationHelpMessage,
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

export function EntitlementBandsEditor({
  initial,
  maxBands,
  ownTierRules = null,
}: {
  initial: EditableBand[];
  /** `MAX_SERVICE_BANDS`, passed in from the server so the ceiling has ONE definition (core/leave-compute). */
  maxBands: number;
  /** a4c7243d stage 1 — the leave type's own carry forward / maximum balance when it has rules of its own (the tier
   *  values are then not read), else null. Plain data from the server; drives the "Not used yet" notice only. */
  ownTierRules?: LeaveTypeOwnTierRules | null;
}) {
  const t = useTranslations('admin.entitlementTemplates');
  const [rows, setRows] = useState<EditableBand[]>(initial.length ? initial : DEFAULT_BANDS);

  const set = (i: number, key: Exclude<keyof EditableBand, 'noUpperLimit'>, v: string) =>
    setRows((prev) => prev.map((r, ix) => (ix === i ? { ...r, [key]: v } : r)));
  // Ticking clears the To box: an open-ended tier has no "to", and a stale number left behind would read as one.
  const setNoUpperLimit = (i: number, on: boolean) =>
    setRows((prev) => prev.map((r, ix) => (ix === i ? { ...r, noUpperLimit: on, toYears: on ? '' : r.toYears } : r)));

  const stored = toStoredBands(rows);
  // a4c7243d — the writer's own range rule, asked while typing, so the message on screen is the refusal the save
  // would give. Only once every From / To is a number: half-typed rows are not yet a table to judge.
  const ranges = stored.map((b) => ({ fromYears: Number(b.fromYears), toYears: b.toYears }));
  const rangesTyped = rows.every((r, i) => r.fromYears.trim() !== '' && (isNoUpperLimit(r) || (r.toYears.trim() !== '' && Number.isFinite(ranges[i].toYears))));
  const problem: ServiceBandRangeProblem | null = rangesTyped ? serviceBandRangeProblem(ranges) : null;
  const problemText = (p: ServiceBandRangeProblem) =>
    p.code === 'overlap' || p.code === 'gap'
      ? `${t(p.code === 'overlap' ? 'rangeOverlap' : 'rangeGap')} ${t('rangeNextStart', { years: p.startAt })}`
      : t(p.code === 'openNotLast' ? 'rangeOpenNotLast' : p.code === 'firstNotZero' ? 'rangeFirstNotZero' : 'rangeLastNotOpen');
  const numOrNull = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v));

  /**
   * 4a1abc4a — tidy a DAY cell to 2dp when the operator clicks away, so "12.5" and the "12.50" that gets
   * saved are the same thing on screen.
   *
   * ONLY the three day columns get this. From / To Year(s) are years of service, not days, and "0.00 years"
   * would be a new and wrong claim about what that column measures.
   *
   * A BLANK CELL MUST STAY BLANK, which `normalizeDayText` guarantees and which matters more here than
   * anywhere else on the screen: `toStoredBands` OMITS a blank Max Brought Forward / Max Entitled cell, and
   * `bandCarryMax` reads that omission as "not set on this band, use the policy cap". A blur handler that
   * wrote "0.00" into an empty box would silently turn every untouched row into "carry nothing".
   */
  const tidyDays = (i: number, key: 'days' | 'carryForwardDays' | 'maxBalanceDays') => (e: { currentTarget: { value: string } }) => {
    const next = normalizeDayText(e.currentTarget.value);
    if (next !== e.currentTarget.value) set(i, key, next);
  };

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted/50 text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-2 py-2 font-medium">{t('tierColService')}</th>
              <th className="px-2 py-2 font-medium">{t('bandDays')}</th>
              <th className="px-2 py-2 font-medium">{t('bandCarry')}</th>
              <th className="px-2 py-2 font-medium">{t('bandMaxBalance')}</th>
              <th className="px-2 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="px-2 py-1 align-top">
                  {/* a4c7243d — From and To stay two boxes (the stored fromYears / toYears), in one Service Duration
                      cell, with the tick for the open-ended tier and the line saying who the range covers. */}
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="flex items-center gap-1 text-xs">
                      {t('tierFrom')}
                      <input
                        className={`${inputCls} w-16`}
                        type="number"
                        min={0}
                        value={r.fromYears}
                        onChange={(e) => set(i, 'fromYears', e.target.value)}
                        aria-label={t('bandFrom')}
                      />
                    </label>
                    <label className="flex items-center gap-1 text-xs">
                      {t('tierTo')}
                      <input
                        className={`${inputCls} w-16`}
                        type="number"
                        min={0}
                        value={isNoUpperLimit(r) ? '' : r.toYears}
                        disabled={isNoUpperLimit(r)}
                        required={!isNoUpperLimit(r)}
                        placeholder={isNoUpperLimit(r) ? t('bandNoLimit') : undefined}
                        onChange={(e) => set(i, 'toYears', e.target.value)}
                        aria-label={t('bandTo')}
                      />
                      {t('tierYears')}
                    </label>
                    {/* The tick is offered on the final tier, and on any tier that is still open-ended so it can
                        be unticked — "Only the final entitlement tier can have no upper limit" must be fixable. */}
                    {i === rows.length - 1 || isNoUpperLimit(r) ? (
                      <label className="flex items-center gap-1 text-xs">
                        <input
                          type="checkbox"
                          checked={isNoUpperLimit(r)}
                          onChange={(e) => setNoUpperLimit(i, e.target.checked)}
                          aria-label={t('tierNoUpperLimit')}
                        />
                        {t('tierNoUpperLimit')}
                      </label>
                    ) : null}
                  </div>
                  {(() => {
                    const from = numOrNull(r.fromYears);
                    const to = isNoUpperLimit(r) ? null : numOrNull(r.toYears);
                    if (from == null || (!isNoUpperLimit(r) && (to == null || to <= from))) return null;
                    const help = serviceDurationHelpMessage({ fromYears: from, toYears: to });
                    return (
                      <p className="mt-1 text-xs text-muted-foreground" data-testid={`tier-help-${i}`}>
                        {t(help.key, help.values)}
                      </p>
                    );
                  })()}
                </td>
                <td className="px-2 py-1">
                  <input
                    className={inputCls}
                    type="number"
                    min={0}
                    step="0.5"
                    value={r.days}
                    onChange={(e) => set(i, 'days', e.target.value)}
                    onBlur={tidyDays(i, 'days')}
                    aria-label={t('bandDays')}
                  />
                </td>
                <td className="px-2 py-1">
                  <input
                    className={inputCls}
                    type="number"
                    min={0}
                    step="0.5"
                    value={r.carryForwardDays}
                    onChange={(e) => set(i, 'carryForwardDays', e.target.value)}
                    onBlur={tidyDays(i, 'carryForwardDays')}
                    aria-label={t('bandCarry')}
                  />
                </td>
                <td className="px-2 py-1">
                  <input
                    className={inputCls}
                    type="number"
                    min={0}
                    step="0.5"
                    value={r.maxBalanceDays}
                    onChange={(e) => set(i, 'maxBalanceDays', e.target.value)}
                    onBlur={tidyDays(i, 'maxBalanceDays')}
                    aria-label={t('bandMaxBalance')}
                  />
                  {maxBalanceBelowEntitlement({ days: numOrNull(r.days), maxBalanceDays: numOrNull(r.maxBalanceDays) }) ? (
                    <p className="mt-1 text-xs text-amber-800 dark:text-amber-300" data-testid={`tier-max-below-${i}`}>
                      {t('maxBelowDays')}
                    </p>
                  ) : null}
                </td>
                <td className="px-2 py-1 text-right">
                  <button
                    type="button"
                    className={btnGhost}
                    // The last remaining row is not removable: an empty table is not a well-formed band
                    // set, and the server would refuse the save with a message the operator would then
                    // have to decode. Refusing the removal is the same rule stated earlier.
                    disabled={rows.length <= 1}
                    onClick={() => setRows((prev) => prev.filter((_, ix) => ix !== i))}
                  >
                    {t('bandRemove')}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          className={btnGhost}
          disabled={rows.length >= maxBands}
          onClick={() =>
            setRows((prev) => [
              ...prev,
              // A new row starts where the previous one ended, which is the only contiguous choice. It is the new
              // final tier, so it opens ticked; a previous tier left open is then named by the range message.
              { ...BLANK, fromYears: prev[prev.length - 1]?.toYears || '', noUpperLimit: true },
            ])
          }
        >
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
      <p className="text-xs text-muted-foreground">{t('maxBalanceNote')}</p>
      <TierSettingsNotUsedNotice
        own={ownTierRules}
        bands={stored.map((b) => ({ carryForwardDays: b.carryForwardDays ?? null, maxBalanceDays: b.maxBalanceDays ?? null }))}
        testId="tier-not-used-editor"
      />
      <input type="hidden" name="serviceBands" value={JSON.stringify(stored)} />
    </div>
  );
}
