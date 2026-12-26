'use client';

/**
 * ef42c78b: LOOK UP ONE EMPLOYEE across every leave type: which entitlement table each leave type gives them. The page for all
 * leave types opens it from its button; a link that names an employee and no leave type (the employee's Profile > Leave, an
 * older Employee Assignment address) opens it with the answer. The address is the state: `lookup=1`, `q`, `employee`, `asOf`.
 *
 * The search is the employee picker's own (searchEmployeePicksAction), one page at a time.
 */
import { useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useAddressDrawer } from '@/components/leave/address-drawer';
import { PagedSearchBox, PagedSearchPager, usePagedSearch } from '@/components/paged-search';
import { btnGhost } from '@/components/ui';
import { Drawer } from '@/components/ui/drawer';
import { formatDmy } from '@/lib/date-display';
import type { EmployeePick, SelectionCursor } from '@/packs/leave/service';
import { searchEmployeePicksAction } from '../employee-picker-actions';
import { addressWith, coverageViewFrom } from './coverage-address';
import { readEmployeeTablesAction } from './coverage-actions';
import { DayField, askableDay } from './coverage-drawer';
import { EmployeeTablesList, type FollowingTypes } from './employee-tables';
import { useAnswer } from './use-answer';

const BUTTON_ID = 'employee-look-up';
const askTables = (question: string) => readEmployeeTablesAction(JSON.parse(question));
const change = (next: Parameters<typeof addressWith>[1], how: 'pushState' | 'replaceState' = 'pushState') =>
  window.history[how](null, '', addressWith(new URLSearchParams(window.location.search), next));

export function EmployeeLookUp({ today, following, button = true }: { today: string; following: FollowingTypes; button?: boolean }) {
  const t = useTranslations('admin.entitlementCoverage');
  const params = useSearchParams();
  const { employee, asOf } = coverageViewFrom(params);
  const open = employee !== null || params.get('lookup') === '1';
  const day = asOf && askableDay(asOf) && asOf !== today ? asOf : null;
  const drawer = useAddressDrawer(open ? 'open' : null, { employee, asOf: day, q: params.get('q') ?? '' });
  const shown = drawer.body;

  return (
    <>
      {button ? (
        <button type="button" id={BUTTON_ID} aria-haspopup="dialog" className={btnGhost} onClick={() => change({ lookup: '1' })}>
          {t('lookUp')}
        </button>
      ) : null}
      <Drawer
        open={drawer.open}
        onOpenChange={(next) => {
          if (next) return;
          drawer.startClosing();
          change({ lookup: null, q: null, employee: null, asOf: null });
        }}
        title={t('lookUp')}
        description={t('lookUpHelp')}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          document.getElementById(BUTTON_ID)?.focus({ preventScroll: true });
        }}
      >
        {shown ? (
          <div className="space-y-5 text-sm" data-testid="employee-look-up-panel">
            <DayField asOf={shown.asOf} today={today} onAsOf={(next) => change({ asOf: next }, 'replaceState')} />
            {shown.employee ? (
              <OneEmployee key={shown.employee} employmentId={shown.employee} asOf={shown.asOf} today={today} following={following} />
            ) : (
              <Search first={shown.q} />
            )}
          </div>
        ) : null}
      </Drawer>
    </>
  );
}

function Search({ first }: { first: string }) {
  const t = useTranslations('admin.entitlementCoverage');
  const list = usePagedSearch<EmployeePick, SelectionCursor>(searchEmployeePicksAction);
  // A search the address already holds is typed in once; the empty first page is never asked for.
  const seeded = useRef(false);
  const { setSearch } = list;
  useEffect(() => {
    if (seeded.current || !first) return;
    seeded.current = true;
    setSearch(first);
  }, [first, setSearch]);
  return (
    <div className="space-y-3">
      <PagedSearchBox list={list} label={t('search')} placeholder={t('searchPlaceholder')} />
      <ul className="h-80 divide-y divide-border overflow-y-auto rounded-md border border-border" aria-busy={list.busy} data-testid="look-up-results">
        {list.rows.map((e) => (
          <li key={e.id}>
            <button
              type="button"
              onClick={() => change({ lookup: '1', q: list.search.trim(), employee: e.id })}
              className="flex w-full flex-col px-3 py-2 text-left outline-none hover:bg-muted focus-visible:bg-muted"
            >
              <span className="font-medium">{e.name}</span>
              <span className="text-xs text-muted-foreground">{[e.employeeCode, e.position].filter(Boolean).join(' · ') || t('notRecorded')}</span>
            </button>
          </li>
        ))}
      </ul>
      <PagedSearchPager list={list} />
    </div>
  );
}

function OneEmployee({ employmentId, asOf, today, following }: { employmentId: string; asOf: string | null; today: string; following: FollowingTypes }) {
  const t = useTranslations('admin.entitlementCoverage');
  const read = useAnswer(JSON.stringify({ employmentId, ...(asOf ? { asOf } : {}) }), askTables);
  return (
    <div className="space-y-3">
      {read.error !== null ? (
        <p role="alert" className="text-destructive">
          {read.error || t('employeeFailed')}{' '}
          <button type="button" onClick={read.retry} className="font-medium underline underline-offset-4">
            {t('tryAgain')}
          </button>
        </p>
      ) : read.value === undefined ? (
        <p role="status" className="text-muted-foreground">{t('loading')}</p>
      ) : read.value === null ? (
        <p role="status" data-testid="look-up-nobody">{t('notEmployed', { date: formatDmy(asOf ?? today) })}</p>
      ) : (
        <>
          <p>
            <span className="font-medium">{read.value.employee.name}</span>
            {read.value.employee.employeeCode ? <span className="ml-2 text-muted-foreground">{read.value.employee.employeeCode}</span> : null}
          </p>
          <EmployeeTablesList rows={read.value.rows} employmentId={employmentId} asOf={asOf} following={following} />
        </>
      )}
      <button type="button" className={btnGhost} onClick={() => change({ lookup: '1', employee: null })}>
        {t('anotherEmployee')}
      </button>
    </div>
  );
}
