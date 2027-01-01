'use client';
/**
 * 10581fd1 (owner-approved plan, revision 4) — THE STEPS OF A LEAVE TYPE ARE ONE SCREEN, SAVED BY ONE SAVE.
 *
 * EVERY OPENED STEP STAYS. A step in the bar changes the address (an entry of its own in the browser's history, so links, reload, Back
 * and Forward open the right step) and which step is shown, and nothing is taken away: what was typed on the others is still there
 * (leave-type-frame.tsx), and the Save in the bar sends all of it (tab-save.tsx).
 *
 * WHAT IS READ. Basic Information, Leave Policy and Application Rules come with the page, whichever of them was asked for. Entitlement
 * Table is read when it is first opened, and the other three when the page was opened there. The server draws what the address asks
 * for; this screen keeps the newest drawing of each.
 *
 * WHEN A STEP IS DRAWN AGAIN. After a Save, after Discard Changes and after an action on the tables, the step on the screen is read
 * again, and a hidden one when it is opened next. A newer drawing takes the place of an older one only where nothing is unsaved, and the
 * fields start again only where a stored value differs from what they hold: so a Save moves nothing under HR's hands, and a setting
 * somebody else changed appears. Where something is unsaved the older drawing stays, with the values it was drawn with, and the Save
 * is refused for a section somebody else has changed (core/leave-type-tab-save.ts). Entitlement Table is one server drawing; its two
 * parts that can hold changes keep themselves (`HoldWhileUnsaved`), and the draft of a new table is never touched.
 *
 * DISCARD CHANGES starts the fields again from the newest drawing, and never from one that is missing what HR saved on this page: an
 * unsaved step drawn like that is read first, while the question waits (`DiscardWait`), on the screen if it is hidden, since the server
 * draws what is on the screen. A step with nothing unsaved drawn like that stays as it is: it shows what was saved.
 *
 * `at` is always the server's clock: a drawing begun after a Save was committed has what it saved.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useLeaveTypeHolds } from '@/components/leave-type-unsaved';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import {
  LEAVE_TYPE_SCREEN_VIEWS,
  LEAVE_VIEW_PARAM,
  leaveTypeViewFrom,
  leaveWorkspaceSectionsFor,
  type LeaveTypeScreenView,
  type LeaveWorkspaceSection,
  type LeaveWorkspaceView,
} from '@/lib/leave-configuration-tabs';
import type { LeaveTypeDrawn } from '@/lib/leave-type-card-fields';
import { keptTablesParams, TablesAddress } from '../entitlement-tables/tables-address';
import { LeaveTypeChoices } from './leave-type-choices';
import { LeaveTypeFrame } from './leave-type-frame';
import { LeaveTypeStepBar, type LeaveTypeScreenStep } from './leave-type-step-bar';
import { LeaveTypeStep, type LeaveTypeStepProps } from './leave-type-tabs';
import { sessionState } from './session-state';
import { DiscardCount, type DiscardWait, type OwnSave, type SaveLeaveTypeTab, type StepDraw } from './tab-save';

/** Basic Information, Leave Policy and Application Rules, drawn from one read (leave-type-settings.tsx). */
export type SettingsDraw = StepDraw & { props: LeaveTypeStepProps };
/** The Entitlement Table step, drawn by the server (../entitlement-tables/leave-type-tables-step.tsx). */
export type TablesDraw = StepDraw & { node: ReactNode };

type HeldStep = { draw: SettingsDraw; /** A new one starts the step's fields again. */ key: number };
type Held = {
  /** The bar's steps, from the newest drawing of the page. */
  steps: readonly LeaveTypeScreenStep[];
  stepsAt: number;
  newest: SettingsDraw | null;
  settings: Partial<Record<LeaveWorkspaceView, HeldStep>>;
  /** `from`: as the server sent it. `draw`: with the time from which this screen's own saves are missing in it. */
  tables: { from: TablesDraw; draw: TablesDraw } | null;
  opened: readonly LeaveTypeScreenView[];
};
/** What the server sent last. */
type Drawing = { steps: readonly LeaveTypeScreenStep[]; settings: SettingsDraw | null; tables: TablesDraw | null };
type Now = Drawing & {
  shown: LeaveTypeScreenView;
  unsaved: readonly LeaveTypeScreenView[];
  writes: readonly OwnSave[];
};
const NOTHING_HELD: Held = { steps: [], stepsAt: -1, newest: null, settings: {}, tables: null, opened: [] };

/** What the fields of a drawing hold as saved: what they were drawn with, and what this screen has saved since. */
const baseOf = (draw: StepDraw, writes: readonly OwnSave[]): LeaveTypeDrawn =>
  writes.reduce((base, own) => (own.at >= draw.at ? { ...base, ...own.values } : base), draw.drawn);
