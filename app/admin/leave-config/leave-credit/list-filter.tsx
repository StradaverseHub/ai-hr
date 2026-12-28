'use client';

import { useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { btnGhost, inputCls } from '@/components/ui';
import { cn } from '@/lib/utils';
import { DateField } from '@/components/ui/date-field';
import type { CreditEmployee, SearchCreditEmployees } from '@/lib/leave-credit-movements';
import type { CreditRegisterStatus } from '@/lib/leave-credit-register';
import { creditListHref, datesReversed, type CreditListFilters } from '@/lib/replacement-credit-list';
import { EmployeeSearch } from './employee-search';

/** Five controls in one row where there is room; elsewhere the two dates share a row and the others have one each. */
export const filterGridCls = 'grid grid-cols-2 items-end gap-3 @4xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_9.5rem_9.5rem_auto]';

/** The label over a filter, in the list's form and in the panel. */
export function FilterField({ id, label, wide, children }: { id: string; label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={cn('min-w-0', wide && 'col-span-2 @4xl:col-span-1')}>
      <label htmlFor={id} className="mb-1.5 block text-xs font-medium text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}

/**
 * 939767d3 — the filters of the list of Replacement Credits. The address is the filter: Apply puts the fields into it, so a copied
 * link opens the same list, and the figures above follow it too. A To before its From says so and asks for nothing: what is on the
 * page stays, and the message has its place under the fields before it is there, so nothing moves.
 */
export function CreditListFilter({
  filters,
  employee,
  statuses,
  search,
}: {
  filters: CreditListFilters;
  employee: CreditEmployee | null;
  statuses: readonly { value: CreditRegisterStatus; label: string }[];
  search: SearchCreditEmployees;
}) {
  const t = useTranslations('admin.leaveCredit');
  const tr = useTranslations('admin.leaveCreditRegister');
  const router = useRouter();
  const [opening, startOpening] = useTransition();
  const fields = { employee, status: filters.status ?? ('' as const), from: filters.from ?? '', to: filters.to ?? '' };
  const [chosen, setChosen] = useState(fields);
  // Back, forward and a link to another list: the fields say what the address says, and keep their focus.
  const address = creditListHref(filters);
  const [seen, setSeen] = useState(address);
  if (seen !== address) {
    setSeen(address);
    setChosen(fields);
  }
  const reversed = datesReversed(chosen.from, chosen.to);
  const show = (next: CreditListFilters) => startOpening(() => router.push(creditListHref(next), { scroll: false }));

  return (
    <form
      className="@container relative"
      data-testid="credit-list-filter"
      aria-busy={opening}
      onSubmit={(event) => {
        event.preventDefault();
        if (reversed) return;
        show({ employee: chosen.employee?.id, status: chosen.status || undefined, from: chosen.from, to: chosen.to });
      }}
    >
      <div className={filterGridCls}>
        <FilterField id="credit-filter-employee" label={t('filterEmployee')} wide>
          <EmployeeSearch id="credit-filter-employee" name="employee" value={chosen.employee} onChange={(next) => setChosen((now) => ({ ...now, employee: next }))} search={search} />
        </FilterField>
        <FilterField id="credit-filter-status" label={tr('filterStatus')} wide>
          <select id="credit-filter-status" name="status" value={chosen.status} onChange={(event) => setChosen({ ...chosen, status: event.target.value as CreditRegisterStatus | '' })} className={inputCls}>
            <option value="">{tr('allStatuses')}</option>
            {statuses.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}
          </select>
        </FilterField>
        <FilterField id="credit-filter-from" label={tr('workedFrom')}>
          <DateField id="credit-filter-from" name="from" label={tr('workedFrom')} value={chosen.from} onChange={(event) => setChosen({ ...chosen, from: event.target.value })} className={inputCls} />
        </FilterField>
        <FilterField id="credit-filter-to" label={tr('workedTo')}>
          <DateField id="credit-filter-to" name="to" label={tr('workedTo')} value={chosen.to} onChange={(event) => setChosen({ ...chosen, to: event.target.value })} aria-invalid={reversed} aria-describedby="credit-filter-dates" className={inputCls} />
        </FilterField>
        <div className="col-span-2 flex gap-2 @4xl:col-span-1">
          <button type="submit" className={btnGhost}>{t('filterApply')}</button>
          <button
            type="button"
            className={btnGhost}
            onClick={() => {
              setChosen({ employee: null, status: '', from: '', to: '' });
              show({});
            }}
          >
            {t('filterClear')}
          </button>
        </div>
      </div>
      <div className="mt-2 @4xl:absolute @4xl:inset-x-0 @4xl:top-full @4xl:mt-0">
        <DatesMessage id="credit-filter-dates" shown={reversed} text={tr('datesReversed')} />
      </div>
    </form>
  );
}

/** Its space is kept while there is nothing to say, so the page does not move when there is. */
export function DatesMessage({ id, shown, text }: { id: string; shown: boolean; text: string }) {
  return (
    <div className="grid text-xs text-red-700 *:col-start-1 *:row-start-1 dark:text-red-400">
      <span aria-hidden className="invisible">{text}</span>
      <span id={id} role="alert">{shown ? text : ''}</span>
    </div>
  );
}
