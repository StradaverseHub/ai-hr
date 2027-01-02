'use client';

/**
 * 4a310717 — SELECT ELIGIBLE EMPLOYEES, for one entitlement table: by group (filters) or by name (ticks), with what saving would
 * do shown while HR chooses, and confirmed before it is done.
 *
 * WHAT IS SHOWN IS WHAT THE SERVER ANSWERED. The panel holds the choice (`selection`: the filters and the limits a saved group
 * also has, or the pending ticks) and sends it with every read; the five figures, every row's table today and after, and the one
 * reason why Save is off come from that one answer (core/entitlement-selection-check.ts). Save waits for the answer to the choice
 * on screen, and sends the `basis` of that answer, so it can never store what the figures did not show. The save still decides by
 * itself (`assertNoEntitlementTableOverlapTx`).
 *
 * IT HOLDS STILL. Every block has its height from the start: a long sentence, message or list scrolls inside its own box, words
 * that change share one space, and a figure keeps its last value, dimmed, until the next one is read. More filters is the one
 * block that opens, and only when HR opens it or a choice in it is in use (test/entitlement-selection-panel-4a310717.browser.test.tsx).
 *
 * NEVER EVERY EMPLOYEE IN THE BROWSER, AND NO <form> IN HERE: as in components/employee-selection-drawer.tsx, whose list of
 * pending changes (lib/selection-ops.ts) this panel shares. That drawer serves selections inside one company, where there are no
 * other tables to compare with.
 *
 * A TABLE THAT IS BEING CREATED (`newTable`, 1472380d) has nothing to save to yet: the same panel hands the choice back to the page
 * (app/admin/leave-config/entitlement-tables/create-table.tsx). Employees another table has too can be chosen there, because the
 * page asks which table they follow before anything is created.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  SelectionSaveLabel,
  selectionBtn,
  selectionPrimaryBtn,
  type SelectionCriteria,
  type SelectionFilterField,
} from '@/components/employee-selection-drawer';
import { inputCls } from '@/components/ui';
import { Drawer } from '@/components/ui/drawer';
import { MultiSelectPopover } from '@/components/ui/multi-select-popover';
import { SameSpace } from '@/components/ui/same-space';
import { useUnsavedChangesGuard } from '@/components/ui/unsaved-changes';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { formatDmy } from '@/lib/date-display';
import { leaveBusyWork } from '@/lib/leave-settings-busy';
import { splitGroupLimits, type GroupLimits } from '@/lib/selection-limits';
import { withSelectionOp } from '@/lib/selection-ops';
import { cn } from '@/lib/utils';
import type {
  EntitlementSelectionCheck,
  PutBack,
  SelectionCheckRow,
  SelectionCursor,
  SelectionOp,
  SelectionSource,
  SelectionTableRef,
  SelectionView,
} from '@/packs/leave/service';
import { CopySelection } from './entitlement-selection-copy';
import { SelectionConfirm } from './entitlement-selection-confirm';
import { KeptLimits, SelectionSentence } from './entitlement-selection-sentence';
import { saveEntitlementSelectionAction, searchEntitlementSelectionAction, type SavedSelection } from './selection-actions';

type Mode = 'criteria' | 'named';
type SaveRefusal = Extract<Awaited<ReturnType<typeof saveEntitlementSelectionAction>>, { ok: false }>;
/** `putBack` (1472380d): who of the employees HR took out of this table's group comes back into it. */
export type EmployeeChoice = { mode: 'criteria'; criteria: GroupLimits; everyone: boolean; putBack?: PutBack } | { mode: 'named'; ops: SelectionOp[] };

/** Always on screen; the others are under More filters. */
const FIRST_FILTERS = ['companyIds', 'gradeIds', 'employmentTypes'];
const FIGURES = ['chosen', 'inOther', 'joining', 'leaving', 'noTable'] as const satisfies readonly SelectionView[];
/** One choice in the filter list for every stored value the list no longer offers, so HR can take them off. */
const LEFT = '__left__';

