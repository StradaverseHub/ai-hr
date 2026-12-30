'use client';

/**
 * 86f2a191 — SETTINGS > LEAVE > APPROVAL WORKFLOW as one ordered list: the first workflow from the top that fits an employee decides.
 *
 * THE ORDER IS CHANGED BY DRAGGING, and by nothing else on this page: the six dots of a row, with a mouse, a finger or a pen, or with
 * the keyboard (Space, the arrows, Space). Every step is spoken, and the focus stays on the row that moved. Nothing is saved until
 * Save Order, which posts the whole list with the version it was read at; a list that somebody else changed meanwhile is refused.
 *
 * SEARCH. A name or a code filters the rows held by the page, per key press. An Employee ID is looked up on the server from its third
 * character, after a pause, and an answer that belongs to an earlier text is dropped. The text goes into a POST body: it is not in the
 * address, not in the browser's form history, and not in a log. The order cannot be changed while the list is only partly shown, and a
 * changed order has to be saved or cancelled before a search.
 *
 * NOTHING JUMPS: the line under the search box and the yellow Save Order bar share one place, at the height of the bar; the columns keep
 * their widths when a note comes or goes; and a button keeps its width while it works.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { GripVertical } from 'lucide-react';
import { toast } from 'sonner';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent, type Modifier } from '@dnd-kit/core';
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useDatabaseErrorText } from '@/components/database-error-text';
import { Badge, Button, Card, inputCls } from '@/components/ui';
import { ConfirmDialog, NoticeDialog } from '@/components/ui/confirm-submit';
import { SameSpace } from '@/components/ui/same-space';
import { StackedBody, StackedHead, StackedTable, StackedTd, StackedTh } from '@/components/ui/stacked-table';
import { useUnsavedChangesGuard } from '@/components/ui/unsaved-changes';
import type { LeaveWorkflowEmployeeAnswer } from '@/core/leave-workflow-list';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import {
  LEAVE_WORKFLOW_EMPLOYEE_SEARCH_LIMIT, LEAVE_WORKFLOW_EMPLOYEE_SEARCH_MIN, LEAVE_WORKFLOW_SEARCH_MAX, leaveWorkflowEmployeeSearch, leaveWorkflowMatchesText, unreachedLeaveWorkflows,
} from '@/lib/leave-workflow-order';
import { cn } from '@/lib/utils';
import type { archiveLeaveWorkflowAction, checkLeaveWorkflowArchiveAction, deleteLeaveWorkflowAction, restoreLeaveWorkflowAction, saveLeaveWorkflowOrderAction, searchLeaveWorkflowEmployeesAction } from './actions';
import { copyTemplateHref, editTemplateHref, previewTemplateHref, templateHref } from './navigation';
import { reachNote } from './reach-words';
import { RowMenu, inRowWords, steadyInRowCls, type RowMenuItem } from './workflow-row-menu';

export type WorkflowRow = {
  id: string;
  code: string | null;
  name: string;
  active: boolean;
  levels: number;
  /** The first companies by name, how many more there are, and whether it is also for companies this administrator does not look after. */
  companies: { all: boolean; first: string[]; more: number; others: boolean };
  /** Who it covers, for an administrator of every company: the page then says at once which workflow a new order leaves unreached. The
   *  companies are short keys of this page. Null for the others, who may not know which companies those are. */
  reach: { allCompanies: boolean; companyIds: string[]; everyone: boolean } | null;
  /** The workflows above it, in the saved order, that already cover everyone it could cover. */
  behind: string[];
  mine: boolean;
  deletable: boolean;
  /** The leave types that chose it, in words, or null. */
  chosenBy: string | null;
};
export type WorkflowListActions = {
  saveOrder: typeof saveLeaveWorkflowOrderAction;
  searchEmployees: typeof searchLeaveWorkflowEmployeesAction;
  checkArchive: typeof checkLeaveWorkflowArchiveAction;
  archive: typeof archiveLeaveWorkflowAction;
  restore: typeof restoreLeaveWorkflowAction;
  remove: typeof deleteLeaveWorkflowAction;
};