const isTables = (setting: string) => setting === 'default_entitlement_template_lineage_id' || setting.startsWith('table:');
const differ = (a: LeaveTypeDrawn, b: LeaveTypeDrawn, matters: (setting: string) => boolean) =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])].some((setting) => matters(setting) && a[setting] !== b[setting]);

/** Basic Information, Leave Policy and Application Rules are one drawing, Entitlement Table another. */
const partOf = (view: LeaveTypeScreenView) => (view === 'tables' ? 'tables' : 'settings');
/** Whether a drawing is from before a Save of this page that changed something it shows. */
const misses = (draw: StepDraw | null, writes: readonly OwnSave[], matters: (setting: string) => boolean) =>
  draw !== null && differ(baseOf(draw, writes), draw.drawn, matters);

const drawnAt = (drawing: Drawing) => Math.max(drawing.settings?.at ?? -1, drawing.tables?.at ?? -1);
/** The browser's Back can bring an older drawing of the page: the bar keeps the newest steps. */
const newestSteps = (held: Held, drawing: Drawing) => (drawnAt(drawing) > held.stepsAt ? drawing.steps : held.steps);

/** What the screen holds after this drawing; the same object when nothing is new. */
export function advance(held: Held, now: Now): Held {
  let next = held;
  const set = (change: Partial<Held>) => {
    next = { ...next, ...change };
  };
  if (drawnAt(now) > held.stepsAt) set({ steps: now.steps, stepsAt: drawnAt(now) });
  // A drawing the server began before this screen's last Save may not have it: another one is on its way.
  const lastSave = Math.max(-1, ...now.writes.map((own) => own.at));
  if (now.settings && (!held.newest || (now.settings.at > held.newest.at && now.settings.at > lastSave))) set({ newest: now.settings });
  // Also an older one (the browser's Back): it is what the address it comes with shows (another table open, a comparison), until it is
  // read again. It has none of what was saved since, and its fields say so to the Save.
  if (now.tables && now.tables !== held.tables?.from) set({ tables: { from: now.tables, draw: now.tables.at > lastSave ? now.tables : { ...now.tables, at: lastSave + 1 } } });
  // A leave type that became No Balance has no Entitlement Table any more.
  const views = next.steps.map((step) => step.view);
  const opened = LEAVE_TYPE_SCREEN_VIEWS.filter((view) => views.includes(view) && (view === now.shown || held.opened.includes(view)));
  if (opened.length !== held.opened.length || opened.some((view, i) => held.opened[i] !== view)) set({ opened });
  const { newest } = next;
  for (const view of next.opened) {
    if (view === 'tables' || !newest) continue;
    const step = next.settings[view];
    if (step?.draw === newest || (step && now.unsaved.includes(view))) continue;
    const again = step !== undefined && differ(baseOf(step.draw, now.writes), newest.drawn, (setting) => !isTables(setting));
    set({ settings: { ...next.settings, [view]: { draw: newest, key: (step?.key ?? 0) + (again ? 1 : 0) } } });
  }
  return next;
}

