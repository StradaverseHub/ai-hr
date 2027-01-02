'use client';

/**
 * 45febbb2 — EMPLOYEE SELECTION, what it holds and reads. Its look is in ./entitlement-selection-section.tsx; the drawer of a table
 * (app/admin/leave-config/entitlement-tables/table-drawer.tsx) posts the choice with the leave type's one Save, and the drawer that
 * creates one (create-table.tsx) with the creation.
 *
 * WHAT IS SHOWN IS WHAT THE SERVER ANSWERED (4a310717). The choice goes with every read; the figures, every row's table today and after,
 * and the reason a save would be refused come from that one answer (core/entitlement-selection-check.ts), which also gives the `basis`
 * the save sends. A tick moves the number of employees selected at once, and the next answer confirms it.
 *
 * NO NAME WITHOUT A PREVIEW. While the preview is closed a read asks for the figures alone, so the drawer still warns about employees in
 * two tables or in none. Nothing is read while the drawer is closed, and never every employee at once.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { SelectionCriteria, SelectionFilterField } from '@/components/employee-selection-drawer';
import { choiceText, choosesNobody, namesOfGroup, narrows, NO_TICKS, TAKE_OUT_MAX, tickInGroup, withoutUndone, type GroupTicks, type TableEmployeeChoice } from '@/lib/entitlement-employee-choice';
import { splitGroupLimits, type GroupLimits } from '@/lib/selection-limits';
import { withSelectionOp } from '@/lib/selection-ops';
import type { EntitlementSelectionCheck, SelectionCheckRow, SelectionCursor, SelectionOp, SelectionSource, SelectionView } from '@/packs/leave/service';
import { searchEntitlementSelectionAction } from './selection-actions';

export type SelectionMode = 'criteria' | 'named';
/** Always on screen; the others are under More filters. */
export const FIRST_FILTERS: readonly string[] = ['companyIds', 'gradeIds', 'employmentTypes'];
/** Employees one read lists at most (`SELECTION_ROWS_MAX`, core/entitlement-selection-check.ts). */
const ROWS_MAX = 500;
const UNKNOWN = { chosen: false, found: false };
/** Typing and ticking quickly asks once. */
const WAIT_MS = 250;

/** `unread`: ticked since the row was read, and too far down the list to be read again. */
export type SelectionRow = SelectionCheckRow & { unread?: true };

const without = <T,>(limits: Record<string, T>, name: string): Record<string, T> => Object.fromEntries(Object.entries(limits).filter(([k]) => k !== name));
const canOpenMore = (filters: SelectionCriteria) => Object.keys(filters).some((name) => !FIRST_FILTERS.includes(name));

