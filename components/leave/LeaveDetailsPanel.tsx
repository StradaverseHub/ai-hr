'use client';

/**
 * Leave Details Side Panel (feedback 584edf44).
 *
 * A modern slide-out RIGHT side-sheet that replaces the old inline-expand "Breakdown" card. It presents the
 * leave picture for ONE leave type, driven ENTIRELY by the declarative descriptor in
 * entitlement-panel-config.ts. The panel iterates that descriptor, so adding a future breakdown line is a
 * one-line config change here, never a JSX edit (the item's core "configurable Calculation-Breakdown-Display
 * framework").
 *
 * 1f6fd6d8 rebuilt what it renders: four overlapping sections plus a reconciliation block became ONE column
 * that adds up (Eligible → … → Available Balance). The descriptor carries the layout too — signs, the two
 * dividing rules, the emphasised result rows and the expiry note under Brought Forward Forfeited — so this
 * file stayed a renderer rather than gaining a hardcoded copy of the reporter's design.
 *
 * DB-free client component: every figure arrives as a prop (the server already ran leaveEntitlementBreakdown +
 * leaveBalances and filtered the loaded requests). No formula is computed here — a field either PICKS an
 * already-computed value or renders an em-dash placeholder for a label whose mapping is deferred.
 *
 * ESS gating (65dec703): on /me (`applyEssConfig`) each section/field is gated against the leave type's
 * resolved ess-view config (missing key ⇒ visible); admin/HR pass it false and see everything.
 * Visual (639fdf77): the header shows the per-type icon + colour chip.
 *
 * r303 (31492f74) — HR'S SENTENCES. On the two HR mounts (`hrExplanation` set) each of the nine rows loses its
 * info icon and gains the sentences lib/leave-summary-explain.ts renders from the breakdown's `derivation`: how
 * THIS employee's figure was reached, not what the line means in general. An HR-authored explanation (Leave
 * Entitlement Formula Management) still shows, as a plain paragraph under the generated sentences. Without the
 * prop — every employee mount — the panel renders exactly what it rendered before r303 (pinned byte for byte by
 * test/r303-leave-summary-explain.dom.test.tsx against markup captured on the base).
 *
 * 21d5254a — what is INSIDE this sheet, apart from the date box, is drawn by leave-working.tsx, which My Leave › Leave
 * Details shows inside its own panel. This file keeps the sheet itself, and what it draws is unchanged.
 * Substrate: read-only presentation → NO DomainEvent. // substrate: read-only, no event
 */
import { ActionButton } from '@/components/ui/action-button';
import * as Dialog from '@radix-ui/react-dialog';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { leaveVisual } from '@/lib/leave-visual';
import { formatDmy } from '@/lib/date-display';
import { DateField } from '@/components/ui/date-field';
import type { EligibilityNotice } from '@/lib/entitlement-status';
import type { EntitlementBreakdownData, HrLeaveSummaryExplanation } from './EntitlementBreakdown';
import type { PanelSummary } from './entitlement-panel-config';
import { useLeaveWorking } from './leave-working';