const SEARCH_WAIT_MS = 250;
/** A value nobody has: it stands for "not everyone" where only that is asked. */
const SOMEBODY = { employeeIds: ['-'] };
const upAndDownOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 });
const NO_LINES: readonly string[] = [];
/** Eight columns: a little less room at the sides of a cell than the theme gives, so that they fit the page in every language. */
const cellCls = 'atelier:@3xl:px-3!';
/** The two columns with free text take a share of the table, whatever stands in them: a note that comes or goes moves no column. */
const COLUMN_SHARE: Partial<Record<string, string>> = { name: 'w-[21%]', company: 'w-[17%]' };
const freeTextCls = 'min-w-32 [overflow-wrap:anywhere]';

type Employees = { search: string; answer: LeaveWorkflowEmployeeAnswer | null };
/** Who the typed Employee ID belongs to. `answer` null: the lookup failed. Nothing is returned for a text that is not the present one. */
function useEmployeeSearch(search: string, ask: WorkflowListActions['searchEmployees']) {
  const [found, setFound] = useState<Employees | null>(null);
  const [again, setAgain] = useState(0);
  const typed = leaveWorkflowEmployeeSearch(search);
  useEffect(() => {
    if (typed === null) return;
    let current = true;
    const timer = setTimeout(async () => {
      let answer: LeaveWorkflowEmployeeAnswer | null = null;
      try {
        const reply = await ask(typed);
        if (reply.ok) answer = reply.value;
      } catch { /* The page says that the lookup failed. */ }
      if (current) setFound({ search: typed, answer });
    }, SEARCH_WAIT_MS);
    return () => { current = false; clearTimeout(timer); };
  }, [typed, ask, again]);
  const mine = typed !== null && found?.search === typed ? found : null;
  return { asked: typed !== null, waiting: typed !== null && !mine, failed: !!mine && !mine.answer, answer: mine?.answer ?? null, retry: () => { setFound(null); setAgain((n) => n + 1); } };
}

