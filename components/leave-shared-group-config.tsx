'use client';

import { Fragment, useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Badge, Button, inputCls, pagerStepCls, pagerStepMutedCls } from '@/components/ui';
import { NoSearchResults } from '@/components/ui/no-search-results';
import { SortHeader, rowActionCls, rowActionsCls } from '@/components/settings-list';
import { StackedBody, StackedHead, StackedRow, StackedTable, StackedTd, StackedTh } from '@/components/ui/stacked-table';
import { useDatabaseErrorText } from '@/components/database-error-text';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { editSharedGroupHref, sharedGroupsHref, type SharedGroupsView } from '@/app/admin/leave-config/shared-groups/navigation';
import type { DeleteSharedGroupResult } from '@/app/admin/leave-config/shared-groups/actions';
import type { EssPlacement } from '@/lib/leave-groups';
import { SHARED_GROUPS_PAGE_SIZE } from '@/lib/leave-shared-group-rules';

/**
 * SHARED LEAVE GROUPS, THE LIST (r88 1ef1cf95, 50d9b809, 0fad018e).
 *
 * A shared leave group is several leave types drawing on ONE shared allowance. It is tenant-wide: there is no scheme and no
 * company on it. This component shows the groups that exist and deletes one; a group is created and edited on its own full
 * page (app/admin/leave-config/shared-groups/group-form.tsx), so the list never mixes with a form.
 *
 * Search, sort and page are in the address and answered by the server (leaveSharedGroupsPage). The arrow on a row opens its
 * leave types and description in place, from what the page already read. The links are plain ones, not the app's prefetch on
 * intent: that keeps a read page for 30 seconds, and an Edit page opened again right after a save must show what was saved.
 *
 * DELETE asks first. The service refuses it while pending or approved leave of this year or later counts towards the group;
 * the same dialog then says how many applications that is, and there is nothing left to confirm.
 */
export type SharedGroupListRow = {
  id: string;
  name: string;
  description: string | null;
  totalLimitDays: number;
  /** null = no limit per application. */
  maxDaysPerApplication: number | null;
  essPlacement: EssPlacement;
  leaveTypes: { name: string; archived: boolean }[];
};

export type SharedGroupListPage = {
  rows: SharedGroupListRow[];
  total: number;
  from: number;
  hasPrevious: boolean;
  hasNext: boolean;
};

const SEARCH_DELAY_MS = 300;

const COLUMNS = [
  { sort: 'name', label: 'column.name', className: '' },
  { sort: 'allowance', label: 'column.allowance', className: 'text-right' },
  { sort: 'types', label: 'column.types', className: 'text-right' },
  { sort: 'maximum', label: 'column.maximum', className: 'text-right' },
  { sort: 'display', label: 'column.display', className: '' },
] as const;

