'use client';

/**
 * THE LEAVE ADJUSTMENTS LIST (board 864b2f2d): the filter card and the table, on the landing page and on View History. The
 * rows, their order and what each reader may see are the server's (core/leave-adjustment-reads.ts); the filters, the page
 * and the open details live in the address (lib/leave-adjustment-list.ts).
 */
import { useRef, useState, useTransition, type FormEvent } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { ActionNavigateForm } from '@/components/action-navigate-form';
import { AdjustmentDetails, AdjustmentStatus, type ReadAdjustmentDetails } from '@/components/leave/adjustment-details';
import { Button, Field, btnGhost, btnPrimary, inputCls, tableAmountCls, tableDateCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { ChoiceSelect } from '@/components/ui/choice-select';
import { ConfirmSubmit, NoticeDialog } from '@/components/ui/confirm-submit';
import { DateField } from '@/components/ui/date-field';
import type { ActionNavigation } from '@/lib/action-navigation';
import { formatDmy } from '@/lib/date-display';
import {
  ADJUSTMENT_DETAILS_PARAM,
  adjustmentFilterParams,
  adjustmentFiltersOf,
  signedDays,
  type LeaveAdjustmentFilters,
} from '@/lib/leave-adjustment-list';
import { requestRefOf } from '@/lib/leave-credit-history';
import { pageHref } from '@/lib/pagination';
import { cn } from '@/lib/utils';
import type { LeaveAdjustmentRow } from '@/packs/leave/service';

type Choice = { value: string; label: string };

/** Nothing is filtered until Apply Filters. Reset puts the boxes back to the filters in use; Clear All removes them. */
export function AdjustmentFilters({
  base,
  size,
  filters,
  companies,
  leaveTypes,
}: {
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
  const open = (next: LeaveAdjustmentFilters) =>
    start(() => router.push(pageHref(base, { ...adjustmentFilterParams(adjustmentFiltersOf(adjustmentFilterParams(next))), size })));
  const apply = (e: FormEvent) => {
    e.preventDefault();
    open(draft);
  };

  return (
    <form
      onSubmit={apply}
      role="search"
      aria-label={tFilters('label')}
      aria-busy={busy}
      className="space-y-4 rounded-lg border border-border bg-card p-4"
      data-testid="adjustment-filters"
    >
      {/* A date is 9rem wide at least, so two of them and their gap want 18.5rem. Where a column has less, To stands under From. */}
      <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-[repeat(3,minmax(0,1fr))_minmax(18.5rem,1.7fr)_minmax(0,1.1fr)]">
        <Field label={tFilters('company')} className="min-w-0">
          <ChoiceSelect
            options={companies}
            blank={tFilters('allCompanies')}
            value={draft.companyId ?? ''}
            onChange={(v) => set({ companyId: v || undefined })}
            aria-label={tFilters('company')}
            className={inputCls}
          />
        </Field>
        <Field label={tFilters('leaveType')} className="min-w-0">
          <ChoiceSelect
            options={leaveTypes}
            blank={tFilters('allLeaveTypes')}
            value={draft.leaveTypeId ?? ''}
            onChange={(v) => set({ leaveTypeId: v || undefined })}
            aria-label={tFilters('leaveType')}
            className={inputCls}
          />
        </Field>
        <Field label={tFilters('type')} className="min-w-0">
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
        <fieldset className="min-w-0 lg:col-span-2 xl:col-span-1">
          <legend className="mb-1.5 text-xs font-medium text-muted-foreground">{tFilters('date')}</legend>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-2">
            <DateField
              value={draft.from ?? ''}
              max={draft.to}
              onChange={(e) => set({ from: e.target.value || undefined })}
              label={tFilters('dateFrom')}
              emptyText={tFilters('from')}
              className={inputCls}
            />
            <DateField
              value={draft.to ?? ''}
              min={draft.from}
              onChange={(e) => set({ to: e.target.value || undefined })}
              label={tFilters('dateTo')}
              emptyText={tFilters('to')}
              className={inputCls}
            />
          </div>
        </fieldset>
        <Field label={tFilters('employee')} className="min-w-0">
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
      <div className="flex flex-wrap items-center justify-end gap-3">
        <button
          type="button"
          onClick={() => {
            setDraft({});
            open({});
          }}
          className="h-9 px-1 text-sm font-medium text-primary underline underline-offset-4 hover:no-underline"
        >
          {tFilters('clearAll')}
        </button>
        <button type="button" onClick={() => setDraft(filters)} className={btnGhost}>
          {tFilters('reset')}
        </button>
        <button type="submit" className={btnPrimary}>
          {tFilters('apply')}
        </button>
      </div>
    </form>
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