export function LeaveWorkflowList({ rows, version, actions }: { rows: WorkflowRow[]; version: number; actions: WorkflowListActions }) {
  const t = useTranslations('leaveApprovalTemplates.workflows');
  const router = useRouter();
  const errorText = useDatabaseErrorText();
  const root = useId();
  const active = useMemo(() => rows.filter((row) => row.active), [rows]);
  const archived = useMemo(() => rows.filter((row) => !row.active), [rows]);
  const byId = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);

  // ── The order: as read, or as this page has saved it since, or as HR has just dragged it.
  const [savedHere, setSavedHere] = useState<{ version: number; ids: string[] } | null>(null);
  const [draft, setDraft] = useState<string[] | null>(null);
  const [orderError, setOrderError] = useState<{ text: string; stale: boolean } | null>(null);
  const [saving, startSaving] = useTransition();
  const read = useMemo(() => active.map((row) => row.id), [active]);
  const stored = savedHere && savedHere.version > version ? savedHere : { version, ids: read };
  const known = new Set(read);
  const order = draft && draft.length === read.length && draft.every((id) => known.has(id)) ? draft : stored.ids.length === read.length && stored.ids.every((id) => known.has(id)) ? stored.ids : read;
  const changed = order !== stored.ids && order !== read && order.some((id, i) => id !== stored.ids[i]);
  useUnsavedChangesGuard(changed && !saving, t('leaveUnsaved'));

  // The bar goes when nothing is left to save, and its buttons with it: whoever used one is then at the heading of the list.
  const heading = useRef<HTMLHeadingElement>(null), saveButton = useRef<HTMLButtonElement>(null);
  const toHeading = () => heading.current?.focus({ preventScroll: true });
  const cancelOrder = () => { setDraft(null); setOrderError(null); toHeading(); };
  const reload = () => { cancelOrder(); setSavedHere(null); redrawPageKeepingFrame(router); };
  const saveOrder = () => startSaving(async () => {
    setOrderError(null);
    try {
      const result = await actions.saveOrder({ version: stored.version, ids: order });
      if (!result.ok) { setOrderError({ text: errorText(result.error), stale: result.stale }); return; }
      setSavedHere({ version: result.version, ids: order });
      setDraft(null);
      toHeading();
      toast.success(t('orderSaved'));
      redrawPageKeepingFrame(router);
    } catch {
      setOrderError({ text: t('requestFailed'), stale: false });
    }
  });

  // The button was off while it saved, and a button that is off loses the focus.
  useEffect(() => { if (orderError && !saving) saveButton.current?.focus({ preventScroll: true }); }, [orderError, saving]);

  // ── Search.
  const [search, setSearch] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const searching = search.trim() !== '';
  const employees = useEmployeeSearch(search, actions.searchEmployees);
  const people = employees.answer?.employees ?? [];
  const lines = new Map<string, string[]>();
  const addLine = (id: string, line: string) => lines.set(id, [...(lines.get(id) ?? []), line]);
  const uncovered: { key: string; text: string }[] = [];
  for (const { name, employeeCode, workflowId, leaveTypes } of people) {
    const who = { name, code: employeeCode };
    const own = leaveTypes.map((type) => t('typeUses', { type: type.name, workflow: byId.get(type.workflowId)?.name ?? '' }));
    if (workflowId && byId.has(workflowId)) for (const line of [t('usedFor', who), ...own]) addLine(workflowId, line);
    else uncovered.push({ key: employeeCode, text: [t('coversNobody', who), ...own].join(' ') });
    for (const type of leaveTypes) addLine(type.workflowId, t('usedForType', { ...who, type: type.name }));
  }
  const shown = order.filter((id) => !searching || lines.has(id) || leaveWorkflowMatchesText(byId.get(id)!, search));
  const shownArchived = archived.filter((row) => !searching || leaveWorkflowMatchesText(row, search));
  const none = searching && shown.length === 0 && shownArchived.length === 0 && uncovered.length === 0;
  const result = !searching || (none && employees.failed) ? '' : employees.waiting && none ? t('searching')
    : employees.answer?.tooMany ? t('tooManyEmployees', { count: LEAVE_WORKFLOW_EMPLOYEE_SEARCH_LIMIT })
      : !none ? t('found', { count: shown.length + shownArchived.length })
        : employees.asked ? t('noMatch', { search: search.trim() }) : t('noMatchShort', { search: search.trim(), count: LEAVE_WORKFLOW_EMPLOYEE_SEARCH_MIN });

  // ── What the order leaves unreached (D4). A new order is worked out here only by whoever may know every company of the workflows.
  const behind = useMemo(() => {
    if (!changed) return new Map(active.filter((row) => row.behind.length).map((row) => [row.id, row.behind]));
    if (active.some((row) => !row.reach)) return new Map<string, string[]>();
    const asked = order.map((id) => { const row = byId.get(id)!; return { id, name: row.name, allCompanies: row.reach!.allCompanies, companyIds: row.reach!.companyIds, eligibility: row.reach!.everyone ? {} : SOMEBODY }; });
    return new Map([...unreachedLeaveWorkflows(asked)].map(([id, above]) => [id, above.map((one) => one.name)]));
  }, [changed, active, order, byId]);
  const note = (row: WorkflowRow) => reachNote(t, behind.get(row.id) ?? [], row.chosenBy);

  // ── Archive, Restore, Delete.
  const [acting, startActing] = useTransition();
  const [busyRow, setBusyRow] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ row: WorkflowRow; act: 'archive' | 'delete'; uncovered: number } | null>(null);
  const [notice, setNotice] = useState<{ row: WorkflowRow; title: string; text: string } | null>(null);
  const backTo = useRef<HTMLElement | null>(null);
  const act = (row: WorkflowRow, work: () => Promise<void>) => {
    if (acting) return;
    setBusyRow(row.id);
    startActing(async () => {
      try { await work(); } catch { toast.error(t('requestFailed')); } finally { setBusyRow(null); }
    });
  };
  const askArchive = (row: WorkflowRow) => {
    if (row.chosenBy) { setNotice({ row, title: t('cannotArchive', { name: row.name }), text: t('chosenFirst', { types: row.chosenBy }) }); return; }
    act(row, async () => {
      const check = await actions.checkArchive(row.id);
      if (check.ok) setAsking({ row, act: 'archive', uncovered: check.value.uncovered });
      else setNotice({ row, title: t('cannotArchive', { name: row.name }), text: errorText(check.error) });
    });
  };
  const run = (row: WorkflowRow, kind: 'archive' | 'restore' | 'delete') => act(row, async () => {
    const done = await (kind === 'archive' ? actions.archive : kind === 'restore' ? actions.restore : actions.remove)(row.id);
    if (!done.ok) { toast.error(errorText(done.error)); return; }
    toast.success(t(kind === 'archive' ? 'archivedDone' : kind === 'restore' ? 'restoredDone' : 'deletedDone', { name: done.value.name }));
    // The row it was asked on leaves this part of the page.
    toHeading();
    redrawPageKeepingFrame(router);
  });
  const orderFirst = changed || saving ? t('orderFirst') : null;
  const menuOf = (row: WorkflowRow): RowMenuItem[] => [
    { key: 'copy', label: t('copy'), href: copyTemplateHref(row.id) },
    { key: 'preview', label: t('preview'), href: previewTemplateHref(row.id) },
    ...(row.mine ? [{ key: 'archive', label: t('archive'), off: orderFirst, onSelect: () => askArchive(row) }] : []),
    ...(row.mine && row.deletable ? [{ key: 'delete', label: t('delete'), danger: true, off: orderFirst, onSelect: () => setAsking({ row, act: 'delete', uncovered: 0 }) }] : []),
  ];
  const menuId = useCallback((id: string) => `${root}more-${id}`, [root]);
  const giveFocusBack = (id: string) => (e: Event) => { e.preventDefault(); (backTo.current ?? document.getElementById(menuId(id)))?.focus({ preventScroll: true }); backTo.current = null; };

  // ── Dragging.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const nameOf = (id: unknown) => byId.get(String(id))?.name ?? '';
  const placeOf = (id: unknown) => order.indexOf(String(id)) + 1;
  const total = order.length;
  // The drag library reports the row's own place right after it is picked up; saying that too would cut off "picked up".
  const justPicked = useRef(false);
  const accessibility = {
    screenReaderInstructions: { draggable: t('dragHelp') },
    announcements: {
      onDragStart: ({ active: row }: { active: { id: unknown } }) => { justPicked.current = true; return t('picked', { name: nameOf(row.id), place: placeOf(row.id), total }); },
      onDragOver: ({ active: row, over }: { active: { id: unknown }; over: { id: unknown } | null }) => {
        const first = justPicked.current;
        justPicked.current = false;
        return over && !(first && over.id === row.id) ? t('moved', { name: nameOf(row.id), place: placeOf(over.id), total }) : undefined;
      },
      onDragEnd: ({ active: row, over }: { active: { id: unknown }; over: { id: unknown } | null }) => t('dropped', { name: nameOf(row.id), place: placeOf(over?.id ?? row.id), total }),
      onDragCancel: ({ active: row }: { active: { id: unknown } }) => t('putBack', { name: nameOf(row.id), place: placeOf(row.id) }),
    },
  };
  const dropped = ({ active: row, over }: DragEndEvent) => {
    if (!over || row.id === over.id) return;
    setOrderError(null);
    setDraft(arrayMove(order, order.indexOf(String(row.id)), order.indexOf(String(over.id))));
  };

  const ids = { hint: `${root}hint`, status: `${root}status` };
  const columns = ['order', 'code', 'name', 'company', 'levels', 'priority', 'status', 'actions'] as const;
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="relative w-full sm:max-w-xl">
          <input ref={box} type="text" role="searchbox" autoComplete="off" autoCorrect="off" spellCheck={false} maxLength={LEAVE_WORKFLOW_SEARCH_MAX}
            className={cn(inputCls, 'min-h-11 disabled:cursor-not-allowed disabled:bg-muted', search && 'pr-20')} aria-label={t('searchLabel')} aria-describedby={ids.hint}
            placeholder={changed ? t('searchAfterOrder') : t('searchPlaceholder')} disabled={changed} value={search} onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape' && search) { e.preventDefault(); setSearch(''); } }} />
          {search && (
            <button type="button" className="absolute inset-y-0 right-0 min-w-11 rounded-md px-3 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => { setSearch(''); box.current?.focus(); }}>{t('clear')}</button>
          )}
        </div>
        <div className="grid" data-testid="workflow-order-place">
          <p id={ids.hint} className={cn('col-start-1 row-start-1 text-sm text-muted-foreground', changed && 'invisible')}>{searching ? t('clearToOrder') : total > 1 ? t('orderHint') : ''}</p>
          <div inert={!changed} data-testid="workflow-order-bar" className={cn('col-start-1 row-start-1 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 sm:px-4 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100', !changed && 'invisible')}>
            {orderError ? <p role="alert" className="min-w-0 flex-1 basis-60 font-medium">{orderError.text}</p>
              : <p className="min-w-0 flex-1 basis-60"><strong>{t('orderChanged')}</strong> {t('orderChangedHelp')}</p>}
            <span className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" className="min-h-11 bg-background text-foreground" disabled={saving} onClick={cancelOrder}>{t('cancel')}</Button>
              <Button ref={saveButton} type="button" className="relative min-h-11 px-8 monolith:px-8 [&>.action-spinner]:absolute [&>.action-spinner]:left-2.5 [&>.action-spinner]:me-0!" disabled={saving} aria-busy={saving} onClick={orderError?.stale ? reload : saveOrder}>
                <SameSpace center show={saving ? 'saving' : orderError?.stale ? 'reload' : 'save'} options={[{ key: 'save', text: t('saveOrder') }, { key: 'saving', text: t('saving') }, { key: 'reload', text: t('reload') }]} />
              </Button>
            </span>
          </div>
        </div>
      </div>

      <h2 ref={heading} tabIndex={-1} className="sr-only">{t('listTitle')}</h2>
      <p id={ids.status} role="status" className={cn('text-sm', !(none || employees.answer?.tooMany) && 'sr-only')}>{result}</p>
      {employees.failed && (
        <p role="alert" className="text-sm text-destructive">{t('lookupFailed')} <button type="button" className="font-medium underline underline-offset-4" onClick={employees.retry}>{t('tryAgain')}</button></p>
      )}
      {uncovered.map(({ key, text }) => <Card key={key} className="p-4 text-sm">{text}</Card>)}
      {total === 0 && !searching && <Card className="px-4 py-8 text-center text-sm text-muted-foreground">{t('empty')}</Card>}

      {shown.length > 0 && (
        <Card className="overflow-hidden p-2 sm:p-3">
          <DndContext id={root} sensors={sensors} collisionDetection={closestCenter} modifiers={[upAndDownOnly]} accessibility={accessibility} onDragEnd={dropped}>
            <SortableContext items={shown} strategy={verticalListSortingStrategy}>
              <StackedTable label={t('listTitle')} wrapHeadings>
                <StackedHead>{columns.map((key) => <StackedTh key={key} className={cn(cellCls, COLUMN_SHARE[key])}>{t(`column.${key}`)}</StackedTh>)}</StackedHead>
                <StackedBody>
                  {shown.map((id, index) => {
                    const row = byId.get(id)!;
                    return (
                      <WorkflowLine key={id} row={row} place={searching ? order.indexOf(id) + 1 : index + 1} live={!searching} lines={lines.get(id) ?? NO_LINES} note={note(row)}
                        fixed={!row.mine ? t('notYours') : searching ? t('clearToOrder') : saving ? t('saving') : null} menu={menuOf(row)} menuId={menuId(id)} busy={busyRow === id} />
                    );
                  })}
                </StackedBody>
              </StackedTable>
            </SortableContext>
          </DndContext>
        </Card>
      )}

      {shownArchived.length > 0 && (
        <Card className="space-y-2 p-4 sm:p-5" role="region" aria-labelledby={`${root}archived`}>
          <h2 id={`${root}archived`} className="text-base font-semibold">{t('archivedTitle', { count: shownArchived.length })}</h2>
          <ul className="divide-y divide-border">
            {shownArchived.map((row) => (
              <li key={row.id} className="grid items-center gap-x-4 gap-y-1 py-3 text-sm sm:grid-cols-[9rem_minmax(0,1fr)_minmax(0,1fr)_auto]">
                <span className="break-words font-medium">{row.code}</span>
                <span className="min-w-0 break-words">{row.name}</span>
                <span className="text-muted-foreground">{t('notUsed')}</span>
                <span className="flex flex-wrap gap-2">
                  <Button asChild variant="outline" className="px-3"><Link href={templateHref(row.id)} aria-label={`${t('view')}: ${row.name}`}>{t('view')}</Link></Button>
                  {row.mine && <Button type="button" variant="outline" className={cn('px-3', steadyInRowCls)} aria-label={`${t('restore')}: ${row.name}`} title={orderFirst ?? undefined} aria-busy={busyRow === row.id || undefined}
                    disabled={!!orderFirst || acting} onClick={() => run(row, 'restore')}>{inRowWords(busyRow === row.id, t('restore'))}</Button>}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {asking && (
        <ConfirmDialog title={t(asking.act === 'archive' ? 'archiveTitle' : 'deleteTitle', { name: asking.row.name })}
          description={asking.act === 'delete' ? t('deleteHelp') : asking.uncovered > 0 ? `${t('archiveHelp')} ${t('archiveUncovered', { count: asking.uncovered })}` : t('archiveHelp')}
          confirmLabel={t(asking.act)} cancelLabel={t('cancel')} variant={asking.act === 'archive' ? 'default' : 'destructive'}
          onConfirm={() => { backTo.current = heading.current; run(asking.row, asking.act); setAsking(null); }} onCancel={() => setAsking(null)} onCloseAutoFocus={giveFocusBack(asking.row.id)} />
      )}
      {notice && <NoticeDialog title={notice.title} description={notice.text} closeLabel={t('close')} onClose={() => setNotice(null)} onCloseAutoFocus={giveFocusBack(notice.row.id)} />}
    </div>
  );
}

function WorkflowLine({ row, place, live, lines, note, fixed, menu, menuId, busy }: {
  row: WorkflowRow; place: number;
  /** The whole list is shown, so the number follows the row while it is dragged. */
  live: boolean;
  lines: readonly string[]; note: string | null;
  /** Why this row cannot be dragged now, or null. */
  fixed: string | null;
  menu: RowMenuItem[]; menuId: string; busy: boolean;
}) {
  const t = useTranslations('leaveApprovalTemplates.workflows');
  // A row that cannot be moved still gives way to one that can.
  const sort = useSortable({ id: row.id, disabled: { draggable: fixed !== null, droppable: false }, attributes: { roleDescription: t('handle') } });
  const reason = `${menuId}-fixed`;
  const { all, first, more, others } = row.companies;
  const companies = all ? t('allCompanies') : first.length === 0 ? (others ? t('otherCompanies') : t('noCompany'))
    : t(others ? 'companiesAndOthers' : 'companies', { names: first.join(', '), more });
  return (
    <tr ref={sort.setNodeRef} role="row" data-workflow={row.id} data-dragging={sort.isDragging || undefined}
      style={{ transform: CSS.Translate.toString(sort.transform), transition: sort.transition }}
      className={cn('@max-3xl:grid @max-3xl:grid-cols-[2.75rem_minmax(0,1fr)_minmax(0,1fr)] @max-3xl:gap-x-3 @max-3xl:gap-y-2 @max-3xl:py-3',
        sort.isDragging && 'relative z-10 bg-amber-50 shadow-lg dark:bg-amber-950')}>
      <StackedTd label={t('column.order')} hideLabel className={cn(cellCls, 'w-14 py-1 @max-3xl:col-start-1 @max-3xl:row-span-2 @max-3xl:row-start-1')}>
        <button ref={sort.setActivatorNodeRef} type="button" {...sort.attributes} {...sort.listeners} aria-label={t('move', { name: row.name })}
          aria-describedby={fixed ? reason : sort.attributes['aria-describedby']} title={fixed ?? undefined}
          className={cn('grid size-11 touch-none select-none place-items-center rounded-lg text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            fixed ? 'cursor-not-allowed opacity-40' : 'cursor-grab hover:bg-muted active:cursor-grabbing', sort.isDragging && 'text-orange-700 dark:text-orange-400')}>
          <GripVertical aria-hidden="true" className="size-5" />
        </button>
        {fixed && <span id={reason} hidden>{fixed}</span>}
      </StackedTd>
      <StackedTd label={t('column.code')} className={cn(cellCls, 'min-w-24 max-w-40 break-words font-medium @max-3xl:col-start-2 @max-3xl:max-w-none')}>{row.code}</StackedTd>
      <StackedTd label={t('column.name')} role="title" className={cn(cellCls, freeTextCls, '@max-3xl:col-span-2 @max-3xl:col-start-2 @max-3xl:row-start-1')}>
        <Link className="font-medium text-primary underline-offset-4 hover:underline" href={templateHref(row.id)}>{row.name}</Link>
        {note && <span className="block text-xs font-normal text-muted-foreground" data-testid="workflow-note">{note}</span>}
        {lines.map((line) => <span key={line} className="block text-xs font-normal" data-testid="workflow-used-for">{line}</span>)}
      </StackedTd>
      <StackedTd label={t('column.company')} className={cn(cellCls, freeTextCls, '@max-3xl:col-span-2 @max-3xl:col-start-2')}>
        {companies}
        {!row.mine && <span className="block text-xs text-muted-foreground">{t('notYours')}</span>}
      </StackedTd>
      <StackedTd label={t('column.levels')} className={cn(cellCls, 'tabular-nums @max-3xl:col-start-2')}>{row.levels}</StackedTd>
      <StackedTd label={t('column.priority')} className={cn(cellCls, 'font-semibold tabular-nums @max-3xl:col-start-3 @max-3xl:row-start-2')}><span data-testid="workflow-place">{live ? sort.newIndex + 1 : place}</span></StackedTd>
      <StackedTd label={t('column.status')} className={cn(cellCls, '@max-3xl:col-start-3')}><Badge variant="success" className="whitespace-nowrap">{t('active')}</Badge></StackedTd>
      <StackedTd label={t('column.actions')} hideLabel role="full" className={cn(cellCls, '@max-3xl:col-span-2 @max-3xl:col-start-2')}>
        <span className="flex gap-2 whitespace-nowrap">
          <Button asChild variant="outline" className="px-3"><Link href={templateHref(row.id)} aria-label={`${t('view')}: ${row.name}`}>{t('view')}</Link></Button>
          {row.mine
            ? <Button asChild variant="outline" className="px-3"><Link href={editTemplateHref(row.id)} aria-label={`${t('edit')}: ${row.name}`}>{t('edit')}</Link></Button>
            : <Button type="button" variant="outline" className="px-3" disabled title={t('notYours')} aria-label={`${t('edit')}: ${row.name}`}>{t('edit')}</Button>}
          <RowMenu id={menuId} label={t('more')} name={row.name} items={menu} busy={busy} />
        </span>
      </StackedTd>
    </tr>
  );
}
