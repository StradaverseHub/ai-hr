'use client';

/**
 * THE LEAVE ADJUSTMENTS LIST (board 864b2f2d): the head of the card with its filters, and the table, on the landing page and
 * on View History. The rows, their order and what each reader may see are the server's (core/leave-adjustment-reads.ts); the
 * filters, the page and the open details live in the address (lib/leave-adjustment-list.ts).
 */
import { ChevronDown } from 'lucide-react';
import { useId, useRef, useState, useTransition, type FormEvent } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ActionNavigateForm } from '@/components/action-navigate-form';
import { AdjustmentDetails, AdjustmentStatus, type ReadAdjustmentDetails } from '@/components/leave/adjustment-details';
import { Button, Field, btnGhost, btnPrimary, inputCls, tableAmountCls, tableDateCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { ConfirmSubmit, NoticeDialog } from '@/components/ui/confirm-submit';
import { DateField } from '@/components/ui/date-field';
import { SameSpace } from '@/components/ui/same-space';
import type { ActionNavigation } from '@/lib/action-navigation';
import { formatDmy } from '@/lib/date-display';
import {
  ADJUSTMENT_DETAILS_PARAM,
  adjustmentFilterParams,
  adjustmentFiltersInUse,
  adjustmentFiltersOf,
  signedDays,
  type LeaveAdjustmentFilters,
} from '@/lib/leave-adjustment-list';
import { requestRefOf } from '@/lib/leave-credit-history';
import { pageHref } from '@/lib/pagination';
import { cn } from '@/lib/utils';
import type { LeaveAdjustmentRow } from '@/packs/leave/service';

type Choice = { value: string; label: string };

/** The fields below the width where all of them are one line: two on a line, one in a card narrower than a phone's. */
const half = 'min-w-0 w-full @min-[20rem]:w-[calc(50%-0.375rem)] @min-[52rem]:w-auto';
/** The same for what needs more room: the whole line on a phone. */
const wide = 'min-w-0 w-full @min-[32rem]:w-[calc(50%-0.375rem)] @min-[52rem]:w-auto';
/** A date box is as tall as the lists beside it, which the app makes 2.75rem on a phone and for a finger. */
const dateHeight = 'max-sm:h-11 pointer-coarse:h-11';

/**
 * b7033bea — THE HEAD OF THE CARD: its title, the Filters button, and the filters it opens between the title and the pager.
 *
 * Closed every time the page opens, also with filters in the address, and then as HR leaves it until they leave the page: that
 * is state of this page, not of the address. The number on the button is counted from the address, so a list that is shorter
 * than it could be says so while the filters are closed. The same way as on Application Status (application-status-filters.tsx).
 *
 * Nothing is filtered until Apply Filters. Reset puts the boxes back to the filters in use; Clear All removes them. Closing
 * does neither: what was chosen and not applied is still there when the filters open again.
 */
export function AdjustmentFilters({
  title,
  base,
  size,
  filters,
  companies,
  leaveTypes,
}: {
  /** The name of the list, at the left of the button. */
  title: string;
  /** The list's own address. */
  base: string;
  /** Rows per page, kept when the filters change. */
  size: string;
  filters: LeaveAdjustmentFilters;
  companies: readonly Choice[];
  leaveTypes: readonly Choice[];
}) {
  const tFilters = useTranslations('admin.leaveAdjustments.filters');
  const tDirection = useTranslations('admin.leaveAdjustments.direction');
  const router = useRouter();
  const [busy, start] = useTransition();
  const [open, setOpen] = useState(false);
  const row = useId();
  const count = adjustmentFiltersInUse(filters);
  const [draft, setDraft] = useState(filters);
  // Back, Forward and Clear All change the filters in use under this form: the boxes follow.
  const inUse = JSON.stringify(adjustmentFilterParams(filters));
  const [shown, setShown] = useState(inUse);
  if (shown !== inUse) {
    setShown(inUse);
    setDraft(filters);
  }

  const set = (change: LeaveAdjustmentFilters) => setDraft((d) => ({ ...d, ...change }));
  // Through the address reader, so a blank or a half-typed date is no filter here either.
  const show = (next: LeaveAdjustmentFilters) =>
    start(() => router.push(pageHref(base, { ...adjustmentFilterParams(adjustmentFiltersOf(adjustmentFilterParams(next))), size })));
  const apply = (e: FormEvent) => {
    e.preventDefault();
    show(draft);
  };

  return (
    <>
      {/* The strip SectionHeader draws, with a button at its right: the themes know it by the same hook. */}
      <div data-ui-section-header className="flex min-h-14 flex-wrap items-center gap-3 border-b border-border px-4 py-2.5 text-sm font-medium">
        {/* A long title goes onto two lines before the button goes under it. */}
        <span className="min-w-0 flex-[1_1_8.5rem]">{title}</span>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={row}
          onClick={() => setOpen(!open)}
          className={cn(btnGhost, 'ml-auto shrink-0 gap-1.5 whitespace-nowrap tabular-nums')}
          data-testid="adjustment-filters-button"
        >
          {/* The number has its room from the start, so the button keeps its size when it comes and goes. */}
          <SameSpace show={count > 0 ? 'some' : 'none'} options={[{ key: 'none', text: tFilters('button') }, { key: 'some', text: tFilters('buttonCount', { count: count || 5 }) }]} />
          <ChevronDown aria-hidden className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
        </button>
      </div>
      {/* Atelier orders the parts of a card that has a pager (app/atelier.css): this one stands between the head and the pager. */}
      <div id={row} hidden={!open} className="border-b border-border bg-muted/30 px-4 py-3 atelier:-order-2!" data-testid="adjustment-filter-row">
        <form onSubmit={apply} role="search" aria-label={tFilters('label')} aria-busy={busy} className="@container" data-testid="adjustment-filters">
          {/* By the room the card has, not the window, for the menu can be open or closed. From 52rem the five fields are one line.
              The buttons stand beside the last field where the words of the language leave them the room, else under it as a group. */}
          <div className="flex flex-wrap items-end gap-3 @min-[52rem]:gap-x-2">
            <div className="contents @min-[52rem]:grid @min-[52rem]:min-w-0 @min-[52rem]:flex-[1_1_51rem] @min-[52rem]:grid-cols-[repeat(3,minmax(9rem,1fr))_minmax(13rem,1.35fr)_minmax(9rem,1.1fr)] @min-[52rem]:items-end @min-[52rem]:gap-2">
              <Field label={tFilters('company')} className={wide}>
                <ChoiceSelect
                  options={companies}
                  blank={tFilters('allCompanies')}
                  value={draft.companyId ?? ''}
                  onChange={(v) => set({ companyId: v || undefined })}
                  aria-label={tFilters('company')}
                  className={inputCls}
                />
              </Field>
              <Field label={tFilters('leaveType')} className={half}>
                <ChoiceSelect
                  options={leaveTypes}
                  blank={tFilters('allLeaveTypes')}
                  value={draft.leaveTypeId ?? ''}
                  onChange={(v) => set({ leaveTypeId: v || undefined })}
                  aria-label={tFilters('leaveType')}
                  className={inputCls}
                />
              </Field>
              <Field label={tFilters('type')} className={half}>
                <select
                  value={draft.direction ?? ''}
                  onChange={(e) => set({ direction: e.target.value === 'add' || e.target.value === 'deduct' ? e.target.value : undefined })}
                  className={inputCls}
                  aria-label={tFilters('type')}
                >
                  <option value="">{tFilters('allTypes')}</option>
                  <option value="add">{tDirection('add')}</option>
                  <option value="deduct">{tDirection('deduct')}</option>
                </select>
              </Field>
              <fieldset className={wide}>
                <legend className="mb-1.5 text-xs font-medium text-muted-foreground">{tFilters('date')}</legend>
                {/* One box for the two dates. A calendar for each opens from its own half. */}
                <div className={cn(inputCls, dateHeight, 'items-center gap-1 py-0 has-[:focus-visible]:border-ring [&_[data-date-field]]:min-w-0 [&_[data-date-field]]:flex-1 [&_[data-date-field]>svg]:hidden')}>
                  <DateField
                    value={draft.from ?? ''}
                    max={draft.to}
                    onChange={(e) => set({ from: e.target.value || undefined })}
                    label={tFilters('dateFrom')}
                    emptyText={tFilters('from')}
                    className="h-full rounded-sm"
                  />
                  <span aria-hidden className="text-muted-foreground">–</span>
                  <DateField
                    value={draft.to ?? ''}
                    min={draft.from}
                    onChange={(e) => set({ to: e.target.value || undefined })}
                    label={tFilters('dateTo')}
                    emptyText={tFilters('to')}
                    className="h-full rounded-sm"
                  />
                </div>
              </fieldset>
              <Field label={tFilters('employee')} className={wide}>
                <input
                  type="search"
                  value={draft.search ?? ''}
                  maxLength={100}
                  onChange={(e) => set({ search: e.target.value || undefined })}
                  placeholder={tFilters('employeePlaceholder')}
                  className={inputCls}
                />
              </Field>
            </div>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setDraft({});
                  show({});
                }}
                className="h-9 whitespace-nowrap rounded-md px-1 text-sm font-medium text-primary underline underline-offset-4 outline-none hover:no-underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                {tFilters('clearAll')}
              </button>
              <button type="button" onClick={() => setDraft(filters)} className={cn(btnGhost, 'whitespace-nowrap px-3')}>
                {tFilters('reset')}
              </button>
              <button type="submit" className={cn(btnPrimary, 'whitespace-nowrap px-3')}>
                {tFilters('apply')}
              </button>
            </div>
          </div>
        </form>
      </div>
    </>
  );
}