export function LeaveSharedGroupConfig({
  page,
  view,
  savedName,
  removeAction,
}: {
  page: SharedGroupListPage;
  /** The view `page` belongs to. */
  view: SharedGroupsView;
  /** The group just created or edited, to say so. */
  savedName: string | null;
  removeAction: (fd: FormData) => Promise<DeleteSharedGroupResult>;
}) {
  const t = useTranslations('admin.leave.sharedGroup');
  const router = useRouter();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const viewKey = sharedGroupsHref(view);
  // Said until the list is searched, sorted or paged again.
  const [deleted, setDeleted] = useState<{ name: string; viewKey: string } | null>(null);
  const status =
    deleted?.viewKey === viewKey
      ? t('deleted', { name: deleted.name })
      : savedName !== null
        ? t('saved', { name: savedName })
        : null;

  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <div className="space-y-4">
      {status !== null && (
        <p
          role="status"
          data-testid="shared-group-status"
          className="rounded-md border border-emerald-600/60 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-500/60 dark:text-emerald-300"
        >
          {status}
        </p>
      )}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <GroupSearch view={view} label={t('searchPlaceholder')} />
        <p className="text-sm text-muted-foreground" data-testid="shared-group-count" aria-live="polite">
          {t('groupCount', { count: page.total })}
        </p>
      </div>

      <div data-testid="shared-group-list" className="rounded-md border border-border bg-card monolith:border-0 monolith:bg-transparent">
        <StackedTable label={t('title')} className="px-4 @max-3xl:px-4 monolith:px-0">
          <StackedHead>
            <StackedTh className="w-10" />
            {COLUMNS.map((column) => {
              const active = view.sort === column.sort;
              return (
                <StackedTh
                  key={column.sort}
                  className={column.className}
                  ariaSort={active ? (view.descending ? 'descending' : 'ascending') : 'none'}
                >
                  <SortHeader
                    label={t(column.label)}
                    href={sharedGroupsHref({ search: view.search, sort: column.sort, descending: active && !view.descending })}
                    active={active}
                    dir={view.descending ? 'desc' : 'asc'}
                  />
                </StackedTh>
              );
            })}
            <StackedTh className="text-right">{t('column.actions')}</StackedTh>
          </StackedHead>
          <StackedBody>
            {page.rows.length === 0 && (
              <StackedRow>
                <StackedTd label="" hideLabel role="full" colSpan={7}>
                  {view.search ? <NoSearchResults /> : <p className="py-3 text-center text-sm text-muted-foreground">{t('empty')}</p>}
                </StackedTd>
              </StackedRow>
            )}
            {page.rows.map((group) => {
              const expanded = open.has(group.id);
              const Arrow = expanded ? ChevronDown : ChevronRight;
              return (
                <Fragment key={group.id}>
                  <tr
                    role="row"
                    data-testid="shared-group-row"
                    className={
                      '@max-3xl:grid @max-3xl:grid-cols-2 @max-3xl:gap-x-4 @max-3xl:gap-y-3 @max-3xl:py-4 ' + (expanded ? 'bg-muted/60' : '')
                    }
                  >
                    <StackedTd label="" hideLabel role="aside" className="w-10 @max-3xl:w-auto">
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-controls={`shared-group-${group.id}`}
                        aria-label={t('rowToggle', { name: group.name })}
                        onClick={() => toggle(group.id)}
                        className="-my-1 inline-flex size-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <Arrow aria-hidden className="size-4" />
                      </button>
                    </StackedTd>
                    <StackedTd label={t('column.name')} hideLabel role="title" className="font-medium [overflow-wrap:anywhere]">
                      {group.name}
                    </StackedTd>
                    <StackedTd label={t('column.allowance')} className="text-right tabular-nums @max-3xl:text-left">
                      {group.totalLimitDays}
                    </StackedTd>
                    <StackedTd label={t('column.types')} className="text-right tabular-nums @max-3xl:text-left">
                      {group.leaveTypes.length}
                    </StackedTd>
                    <StackedTd label={t('column.maximum')} className="text-right tabular-nums @max-3xl:text-left">
                      {group.maxDaysPerApplication ?? t('maxPerApplicationBlank')}
                    </StackedTd>
                    <StackedTd label={t('column.display')}>{t(`placementOption.${group.essPlacement}`)}</StackedTd>
                    <StackedTd label={t('column.actions')} hideLabel role="full">
                      <div className={rowActionsCls + ' @max-3xl:justify-start'}>
                        <Link href={editSharedGroupHref(group.id)} className={rowActionCls} aria-label={t('editLabel', { name: group.name })}>
                          {t('edit')}
                        </Link>
                        <button
                          type="button"
                          className="text-xs font-medium text-destructive hover:underline"
                          aria-label={t('deleteLabel', { name: group.name })}
                          onClick={() => setDeleting({ id: group.id, name: group.name })}
                        >
                          {t('delete')}
                        </button>
                      </div>
                    </StackedTd>
                  </tr>
                  {/* Always there, so the arrow's aria-controls names something; hidden until it is opened. */}
                  <tr role="row" id={`shared-group-${group.id}`} hidden={!expanded} className="bg-muted/30">
                    <td role="cell" colSpan={7} className="py-4 pl-[3.25rem] pr-3 @max-3xl:block @max-3xl:px-0">
                      {/* Counts for nothing in the column widths, so opening a row never moves the columns above it. */}
                      <div className="w-0 min-w-full" data-testid="shared-group-details">
                        <p className="text-xs font-medium text-muted-foreground">{t('rowTypes')}</p>
                        <ul className="mt-2 flex flex-wrap gap-2">
                          {group.leaveTypes.map((type, index) => (
                            <li key={index} className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-sm">
                              {type.name}
                              {type.archived && <Badge>{t('inactive')}</Badge>}
                            </li>
                          ))}
                        </ul>
                        {group.description !== null && (
                          <p className="mt-3 max-w-3xl text-sm text-muted-foreground [overflow-wrap:anywhere]">{group.description}</p>
                        )}
                      </div>
                    </td>
                  </tr>
                </Fragment>
              );
            })}
          </StackedBody>
        </StackedTable>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
        <p>{t('sortHint', { size: SHARED_GROUPS_PAGE_SIZE })}</p>
        {page.total > 0 && (
          <div className="flex items-center gap-4">
            <span data-testid="shared-group-range" className="tabular-nums">
              {t('range', { from: page.from, to: page.from + page.rows.length - 1, total: page.total })}
            </span>
            {page.total > SHARED_GROUPS_PAGE_SIZE && (
              <>
                {page.hasPrevious ? (
                  <Link className={pagerStepCls} href={sharedGroupsHref({ ...view, before: page.rows[0].id })}>{t('previous')}</Link>
                ) : (
                  <span className={pagerStepMutedCls}>{t('previous')}</span>
                )}
                {page.hasNext ? (
                  <Link className={pagerStepCls} href={sharedGroupsHref({ ...view, after: page.rows[page.rows.length - 1].id })}>{t('next')}</Link>
                ) : (
                  <span className={pagerStepMutedCls}>{t('next')}</span>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {deleting && (
        <DeleteGroupDialog
          key={deleting.id}
          group={deleting}
          removeAction={removeAction}
          onClose={() => setDeleting(null)}
          onDeleted={(name) => {
            setDeleting(null);
            setDeleted({ name, viewKey });
            redrawPageKeepingFrame(router);
          }}
        />
      )}
    </div>
  );
}

/** Filters while typing, and on Enter at once. The box keeps what was typed while the list behind it catches up. */
function GroupSearch({ view, label }: { view: SharedGroupsView; label: string }) {
  const router = useRouter();
  const [text, setText] = useState(view.search);
  const asked = useRef(view.search);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The address changed by another route (Back, a link): show the search it holds.
  useEffect(() => {
    if (view.search === asked.current) return;
    asked.current = view.search;
    setText(view.search);
  }, [view.search]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const search = (value: string) => {
    clearTimeout(timer.current);
    const next = value.trim();
    if (next === asked.current) return;
    asked.current = next;
    router.replace(sharedGroupsHref({ search: next, sort: view.sort, descending: view.descending }), { scroll: false });
  };

  return (
    <form role="search" className="w-full sm:w-80" onSubmit={(event) => { event.preventDefault(); search(text); }}>
      <input
        type="search"
        name="q"
        value={text}
        maxLength={100}
        placeholder={label}
        aria-label={label}
        className={inputCls}
        onChange={(event) => {
          const value = event.target.value;
          setText(value);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => search(value), SEARCH_DELAY_MS);
        }}
      />
    </form>
  );
}

function DeleteGroupDialog({
  group,
  removeAction,
  onClose,
  onDeleted,
}: {
  group: { id: string; name: string };
  removeAction: (fd: FormData) => Promise<DeleteSharedGroupResult>;
  onClose: () => void;
  onDeleted: (name: string) => void;
}) {
  const t = useTranslations('admin.leave.sharedGroup');
  const errorText = useDatabaseErrorText();
  const [refusal, setRefusal] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const inFlight = useRef(false);

  const remove = () => {
    if (inFlight.current) return;
    inFlight.current = true;
    start(async () => {
      try {
        const fd = new FormData();
        fd.set('id', group.id);
        const result = await removeAction(fd);
        if (result.ok) onDeleted(result.name);
        else setRefusal(errorText(result.message));
      } catch {
        setRefusal(t('deleteFailed'));
      } finally {
        inFlight.current = false;
      }
    });
  };

  return (
    <AlertDialog.Root open onOpenChange={(next) => { if (!next && !inFlight.current) onClose(); }}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-popover p-6 text-popover-foreground shadow-lg">
          <AlertDialog.Title className="text-base font-semibold [overflow-wrap:anywhere]">
            {refusal === null ? t('deleteConfirmTitle', { name: group.name }) : t('deleteRefusedTitle', { name: group.name })}
          </AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-sm text-muted-foreground" aria-live="polite">
            {refusal ?? t('deleteConfirmDescription')}
          </AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button type="button" variant="outline" size="sm" disabled={pending}>
                {refusal === null ? t('cancel') : t('close')}
              </Button>
            </AlertDialog.Cancel>
            {refusal === null && (
              <Button type="button" variant="destructive" size="sm" actionKind="deleting" aria-busy={pending} onClick={remove}>
                {t('deleteConfirm')}
              </Button>
            )}
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
