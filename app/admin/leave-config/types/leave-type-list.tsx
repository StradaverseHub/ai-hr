'use client';
/**
 * a32e894e revision 4 — THE LIST LEAVE CONFIGURATION OPENS ON: every leave type on one full-page list, active ones A–Z
 * and then inactive ones A–Z. A row opens the leave type's own screen; its Status switch, Edit, Duplicate and Delete stand
 * in the same place and at the same size on every row and act on their own.
 *
 * ONE LINK PER ROW (app/admin/personnel/row-link.tsx): the name is the link and covers its cell, the widest of the row.
 * The status and action cells carry no link, so a press on a control, or just beside it, never opens the screen.
 *
 * AN OLDER LINK named the leave type after `#`, which never reaches the server, so it arrives here. The browser part
 * replaces that address with the leave type's own (`leaveTypeForwardHref`), keeping what else the link asked for.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Search } from 'lucide-react';
import { Button, inputCls } from '@/components/ui';
import { StackedBody, StackedHead, StackedRow, StackedTable, StackedTd, StackedTh } from '@/components/ui/stacked-table';
import { LeaveTypeAddDialog } from '@/components/leave-type-add-dialog';
import { useFreshAfterReturn } from '@/components/use-fresh-after-return';
import { CLICKABLE_ROW_CLS, ROW_NAME_LINK_CLS } from '@/app/admin/personnel/row-link';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { leaveTypeForwardHref, leaveTypeScreenHref } from '@/lib/leave-configuration-tabs';
import { drawList, rowsAsDrawn, type LeaveTypeStatusFilter } from '@/lib/leave-type-list';
import { matchesLeaveTypeSearch } from '@/lib/leave-type-search';
import { cn } from '@/lib/utils';
import {
  LEAVE_TYPE_ACTION_CLS,
  LeaveTypeDeleteButton,
  LeaveTypeDuplicateButton,
  LeaveTypeStatusSwitch,
  type LeaveTypeControlData,
} from './leave-type-controls';
import { LeaveTypeIcon } from './leave-type-icon';

export type LeaveTypeListRow = LeaveTypeControlData & {
  color: string | null;
  icon: string | null;
  /** r224 — its entitlement tables reach no employee: the warning every row can show beside its status. */
  reachesNobody: boolean;
};

const isFilter = (value: string): value is LeaveTypeStatusFilter => value === 'all' || value === 'active' || value === 'inactive';

/** "+ Add Leave" and its form (leave-type-add-form.tsx), over the list (8cc268c4). Save goes on to the set-up steps. */
export function LeaveTypeAddButton({ form }: { form: ReactNode }) {
  const t = useTranslations('admin.leave');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" onClick={() => setOpen(true)} data-testid="leave-type-add">{t('addNewLeave')}</Button>
      <LeaveTypeAddDialog open={open} onOpenChange={setOpen} form={form} />
    </>
  );
}