/** The same choice has the same key, whatever order its filters were picked in. */
function keyOf(choice: EmployeeChoice): string {
  if (choice.mode === 'named') return JSON.stringify(choice);
  const criteria = Object.entries(choice.criteria)
    .map(([name, value]) => [name, Array.isArray(value) ? [...value].map(String).sort() : value] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const putBack = Array.isArray(choice.putBack) ? [...choice.putBack].sort() : choice.putBack;
  return JSON.stringify({ mode: choice.mode, criteria, everyone: choice.everyone, putBack });
}

export type EntitlementSelectionDrawerProps = {
  templateLineageId: string;
  tableName: string;
  leaveTypeName?: string;
  /** What is saved today; null when nothing is. */
  savedMode: Mode | null;
  savedCriteria: Record<string, unknown> | null;
  filterFields: SelectionFilterField[];
  /** The limits the panel does not offer but a saved group may have, to say them in words. */
  limitFields: SelectionFilterField[];
  legacyRuleCount: number;
  onClose: () => void;
  /** Told once a save is done, before the panel closes: the page says what was saved (./entitlement-selection-panel.tsx). */
  onSaved?: (saved: Omit<SavedSelection, 'employees'> & { employees: number }) => void;
  /** The table is being created. `ops`: the ticks of an earlier choice by name; the saved mode and criteria are the ones of an
   *  earlier choice too. `onChosen` gets the choice before the panel closes, and nothing is saved. */
  newTable?: { leaveTypeId: string; validFrom: string; ops: SelectionOp[]; onChosen: (choice: EmployeeChoice) => void };
};

export function EntitlementSelectionDrawer({
  templateLineageId,
  tableName,
  leaveTypeName,
  savedMode,
  savedCriteria,
  filterFields,
  limitFields,
  legacyRuleCount,
  onClose,
  onSaved,
  newTable,
}: EntitlementSelectionDrawerProps) {
  const t = useTranslations('admin.entitlementSelection');
  const tBusy = useTranslations('admin.leaveSettingsBusy');
  const router = useRouter();
  const offered = useMemo(() => new Set(filterFields.map((f) => f.name)), [filterFields]);
  const [saved] = useState(() => splitGroupLimits(savedMode === 'criteria' ? savedCriteria : null, offered));

  // ── The choice ──
  const [mode, setMode] = useState<Mode>(savedMode ?? 'criteria');
  const [filters, setFilters] = useState<SelectionCriteria>(saved.filters);
  /** Limits of a saved or copied group that are no filter here. They stay until HR removes them. */
  const [kept, setKept] = useState<GroupLimits>(saved.kept);
  const [everyone, setEveryone] = useState(() => savedMode === 'criteria' && !narrows(saved.filters) && !narrows(saved.kept));
  const [putBack, setPutBack] = useState<PutBack>([]);
  const [ops, setOps] = useState<SelectionOp[]>(newTable?.ops ?? []);
  /** By name the same boxes narrow the list and choose nobody, so they are not the group's: going back finds the group as it was. */
  const [listFilters, setListFilters] = useState<SelectionCriteria>({});
  /** The filters to put back when "All active employees" is unticked. */
  const [setAside, setSetAside] = useState<SelectionCriteria>({});
  /** The group By name was started from; a changed group starts it again, an unchanged one keeps the ticks. */
  const [namedFrom, setNamedFrom] = useState<string | null>(null);

  const group = useMemo<GroupLimits>(() => ({ ...kept, ...filters }), [kept, filters]);
  const choice = useMemo<EmployeeChoice>(
    () => (mode === 'criteria' ? { mode, criteria: group, everyone: everyone && !narrows(group), ...(putBack.length ? { putBack } : {}) } : { mode, ops }),
    [mode, group, everyone, putBack, ops],
  );
  const choiceKey = useMemo(() => keyOf(choice), [choice]);
  const [startKey] = useState(choiceKey);
  const dirty = choiceKey !== startKey;

  const [moreOpen, setMoreOpen] = useState(() => Object.keys(saved.filters).some((name) => !FIRST_FILTERS.includes(name)));

  // ── The list ──
  const [search, setSearch] = useState('');
  const [view, setView] = useState<SelectionView>(savedMode === 'named' ? 'matching' : 'chosen');
  const everyView: SelectionView = mode === 'criteria' ? 'chosen' : 'matching';
  // By group the filters are the choice, so the list is not narrowed by them a second time.
  const filter = useMemo(() => (mode === 'criteria' ? { search } : { search, criteria: listFilters }), [mode, search, listFilters]);
  const [rows, setRows] = useState<SelectionCheckRow[]>([]);
  const [more, setMore] = useState(false);
  const [matching, setMatching] = useState<number | null>(null);

  // ── The answer ──
  const [check, setCheck] = useState<EntitlementSelectionCheck | null>(null);
  /** What the last answer was the answer to: the whole request, and the choice in it. */
  const [answered, setAnswered] = useState<{ request: string; choice: string } | null>(null);
  const [readFailed, setReadFailed] = useState<{ request: string; error: string } | null>(null);
  const [saveFailed, setSaveFailed] = useState<{ choice: string; refusal: SaveRefusal; chosen: number } | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const wanted = useMemo(() => JSON.stringify([choiceKey, filter, view]), [choiceKey, filter, view]);
  const listKey = useMemo(() => JSON.stringify([mode, filter, view, mode === 'criteria' ? choiceKey : null]), [mode, filter, view, choiceKey]);
  const latest = useRef(wanted);
  const request = useRef(0);
  const shown = useRef<{ list: string; rows: number }>({ list: '', rows: 0 });
  const list = useRef<HTMLDivElement>(null);

  const { leaveTypeId: newOfType, validFrom: newFrom } = newTable ?? {};
  const table = useMemo(
    () => (newOfType && newFrom ? { newTable: { leaveTypeId: newOfType, name: tableName, validFrom: newFrom } } : { templateLineageId }),
    [newOfType, newFrom, tableName, templateLineageId],
  );
  const load = useCallback(
    async (after: SelectionCursor | null = null) => {
      const mine = ++request.current;
      setReading(true);
      // After a tick the list is the same one, so it is read again as long as it stands: no row HR scrolled to goes away.
      const again = after === null && shown.current.list === listKey;
      let res: Awaited<ReturnType<typeof searchEntitlementSelectionAction>>;
      try {
        res = await searchEntitlementSelectionAction({ ...table, selection: choice, filter, view, after, ...(again ? { size: shown.current.rows } : {}) });
      } catch {
        res = { ok: false, error: t('panel.readFailed') };
      }
      if (mine !== request.current) return;
      setReading(false);
      // An answer to an earlier choice says nothing about this one; the next read is on its way.
      if (latest.current !== wanted) return;
      if (!res.ok) {
        setReadFailed({ request: wanted, error: res.error });
        return;
      }
      const { value } = res;
      setReadFailed(null);
      setRows((prev) => (after ? [...prev, ...value.rows] : value.rows));
      setMore(value.more);
      if (after) {
        shown.current.rows += value.rows.length;
        return;
      }
      if (!again && list.current) list.current.scrollTop = 0;
      shown.current = { list: listKey, rows: value.rows.length };
      setMatching(value.matching);
      setCheck(value.check);
      setAnswered({ request: wanted, choice: choiceKey });
    },
    [table, choice, choiceKey, filter, view, wanted, listKey, t],
  );
  useEffect(() => {
    latest.current = wanted;
    const timer = window.setTimeout(() => void load(), 250);
    return () => window.clearTimeout(timer);
  }, [load, wanted]);

  const failed = readFailed?.request === wanted ? readFailed.error : null;
  const waiting = reading || (answered?.request !== wanted && !failed);
  /** The figures on screen are of the choice on screen. */
  const current = answered?.choice === choiceKey && !failed;

  // ── Changing the choice ──
  const switchMode = (next: Mode) => {
    if (next === mode) return;
    setMode(next);
    setView(next === 'criteria' ? 'chosen' : 'matching');
    if (next !== 'named' || savedMode === 'named' || namedFrom === choiceKey) return;
    // From a group: everyone in it who is in no other table, to tick and untick from there.
    setNamedFrom(choiceKey);
    setListFilters(filters);
    setOps(everyone || narrows(group) ? [{ kind: 'addFiltered', filter: { criteria: group } }] : []);
  };
  const setFilter = (name: string, values: string[]) => {
    if (mode === 'criteria' && values.length) setEveryone(false);
    (mode === 'criteria' ? setFilters : setListFilters)((prev) => {
      const others = without(prev, name);
      return values.length ? { ...others, [name]: values } : others;
    });
  };
  const tickEveryone = (on: boolean) => {
    setEveryone(on);
    if (on) setSetAside(filters);
    setFilters(on ? {} : setAside);
  };
  const removeLimit = (name: string) => setKept((prev) => without(prev, name));
  const change = (op: SelectionOp) => setOps((prev) => withSelectionOp(prev, op));
  const tick = (row: SelectionCheckRow, on: boolean) => {
    change({ kind: on ? 'add' : 'remove', employmentIds: [row.employmentId] });
    // The tick answers at once; the figures and the row's table after saving follow with the next answer.
    setRows((prev) => prev.map((r) => (r.employmentId === row.employmentId ? { ...r, selected: on } : r)));
  };
  const copyFrom = (source: SelectionSource) => {
    if (source.mode === 'named') {
      setOps([{ kind: 'clear' }, { kind: 'addFromTable', templateLineageId: source.lineageId }]);
      setNamedFrom(null);
      setListFilters({});
      setMode('named');
      setView('chosen');
      return;
    }
    const copied = splitGroupLimits(source.criteria as GroupLimits | null, offered);
    setFilters(copied.filters);
    setKept(copied.kept);
    setEveryone(!narrows(copied.filters) && !narrows(copied.kept));
    setMode('criteria');
    setView('chosen');
    if (Object.keys(copied.filters).some((name) => !FIRST_FILTERS.includes(name))) setMoreOpen(true);
  };

  // ── Leaving ──
  useUnsavedChangesGuard(dirty && !saving, t('panel.discard'));
  const close = () => {
    if (saving || (dirty && !window.confirm(t('panel.discard')))) return;
    onClose();
  };
  /** "Open <table>": that table's own panel, from the page's address as everywhere else. The guard above asks about changes first. */
  const openTable = (event: MouseEvent, table: SelectionTableRef) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    if (saving) return;
    onClose();
    window.location.hash = `select-${table.lineageId}`;
  };
  const tableLink = (table: SelectionTableRef, words: string) => (
    <a href={`#select-${table.lineageId}`} aria-label={t('panel.openTable', { table: table.name })} className="text-primary underline underline-offset-2" onClick={(e) => openTable(e, table)}>
      {words}
    </a>
  );

  // ── Saving ──
  const moves = check !== null && (check.withoutTable.joining + check.withoutTable.leaving > 0 || check.tables.some((x) => x.joining + x.leaving > 0));
  const save = async () => {
    if (!check || saving) return;
    if (newTable) {
      newTable.onChosen(choice);
      onClose();
      return;
    }
    setSaving(true);
    setSaveFailed(null);
    let res: Awaited<ReturnType<typeof saveEntitlementSelectionAction>>;
    try {
      res = await saveEntitlementSelectionAction({ templateLineageId, ...choice, basis: check.basis });
    } catch {
      res = { ok: false, error: t('panel.saveFailed') };
    }
    setSaving(false);
    if (res.ok) {
      onSaved?.({ ...res.value, employees: res.value.employees ?? check.chosen });
      onClose();
      redrawPageKeepingFrame(router);
      return;
    }
    // Refused: nothing was written. The choice stays, the reason stands in the message line, and the figures are read again,
    // because what was refused may have changed since they were read.
    setConfirming(false);
    setAnswered(null);
    setSaveFailed({ choice: choiceKey, refusal: res, chosen: check.chosen });
    if (res.conflicts?.length && view !== 'inOther') setView('inOther');
    else void load();
  };

  /** Why Save is off, in one sentence; null when it is on. */
  const why = newTable ? 'panel.draft.off' : 'panel.off';
  const off = ((): { text: string; waiting?: boolean } | null => {
    if (failed) return { text: t(`${why}.failed`) };
    if (!check || !current) return { text: t('panel.off.checking'), waiting: true };
    if (check.refusal === 'company_needed') return { text: t(`${why}.company`) };
    if (check.refusal === 'out_of_scope') return { text: t(`${why}.scope`) };
    if (check.chosen === 0) return { text: t(mode === 'named' ? `${why}.noName` : narrows(group) || everyone ? `${why}.nobody` : `${why}.nothing`) };
    if (check.inOther.employees > 0 && !newTable) return { text: t('panel.off.twoTables', { count: check.inOther.employees }) };
    return null;
  })();

  /** The last save was refused, and the choice is still the one it was refused for. */
  const refused = saveFailed?.choice === choiceKey ? saveFailed.refusal : null;

  // ── What is drawn ──
  const first = FIRST_FILTERS.flatMap((name) => filterFields.filter((f) => f.name === name));
  const others = filterFields.filter((f) => !FIRST_FILTERS.includes(f.name));
  /** A stored value the page has no name for: archived, or another company of the group for an administrator of some. */
  const leftWords = (axis: string, count: number) =>
    axis === 'companyIds' && check?.someCompaniesOnly ? t('panel.otherCompanies') : t('panel.noLongerInUse', { count });
  const picker = (f: SelectionFilterField, align: 'start' | 'end') => {
    const values = (mode === 'criteria' ? filters : listFilters)[f.name] ?? [];
    const known = new Set(f.options.map((o) => o.value));
    const left = values.filter((v) => !known.has(v));
    return (
      <MultiSelectPopover
        key={f.name}
        label={f.label}
        allLabel={t('filterAll')}
        options={[...f.options.map((o) => ({ id: o.value, name: o.label })), ...(left.length ? [{ id: LEFT, name: leftWords(f.name, left.length) }] : [])]}
        selected={new Set([...values.filter((v) => known.has(v)), ...(left.length ? [LEFT] : [])])}
        onChange={(next) => setFilter(f.name, [...[...next].filter((v) => v !== LEFT), ...(next.has(LEFT) ? left : [])])}
        searchPlaceholder={t('filterSearchPlaceholder')}
        selectAllLabel={t('filterSelectAll')}
        clearAllLabel={t('filterClearAll')}
        selectedCount={() => t('filterSelectedCount', { count: values.length })}
        nameWhenOne
        align={align}
        triggerClassName="w-full"
      />
    );
  };
  const figures: Record<(typeof FIGURES)[number], number | undefined> = {
    chosen: check?.chosen,
    inOther: check?.inOther.employees,
    joining: check?.joining,
    leaving: check?.leaving.employees,
    noTable: check?.withoutTable.after,
  };
  const viewName: Record<SelectionView, string> = {
    matching: t('panel.allMatching'),
    group: t('panel.allMatching'),
    chosen: t('panel.figure.chosen'),
    inOther: t('panel.figure.inOther'),
    joining: t('panel.figure.joining'),
    leaving: t('panel.figure.leaving'),
    noTable: t('panel.figure.noTable'),
    losing: t('panel.losing'),
    takenOut: t('panel.takenOut'),
  };
  const sentence = (
    <SelectionSentence
      choice={choice.mode === 'criteria' ? { mode: 'criteria', criteria: filters, everyone: choice.everyone, limited: narrows(kept) } : { mode: 'named', count: check?.chosen ?? null }}
      tableName={tableName}
      fields={filterFields}
      leftWords={leftWords}
    />
  );
  const bold = (chunks: ReactNode) => <b className="font-semibold">{chunks}</b>;
  /** 1472380d — "Except 5 employees HR took out.": a limit of the group by name, kept by every save until HR puts them back. */
  const out = mode === 'criteria' ? check?.takenOut : undefined;
  const except = out ? (
    <>
      {out.staying > 0 ? t('panel.except', { count: out.staying }) : null}
      {out.staying > 0 && out.puttingBack > 0 ? ' ' : null}
      {out.puttingBack > 0 ? t('panel.puttingBack', { count: out.puttingBack }) : null}
    </>
  ) : null;

  /** One line for whatever HR has to know: a refusal or a failed read, then a conflict, then a table that starts later. */
  const message = ((): ReactNode => {
    if (failed) {
      return (
        <p role="alert" className="text-destructive">
          {failed}{' '}
          <button type="button" className="font-medium underline underline-offset-2" onClick={() => void load()} disabled={reading}>
            {t('panel.tryAgain')}
          </button>
        </p>
      );
    }
    if (saveFailed && refused) {
      const { refusal, chosen } = saveFailed;
      // 0daeb440 — the save waited its turn and did not get it: what is going on, that the choice is still here, and what to do.
      if (refusal.busy) {
        return (
          <p role="alert" className="text-amber-900 dark:text-amber-200">
            {bold(t('panel.refused.notYet'))} {leaveBusyWork(tBusy, refusal.busy)} {t('panel.refused.stillChosen', { count: chosen })} {t('panel.refused.again')}
          </p>
        );
      }
      return (
        <p role="alert" className="text-destructive">
          {refusal.stale || refusal.conflicts?.length ? <>{bold(t('panel.refused.notSaved'))} </> : null}
          {refusal.error}
        </p>
      );
    }
    if (check && check.inOther.employees > 0) {
      const { employees: count, tables } = check.inOther;
      return (
        <p className={newTable ? 'text-amber-800 dark:text-amber-300' : 'text-destructive'}>
          {tables.length === 1
            ? t.rich('panel.conflictOne', { count, table: tables[0].name, b: bold })
            : t.rich('panel.conflictMany', { count, tables: tables.map((x) => `${x.name} (${x.employees})`).join(', '), b: bold })}{' '}
          {newTable ? t('panel.draft.conflict') : mode === 'criteria' ? t('panel.conflictGroup') : t('panel.conflictNamed')}{' '}
          {newTable
            ? null
            : tables.slice(0, 3).map((x) => (
                <span key={x.lineageId} className="mr-2 inline-block">
                  {tableLink(x, t('panel.openTable', { table: x.name }))}
                </span>
              ))}
        </p>
      );
    }
    if (check?.later) {
      return (
        <p className="text-amber-800 dark:text-amber-300">
          {t.rich('panel.later', { table: check.later.name, date: formatDmy(check.later.startsOn), count: check.later.employees, b: bold })}
        </p>
      );
    }
    if (check?.someCompaniesOnly) return <p className="text-muted-foreground">{t('panel.scope')}</p>;
    return null;
  })();

  const confirmStep = confirming && check;
  return (
    <Drawer
      open
      onOpenChange={(open) => (open ? null : close())}
      title={confirmStep ? t('panel.confirm.title', { table: tableName }) : t('panel.title', { table: tableName })}
      description={
        !confirmStep ? (
          leaveTypeName
        ) : (
          <>
            {sentence}
            {mode === 'criteria' && narrows(kept) ? <> <KeptLimits kept={kept} fields={limitFields} /></> : null}
            {except ? <> {except}</> : null}
          </>
        )
      }
      className="lg:w-[56rem]"
      footer={
        confirmStep ? (
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={selectionBtn} onClick={() => setConfirming(false)} disabled={saving}>
              {t('panel.confirm.back')}
            </button>
            {/* A double click on Save Selection must not answer the question it opened. */}
            <button type="button" className={selectionPrimaryBtn} onClick={(e) => (e.detail > 1 ? undefined : void save())} disabled={saving} data-testid="entitlement-selection-confirm">
              <SelectionSaveLabel saving={saving} />
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p
              id={`selection-off-${templateLineageId}`}
              aria-live="polite"
              data-testid="entitlement-selection-off"
              className={cn('flex h-10 min-w-0 shrink-0 items-center overflow-y-auto text-sm sm:flex-1 sm:shrink', off?.waiting ? 'text-muted-foreground' : !off && refused?.busy ? 'text-amber-900 dark:text-amber-200' : 'text-destructive')}
            >
              {/* Beside the button that was pressed, on a phone too, where the message with the reason may be out of view. */}
              {off?.text ?? (refused ? t(refused.busy ? 'panel.refused.notYet' : 'panel.refused.notSaved') : '')}
            </p>
            <div className="flex shrink-0 justify-end gap-2">
              <button type="button" className={selectionBtn} onClick={close} disabled={saving}>
                {t('cancel')}
              </button>
              <button
                type="button"
                className={selectionPrimaryBtn}
                aria-describedby={`selection-off-${templateLineageId}`}
                disabled={off !== null || saving}
                onClick={(e) => (moves && !newTable ? setConfirming(true) : e.detail > 1 ? undefined : void save())}
                data-testid="entitlement-selection-save"
              >
                {newTable ? t('panel.draft.use') : <SelectionSaveLabel saving={saving} />}
              </button>
            </div>
          </div>
        )
      }
    >
      {confirmStep ? (
        <SelectionConfirm
          check={confirmStep}
          tableLineageId={templateLineageId}
          saving={saving}
          onSeeLosing={() => {
            setView('losing');
            setConfirming(false);
          }}
        />
      ) : (
        // While it saves the choice cannot be changed: what is on screen is what was sent (`inert` keeps every block as it looks).
        <div className="space-y-4" data-testid="entitlement-selection-panel" inert={saving}>
          {legacyRuleCount > 1 ? <p className="text-xs text-amber-700 dark:text-amber-300">{t('legacyRulesNote', { count: legacyRuleCount })}</p> : null}

          <div className="space-y-2" data-block="mode">
            <div className="relative flex flex-wrap items-center justify-between gap-2">
              <h3 id={`selection-how-${templateLineageId}`} className="text-sm font-semibold">
                {t('panel.how')}
              </h3>
              <CopySelection templateLineageId={templateLineageId} leaveTypeId={newOfType} onCopy={copyFrom} />
            </div>
            <div role="radiogroup" aria-labelledby={`selection-how-${templateLineageId}`} className="grid gap-3 sm:grid-cols-2">
              {(['criteria', 'named'] as const).map((m) => (
                <label key={m} className={cn('flex cursor-pointer items-start gap-2 rounded-md border p-3 text-sm', mode === m ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/50')}>
                  <input type="radio" className="mt-0.5" name={`selection-mode-${templateLineageId}`} checked={mode === m} onChange={() => switchMode(m)} />
                  <span>
                    <span className="font-semibold">{m === 'criteria' ? t('panel.byGroup') : t('panel.byName')}</span>
                    <span className="block text-xs text-muted-foreground">{m === 'criteria' ? t('panel.byGroupHint') : t('panel.byNameHint')}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3" data-block="filters">
              {first.map((f, i) => picker(f, i === first.length - 1 ? 'end' : 'start'))}
            </div>
            <div className="flex min-h-5 flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm" data-block="everyone">
              {/* `data-disclosure`: Escape on it closes the panel, as it does everywhere but in an open list. */}
              <button
                type="button"
                data-disclosure=""
                aria-expanded={moreOpen}
                aria-controls={`selection-more-${templateLineageId}`}
                className="text-primary underline underline-offset-4 hover:no-underline"
                onClick={() => setMoreOpen((o) => !o)}
              >
                {t('panel.moreFilters', { count: others.length })}
              </button>
              <span className="contents sm:[&>span]:justify-items-end">
                <SameSpace
                  show={mode}
                  options={[
                    {
                      key: 'criteria',
                      text: (
                        <label className="flex items-center gap-2">
                          <input type="checkbox" checked={choice.mode === 'criteria' && choice.everyone} disabled={mode !== 'criteria' || narrows(kept)} onChange={(e) => tickEveryone(e.target.checked)} />
                          {t('panel.allActive')}
                        </label>
                      ),
                    },
                    { key: 'named', text: <span className="text-muted-foreground">{t('panel.filtersNarrow')}</span> },
                  ]}
                />
              </span>
            </div>
            <div id={`selection-more-${templateLineageId}`} hidden={!moreOpen} className={cn('gap-3 sm:grid-cols-3', moreOpen && 'grid')} data-block="more-filters">
              {moreOpen ? others.map((f, i) => picker(f, i % 3 === 2 ? 'end' : 'start')) : null}
            </div>
          </div>

          <div className="flex h-[8.25rem] flex-col gap-1 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm sm:h-[6.25rem]" data-block="sentence" data-testid="entitlement-selection-sentence">
            <p className="min-h-0 flex-1 overflow-y-auto leading-5 [overflow-wrap:anywhere]">{sentence}</p>
            <div className="h-12 shrink-0 overflow-y-auto text-xs leading-4 text-muted-foreground sm:h-8">
              {except ? (
                <p data-testid="entitlement-selection-except">
                  <span className="font-medium text-foreground">{except}</span>{' '}
                  <button type="button" className={limitBtn} aria-pressed={view === 'takenOut'} onClick={() => setView(view === 'takenOut' ? everyView : 'takenOut')}>
                    {t(view === 'takenOut' ? 'panel.hideTakenOut' : 'panel.seeTakenOut')}
                  </button>{' '}
                  <button type="button" className={limitBtn} onClick={() => setPutBack(putBack.length ? [] : 'all')}>
                    {t(putBack.length ? 'panel.keepOut' : 'panel.putAllBack')}
                  </button>
                </p>
              ) : null}
              {mode === 'criteria' && narrows(kept) ? (
                <KeptLimits kept={kept} fields={limitFields} onRemove={removeLimit} />
              ) : mode === 'criteria' ? (
                t('panel.joinersAdded')
              ) : (
                t('panel.joinersNotAdded')
              )}
            </div>
          </div>

          <div className="space-y-2" data-block="figures">
            <div className="flex min-h-5 flex-wrap items-baseline justify-between gap-x-4">
              <h3 className="text-sm font-semibold">{t('panel.check')}</h3>
              <span className="text-xs text-muted-foreground sm:[&>span]:justify-items-end">
                <SameSpace
                  show={view === everyView || view === 'losing' ? 'pick' : 'again'}
                  options={[
                    { key: 'pick', text: t('panel.pickFigure') },
                    { key: 'again', text: t('panel.pickAgain') },
                  ]}
                />
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" aria-busy={waiting}>
              {FIGURES.map((name) => {
                const some = name === 'inOther' && (figures.inOther ?? 0) > 0;
                const bad = some && !newTable;
                return (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={view === name}
                    onClick={() => setView(view === name ? everyView : name)}
                    data-testid={`selection-figure-${name}`}
                    className={cn(
                      'h-20 overflow-hidden rounded-md border px-3 py-2 text-left',
                      bad
                        ? 'border-red-300 bg-red-50 text-red-700 dark:border-red-800/60 dark:bg-red-950/40 dark:text-red-300'
                        : some
                          ? 'border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100'
                          : 'border-border hover:bg-muted/50',
                      view === name && 'ring-2 ring-foreground/70',
                    )}
                  >
                    <span className={cn('block text-2xl font-semibold leading-7 tabular-nums', !current && 'opacity-50')}>{figures[name] ?? '–'}</span>
                    <span className={cn('line-clamp-2 text-xs leading-4', !some && 'text-muted-foreground')}>{viewName[name]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div aria-live="polite" className="h-20 overflow-y-auto text-sm leading-5 sm:h-10" data-block="message" data-testid="entitlement-selection-message">
            {message}
          </div>

          <div className="space-y-2">
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_13rem] sm:items-center" data-block="list-heading">
              <p className="line-clamp-2 h-10 text-sm leading-5" data-testid="entitlement-selection-list-heading">
                <b className="font-semibold">{viewName[view]}</b>{' '}
                <span className={cn('text-muted-foreground', waiting && 'opacity-50')}>
                  {matching === null ? '' : check?.someCompaniesOnly ? t('panel.employeesManaged', { count: matching }) : t('panel.employees', { count: matching })}
                  {view === 'leaving' && check?.leaving.employees && search === ''
                    ? `: ${check.leaving.to.map((x) => t('panel.leavingTo', { count: x.employees, table: x.table?.name ?? t('panel.noTable') })).join(', ')}`
                    : ''}
                </span>
              </p>
              {/* They act on everyone the filters and the search leave, so they belong to that list and to By name only. */}
              <div className={cn('flex flex-wrap gap-2 sm:max-w-[22rem] sm:justify-end', mode === 'criteria' && 'invisible')}>
                <button type="button" className={selectionBtn} disabled={mode === 'criteria' || view !== 'matching'} onClick={() => change({ kind: 'addFiltered', filter: { search, criteria: listFilters } })}>
                  {t('panel.tickAll')}
                </button>
                <button type="button" className={selectionBtn} disabled={mode === 'criteria' || view !== 'matching'} onClick={() => change({ kind: 'removeFiltered', filter: { search, criteria: listFilters } })}>
                  {t('panel.untickAll')}
                </button>
              </div>
              <input className={inputCls} value={search} aria-label={t('searchPlaceholder')} placeholder={t('searchPlaceholder')} onChange={(e) => setSearch(e.target.value)} />
            </div>

            <div ref={list} className="h-[22rem] overflow-x-hidden overflow-y-scroll rounded-md border border-border" data-block="list" aria-busy={waiting}>
              <table className="w-full table-fixed text-sm [overflow-wrap:anywhere]" data-wrap-headings="">
                <thead className="sticky top-0 z-10 bg-muted text-left text-xs text-muted-foreground">
                  <tr>
                    {mode === 'named' ? <th className="w-9 p-2" /> : null}
                    <th className="w-[36%] p-2 font-medium sm:w-[28%]">{t('colEmployee')}</th>
                    <th className="hidden p-2 font-medium sm:table-cell">{t('colCompany')}</th>
                    <th className="hidden w-[15%] p-2 font-medium sm:table-cell">{t('colJobGrade')}</th>
                    <th className="px-1.5 py-2 font-medium sm:px-2">{check?.startsLater ? t('panel.colOn', { date: formatDmy(check.asOf) }) : t('panel.colToday')}</th>
                    <th className="px-1.5 py-2 font-medium sm:px-2">{t('panel.colAfter')}</th>
                  </tr>
                </thead>
                <tbody className={cn(waiting && 'opacity-60')}>
                  {rows.map((r) => {
                    const taken = mode === 'named' && r.other !== null && !r.selected && !newTable;
                    return (
                      <tr key={r.employmentId} className={cn('border-t border-border/50 align-top', taken && 'bg-muted/40 text-muted-foreground')} data-taken={taken || undefined}>
                        {mode === 'named' ? (
                          <td className="p-2">
                            <input type="checkbox" aria-label={t('tickRow', { name: r.name })} checked={r.selected} disabled={taken} onChange={(e) => tick(r, e.target.checked)} />
                          </td>
                        ) : null}
                        <td className="p-2">
                          {r.name}
                          <span className="block text-xs text-muted-foreground">{r.employeeCode ?? ''}</span>
                          <span className="block text-xs text-muted-foreground sm:hidden">{[r.company, r.jobGrade].filter(Boolean).join(' · ')}</span>
                        </td>
                        <td className="hidden p-2 sm:table-cell">{r.company}</td>
                        <td className="hidden p-2 sm:table-cell">{r.jobGrade ?? ''}</td>
                        {/* On a phone the names of tables are smaller, so an ordinary word is not cut. */}
                        <td className="px-1.5 py-2 text-xs sm:p-2 sm:text-sm">
                          {r.tableNow?.name ?? <span className="text-muted-foreground">{t('panel.noTable')}</span>}
                          {taken && r.other ? (
                            <> {tableLink(r.other, r.other.lineageId === r.tableNow?.lineageId ? t('panel.open') : t('panel.openTable', { table: r.other.name }))}</>
                          ) : null}
                        </td>
                        <td className="px-1.5 py-2 text-xs sm:p-2 sm:text-sm">
                          <After row={r} self={templateLineageId} settling={newTable !== undefined} />
                          {r.takenOut ? (
                            <span className="block text-xs">
                              {check && r.takenOut.from > check.asOf ? <>{t('panel.outFrom', { date: formatDmy(r.takenOut.from) })} </> : null}
                              {putBack === 'all' ? null : (
                                <button
                                  type="button"
                                  className={limitBtn}
                                  aria-label={t(putBack.includes(r.employmentId) ? 'panel.keepOutName' : 'panel.putBackName', { name: r.name })}
                                  onClick={() => setPutBack(putBack.includes(r.employmentId) ? putBack.filter((id) => id !== r.employmentId) : [...putBack, r.employmentId])}
                                >
                                  {t(putBack.includes(r.employmentId) ? 'panel.keepOut' : 'panel.putBack')}
                                </button>
                              )}
                            </span>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!waiting && !failed && rows.length === 0 ? <p className="p-3 text-sm text-muted-foreground">{t('noMatches')}</p> : null}
              {waiting && rows.length === 0 ? <p className="p-3 text-sm text-muted-foreground">{t('loading')}</p> : null}
              {more && rows.length > 0 ? (
                <div className="p-2">
                  <button type="button" className={selectionBtn} disabled={waiting} onClick={() => void load({ name: rows[rows.length - 1].name, id: rows[rows.length - 1].employmentId })}>
                    {t('loadMore')}
                  </button>
                </div>
              ) : null}
            </div>
            <p className={cn('min-h-4 text-xs text-muted-foreground', mode === 'criteria' && 'invisible')} aria-hidden={mode === 'criteria' || undefined}>
              {t(newTable ? 'panel.draft.note' : 'panel.greyNote')}
            </p>
          </div>
        </div>
      )}
    </Drawer>
  );
}

const limitBtn = 'text-primary underline underline-offset-2';
const narrows = (limits: GroupLimits): boolean => Object.keys(limits).length > 0;
const without = <T,>(limits: Record<string, T>, name: string): Record<string, T> => Object.fromEntries(Object.entries(limits).filter(([k]) => k !== name));

/** An employee's table after the save, in the colour of what happens to them. `settling`: HR chooses one of two tables later. */
function After({ row, self, settling }: { row: SelectionCheckRow; self: string; settling: boolean }) {
  const t = useTranslations('admin.entitlementSelection');
  if (row.selected && row.other) return <span className={cn('font-medium', settling ? 'text-amber-800 dark:text-amber-300' : 'text-destructive')}>{t('panel.inTwo')}</span>;
  if (!row.tableAfter) return <span className={row.tableNow ? 'font-medium text-destructive' : 'text-muted-foreground'}>{t('panel.noTable')}</span>;
  const joins = row.tableAfter.lineageId === self && row.tableNow?.lineageId !== self;
  return <span className={joins ? 'font-medium text-emerald-700 dark:text-emerald-400' : undefined}>{row.tableAfter.name}</span>;
}
