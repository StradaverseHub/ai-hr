'use client';

/**
 * 1472380d: THE OVERLAPPED TABLES PANEL of one leave type, and the message after it settled something. The label on a table links to
 * `#overlaps-<day>` (./overlap-mark.tsx), which opens the panel where it stands on the page; a link from the list of every leave
 * type's tables opens this page and the panel in one step.
 *
 * HR chooses the table to follow, ticks employees and presses Follow This Table; a second step shows how many of them move, out of
 * which tables, and each table's number before and after. Nothing is ticked and no table is chosen for HR.
 *
 * WHAT IS SHOWN IS WHAT THE SERVER ANSWERED (core/entitlement-overlap.ts), as in the Select Eligible Employees panel: the choice
 * goes with every read, the figures and every reason come back from it, and the write sends the `basis` of the answer on screen.
 * "Select all" is one change ("everyone the search leaves"), never a list of employees held here.
 *
 * IT HOLDS STILL: every block has its height from the start, and a long table name, a message or the list scrolls in its own box.
 *
 * WHILE A TABLE IS BEING CREATED (./create-table.tsx, `draft`) the same list settles its overlap before there is anything to write:
 * Follow This Table hands the choice to the page, and the review of the page confirms it with everything else.
 */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useFormatter, useTranslations } from 'next-intl';
import { followEntitlementTableAction, searchEntitlementOverlapAction, type FollowedTable } from '@/app/admin/leave/entitlements/templates/overlap-actions';
import { selectionBtn, selectionPrimaryBtn } from '@/components/employee-selection-drawer';
import { inputCls } from '@/components/ui';
import { Drawer } from '@/components/ui/drawer';
import { SameSpace } from '@/components/ui/same-space';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { formatDmy } from '@/lib/date-display';
import { overlapDayOfHash, type EntitlementOverlapPage, type OverlapMove, type OverlapOverview, type OverlapRow } from '@/lib/entitlement-overlap';
import { leaveBusyWork } from '@/lib/leave-settings-busy';
import { withSelectionOp } from '@/lib/selection-ops';
import { cn } from '@/lib/utils';
import type { SettledOverlap } from '@/lib/entitlement-table-draft';
import type { SelectionCursor, SelectionOp } from '@/packs/leave/service';
import { StepShown, useSaveFirst } from '../types/tab-save';

const bold = (chunks: ReactNode) => <b className="font-semibold">{chunks}</b>;

/** `eligibilityOf`: who a table selects, as the list on the page says it, on that day. */
export function OverlapPanel({ leaveTypeId, leaveTypeName, eligibilityOf }: { leaveTypeId: string; leaveTypeName: string; eligibilityOf: (lineageId: string, asOf: string) => ReactNode }) {
  const t = useTranslations('admin.entitlementSelection.overlap');
  const saveOf = useSaveOf();
  const [day, setDay] = useState<string | null>(null);
  const [done, setDone] = useState<FollowedTable | null>(null);
  const saveFirst = useSaveFirst();
  // 10581fd1: it stands over the page, so it goes with its step.
  const shown = useContext(StepShown);
  if (!shown && day !== null) setDay(null);
  // The address no longer names the panel, so the same label opens it again.
  const forgetDay = useCallback(() => {
    if (overlapDayOfHash(window.location.hash)) history.replaceState(null, '', window.location.pathname + window.location.search);
  }, []);
  useEffect(() => {
    const fromHash = () => {
      const asked = overlapDayOfHash(window.location.hash);
      if (!asked) return;
      if (saveFirst()) return forgetDay();
      setDone(null);
      setDay(asked);
    };
    fromHash();
    window.addEventListener('hashchange', fromHash);
    return () => window.removeEventListener('hashchange', fromHash);
  }, [saveFirst, forgetDay]);
  const close = useCallback(() => {
    setDay(null);
    forgetDay();
  }, [forgetDay]);
  return (
    <>
      {day ? <OverlapDrawer key={day} leaveTypeId={leaveTypeId} leaveTypeName={leaveTypeName} day={day} eligibilityOf={eligibilityOf} onClose={close} onDone={setDone} /> : null}
      {done ? (
        <div
          role="status"
          className="rounded-lg border border-emerald-500/30 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 [overflow-wrap:anywhere] dark:bg-emerald-500/10 dark:text-emerald-300"
          data-testid="entitlement-overlap-done"
        >
          <p className="font-semibold">
            {done.startsOn
              ? t('done.later', { count: done.employees, table: done.table, date: formatDmy(done.startsOn) })
              : t('done.now', { count: done.employees, table: done.table })}
          </p>
          <p>
            {t('done.from', { tables: done.from.join(', ') })}{' '}
            {done.startsOn ? `${t('notByItself')} ${saveOf('bringUpToDate', done.balancesTable)}` : done.recalculating ? t('done.balances') : null}
          </p>
        </div>
      ) : null}
      {done?.recalculating === false ? (
        <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 [overflow-wrap:anywhere] dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100" data-testid="entitlement-overlap-not-started">
          {t('done.notStarted')} {saveOf('done.startAgain', done.balancesTable)}
        </div>
      ) : null}
    </>
  );
}