/** `duplicateNow`: the leave type whose Duplicate prompt an older link asked for; it is open on arrival. */
export function LeaveTypeList({ rows, duplicateNow }: { rows: LeaveTypeListRow[]; duplicateNow?: string }) {
  const t = useTranslations('admin.leaveTypeList');
  const tLeave = useTranslations('admin.leave');
  const router = useRouter();
  const search = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<LeaveTypeStatusFilter>('all');
  // The order and the filter's answer the list was drawn with: a switched row stays where it is (lib/leave-type-list.ts).
  const [drawn, setDrawn] = useState(() => drawList(rows));
  useFreshAfterReturn(rows);

  useEffect(() => {
    const forward = () => {
      const href = leaveTypeForwardHref(window.location);
      if (href) router.replace(href);
    };
    forward();
    window.addEventListener('hashchange', forward);
    return () => window.removeEventListener('hashchange', forward);
  }, [router]);

  const shown = rowsAsDrawn(rows, drawn, filter).filter((row) => matchesLeaveTypeSearch(row, query));
  const afterDelete = () => {
    // The button that was pressed is gone with its row, so the search box takes the focus.
    search.current?.focus();
    redrawPageKeepingFrame(router);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="relative block w-full sm:w-72">
          <span className="sr-only">{tLeave('workspaceSearchLabel')}</span>
          <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            ref={search}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tLeave('workspaceSearchPlaceholder')}
            data-testid="leave-type-search"
            className={cn(inputCls, 'pl-8')}
          />
        </label>
        <select
          value={filter}
          onChange={(e) => {
            if (!isFilter(e.target.value)) return;
            setFilter(e.target.value);
            setDrawn(drawList(rows));
          }}
          aria-label={t('filterLabel')}
          data-testid="leave-type-status-filter"
          className={cn(inputCls, 'w-full sm:w-auto sm:min-w-44')}
        >
          <option value="all">{t('statusAll')}</option>
          <option value="active">{t('statusActive')}</option>
          <option value="inactive">{t('statusInactive')}</option>
        </select>
      </div>

      {shown.length === 0 ? (
        <p role="status" data-testid="leave-type-list-empty" className="border-t border-border px-1 py-10 text-center text-sm text-muted-foreground">
          {rows.length === 0 ? t('empty') : tLeave('workspaceSearchNoMatch')}
        </p>
      ) : (
        <StackedTable label={t('tableLabel')}>
          <StackedHead>
            <StackedTh>{t('colType')}</StackedTh>
            <StackedTh className="@3xl:w-[18rem]">{t('colStatus')}</StackedTh>
            <StackedTh className="text-right @3xl:w-[22.5rem]">{t('colActions')}</StackedTh>
          </StackedHead>
          <StackedBody>
            {shown.map((row) => <ListRow key={row.id} row={row} duplicateNow={row.id === duplicateNow} onDeleted={afterDelete} />)}
          </StackedBody>
        </StackedTable>
      )}
    </div>
  );
}

function ListRow({ row, duplicateNow, onDeleted }: { row: LeaveTypeListRow; duplicateNow: boolean; onDeleted: () => void }) {
  const t = useTranslations('admin.leaveTypeList');
  const tLeave = useTranslations('admin.leave');
  // Not fetched ahead: a list of twenty rows would ask the server for twenty screens nobody opened.
  const href = leaveTypeScreenHref(row.id);
  return (
    <StackedRow id={`leave-type-${row.id}`} className={cn(CLICKABLE_ROW_CLS, 'transition-colors')}>
      <StackedTd label={t('colType')} role="full" hideLabel className="relative align-middle">
        <span className="flex min-w-0 items-center gap-3">
          <LeaveTypeIcon icon={row.icon} color={row.color} />
          <span className="min-w-0">
            <Link href={href} prefetch={false} className={ROW_NAME_LINK_CLS} data-testid={`leave-type-open-${row.id}`}>{row.name}</Link>
            <span className="block text-xs text-muted-foreground">{row.code}</span>
          </span>
        </span>
      </StackedTd>
      <StackedTd label={t('colStatus')} role="full" hideLabel className="cursor-default align-middle">
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <LeaveTypeStatusSwitch type={row} />
          {row.reachesNobody ? (
            <span
              data-testid="leave-type-reaches-nobody"
              className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
            >
              {tLeave('workspaceReachesNobody')}
            </span>
          ) : null}
        </span>
      </StackedTd>
      <StackedTd label={t('colActions')} role="full" hideLabel className="cursor-default align-middle">
        {/* Three equal columns: the same size and the same left edge on every row, whatever the words are. */}
        <span data-testid="leave-type-actions" className="ml-auto grid w-full max-w-[21rem] grid-cols-3 gap-2 @max-3xl:ml-0 @max-3xl:max-w-none">
          <Button asChild size="sm" variant="secondary" className={LEAVE_TYPE_ACTION_CLS}>
            <Link href={href} prefetch={false} aria-label={t('editNamed', { name: row.name })} data-testid={`leave-type-edit-${row.id}`}>{tLeave('edit')}</Link>
          </Button>
          <LeaveTypeDuplicateButton type={row} openNow={duplicateNow} />
          <LeaveTypeDeleteButton type={row} onDeleted={onDeleted} />
        </span>
      </StackedTd>
    </StackedRow>
  );
}