export function LeaveTypeScreen({
  leaveTypeId,
  steps,
  settings,
  tables,
  notice,
  noticeOn,
  saveTabAction,
}: {
  leaveTypeId: string;
  steps: readonly LeaveTypeScreenStep[];
  /** What the server drew this time: the three steps of settings, or Entitlement Table. */
  settings: SettingsDraw | null;
  tables: TablesDraw | null;
  /** A message the address carries, and the step it was drawn for. */
  notice: ReactNode;
  noticeOn: LeaveTypeScreenView;
  saveTabAction: SaveLeaveTypeTab;
}) {
  const t = useTranslations('admin.leaveConfigTypes.saveBar');
  const router = useRouter();
  const params = useSearchParams();
  const holdsUnsaved = useLeaveTypeHolds();

  const inAddress = leaveTypeViewFrom(params.get(LEAVE_VIEW_PARAM));
  const [unsaved, setUnsaved] = useState<readonly LeaveTypeScreenView[]>([]);
  const [writes, setWrites] = useState<readonly OwnSave[]>([]);
  /** A step HR asked for that the server is still drawing, and the address it was asked at. */
  const [asked, setAsked] = useState<{ view: LeaveTypeScreenView; at: LeaveTypeScreenView } | null>(null);
  /** A drawing begun at or before this moment (the server's clock) is to be read again. */
  const [staleUntil, setStaleUntil] = useState(-1);
  /** How often the fields of each drawing were started again by Discard Changes. */
  const [discards, setDiscards] = useState({ settings: 0, tables: 0 });
  /** Discard Changes waits to be carried out: the step it was pressed on. */
  const [discardOn, setDiscardOn] = useState<LeaveTypeScreenView | null>(null);
  const [notOpened, setNotOpened] = useState<{ text: string } | null>(null);

  const [heldBefore, setHeld] = useState(NOTHING_HELD);
  const has = (view: LeaveTypeScreenView) => newestSteps(heldBefore, { steps, settings, tables }).some((step) => step.view === view);
  const addressed = has(inAddress) ? inAddress : 'type';
  // It is there once the address is its own. The answer may also be another step: a No Balance leave type has no Entitlement Table.
  const waiting = asked !== null && asked.at === addressed && has(asked.view);
  if (asked !== null && !waiting) setAsked(null);
  const shown = waiting ? asked.view : addressed;

  const held = advance(heldBefore, { steps, settings, tables, shown, unsaved, writes });
  if (held !== heldBefore) setHeld(held);
  const { newest } = held;

  // The address of Entitlement Table as HR left it, to come back to: its filter, its page, the table open for editing.
  const [tablesParams, setTablesParams] = useState('');
  const keep = addressed === 'tables' ? keptTablesParams(params) : tablesParams;
  if (keep !== tablesParams) setTablesParams(keep);
  const heldParams = useMemo(() => new URLSearchParams(keep), [keep]);
  /** The steps as links. Entitlement Table's leads to that address too: a plain one would close the table open for editing, and ask. */
  const links = useMemo(
    () => (keep ? held.steps.map((step) => (step.view === 'tables' ? { ...step, href: `${step.href.split('?')[0]}?${keep}` } : step)) : held.steps),
    [held.steps, keep],
  );

  // READ AGAIN what is on the screen and out of date, by a navigation to the same address: only the page below the frame is drawn, and
  // only the step it shows. Once for each reason, whatever the answer says of its time. The address is one of the reasons: another step,
  // or a filter on Entitlement Table, changes it, and the router then drops an answer that is still on its way.
  const tablesRead = held.tables?.from ?? null;
  const part = shown === 'tables' ? tablesRead : newest;
  // The settings name the leave type's tables (Follow RL Credit), which an action on the tables step may have changed.
  const tablesMoved = shown !== 'tables' && tablesRead !== null && newest !== null && tablesRead.at > newest.at && differ(newest.drawn, tablesRead.drawn, isTables)
    ? tablesRead.at : null;
  const outOfDate = !waiting && (part === null || part.at <= staleUntil || tablesMoved !== null)
    ? `${shown} ${params.toString()} ${staleUntil} ${tablesMoved}` : null;
  const readAgain = useRef<string | null>(null);
  useEffect(() => {
    if (readAgain.current === outOfDate) return;
    readAgain.current = outOfDate;
    if (outOfDate !== null) redrawPageKeepingFrame(router);
  }, [outOfDate, router]);

  const latest = useRef({ shown, addressed, held, links });
  useEffect(() => {
    latest.current = { shown, addressed, held, links };
  });
  const turn = useRef(0);
  const open = useCallback(
    async (view: LeaveTypeScreenView) => {
      const mine = ++turn.current;
      const { shown: here, addressed: at, held: has, links: all } = latest.current;
      const step = all.find((x) => x.view === view);
      if (view === here || !step) return;
      setNotOpened(null);
      if (view === at) {
        // Back to the step the address still names: the one being opened is given up.
        window.history.replaceState(null, '', window.location.href);
        setAsked(null);
        return;
      }
      setAsked(null);
      if (view === 'tables' ? has.tables : has.newest) {
        window.history.pushState(null, '', step.href);
        return;
      }
      setAsked({ view, at });
      // An ended session or a lost connection would answer with another page, and what was typed would be gone with this one.
      if (holdsUnsaved()) {
        const state = await sessionState();
        if (mine !== turn.current) return;
        if (state !== 'alive') {
          setAsked(null);
          setNotOpened({ text: t(state === 'offline' ? 'notOpenedOffline' : 'notOpenedSignedOut', { step: step.label }) });
          return;
        }
      }
      router.push(step.href, { scroll: false });
    },
    [holdsUnsaved, router, t],
  );
  const openStep = useCallback((view: LeaveTypeScreenView) => void open(view), [open]);

  const missing = { settings: misses(newest, writes, (setting) => !isTables(setting)), tables: misses(tablesRead, writes, isTables) };
  const unread = unsaved.filter((view) => missing[partOf(view)]);
  const unreadHere = unread.some((view) => partOf(view) === partOf(shown));
  const readFirst = unreadHere ? shown : (unread[0] ?? null);
  /** What Discard Changes has read while it waits. By a read of its own: the one after the Save may have failed, or its answer was dropped. */
  const toRead = discardOn === null ? null : readFirst;
  useEffect(() => {
    if (toRead === null) return;
    let given = false;
    void sessionState().then((state) => {
      if (given) return;
      const { shown: here, links: all } = latest.current;
      if (state !== 'alive') {
        // The read would end on another page, without what was typed.
        setDiscardOn(null);
        setNotOpened({ text: t(state === 'offline' ? 'notOpenedOffline' : 'notOpenedSignedOut', { step: all.find((x) => x.view === toRead)?.label ?? '' }) });
      } else if (toRead === here) redrawPageKeepingFrame(router);
      // Opened, it is read as any step that is out of date.
      else openStep(toRead);
    });
    return () => {
      given = true;
    };
  }, [toRead, openStep, router, t]);
  const discardNeeded = readFirst !== null;
  const discardWait = useMemo<DiscardWait>(
    () => ({ needed: discardNeeded, running: discardOn !== null, start: () => setDiscardOn(shown), stop: () => setDiscardOn(null) }),
    [discardNeeded, discardOn, shown],
  );

  const leavingFor = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(leavingFor.current), []);
  const newestAt = Math.max(newest?.at ?? -1, tablesRead?.at ?? -1);
  const onSaved = (own: OwnSave | null, leaving: boolean) => {
    if (own) setWrites((before) => [...before, own]);
    const stale = () => setStaleUntil((before) => Math.max(before, own?.at ?? newestAt));
    // Asked for by the reminder, HR is on the way to another page; still here a moment later (a draft kept them), it is read again.
    if (leaving) leavingFor.current = setTimeout(stale, 1_000);
    else stale();
  };
  const onDiscard = () => {
    setDiscards((n) => ({ settings: n.settings + (missing.settings ? 0 : 1), tables: n.tables + (missing.tables ? 0 : 1) }));
    setUnsaved([]);
    setStaleUntil((before) => Math.max(before, newestAt));
    if (discardOn !== null && discardOn !== shown) openStep(discardOn);
  };

  const saveSteps = useMemo(() => held.steps.map(({ view, label }) => ({ view, label })), [held.steps]);
  const asks = params.get('openStep');
  const place = asks !== null && (leaveWorkspaceSectionsFor(shown) as readonly string[]).includes(asks) ? (asks as LeaveWorkspaceSection) : null;
  const opened = held.opened.map((view) => {
    if (view === 'tables') {
      const draw = held.tables?.draw ?? null;
      return {
        view,
        drawn: draw ? 'tables' : 'loading',
        draw,
        content: draw ? <TablesAddress held={shown === 'tables' && addressed === 'tables' ? null : heldParams}>{draw.node}</TablesAddress> : <StepLoading />,
      };
    }
    const step = held.settings[view];
    return {
      view,
      drawn: step ? `${step.key}.${discards.settings}` : 'loading',
      draw: step?.draw ?? null,
      content: step ? <LeaveTypeStep {...step.draw.props} view={view} /> : <StepLoading />,
    };
  });

  return (
    <DiscardCount.Provider value={discards.tables}>
      <LeaveTypeChoices stored={newest?.props.type.entitlementType ?? 'balance'}>
        <LeaveTypeFrame
          leaveTypeId={leaveTypeId}
          saveTab={saveTabAction}
          view={shown}
          steps={saveSteps}
          opened={opened}
          openStep={openStep}
          place={place}
          stepBar={<LeaveTypeStepBar steps={links} view={shown} onOpen={openStep} />}
          notice={noticeOn === shown && (params.has('error') || params.has('asOf')) ? notice : null}
          baseOf={(draw) => baseOf(draw, writes)}
          onDiscard={onDiscard}
          discardWait={discardWait}
          onSaved={onSaved}
          onChanged={setUnsaved}
          notOpened={notOpened}
        />
      </LeaveTypeChoices>
    </DiscardCount.Provider>
  );
}

/** While the server draws a step for the first time: the look of components/route-loading.tsx, in the place of the step. */
function StepLoading() {
  const t = useTranslations('common');
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="route-loading w-full min-w-0">
      <span className="sr-only">{t('loading')}</span>
      <div aria-hidden className="divide-y divide-border border-y border-border">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="flex items-center gap-6 py-4">
            <div className="h-3 w-24 shrink-0 animate-pulse rounded-sm bg-muted/60 motion-reduce:animate-none" />
            <div className="h-3 flex-1 animate-pulse rounded-sm bg-muted/40 motion-reduce:animate-none" style={{ maxWidth: `${60 - i * 6}%` }} />
          </div>
        ))}
      </div>
    </div>
  );
}