export function LeaveDetailsPanel({
  data,
  summary,
  visual,
  asOf,
  action,
  hiddenParams = {},
  applyEssConfig = false,
  eligibility,
  open,
  onOpenChange,
  hideTrigger = false,
  hideAsOfForm = false,
  footnote = null,
  triggerLabel,
  triggerClassName,
  hrExplanation,
  voice = 'hr',
  dmyDates = false,
}: {
  data: EntitlementBreakdownData;
  summary: PanelSummary;
  /** Display-only per-type theming (639fdf77). Unconfigured ⇒ code-keyed default icon, no chip. */
  visual: { color: string | null; icon: string | null; code: string | null };
  asOf: string;
  action: string;
  /** A value may REPEAT (a multi-select filter posts one param per ticked value), so an array is a
   *  first-class value here — flattening it to a single string would silently drop the rest. */
  hiddenParams?: Record<string, string | string[]>;
  applyEssConfig?: boolean;
  /**
   * r212 (8ebf77ae) — WHICH ELIGIBILITY RULES EXIST FOR THIS LEAVE TYPE, AND WHY EACH ONE MISSED YOU.
   *
   * Plain already-resolved data (`lib/entitlement-status.ts`), computed server-side by
   * `explainEntitlementEligibility` + `eligibilityNoticeFrom` (core/entitlement-template.ts) — the SAME
   * `resolveOrgCriteriaTargets` calls the resolver decides with, never a second matcher. Nothing here
   * recomputes eligibility; this component only renders sentences.
   *
   * WHERE IT COMES FROM: `leaveEntitlementBreakdown` (core/read.ts) attaches it to the breakdown — and only
   * where the status is `no_eligibility_match`, which is the one state that means "tables exist and nothing
   * reached you" — and `EntitlementBreakdown` hands it down here. So every caller of that adapter (/leave,
   * the employee balances screen, /admin/personnel/[id]) gets it without knowing about it.
   *
   * OPTIONAL, and absent is a legitimate value: `components/leave/leave-cards.tsx` mounts this panel from a
   * row that carries no breakdown of its own, and it shows exactly what it showed before. Deliberately NOT
   * ESS-gated — an employee whose leave resolves to nothing is precisely the person these sentences are
   * for, which is the same argument the status notice above is ungated on.
   */
  eligibility?: EligibilityNotice;
  /** Controlled-open mode (Leave View Dashboard 6d78f373): when `open`/`onOpenChange` are supplied the caller
   *  owns the Dialog open state (e.g. a summary card that is itself the trigger). Omit both ⇒ uncontrolled,
   *  the panel manages its own open state via the internal "View Breakdown" trigger (today's behaviour). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Hide the built-in "View Breakdown" trigger (used with controlled-open, where an external card opens it). */
  hideTrigger?: boolean;
  /**
   * r302 (6c9802c9) — hide the as-at date form. My Leave replaced "As at" with a Year selector: the panel there
   * shows one leave year's figures, read at that year's last day, and an as-at form beside them would post a
   * date nothing on the page reads. Omit it and every other host is byte-identical.
   */
  hideAsOfForm?: boolean;
  /** r302 hand-fix — one plain line under the column (My Leave: what the card's Balance counts beyond this leave
   *  year, so the column that adds up and the card's figure are never left to contradict each other silently). */
  footnote?: string | null;
  /**
   * r242 — the built-in trigger's CAPTION and CLASSES, for a host whose surface names this affordance
   * differently. Employee Balances puts it in a table cell under an "Explanation" heading, where the
   * default stacked "Breakdown" link reads as a stray word and its `mt-2` fights the row.
   *
   * A PLAIN STRING, resolved by the caller — never a translator function. Handing a client island a
   * closure across the RSC boundary is a 500 on every request that tsc, the suite and `next build` all
   * stay green through (r123). Omit BOTH and this component is byte-identical to what /me, /leave and
   * the personnel record render today; that is the property that keeps this an addition, not a change.
   */
  triggerLabel?: string;
  triggerClassName?: string;
  /**
   * r303 (31492f74) — HR MOUNTS ONLY. Replaces each row's info icon with sentences written from this employee's
   * own records (see the header). A plain object built on the server — no closure crosses the boundary (r123).
   * Omit it and nothing about this panel changes.
   */
  hrExplanation?: HrLeaveSummaryExplanation;
  /**
   * r404 (42e55e2b) — WHO THE STEP-BY-STEP SENTENCES ADDRESS. `'hr'` (the default, so both HR mounts are
   * byte-identical) speaks about "this employee"; `'self'` is My Leave › Leave Details, where the reader IS the
   * employee, and the seven sentences that name a third person (`SELF_VOICED_EXPLAIN_KEYS`) resolve under
   * `leave.breakdown.explainSelf` instead. Every other sentence is already person-neutral and is shared. (Since 21d5254a
   * that page shows the working in its own panel, `LeaveWorking`, which always speaks to "you".)
   */
  voice?: 'hr' | 'self';
  /** r422 — OPT-IN: draw every date as DD-MMM-YYYY (lib/date-display.ts). The Personnel profile passes it. */
  dmyDates?: boolean;
}) {
  const t = useTranslations('leave.breakdown');
  // r422 — OPT-IN (the Personnel profile): every date this panel draws reads DD-MMM-YYYY. Off, a date is
  // drawn exactly as before, so Leave Details, Employee Balances and My Leave are unchanged.
  const dateText = (iso: string) => (dmyDates ? formatDmy(iso) : iso);

  // 21d5254a — whose figures these are, why one is 0.00, and the lines that add up: components/leave/leave-working.tsx,
  // which My Leave › Leave Details shows as well.
  const working = useLeaveWorking({ data, summary, asOf, applyEssConfig, eligibility, hrExplanation, voice, dateText });

  const iconVisual = leaveVisual({ color: visual.color, icon: visual.icon, code: visual.code });
  const HeaderIcon = iconVisual.Icon;

  // Controlled when the caller drives `open` (a card owns the state for its highlight); else uncontrolled.
  const rootProps = open !== undefined ? { open, onOpenChange } : {};

  return (
    <Dialog.Root {...rootProps}>
      {!hideTrigger && (
        <Dialog.Trigger asChild>
          <button
            type="button"
            className={triggerClassName ?? 'mt-2 text-xs font-medium text-primary underline-offset-2 hover:underline'}
          >
            {triggerLabel ?? t('viewBreakdown')}
          </button>
        </Dialog.Trigger>
      )}
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content
          className="fixed inset-y-0 right-0 z-50 flex h-full w-full max-w-md flex-col overflow-y-auto border-l border-border bg-popover text-popover-foreground shadow-lg"
          aria-describedby={undefined}
        >
          {/* Header: leave-type icon + colour chip + name, and a close button. */}
          <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-border bg-popover px-5 py-4">
            <div className="min-w-0">
              <Dialog.Title className="flex items-center gap-2 text-base font-semibold">
                <span className={iconVisual.hasColor ? `rounded-md p-1 ${iconVisual.chipClass}` : undefined}>
                  <HeaderIcon className="size-4 shrink-0" aria-hidden />
                </span>
                <span className="truncate">{data.leaveType}</span>
              </Dialog.Title>
              <p className="mt-0.5 text-xs text-muted-foreground">{t('panelSubtitle', { date: dateText(asOf) })}</p>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label={t('close')}
                className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground dark:hover:bg-muted/40"
              >
                <X className="size-4" />
              </button>
            </Dialog.Close>
          </div>

          <div className="space-y-5 px-5 py-4">
            {working.pooled}
            {/* As-at date control — the preserved ?asOf= GET form, moved INTO the panel. */}
            {!hideAsOfForm && (
            <form method="GET" action={action} className="flex flex-wrap items-end gap-2">
              {Object.entries(hiddenParams).flatMap(([k, v]) =>
                (Array.isArray(v) ? v : [v]).map((one, i) => (
                  <input key={`${k}-${i}`} type="hidden" name={k} value={one} />
                )),
              )}
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                {t('asAtDate')}
                {dmyDates ? (
                  <DateField
                    name="asOf"
                    defaultValue={asOf}
                    className="rounded-md border border-input bg-background px-2 py-1 text-sm text-foreground"
                    label={t('asAtDate')}
                  />
                ) : (
                  <input
                    type="date"
                    name="asOf"
                    defaultValue={asOf}
                    className="rounded-md border border-input bg-background px-2 py-1 text-sm text-foreground"
                  />
                )}
              </label>
              <ActionButton
                type="submit"
                className="rounded-md border border-input bg-background px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted dark:hover:bg-muted/40"
              >
                {t('apply')}
              </ActionButton>
            </form>
            )}

            {working.status}
            {working.lines}
            {footnote && (
              <p className="text-xs text-muted-foreground" data-testid="panel-footnote">
                {footnote}
              </p>
            )}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