/** How HR brings balances up to date with a table: by saving its employees as they are, in the words of the buttons it takes. */
export function useSaveOf() {
  const t = useTranslations('admin.entitlementSelection.overlap');
  const tPanel = useTranslations('admin.entitlementSelection');
  return (key: 'bringUpToDate' | 'done.startAgain', table: string | null) => (table === null ? '' : t(key, { table, open: tPanel('selectButton'), save: tPanel('saveSelection') }));
}

type Refusal = Extract<Awaited<ReturnType<typeof followEntitlementTableAction>>, { ok: false }>;

/** What the panel asks for: a page of the list, for the choice as it stands. */
export type OverlapQuestion = { keepLineageId: string | null; ops: SelectionOp[]; search: string; after: SelectionCursor | null; size?: number };

/** The overlap of a table that is being created. */
export type DraftOverlap = {
  /** Another one for everything else the list rests on: the table's employees, its first day and HR's choices so far. */
  key: string;
  read: (p: OverlapQuestion) => ReturnType<typeof searchEntitlementOverlapAction>;
  /** No further choice can be kept (`SETTLED_MAX`). */
  full: boolean;
  onFollow: (choice: SettledOverlap<SelectionOp>) => void;
};

export function OverlapDrawer({ leaveTypeId, leaveTypeName, day, eligibilityOf, onClose, onDone, draft }: {
  leaveTypeId: string;
  leaveTypeName: string;
  day: string;
  eligibilityOf: (lineageId: string, asOf: string) => ReactNode;
  onClose: () => void;
  onDone?: (done: FollowedTable) => void;
  draft?: DraftOverlap;
}) {
  const t = useTranslations('admin.entitlementSelection.overlap');
  const tPanel = useTranslations('admin.entitlementSelection');
  const tBusy = useTranslations('admin.leaveSettingsBusy');
  const router = useRouter();

  // ── The choice ──
  const [keep, setKeep] = useState<string | null>(null);
  const [ops, setOps] = useState<SelectionOp[]>([]);
  const [search, setSearch] = useState('');

  // ── The answer ──
  const [page, setPage] = useState<Pick<EntitlementOverlapPage, 'asOf' | 'startsLater'> & { overview: OverlapOverview } | null>(null);
  const [rows, setRows] = useState<OverlapRow[]>([]);
  const [more, setMore] = useState(false);
  const [answered, setAnswered] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ question: string; error: string } | null>(null);
  const [refused, setRefused] = useState<{ choice: string; refusal: Refusal } | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const choice = useMemo(() => JSON.stringify([keep, ops]), [keep, ops]);
  const draftKey = draft?.key;
  const readDraft = draft?.read;
  const wanted = useMemo(() => JSON.stringify([choice, search, draftKey]), [choice, search, draftKey]);
  const listKey = useMemo(() => JSON.stringify([keep, search, draftKey]), [keep, search, draftKey]);
  const latest = useRef(wanted);
  const request = useRef(0);
  const shown = useRef<{ list: string; rows: number }>({ list: '', rows: 0 });
  const list = useRef<HTMLDivElement>(null);

  const load = useCallback(
    async (after: SelectionCursor | null = null) => {
      const mine = ++request.current;
      setReading(true);
      // After a tick the list is the same one, so it is read again as long as it stands: no row HR scrolled to goes away.
      const again = after === null && shown.current.list === listKey;
      let res: Awaited<ReturnType<typeof searchEntitlementOverlapAction>>;
      try {
        const question: OverlapQuestion = { keepLineageId: keep, ops, search, after, ...(again ? { size: shown.current.rows } : {}) };
        res = await (readDraft ? readDraft(question) : searchEntitlementOverlapAction({ leaveTypeId, asOf: day, ...question }));
      } catch {
        res = { ok: false, error: t('readFailed') };
      }
      if (mine !== request.current) return;
      setReading(false);
      // An answer to an earlier choice says nothing about this one; the next read is on its way.
      if (latest.current !== wanted) return;
      if (!res.ok) {
        setFailed({ question: wanted, error: res.error });
        return;
      }
      const { value } = res;
      setFailed(null);
      setRows((prev) => (after ? [...prev, ...value.rows] : value.rows));
      setMore(value.more);
      if (after) {
        shown.current.rows += value.rows.length;
        return;
      }
      if (!again && list.current) list.current.scrollTop = 0;
      shown.current = { list: listKey, rows: value.rows.length };
      if (value.overview) setPage({ asOf: value.asOf, startsLater: value.startsLater, overview: value.overview });
      setAnswered(wanted);
    },
    [leaveTypeId, day, readDraft, keep, ops, search, wanted, listKey, t],
  );
  useEffect(() => {
    latest.current = wanted;
    const timer = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(timer);
  }, [load, wanted]);

  const error = failed?.question === wanted ? failed.error : null;
  const waiting = reading || (answered !== wanted && !error);
  const current = answered === wanted && !error;
  const overview = page?.overview;
  const move = overview?.move ?? null;

  // ── Changing the choice ──
  const change = (op: SelectionOp) => setOps((prev) => withSelectionOp(prev, op));
  // A tick shows at once, in its row and in "Select all"; the figures follow with the next answer.
  const show = (ticked: (o: OverlapOverview) => number, selected: (r: OverlapRow) => boolean) => {
    setRows((prev) => prev.map((r) => ({ ...r, selected: selected(r) })));
    setPage((prev) => prev && { ...prev, overview: { ...prev.overview, matchingSelected: ticked(prev.overview) } });
  };
  const tick = (row: OverlapRow, on: boolean) => {
    change({ kind: on ? 'add' : 'remove', employmentIds: [row.employmentId] });
    show((o) => o.matchingSelected + (on ? 1 : -1), (r) => (r.employmentId === row.employmentId ? on : r.selected));
  };
  const all = overview !== undefined && overview.matching > 0 && overview.matchingSelected === overview.matching;
  const tickAll = (on: boolean) => {
    change(on ? { kind: 'addFiltered', filter: { search, criteria: {} } } : search === '' ? { kind: 'clear' } : { kind: 'removeFiltered', filter: { search, criteria: {} } });
    show((o) => (on ? o.matching : 0), () => on);
  };

  // ── Saving ──
  const follow = async () => {
    if (!page || !move || saving) return;
    setSaving(true);
    setRefused(null);
    let res: Awaited<ReturnType<typeof followEntitlementTableAction>>;
    try {
      res = await followEntitlementTableAction({ leaveTypeId, asOf: page.asOf, keepLineageId: move.keep.lineageId, ops, basis: page.overview.basis });
    } catch {
      res = { ok: false, error: t('saveFailed') };
    }
    setSaving(false);
    if (res.ok) {
      onDone?.(res.value);
      onClose();
      redrawPageKeepingFrame(router);
      return;
    }
    // Refused: nothing was written. The ticks stay, the reason stands in the message line, and the list is read again.
    setConfirming(false);
    setAnswered(null);
    setRefused({ choice, refusal: res });
    void load();
  };

  /** Nothing is written yet, so nothing is confirmed here: the page keeps the choice, and the list goes on with who is left. */
  const choose = () => {
    if (!draft || !move || !overview) return;
    draft.onFollow({ keepLineageId: move.keep.lineageId, ops, employees: move.employees });
    if (move.employees === overview.employees) {
      onClose();
      return;
    }
    setKeep(null);
    setOps([]);
    setSearch('');
  };

  /** Why Follow This Table is off, in one sentence; null when it is on. */
  const off = ((): { text: string; quiet?: boolean } | null => {
    if (error) return { text: t('off.failed') };
    if (!overview || !current) return { text: tPanel('panel.off.checking'), quiet: true };
    if (overview.employees === 0) return { text: t('off.none'), quiet: true };
    if (draft?.full) return { text: t('draft.full') };
    // The table chosen may have left the overlap since: it is on no card then, and HR chooses again.
    if (!overview.tables.some((x) => x.lineageId === keep)) return { text: t('off.noTable'), quiet: true };
    if (!move) return { text: t('off.nobody'), quiet: true };
    // This one names tables, so it stands in the line under the list, which has room for it.
    if (move.refusal) return { text: '' };
    return null;
  })();
  const refusal = refused?.choice === choice ? refused.refusal : null;

  // ── How many employees stand below what the list shows ──
  const [below, setBelow] = useState(0);
  const measure = useCallback(() => {
    const box = list.current;
    if (!box) return;
    const end = box.getBoundingClientRect().bottom;
    setBelow([...box.querySelectorAll('tbody tr')].filter((row) => row.getBoundingClientRect().bottom > end + 1).length);
  }, []);
  useEffect(measure, [measure, rows, confirming]);
  const drawn = overview !== undefined;
  useEffect(() => {
    const box = list.current;
    if (!box || typeof ResizeObserver === 'undefined') return;
    const sized = new ResizeObserver(measure);
    sized.observe(box);
    return () => sized.disconnect();
  }, [measure, drawn, confirming]);
  // On a screen too short for the whole panel, the reason a save was refused is brought into view.
  const line = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (refused) line.current?.scrollIntoView?.({ block: 'nearest' });
  }, [refused]);
  const hidden = below + Math.max(0, (overview?.matching ?? 0) - rows.length);

  const message = ((): ReactNode => {
    if (error) {
      return (
        <p role="alert" className="text-destructive">
          {error}{' '}
          <button type="button" className="font-medium underline underline-offset-2" onClick={() => void load()} disabled={reading}>
            {tPanel('panel.tryAgain')}
          </button>
        </p>
      );
    }
    if (refusal?.busy) {
      return (
        <p role="alert" className="text-amber-900 dark:text-amber-200">
          {bold(tPanel('panel.refused.notYet'))} {leaveBusyWork(tBusy, refusal.busy)} {t('stillTicked')}
        </p>
      );
    }
    if (refusal) {
      return (
        <p role="alert" className="text-destructive">
          {bold(tPanel('panel.refused.notSaved'))} {refusal.error}
        </p>
      );
    }
    return null;
  })();

  const messageLine = (
    <div id="entitlement-overlap-message" aria-live="polite" data-testid="entitlement-overlap-message">
      {message}
      {current && move?.refusal ? (
        <p className="text-destructive">{t(move.refusal.code === 'out_of_scope' ? 'off.scope' : draft ? 'draft.emptied' : 'off.emptied', { tables: move.refusal.tables.join(', ') })}</p>
      ) : null}
    </div>
  );

  const confirmStep = confirming && page && move ? { page, move } : null;
  return (
    <Drawer
      open
      onOpenChange={(open) => (open || saving ? null : onClose())}
      title={confirmStep ? t('confirm.title', { count: confirmStep.move.employees }) : t('title')}
      description={
        // Two lines from the start, so the number that comes with the first answer pushes nothing down.
        <span className="block h-8 overflow-y-auto leading-4">
          {leaveTypeName}.{' '}
          {!overview
            ? null
            : draft
              ? t('draft.intro', { count: overview.employees })
              : page.startsLater
                ? t('introLater', { count: overview.employees, date: formatDmy(page.asOf) })
                : t('intro', { count: overview.employees })}
        </span>
      }
      className="lg:w-[44rem]"
      footer={
        confirmStep ? (
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={selectionBtn} onClick={() => setConfirming(false)} disabled={saving}>
              {t('confirm.back')}
            </button>
            {/* A double click on Follow This Table must not answer the question it opened. */}
            <button type="button" className={selectionPrimaryBtn} onClick={(e) => (e.detail > 1 ? undefined : void follow())} disabled={saving} data-testid="entitlement-overlap-confirm">
              <SameSpace
                center
                show={saving ? 'saving' : 'confirm'}
                options={[
                  { key: 'confirm', text: t('confirm.confirm') },
                  { key: 'saving', text: tPanel('saving') },
                ]}
              />
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex h-14 min-w-0 flex-col overflow-y-auto text-sm [justify-content:safe_center] sm:flex-1">
              <p className="tabular-nums" data-testid="entitlement-overlap-selected">
                {tPanel('filterSelectedCount', { count: overview?.selected ?? 0 })}
              </p>
              <p id="entitlement-overlap-off" aria-live="polite" className={cn('text-xs', off?.quiet ? 'text-muted-foreground' : 'text-destructive')} data-testid="entitlement-overlap-off">
                {off?.text ?? (refusal ? tPanel(refusal.busy ? 'panel.refused.notYet' : 'panel.refused.notSaved') : '')}
              </p>
            </div>
            <div className="flex shrink-0 justify-end gap-2">
              <button type="button" className={selectionBtn} onClick={onClose}>
                {tPanel('cancel')}
              </button>
              <button type="button" className={selectionPrimaryBtn} aria-describedby="entitlement-overlap-off entitlement-overlap-message" disabled={off !== null} onClick={draft ? choose : () => setConfirming(true)} data-testid="entitlement-overlap-follow">
                {t('follow')}
              </button>
            </div>
          </div>
        )
      }
    >
      {confirmStep ? (
        <ConfirmMove move={confirmStep.move} overview={confirmStep.page.overview} from={confirmStep.page.startsLater ? confirmStep.page.asOf : null} saving={saving} />
      ) : (
        <div className="flex min-h-full flex-col gap-4" data-testid="entitlement-overlap-panel">
          {/* Drawn with the first answer, whole: two tables take the height they need, more scroll in their own box, and the list takes
              the rest, so nothing drawn moves afterwards. */}
          {overview ? (
            <>
              <div className="shrink-0 space-y-2">
                <h3 id="entitlement-overlap-which" className="text-sm font-semibold">
                  {t('which')}
                </h3>
                <div role="radiogroup" aria-labelledby="entitlement-overlap-which" className={cn('grid auto-rows-max gap-3 overflow-y-auto p-0.5 sm:grid-cols-2', overview.tables.length > 2 && 'max-h-60')} data-block="tables">
                  {overview.tables.map((x) => (
                    <label key={x.lineageId} className={cn('flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm', keep === x.lineageId ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border hover:bg-muted/50')}>
                      <input type="radio" className="mt-0.5" name="entitlement-overlap-keep" checked={keep === x.lineageId} onChange={() => setKeep(x.lineageId)} />
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        <span className="font-semibold">{x.name}</span>
                        <span className="block text-xs text-muted-foreground">{t('fromDate', { date: formatDmy(x.validFrom) })}</span>
                        <span className="block text-xs text-muted-foreground">{eligibilityOf(x.lineageId, page!.asOf)}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="flex shrink-0 grow flex-col gap-2">
                <div className="grid shrink-0 gap-2 sm:grid-cols-[minmax(0,1fr)_16rem] sm:items-center" data-block="list-heading">
                  <label className="flex min-h-9 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={all}
                      ref={(box) => {
                        if (box) box.indeterminate = !all && overview.matchingSelected > 0;
                      }}
                      disabled={!overview.matching}
                      onChange={(e) => tickAll(e.target.checked)}
                      data-testid="entitlement-overlap-all"
                    />
                    <span className={cn(waiting && 'opacity-60')}>{t('selectAll', { count: overview.matching })}</span>
                  </label>
                  <input className={inputCls} value={search} aria-label={tPanel('searchPlaceholder')} placeholder={tPanel('searchPlaceholder')} onChange={(e) => setSearch(e.target.value)} />
                </div>
                <div ref={list} onScroll={measure} tabIndex={0} role="group" aria-label={t('title')} className="shrink-0 grow basis-16 overflow-x-hidden overflow-y-scroll rounded-md border border-border outline-none sm:basis-48 focus-visible:ring-2 focus-visible:ring-ring/40 [@media(max-height:46rem)]:basis-48" data-block="list" aria-busy={waiting}>
                  <table className="w-full table-fixed text-sm [overflow-wrap:anywhere]" data-wrap-headings="">
                    <thead className="sticky top-0 z-10 bg-muted text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="w-9 p-2"><span className="sr-only">{t('colTick')}</span></th>
                        <th className="p-2 font-medium">{tPanel('colEmployee')}</th>
                        <th className="hidden w-[22%] p-2 font-medium sm:table-cell">{tPanel('colJobGrade')}</th>
                        <th className="w-[46%] p-2 font-medium sm:w-[40%]">{t('colTables')}</th>
                      </tr>
                    </thead>
                    <tbody className={cn(waiting && 'opacity-60')}>
                      {rows.map((r) => (
                        <tr key={r.employmentId} className="border-t border-border/50 align-top">
                          <td className="p-2">
                            <input type="checkbox" aria-label={t('tickRow', { name: r.name })} checked={r.selected} onChange={(e) => tick(r, e.target.checked)} />
                          </td>
                          <td className="p-2">
                            {r.name}
                            <span className="block text-xs text-muted-foreground">{r.employeeCode ?? ''}</span>
                            <span className="block text-xs text-muted-foreground sm:hidden">{r.jobGrade ?? ''}</span>
                          </td>
                          <td className="hidden p-2 sm:table-cell">{r.jobGrade ?? ''}</td>
                          <td className="p-2">
                            <ul className="space-y-0.5">
                              {r.tables.map((x) => (
                                <li key={x.lineageId} className={cn(keep === x.lineageId && 'font-medium')}>{x.name}</li>
                              ))}
                            </ul>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!waiting && !error && rows.length === 0 ? <p className="p-3 text-sm text-muted-foreground">{overview.employees === 0 ? t('off.none') : tPanel('noMatches')}</p> : null}
                  {waiting && rows.length === 0 ? <p className="p-3 text-sm text-muted-foreground">{tPanel('loading')}</p> : null}
                  {more && rows.length > 0 ? (
                    <div className="p-2">
                      <button type="button" className={selectionBtn} disabled={waiting} onClick={() => void load({ name: rows[rows.length - 1].name, id: rows[rows.length - 1].employmentId })}>
                        {tPanel('loadMore')}
                      </button>
                    </div>
                  ) : null}
                </div>
                {/* Under the list, always there: how many stand below it, and why a read or a save was refused. A longer reason takes its
                    height from the lower edge of the list, so nothing above it moves and all of it can be read. */}
                <div ref={line} className="min-h-8 shrink-0 text-xs leading-4 [overflow-wrap:anywhere]" data-block="message">
                  {messageLine}
                  <p className="text-muted-foreground" data-testid="entitlement-overlap-below">
                    {hidden > 0 && !waiting ? t('below', { count: hidden }) : null}
                  </p>
                </div>
              </div>
            </>
          ) : (
            <div className="text-sm">
              {messageLine}
              {message ? null : <p className="text-muted-foreground">{tPanel('loading')}</p>}
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}

/** Before anything is written: who follows which table, what they leave, and each table's number before and after. */
function ConfirmMove({ move, overview, from, saving }: { move: OverlapMove; overview: OverlapOverview; from: string | null; saving: boolean }) {
  const t = useTranslations('admin.entitlementSelection.overlap');
  const format = useFormatter();
  const saveOf = useSaveOf();
  const takenOut = new Map(overview.tables.map((x) => [x.lineageId, x.takenOut]));
  return (
    <div className="space-y-4 text-sm" data-testid="entitlement-overlap-confirm-step" inert={saving}>
      <div className="space-y-1">
        <p>{t.rich('confirm.follow', { count: move.employees, table: move.keep.name, b: bold })}</p>
        {move.from.map((x) => (
          <p key={x.lineageId}>{t.rich('confirm.removed', { count: x.leaving, table: x.name, b: bold })}</p>
        ))}
      </div>
      <div className="overflow-hidden rounded-md border border-border">
        <table className="w-full table-fixed text-sm" data-wrap-headings="">
          <thead className="bg-muted text-left text-xs text-muted-foreground">
            <tr>
              <th className="w-1/2 p-2 font-medium">{t('confirm.colTable')}</th>
              <th className="p-2 text-right font-medium">{t('confirm.colNow')}</th>
              <th className="p-2 text-right font-medium">{t('confirm.colAfter')}</th>
            </tr>
          </thead>
          <tbody>
            {[{ ...move.keep, ...move.kept }, ...move.from].map((x) => (
              <tr key={x.lineageId} className="border-t border-border/50 align-top">
                <td className="p-2 [overflow-wrap:anywhere]">{x.name}</td>
                <td className="p-2 text-right tabular-nums">{format.number(x.before)}</td>
                <td className="p-2 text-right font-semibold tabular-nums">{format.number(x.after)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {from ? (
        <p>
          {t('confirm.from', { date: formatDmy(from), table: move.keep.name })} {t('notByItself')} {saveOf('bringUpToDate', move.balancesTable)}
        </p>
      ) : null}
      <p className="text-muted-foreground">
        {t('confirm.nobodyElse')}{' '}
        {move.from
          .filter((x) => x.mode === 'criteria')
          .map((x) => `${t('confirm.keepsGroup', { table: x.name, count: x.leaving + (takenOut.get(x.lineageId) ?? 0) })} `)}
        {from ? null : t('confirm.balances')}
      </p>
    </div>
  );
}