/** The table. View Details writes the adjustment into the address without reading the list again, so a link opens it, Back
 *  closes it, and the filters, the page and the place in the list stay as they were. */
export function AdjustmentTable({
  rows,
  filtered,
  readDetails,
  reverse,
}: {
  rows: readonly LeaveAdjustmentRow[];
  /** Whether filters are in use: it changes what an empty list says. */
  filtered: boolean;
  readDetails: ReadAdjustmentDetails;
  reverse: (formData: FormData) => Promise<ActionNavigation>;
}) {
  const t = useTranslations('admin.leaveAdjustments');
  const pathname = usePathname();
  const params = useSearchParams();
  const openId = params.get(ADJUSTMENT_DETAILS_PARAM) || null;
  /** What the drawer holds, kept while it slides out. `n` makes every opening a fresh one. */
  const [held, setHeld] = useState({ id: openId, n: 0 });
  if (openId !== null && openId !== held.id) setHeld({ id: openId, n: held.n + 1 });
  /** The details were opened here, so closing them is a step back. */
  const opened = useRef(false);

  const addressWith = (id: string | null) => {
    const next = new URLSearchParams(params.toString());
    if (id) next.set(ADJUSTMENT_DETAILS_PARAM, id);
    else next.delete(ADJUSTMENT_DETAILS_PARAM);
    const query = next.toString();
    return query ? `${pathname}?${query}` : pathname;
  };
  const view = (id: string) => {
    setHeld((h) => ({ id, n: h.n + 1 }));
    opened.current = true;
    window.history.pushState(null, '', addressWith(id));
  };
  const close = () => {
    if (opened.current) window.history.back();
    else window.history.replaceState(null, '', addressWith(null));
    opened.current = false;
  };

  return (
    <>
      <div className="relative overflow-x-auto">
        {/* `relative`: a hidden heading is positioned, and it must stay inside the table's own scroll, not widen the page. */}
        {/* Ten columns: narrow enough that Reverse, the last, is in view beside the menu on a 1440 px screen. */}
        <table className="w-full text-sm" data-testid="adjustment-list" data-wrap-headings="">
          <thead className={theadCls}>
            <tr>
              <th scope="col" className={thCls}>{t('list.reference')}</th>
              <th scope="col" className={thCls}>{t('filters.date')}</th>
              <th scope="col" className={thCls}>{t('filters.leaveType')}</th>
              <th scope="col" className={thCls}>{t('list.type')}</th>
              <th scope="col" className={cn(thCls, 'text-right')}>{t('list.days')}</th>
              <th scope="col" className={thCls}>{t('list.effective')}</th>
              <th scope="col" className={cn(thCls, 'text-right')}>{t('list.employees')}</th>
              <th scope="col" className={thCls}>{t('list.adjustedBy')}</th>
              <th scope="col" className={thCls}>{t('list.status')}</th>
              <th scope="col" className={thCls}><span className="sr-only">{t('list.actions')}</span></th>
            </tr>
          </thead>
          <tbody className={tbodyCls}>
            {rows.map((row) => (
              <tr key={row.id} data-adjustment={row.id} data-open={row.id === openId || undefined} className={row.id === openId ? 'bg-muted' : undefined}>
                <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">{requestRefOf(row.id)}</td>
                <td className={cn('px-3 py-2.5', tableDateCls)}>{formatDmy(row.adjustedOn)}</td>
                <td className="min-w-40 px-3 py-2.5">
                  <span className="block">{row.leaveTypes.join(', ')}</span>
                  <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{row.reason}</span>
                </td>
                <td className="px-3 py-2.5">{row.days < 0 ? t('direction.deduct') : t('direction.add')}</td>
                <td className={cn('px-3 py-2.5', tableAmountCls)}>{signedDays(row.days)}</td>
                <td className={cn('px-3 py-2.5', tableDateCls)}>{formatDmy(row.effectiveOn)}</td>
                <td className={cn('px-3 py-2.5', tableAmountCls)}>{row.employees}</td>
                <td className="min-w-28 px-3 py-2.5">{row.adjustedBy ?? '—'}</td>
                <td className="px-3 py-2.5"><AdjustmentStatus reversed={row.reversed} /></td>
                <td className="px-3 py-2.5">
                  {/* Two places of their own, so View Details is in one line down the list. */}
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      aria-label={t('list.viewDetailsOf', { reference: requestRefOf(row.id) })}
                      onClick={() => view(row.id)}
                    >
                      {t('list.viewDetails')}
                    </Button>
                    {row.reversed ? null : <ReverseButton row={row} reverse={reverse} returnTo={addressWith(null)} />}
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr>
                <td colSpan={10} className="px-3 py-6 text-center text-muted-foreground">
                  {filtered ? t('list.noneMatch') : t('list.none')}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      {held.id ? (
        <AdjustmentDetails
          key={`${held.id}-${held.n}`}
          id={held.id}
          row={rows.find((r) => r.id === held.id)}
          open={openId !== null}
          onClose={close}
          read={readDetails}
        />
      ) : null}
    </>
  );
}

const reverseLook = 'text-destructive hover:text-destructive';

/**
 * Reversing is all or nothing (core/leave-adjustment.ts `reverseLeaveAdjustmentBatch`): it refuses an adjustment that also
 * covers employees outside this administrator's access. The button says so when pressed, instead of asking for a
 * confirmation the service would refuse. The service checks again either way.
 */
function ReverseButton({ row, reverse, returnTo }: { row: LeaveAdjustmentRow; reverse: (formData: FormData) => Promise<ActionNavigation>; returnTo: string }) {
  const tList = useTranslations('admin.leaveAdjustments.list');
  const tLeave = useTranslations('admin.leave');
  const [told, setTold] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const label = tList('reverseOf', { reference: requestRefOf(row.id) });
  if (!row.reversible) {
    return (
      <>
        <Button ref={button} type="button" variant="outline" size="sm" className={reverseLook} aria-label={label} onClick={() => setTold(true)}>
          {tLeave('adjustmentsReverse')}
        </Button>
        {told ? (
          <NoticeDialog
            title={label}
            description={tList('notReversible')}
            closeLabel={tList('close')}
            onClose={() => setTold(false)}
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              button.current?.focus();
            }}
          />
        ) : null}
      </>
    );
  }
  return (
    <ActionNavigateForm action={reverse}>
      <input type="hidden" name="batchId" value={row.id} />
      <input type="hidden" name="returnTo" value={returnTo} />
      {/* It writes compensating rows and can be done once, so it asks first. */}
      <ConfirmSubmit
        variant="outline"
        size="sm"
        className={reverseLook}
        confirmVariant="destructive"
        disableWhilePending
        aria-label={label}
        title={label}
        description={tLeave('adjustmentsReverseConfirm')}
        confirmLabel={tLeave('adjustmentsReverse')}
      >
        {tLeave('adjustmentsReverse')}
      </ConfirmSubmit>
    </ActionNavigateForm>
  );
}