export function useEmployeeSelection({ table, saved, filterFields, newTable, on }: {
  /** `isDefault`: everybody without another table receives it, so nobody is taken out of its group. */
  table: { lineageId: string; name: string; isDefault: boolean };
  /** Who is stored for it today; null when nobody is. */
  saved: { mode: SelectionMode; criteria: Record<string, unknown> | null } | null;
  filterFields: SelectionFilterField[];
  /** The table is being created (1472380d): an employee another table has can be chosen, and HR decides before the creation which one they
   *  follow. */
  newTable?: { leaveTypeId: string; validFrom: string };
  /** The drawer is open. */
  on: boolean;
}) {
  const t = useTranslations('admin.entitlementSelection');
  const offered = useMemo(() => new Set(filterFields.map((f) => f.name)), [filterFields]);
  const [start] = useState(() => splitGroupLimits(saved?.mode === 'criteria' ? saved.criteria : null, offered));
  const storedNames = saved?.mode === 'named';

  // ── The choice ──
  const [mode, setMode] = useState<SelectionMode>(saved?.mode ?? 'criteria');
  const [filters, setFilters] = useState<SelectionCriteria>(start.filters);
  /** Limits of a saved or copied group that are no filter here. They stay until HR removes them. */
  const [kept, setKept] = useState<GroupLimits>(start.kept);
  const [everyone, setEveryone] = useState(() => saved?.mode === 'criteria' && !narrows(start.filters) && !narrows(start.kept));
  const [ticks, setTicks] = useState<GroupTicks>(NO_TICKS);
  const [ops, setOps] = useState<readonly SelectionOp[]>([]);
  /** By name the same boxes narrow the list and choose nobody, so they are not the group's: going back finds the group as it was. */
  const [listFilters, setListFilters] = useState<SelectionCriteria>({});
  /** The filters to put back when "All active employees" is unticked. */
  const [setAside, setSetAside] = useState<SelectionCriteria>({});
  /** The group By name was started from; a changed group starts it again, an unchanged one keeps the ticks. */
  const [namedFrom, setNamedFrom] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(() => canOpenMore(start.filters));

  const group = useMemo<GroupLimits>(() => ({ ...kept, ...filters }), [kept, filters]);
  const grouped = useMemo<Extract<TableEmployeeChoice, { mode: 'criteria' }>>(() => ({ mode: 'criteria', criteria: group, everyone: everyone && !narrows(group), ...ticks }), [group, everyone, ticks]);
  const choice = useMemo<TableEmployeeChoice>(() => (mode === 'criteria' ? grouped : { mode, ops }), [mode, grouped, ops]);
  const text = useMemo(() => choiceText(choice), [choice]);

  // ── The preview ──
  const [preview, setPreview] = useState(false);
  /** How often HR asked to see names: each time they are brought into view. */
  const [asked, setAsked] = useState(0);
  const [search, setSearch] = useState('');
  /** By group everybody the filters match stays on the list, with or without their tick. */
  const everybody: SelectionView = mode === 'criteria' ? 'group' : 'matching';
  const [figure, setFigure] = useState<SelectionView | null>(null);
  const view = figure ?? everybody;
  // By group the filters are the choice, so the list is not narrowed by them a second time.
  const filter = useMemo(() => (mode === 'criteria' ? { search } : { search, criteria: listFilters }), [mode, search, listFilters]);
  const [rows, setRows] = useState<SelectionRow[]>([]);
  const [more, setMore] = useState(false);
  const [matching, setMatching] = useState<number | null>(null);

  // ── The answer ──
  const [check, setCheck] = useState<EntitlementSelectionCheck | null>(null);
  /** `chosen`: how many are selected. `selected` and `selectable`: whom Deselect All and Select All concern. Moved by a tick at once. */
  const [counts, setCounts] = useState<{ chosen: number; selected: number; selectable: number } | null>(null);
  /** Since the numbers were read HR changed the choice (`chosen`), or whom the list finds (`found`): they are dimmed until the next ones.
   *  A tick is no such change, because the numbers move with it. */
  const [known, setKnown] = useState({ chosen: false, found: false });
  /** Whether HR took anybody out of this table before; null until it is known. */
  const [hasTakenOut, setHasTakenOut] = useState<boolean | null>(newTable ? false : null);
  /** What the last answer was the answer to: the choice, the choice with the list's filters, and the rows if there were any. */
  const [answered, setAnswered] = useState<{ text: string; figures: string; rows: string | null } | null>(null);
  const [readFailed, setReadFailed] = useState<{ wanted: string; error: string } | null>(null);
  const [note, setNote] = useState<{ text: string; words: string } | null>(null);
  const [finding, setFinding] = useState(false);

  const { leaveTypeId: newOfType, validFrom: newFrom } = newTable ?? {};
  const { lineageId, name } = table;
  const address = useMemo(
    () => (newOfType ? { newTable: { leaveTypeId: newOfType, name, validFrom: newFrom ?? '' } } : { templateLineageId: lineageId }),
    [newOfType, newFrom, name, lineageId],
  );
  // A table that is being created is called what HR types meanwhile, and no figure rests on that.
  const choiceKey = JSON.stringify([text, newFrom]);
  const figuresKey = JSON.stringify([choiceKey, filter]);
  const rowsKey = JSON.stringify([figuresKey, view]);
  const wanted = preview ? rowsKey : figuresKey;
  const fresh = answered !== null && (preview ? answered.rows === rowsKey : answered.figures === figuresKey);
  const listKey = JSON.stringify([mode, filter, view, mode === 'criteria' ? [grouped.criteria, grouped.everyone] : null, newFrom]);
  const latest = useRef(wanted);
  const request = useRef(0);
  const shown = useRef<{ list: string; rows: number }>({ list: '', rows: 0 });

  const load = useCallback(
    async (after: SelectionCursor | null = null) => {
      const mine = ++request.current;
      // After a tick the list is the same one, so it is read again as long as it stands: no row HR scrolled to goes away.
      const again = after === null && shown.current.list === listKey && shown.current.rows > 0;
      let res: Awaited<ReturnType<typeof searchEntitlementSelectionAction>>;
      try {
        res = await searchEntitlementSelectionAction({
          ...address, selection: choice, filter, view, after,
          ...(!preview ? { figuresOnly: true } : again ? { size: Math.min(shown.current.rows, ROWS_MAX) } : {}),
        });
      } catch {
        res = { ok: false, error: t('panel.readFailed') };
      }
      // An answer to an earlier choice says nothing about this one; the next read is on its way.
      if (mine !== request.current || latest.current !== wanted) return;
      if (!res.ok) {
        setReadFailed({ wanted, error: res.error });
        return;
      }
      const { value } = res;
      setReadFailed(null);
      if (after) {
        setRows((prev) => [...prev, ...value.rows]);
        setMore(value.more);
        shown.current.rows += value.rows.length;
        return;
      }
      if (preview) {
        // More of them stand on the screen than one read lists: the others stay as they are.
        const all = again && shown.current.rows > ROWS_MAX;
        setRows((prev) => (all ? [...value.rows, ...prev.slice(ROWS_MAX)] : value.rows));
        if (!all) setMore(value.more);
        shown.current = { list: listKey, rows: all ? shown.current.rows : value.rows.length };
        setMatching(value.matching);
      }
      const { check: figures, ticks: bulk } = value;
      setCheck(figures);
      if (figures) setCounts({ chosen: figures.chosen, selected: bulk?.selected ?? 0, selectable: bulk?.selectable ?? 0 });
      setKnown({ chosen: true, found: true });
      if (figures && choice.mode === 'criteria' && !choice.takeOut?.length) setHasTakenOut(figures.takenOut !== undefined);
      setAnswered({ text: choiceKey, figures: figuresKey, rows: preview ? rowsKey : null });
    },
    [address, choice, choiceKey, figuresKey, rowsKey, wanted, filter, view, preview, listKey, t],
  );
  const reads = on && newFrom !== '';
  useEffect(() => {
    latest.current = wanted;
    if (!reads || fresh) return;
    const timer = window.setTimeout(() => void load(), WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [load, wanted, reads, fresh]);

  const failed = readFailed?.wanted === wanted ? readFailed.error : null;
  const waiting = reads && !fresh && !failed;
  /** The figures on screen are of the choice on screen. */
  const current = answered?.text === choiceKey && !failed;

  // ── Changing it ──
  /** The list starts again with everybody on it. */
  const restart = (to: SelectionMode) => {
    setMode(to);
    setFigure(null);
  };
  const switchMode = (next: SelectionMode) => {
    if (next === mode) return;
    restart(next);
    setKnown(UNKNOWN);
    const key = choiceText(grouped);
    if (next !== 'named' || storedNames || namedFrom === key) return;
    // From a group: everyone in it who is in no other table, to tick and untick from there.
    setNamedFrom(key);
    setListFilters(filters);
    setOps(grouped.everyone || narrows(group) ? namesOfGroup(group, hasTakenOut === false ? { ...ticks, putBack: 'all' } : ticks) : []);
  };
  const setFilter = (axis: string, values: string[]) => {
    setKnown((was) => ({ chosen: mode === 'named' && was.chosen, found: false }));
    if (mode === 'criteria' && values.length) setEveryone(false);
    (mode === 'criteria' ? setFilters : setListFilters)((prev) => {
      const others = without(prev, axis);
      return values.length ? { ...others, [axis]: values } : others;
    });
  };
  const tickEveryone = (all: boolean) => {
    setKnown(UNKNOWN);
    setEveryone(all);
    if (all) setSetAside(filters);
    setFilters(all ? {} : setAside);
  };
  const removeLimit = (axis: string) => {
    setKnown(UNKNOWN);
    setKept((prev) => without(prev, axis));
  };
  const copyFrom = (source: SelectionSource) => {
    setKnown(UNKNOWN);
    if (source.mode === 'named') {
      setOps([{ kind: 'clear' }, { kind: 'addFromTable', templateLineageId: source.lineageId }]);
      setNamedFrom(null);
      setListFilters({});
      restart('named');
      return;
    }
    const copied = splitGroupLimits(source.criteria as GroupLimits | null, offered);
    setFilters(copied.filters);
    setKept(copied.kept);
    setEveryone(!narrows(copied.filters) && !narrows(copied.kept));
    restart('criteria');
    if (canOpenMore(copied.filters)) setMoreOpen(true);
  };

  // ── Ticks ──
  /** Whether an employee was ticked before HR's first tick, by name. */
  const stored = useRef(new Map<string, boolean>());
  const moved = (chosen: number, selected: number, selectable: number) =>
    setCounts((n) => n && { chosen: Math.max(0, n.chosen + chosen), selected: Math.max(0, n.selected + selected), selectable: Math.max(0, n.selectable + selectable) });
  const show = (selected: (row: SelectionRow, place: number) => boolean) =>
    setRows((prev) => prev.map((r, place) => (selected(r, place) === r.selected ? r : { ...r, selected: !r.selected, ...(place >= ROWS_MAX ? { unread: true as const } : {}) })));
  const change = (op: SelectionOp) => setOps(withoutUndone(withSelectionOp(ops, op), stored.current));
  const tooMany = (number: number) => setNote({ text, words: t('errorTooManyTakenOut', { max: TAKE_OUT_MAX, number }) });
  /** Whether this row's tick can be set. */
  const canTick = (row: SelectionCheckRow) => (mode === 'criteria' ? !table.isDefault && row.inGroup === true : row.selected || row.other === null || newTable !== undefined);
  const tick = (row: SelectionCheckRow, to: boolean) => {
    if (mode === 'criteria') {
      const next = tickInGroup(ticks, row, to, check?.asOf ?? '');
      if (next.takeOut.length > TAKE_OUT_MAX) return tooMany(next.takeOut.length);
      setTicks(next);
    } else {
      if (!stored.current.has(row.employmentId)) stored.current.set(row.employmentId, row.selected);
      change({ kind: to ? 'add' : 'remove', employmentIds: [row.employmentId] });
    }
    show((r) => (r.employmentId === row.employmentId ? to : r.selected));
    moved(to ? 1 : -1, to ? 1 : -1, to ? -1 : 1);
  };
  /** In a group with a search, Select All and Deselect All concern the employees found, who have to be known for that. */
  const tickFound = async (to: boolean) => {
    setFinding(true);
    let res: Awaited<ReturnType<typeof searchEntitlementSelectionAction>>;
    try {
      res = await searchEntitlementSelectionAction({ ...address, selection: choice, filter, view: to ? 'takenOut' : 'chosen', after: null, size: ROWS_MAX });
    } catch {
      res = { ok: false, error: t('panel.readFailed') };
    }
    setFinding(false);
    // HR went on meanwhile.
    if (latest.current !== wanted) return;
    if (!res.ok) return setNote({ text, words: res.error });
    const { value } = res;
    const found = value.rows.filter((r) => r.inGroup && r.selected !== to);
    if (!to && value.more) return tooMany(ticks.takeOut.length + (value.matching ?? found.length));
    const next = found.reduce((now, r) => tickInGroup(now, r, to, value.check?.asOf ?? check?.asOf ?? ''), ticks);
    if (next.takeOut.length > TAKE_OUT_MAX) return tooMany(next.takeOut.length);
    setTicks(next);
    const ids = new Set(found.map((r) => r.employmentId));
    show((r) => (ids.has(r.employmentId) ? to : r.selected));
    moved(to ? ids.size : -ids.size, to ? ids.size : -ids.size, to ? -ids.size : ids.size);
  };
  /** Everyone the filters and the search find, on the screen or not. */
  const tickAll = (to: boolean) => {
    if (!counts) return;
    const { selected, selectable } = counts;
    const all = { search, criteria: listFilters };
    if (mode === 'named') {
      change(to ? { kind: 'addFiltered', filter: all } : search === '' && !narrows(listFilters) ? { kind: 'clear' } : { kind: 'removeFiltered', filter: all });
      show((r) => (to ? r.selected || r.other === null || newTable !== undefined : false));
    } else if (search !== '') return void tickFound(to);
    else if (to) {
      setTicks(hasTakenOut === false ? NO_TICKS : { putBack: 'all', takeOut: [] });
      show((r) => r.selected || r.inGroup === true);
    } else {
      // D4 — nobody of the group is the same as nobody by name, and HR goes on from there. By group brings the group back.
      setNamedFrom(choiceText(grouped));
      setListFilters(filters);
      setOps([{ kind: 'clear' }]);
      restart('named');
      show(() => false);
    }
    moved(to ? selectable : -selected, to ? selectable : -selected, to ? -selectable : selected);
  };
  /** Puts everybody HR took out of the table back into the group, also who does not match it today; or leaves them out again. */
  const putAllBack = (back: boolean) => setTicks(back ? { putBack: 'all', takeOut: [] } : { ...ticks, putBack: [] });
  /** For somebody whose tick cannot say it: out only from a later day, or no longer matching the group. */
  const putBack = (id: string, back: boolean) => {
    if (ticks.putBack === 'all') return;
    const others = ticks.putBack.filter((x) => x !== id);
    setTicks({ ...ticks, putBack: back ? [...others, id] : others });
  };

  // ── The preview, opened and closed ──
  const see = useCallback((which: SelectionView | null) => {
    setPreview(true);
    setFigure(which);
    setAsked((n) => n + 1);
  }, []);
  const searchFor = (words: string) => {
    setSearch(words);
    setKnown((was) => ({ ...was, found: false }));
  };
  const closePreview = () => {
    setPreview(false);
    setFigure(null);
    // A search nobody sees must not decide whom Select All concerns.
    if (search !== '') searchFor('');
  };

  // ── What the one Save asks ──
  const nobody = choosesNobody(choice, storedNames);
  /** Why this choice cannot be saved, in one sentence; null when it can, or while the figures are not here. */
  const problem = ((): string | null => {
    if (failed) return t('panel.draft.off.failed');
    if (!check || !current) return null;
    if (check.refusal === 'company_needed') return t('panel.draft.off.company');
    if (check.refusal === 'out_of_scope') return t('panel.draft.off.scope');
    if (check.chosen === 0) return t(mode === 'named' ? 'panel.draft.off.noName' : nobody ? 'panel.draft.off.nothing' : 'panel.draft.off.nobody');
    if (check.inOther.employees > 0 && !newTable) return t('panel.off.twoTables', { count: check.inOther.employees });
    return null;
  })();
  const now = useRef({ done: false, failed: false, problem, check, load });
  const waiters = useRef<(() => void)[]>([]);
  useEffect(() => {
    // Closed, it reads no more, and nobody waits for it.
    now.current = { done: current || failed !== null || !on, failed: failed !== null, problem, check: current ? check : null, load };
    if (now.current.done) for (const go of waiters.current.splice(0)) go();
  });
  useEffect(() => () => void waiters.current.splice(0).forEach((go) => go()), []);
  /** What the figures of the choice on screen say, once they are here. A read that failed is tried again first. `check` is null where
   *  there are none. */
  const settled = useCallback(async (): Promise<{ problem: string | null; check: EntitlementSelectionCheck | null }> => {
    if (now.current.failed) {
      now.current = { ...now.current, done: false, failed: false };
      await now.current.load();
    }
    if (!now.current.done) await new Promise<void>((go) => void waiters.current.push(go));
    return { problem: now.current.problem, check: now.current.check };
  }, []);
  /** The server refused to save: what the figures rest on may have changed. */
  const readAgain = useCallback(() => setAnswered(null), []);

  return {
    table, filterFields, isNew: newTable !== undefined,
    mode, switchMode, filters: mode === 'criteria' ? filters : listFilters, groupFilters: filters, setFilter, kept, removeLimit,
    everyone: grouped.everyone, tickEveryone, moreOpen, setMoreOpen, copyFrom, ticks, putAllBack, putBack,
    /** HR deselected a whole group: nobody is chosen, and By group still has it. */
    emptied: mode === 'named' && namedFrom !== null && ops.length === 1 && ops[0]!.kind === 'clear',
    choice, text, nobody,
    check, current, counts, known: failed ? UNKNOWN : known, failed, waiting, problem, note: note?.text === text ? note.words : null,
    retry: () => {
      setReadFailed(null);
      void load();
    },
    settled, readAgain,
    preview, asked, see, closePreview, view, figure, setFigure, search, searchFor,
    rows, more, matching, waitingRows: waiting && preview, loadMore: () => void load({ name: rows[rows.length - 1]!.name, id: rows[rows.length - 1]!.employmentId }),
    canTick, tick, tickAll, finding,
  };
}

export type EmployeeSelection = ReturnType<typeof useEmployeeSelection>;
