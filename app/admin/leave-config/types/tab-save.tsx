'use client';
/**
 * 3ac01b97, 10581fd1 (owner-approved plans) — ONE SAVE FOR A LEAVE TYPE.
 *
 * Every card used to carry its own Save, each saving only that card, so changing two cards and pressing one Save lost the other
 * change. 3ac01b97 gave each step one Save. 10581fd1 made it ONE FOR ALL FOUR STEPS, in the bar at the top (`TopBar`): it saves every
 * changed card of every step together, the open entitlement table and the default table with them:
 *
 *   · each card still posts exactly what its own Save posted (its hidden `id`/`name` and tri-state marker), so the
 *     server reads it with the same translation and the same service — see `saveLeaveTypeTabAction`
 *     (app/admin/actions.ts) and core/leave-type-tab-save.ts, which runs every changed card in ONE transaction;
 *   · with it goes what the card was drawn with (lib/leave-type-card-fields.ts), so a section somebody else changed meanwhile is
 *     refused instead of written over;
 *   · a card nobody changed is not sent, so nothing of it is written;
 *   · if any card has a problem nothing is saved: the first such card's step is opened, the card is outlined with its message, and
 *     every step that holds one is marked;
 *   · Save stays greyed out until something changes. What HR has to confirm is asked once a Save, one question after the other: a
 *     card's own (`ask`: the approval workflow shows who would approve, company by company), then "Save changes?" for the Name and
 *     the Code;
 *   · after saving the administrator stays on the same step and sees "Saved".
 *
 * 45febbb2 — an entitlement table and its employees are two cards in a drawer over the Entitlement Table step
 * (../entitlement-tables/table-drawer.tsx). The drawer is drawn outside the step's box, so its body carries the step's mark itself
 * (`LEAVE_STEP_ATTR`), and its footer has a Save of its own look that asks this same Save (`useOneSave`).
 *
 * HOW A CARD TAKES PART. A card that is a <form> renders <TabCardForm kind=…> in place of <form>. It snapshots what
 * the form would post when it appears, and compares again after each edit inside it, so a card is "changed" exactly
 * when what it would post differs from what it posted when it was drawn — the same test the details card's own Save
 * used. Changes a component makes to itself before anybody touches the card (a picker settling its hidden input)
 * refresh the snapshot instead. A card on a step that is not on the screen takes part like any other: its step is hidden, never
 * taken away (leave-type-frame.tsx).
 *
 * 5bd47b9c stage 1 — "Discard Changes" asks before throwing the edits away. 69d66f90 Stage 1 — the unsaved and failed dots sit on
 * the SECTION headings (<SectionMarker />): the panel works out which section (`data-step-section`) holds each changed card, and
 * each card its last Save refused. 10581fd1: and on the steps of the bar (`useStepMarks`).
 *
 * What writes something else stays immediate, with its own question: creating an entitlement table, stopping or deleting it, and
 * switching carry forward to the tables. With unsaved changes they ask HR to save first (`SaveFirst`), and so does opening a table.
 */
import {
  createContext,
  Fragment,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type FormHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import IntentLink from '@/components/intent-link';
import { useTranslations } from 'next-intl';
import { useLeaveTypeSave, useReportLeaveTypeUnsaved } from '@/components/leave-type-unsaved';
import { Button } from '@/components/ui';
import { buttonVariants } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { FLOATING_BAR_ATTR, visibleBand } from '@/components/ui/fit-to-view';
import type { StepMark } from '@/components/ui/step-progress';
import { employeeCoverageHref, type LeaveTypeScreenView } from '@/lib/leave-configuration-tabs';
import { drawnOfCard, leaveTypeCardFields, type LeaveTypeDrawn } from '@/lib/leave-type-card-fields';
import { ENTER_OWNER_SELECTOR } from '@/lib/tab-save-dom';
import { cn } from '@/lib/utils';
import { LEAVE_SETTINGS_HREF } from '@/packs/leave';
import type { LeaveTypeTabCard, SavedTableEmployees, SaveLeaveTypeTabResult } from '@/app/admin/actions';
import { useChosenEntitlementType } from './leave-type-choices';
import { sessionState, type SessionState } from './session-state';

// 16282297 — `tab` named which tab's Save this is. 10581fd1: only a page opened before the one Save still sends it.
export type SaveLeaveTypeTab = (input: { leaveTypeId: string; cards: LeaveTypeTabCard[]; tab?: string }) => Promise<SaveLeaveTypeTabResult>;

/** A card's problem, shown on the card: the server's words, or "a field here is missing or out of range". */
export type TabCardProblem = { message?: string; invalid?: boolean; code?: string };

/** What a card hands the bar when Save is pressed: what to send, or that its own check refused, for how many fields. */
export type TabCardCollected = { card: LeaveTypeTabCard } | { refused: number };

/** ba72bef2 — what a card's `ask` answers: the question HR confirms before the Save, a problem that stops it (shown
 *  on the card), or null when there is nothing to ask. 45febbb2: `confirm` puts the question in a place of the card's own and
 *  answers whether HR goes on. */
export type TabCardQuestion = { title: string; description?: string; confirmLabel: string; body?: ReactNode };
export type TabCardAnswer = TabCardQuestion | { confirm: () => Promise<boolean> } | { problem: string } | null;

type Entries = [string, string][];

type CardHandle = {
  element: () => HTMLElement | null;
  /** Compares now, and not after the next turn: a Save asked in the moment something was typed misses nothing. */
  settle: () => void;
  /** Everything the card would post now, as one text. */
  holds: () => string;
  collect: () => TabCardCollected;
  /** Whether this card's change needs the "Save changes?" confirmation (Name or Code). */
  needsConfirm: () => boolean;
  /** ba72bef2 — the card's own question about its change, asked of the server; absent on a card that has none. */
  ask?: () => Promise<TabCardAnswer>;
  /** The save committed what was sent. What HR typed while it ran is still a change. */
  saved: (sent: Entries) => void;
  showProblem: (problem: TabCardProblem | null) => void;
  /** Bring the card into view (opening a folded section around it) and point at what needs fixing. */
  reveal: () => void;
  /** d5444f97 — asked of a card nobody changed when its step is saved: whether what is stored for it may stay. False draws
   *  its message and keeps the Save back. A card without one never holds it back. */
  mayStay?: () => boolean;
  /** D6 — the name of a card a No Balance leave type does not have; null on every other card. */
  balanceTitle: () => string | null;
};

type PanelApi = {
  register: (id: string, handle: CardHandle) => () => void;
  setDirty: (id: string, dirty: boolean) => void;
  requestSave: () => void;
  baseOf: (draw: StepDraw) => LeaveTypeDrawn;
  /** D6 — the unsaved changes a No Balance leave type would not have, each "step: section". */
  changesOfABalance: () => string[];
  holdsChanges: () => boolean;
  askToSaveFirst: () => void;
  /** 45febbb2 — told of every Save that went through, once its cards hold what was sent. */
  afterSave: (told: (saved: TabSaved) => void) => () => void;
};

/** 45febbb2 — a Save that went through: when the server had written it, what it did to a table's employees, and whether HR asked for it
 *  on the way to somewhere else, which then follows by itself. */
export type TabSaved = { at: number; selection: SavedTableEmployees | null; leaving: boolean };

/** A problem of the whole Save, in the server's words or ours. */
type GeneralProblem = { message: string; code?: string };

type Phase = 'idle' | 'saving' | 'saved' | 'failed';

type PanelState = {
  leaveTypeId: string;
  /** The steps holding a changed card, and those the last Save refused a card on, each in step order. */
  unsavedSteps: readonly LeaveTypeScreenView[];
  failedSteps: readonly LeaveTypeScreenView[];
  /** 69d66f90 — the sections (`data-step-section`) holding a changed card, and a card the last Save refused. */
  unsavedSections: ReadonlySet<string>;
  failedSections: ReadonlySet<string>;
  phase: Phase;
  /** How many fields HR has to correct, when a card's own check refused the Save. */
  toCorrect: number;
  general: GeneralProblem | null;
  notOpened: string | null;
  named: (steps: readonly LeaveTypeScreenView[]) => string;
  requestSave: () => void;
  discard: () => void;
  discardWait: DiscardWait;
};

/** 10581fd1 (D4) — what a step was drawn with, and when the server began to draw it. */
export type StepDraw = { drawn: LeaveTypeDrawn; at: number };
/** What a Save of this page wrote, and when the server had written it. */
export type OwnSave = { values: LeaveTypeDrawn; at: number };
/**
 * 10581fd1 — DISCARD CHANGES RIGHT AFTER A SAVE. The fields start again from a drawing of the server, and the one on the page can be from
 * before HR's own Save: they would show the older value. So the question stays, with its button busy, until the page after the Save is
 * there. `needed`: an unsaved step is drawn like that. `start` has the page read; the wait ends by itself when nothing is `needed` any
 * more, when the server cannot be reached, or with `stop` (Keep editing).
 */
export type DiscardWait = { needed: boolean; running: boolean; start: () => void; stop: () => void };
const NO_WAIT: DiscardWait = { needed: false, running: false, start: () => {}, stop: () => {} };

const PanelContext = createContext<PanelApi | null>(null);
const PanelStateContext = createContext<PanelState | null>(null);
const StepDrawContext = createContext<StepDraw | null>(null);
const HoldContext = createContext<((card: string, changed: boolean) => void) | null>(null);

/** How often Discard Changes started the Entitlement Table step again: its parts start anew with it. */
export const DiscardCount = createContext(0);

/** 10581fd1 — whether the step around this is the one on the screen. What stands over the page (a panel, a question) is drawn outside
 *  its step, so it has to go by itself when HR leaves the step with the browser's Back. */
export const StepShown = createContext(true);

/** What the cards inside were drawn with. Null: they send nothing to compare (a page of the screen's own tests). */
export function DrawnWith({ draw, children }: { draw: StepDraw | null; children: ReactNode }) {
  return <StepDrawContext.Provider value={draw}>{children}</StepDrawContext.Provider>;
}

/**
 * 10581fd1 — a part of the Entitlement Table step that can hold unsaved changes: the default table, and the table open for editing with
 * its employees (45febbb2: two cards, and the part is changed while either is).
 * The server draws that step again whenever it is opened, filtered or saved. While a card in here is changed, the part stays as it was
 * drawn, with the settings it was drawn with, so nothing HR typed is replaced and a section somebody else saved meanwhile is still
 * noticed. With nothing changed the newer drawing is taken over, and the fields start again only when it stores something else than
 * they hold (`settings`: the stored settings they show), so this page's own Save moves nothing and keeps the focus. `name` is the key
 * it reports under to the screen's question before leaving.
 */
export function HoldWhileUnsaved({ name, settings, children }: { name: string; settings: readonly string[]; children: ReactNode }) {
  const panel = useContext(PanelContext);
  const draw = useContext(StepDrawContext);
  const discards = useContext(DiscardCount);
  const [changed, setChanged] = useState(false);
  const changedCards = useRef(new Set<string>());
  const hold = useCallback((card: string, isChanged: boolean) => {
    if (isChanged) changedCards.current.add(card);
    else changedCards.current.delete(card);
    setChanged(changedCards.current.size > 0);
  }, []);
  const [held, setHeld] = useState({ children, draw, discards, round: 0 });
  const older = held.children !== children || held.draw !== draw || held.discards !== discards;
  if (older && (!changed || held.discards !== discards)) {
    const now = held.draw && (panel?.baseOf(held.draw) ?? held.draw.drawn);
    const again = now !== null && draw !== null && settings.some((setting) => now[setting] !== draw.drawn[setting]);
    setHeld({ children, draw, discards, round: held.round + (again ? 1 : 0) });
  }
  useReportLeaveTypeUnsaved(name, changed ? 1 : 0, useCallback(() => (panel?.holdsChanges() ? changedCards.current.size : 0), [panel]));
  return (
    <HoldContext.Provider value={hold}>
      <DrawnWith key={`${held.discards}.${held.round}`} draw={held.draw}>{held.children}</DrawnWith>
    </HoldContext.Provider>
  );
}

/** Everything a form would post, in order — the same pairs `new FormData(form)` sends. */
export function entriesOf(form: HTMLFormElement): Entries {
  const out: Entries = [];
  new FormData(form).forEach((value, name) => {
    out.push([name, typeof value === 'string' ? value : value.name]);
  });
  return out;
}

const valuesOf = (entries: Entries, name: string) =>
  entries
    .filter(([k]) => k === name)
    .map(([, v]) => v)
    .join('\u0001');

/** Open every folded <details> around `el`, so a problem inside a folded section can be seen and fixed. */
function openFoldsAround(el: Element) {
  for (let fold = el.closest('details'); fold; fold = fold.parentElement?.closest('details') ?? null) {
    fold.open = true;
  }
}

/** The changed cards, in the order they stand on the steps: the order HR reads them in, and the server's but for the scheduler. */
function changedInScreenOrder(cards: Map<string, CardHandle>, dirty: ReadonlySet<string>): [string, CardHandle][] {
  return [...cards.entries()]
    .filter(([id]) => dirty.has(id))
    .sort(([, a], [, b]) => {
      const ea = a.element();
      const eb = b.element();
      if (!ea || !eb || ea === eb) return 0;
      return ea.compareDocumentPosition(eb) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });
}

/** 69d66f90 — the section a card is drawn in (its nearest `data-step-section`), or null. */
function sectionOf(handle: CardHandle | undefined): string | null {
  return handle?.element()?.closest('[data-step-section]')?.getAttribute('data-step-section') ?? null;
}
/** 10581fd1 — marks the box of one step (leave-type-frame.tsx), which is how a card knows its step. */
export const LEAVE_STEP_ATTR = 'data-leave-step';
function stepOf(handle: CardHandle | undefined): LeaveTypeScreenView | null {
  return (handle?.element()?.closest(`[${LEAVE_STEP_ATTR}]`)?.getAttribute(LEAVE_STEP_ATTR) as LeaveTypeScreenView | null | undefined) ?? null;
}
const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((x) => b.has(x));
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => b[i] === x);
const EMPTY: ReadonlySet<string> = new Set();
const NO_STEPS: readonly LeaveTypeScreenView[] = [];

/** 10581fd1 — whether all of it, and a message under it, is on the screen now: below the bar and above the end of the part that
 *  scrolls. Then a refused save scrolls nothing, so the fields HR is looking at stay where they are. */
function inFullView(el: Element): boolean {
  const { top, bottom, height } = el.getBoundingClientRect();
  const band = visibleBand(el);
  const bar = el.closest('[data-tab-save-panel]')?.querySelector(`[${FLOATING_BAR_ATTR}]`)?.getBoundingClientRect().bottom ?? 0;
  return height > 0 && top >= Math.max(band.top, bar) && bottom + 32 <= band.bottom;
}
function scrollToCard(el: Element, behavior: ScrollBehavior = 'smooth') {
  if (inFullView(el)) return;
  if (typeof (el as HTMLElement).scrollIntoView === 'function') {
    (el as HTMLElement).scrollIntoView({ block: 'center', behavior });
  }
}

/** The step's name for the panel's box. `identity` is older than the steps' names in the address, and tests and styles read it. */
const PANEL_NAME: Record<LeaveTypeScreenView, string> = { type: 'identity', policy: 'policy', application: 'application', tables: 'tables' };

/**
 * The one Save of a leave type: the registry of the cards of every step and the state its bar shows. Wraps the bar,
 * <TabSaveBar />, and all the steps.
 */
export function TabSavePanel({
  leaveTypeId,
  saveTab,
  step,
  steps,
  baseOf,
  openStep,
  onDiscard,
  discardWait = NO_WAIT,
  onSaved,
  onChanged,
  notOpened = null,
  className,
  children,
}: {
  leaveTypeId: string;
  saveTab: SaveLeaveTypeTab;
  /** The step on the screen. */
  step: LeaveTypeScreenView;
  /** Every step in order with its name, for what the bar says. */
  steps: readonly { view: LeaveTypeScreenView; label: string }[];
  /** What a step was drawn with and this page has saved since. */
  baseOf?: (draw: StepDraw) => LeaveTypeDrawn;
  /** Brings a step on the screen: a card the Save refused may stand on another one. */
  openStep?: (view: LeaveTypeScreenView) => void;
  /** Draws every step again from what is stored. */
  onDiscard: () => void;
  discardWait?: DiscardWait;
  /** A Save went through. `leaving`: it was asked for by the reminder, and HR goes on to another page. */
  onSaved: (own: OwnSave | null, leaving: boolean) => void;
  /** Told which steps hold a change, so nothing draws those again. */
  onChanged?: (steps: readonly LeaveTypeScreenView[]) => void;
  /** Why a step HR asked for was not opened, in words: a new one is shown on the bar until something is changed or saved. */
  notOpened?: { text: string } | null;
  className?: string;
  children: ReactNode;
}) {
  const tBar = useTranslations('admin.leaveConfigTypes.saveBar');
  const tLeave = useTranslations('admin.leave');
  const cards = useRef(new Map<string, CardHandle>());
  const [dirty, setDirtyIds] = useState<ReadonlySet<string>>(() => new Set());
  const [phase, setPhase] = useState<Phase>('idle');
  const [general, setGeneral] = useState<GeneralProblem | null>(null);
  const [toCorrect, setToCorrect] = useState(0);
  const [stepRefused, setStepRefused] = useState({ told: notOpened, text: notOpened?.text ?? null });
  if (stepRefused.told !== notOpened) setStepRefused({ told: notOpened, text: notOpened?.text ?? null });
  /** The question on the screen, with the control that had the focus when Save was pressed. */
  const [question, setQuestion] = useState<(TabCardQuestion & { back: HTMLElement | null; answer: (yes: boolean) => void }) | null>(null);
  const [saveFirst, setSaveFirst] = useState<{ back: HTMLElement | null } | null>(null);
  // 69d66f90 — the cards the last Save refused (their own check, or the server), for the failed dots.
  const [failedIds, setFailedIds] = useState<ReadonlySet<string>>(EMPTY);
  const [marks, setMarks] = useState({ unsavedSections: EMPTY, failedSections: EMPTY, unsavedSteps: NO_STEPS, failedSteps: NO_STEPS });
  /** A refused card on a step that is only now being opened: it is brought into view once that step is on the screen. */
  const revealing = useRef<{ card: CardHandle; on: LeaveTypeScreenView } | null>(null);
  // The changed cards as of the last report — what Save sends. Kept in step with `dirty` where it changes.
  const dirtyRef = useRef<ReadonlySet<string>>(dirty);
  const busy = useRef(false);
  /** Cards of a Save whose answer never came. It may have been saved, so a change the next Save is refused for may be HR's own. */
  const noAnswer = useRef(new Set<string>());
  const savedTold = useRef(new Set<(saved: TabSaved) => void>());

  const forgetStepRefused = useCallback(() => setStepRefused((now) => (now.text === null ? now : { ...now, text: null })), []);
  const setDirty = useCallback((id: string, isDirty: boolean) => {
    const current = dirtyRef.current;
    // A card that reports what it already reported changes nothing: drawing a card's problem, for one, must not
    // clear the "nothing was saved" the bar is showing about it.
    if (current.has(id) === isDirty) return;
    const next = new Set(current);
    if (isDirty) next.add(id);
    else next.delete(id);
    dirtyRef.current = next;
    setDirtyIds(next);
    if (isDirty) {
      // A card that newly holds a change: the bar's last "Saved" or "nothing was saved" no longer describes the page.
      setPhase((p) => (p === 'saving' ? p : 'idle'));
      setGeneral(null);
      forgetStepRefused();
    }
  }, [forgetStepRefused]);

  const register = useCallback(
    (id: string, handle: CardHandle) => {
      cards.current.set(id, handle);
      return () => {
        cards.current.delete(id);
        setDirty(id, false);
      };
    },
    [setDirty],
  );

  // 69d66f90, 10581fd1 — which sections and steps hold a changed card, and which a card the last Save refused (only while it reads
  // failed).
  const order = useMemo(() => steps.map((x) => x.view), [steps]);
  useEffect(() => {
    const placesOf = (ids: Iterable<string>) => {
      const found = [...ids].map((id) => cards.current.get(id));
      const on = new Set(found.map(stepOf));
      return { sections: new Set(found.map(sectionOf).filter((x): x is string => !!x)), steps: order.filter((view) => on.has(view)) };
    };
    const unsaved = placesOf(dirty);
    const failed = placesOf(phase === 'failed' ? failedIds : EMPTY);
    setMarks((prev) => {
      const next = { unsavedSections: unsaved.sections, failedSections: failed.sections, unsavedSteps: unsaved.steps, failedSteps: failed.steps };
      const same = sameSet(prev.unsavedSections, next.unsavedSections) && sameSet(prev.failedSections, next.failedSections)
        && sameList(prev.unsavedSteps, next.unsavedSteps) && sameList(prev.failedSteps, next.failedSteps);
      return same ? prev : next;
    });
  }, [dirty, failedIds, phase, order]);
  useEffect(() => {
    onChanged?.(marks.unsavedSteps);
  }, [onChanged, marks.unsavedSteps]);

  const named = useCallback(
    (views: readonly LeaveTypeScreenView[]) => steps.filter((x) => views.includes(x.view)).map((x) => x.label).join(', '),
    [steps],
  );

  /** The props and the names as they are now: a Save goes on while HR looks at another step. */
  const latest = useRef({ step, openStep, onDiscard, onSaved, baseOf, named });
  useEffect(() => {
    latest.current = { step, openStep, onDiscard, onSaved, baseOf, named };
  });
  const reveal = (card: CardHandle) => {
    const on = stepOf(card);
    const { step: shown, openStep: open } = latest.current;
    if (on === null || on === shown || !open) return card.reveal();
    revealing.current = { card, on };
    open(on);
  };
  useEffect(() => {
    if (revealing.current?.on !== step) return;
    const { card } = revealing.current;
    revealing.current = null;
    card.reveal();
  }, [step]);

  const fail = (p: { ids?: readonly string[]; first?: CardHandle | null; correct?: number; general?: GeneralProblem | null }) => {
    setFailedIds(new Set(p.ids ?? []));
    setToCorrect(p.correct ?? 0);
    setGeneral(p.general ?? null);
    setPhase('failed');
    if (p.first) reveal(p.first);
  };
  const confirmed = (ask: TabCardQuestion, back: HTMLElement | null) =>
    new Promise<boolean>((resolve) => {
      setQuestion({ ...ask, back, answer: resolve });
    });

  /**
   * One Save, from the button to the answer. True: everything HR changed is saved, or there is nothing (any more) to save.
   * It is asked for once at a time, also while it waits for HR's answer to a question.
   */
  const save = async (leaving: boolean): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true;
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    try {
      return await run(leaving, back);
    } finally {
      busy.current = false;
    }
  };
  const run = async (leaving: boolean, back: HTMLElement | null): Promise<boolean> => {
    /** Cards whose own question HR confirmed, and what the card held then: a later change is asked about again. */
    const confirmedAs = new Map<string, string>();
    /** Cards that showed HR a question, so "Save changes?" does not ask about them a second time. */
    const asked = new Set<string>();
    for (;;) {
      for (const card of cards.current.values()) card.settle();
      const entries = changedInScreenOrder(cards.current, dirtyRef.current);
      if (entries.length === 0) {
        setPhase('idle');
        return true;
      }
      setGeneral(null);
      forgetStepRefused();
      setFailedIds(EMPTY);
      for (const [, card] of entries) card.showProblem(null);
      const sent: LeaveTypeTabCard[] = [];
      const refused: [string, CardHandle][] = [];
      let correct = 0;
      for (const entry of entries) {
        const collected = entry[1].collect();
        if ('refused' in collected) {
          refused.push(entry);
          correct += collected.refused;
        } else sent.push(collected.card);
      }
      // d5444f97 — a card nobody changed is not sent, but it may still miss something this leave type needs. Only on a step HR
      // changes: a Save of another step never waits for it.
      const touched = new Set(entries.map(([, card]) => stepOf(card)));
      for (const entry of cards.current) {
        if (dirtyRef.current.has(entry[0]) || !touched.has(stepOf(entry[1])) || entry[1].mayStay?.() !== false) continue;
        refused.push(entry);
        correct += 1;
      }
      if (refused.length > 0) {
        // A card's own check refused (a required value missing, a number out of range, a rule list that does not
        // hold together): nothing is sent, so nothing is saved.
        const [first] = changedInScreenOrder(new Map(refused), new Set(refused.map(([id]) => id)));
        fail({ ids: refused.map(([id]) => id), first: first![1], correct });
        return false;
      }
      const asking = entries.find(([id, card]) => card.ask && confirmedAs.get(id) !== card.holds());
      if (asking) {
        const [id, card] = asking;
        const held = card.holds();
        // The bar reads "Saving…" while the server answers, and nothing has been sent: Cancel leaves the page as it was.
        setPhase('saving');
        let answer: TabCardAnswer;
        try {
          answer = (await card.ask?.()) ?? null;
        } catch {
          answer = { problem: notAsked(await sessionState()) };
        }
        if (answer && 'problem' in answer) {
          card.showProblem({ message: answer.problem });
          fail({ ids: [id], first: card });
          return false;
        }
        setPhase('idle');
        if (answer) {
          asked.add(id);
          if (!(await ('confirm' in answer ? answer.confirm() : confirmed(answer, back)))) return false;
        }
        confirmedAs.set(id, held);
        continue;
      }
      if (entries.some(([id, card]) => !asked.has(id) && card.needsConfirm())) {
        for (const [id] of entries) asked.add(id);
        if (!(await confirmed({ title: tLeave('saveConfirmTitle'), description: tLeave('saveConfirmDescription'), confirmLabel: tLeave('saveConfirmConfirm') }, back))) {
          setPhase('idle');
          return false;
        }
        continue;
      }
      return send(entries, sent, leaving);
    }
  };
  /** A card's question got no answer, and why. Nothing was sent to be saved yet, so nothing was saved. */
  const notAsked = (state: SessionState) => tBar(state === 'signed-out' ? 'signedOut' : state === 'offline' ? 'offline' : 'unexpected');
  /** A Save got no answer. Where the sign-in had ended it was refused before anything was saved (middleware.ts). Otherwise nobody
   *  here can know: it may have been saved, with only its answer lost. */
  const notAnswered = (state: SessionState) => tBar(state === 'signed-out' ? 'signedOut' : state === 'offline' ? 'saveOffline' : 'saveNoAnswer');
  const send = async (entries: readonly [string, CardHandle][], sent: LeaveTypeTabCard[], leaving: boolean): Promise<boolean> => {
    setPhase('saving');
    let result: SaveLeaveTypeTabResult;
    try {
      result = await saveTab({ leaveTypeId, cards: sent });
    } catch {
      const state = await sessionState();
      if (state !== 'signed-out') for (const [id] of entries) noAnswer.current.add(id);
      fail({ general: { message: notAnswered(state) } });
      return false;
    }
    if (result.ok) {
      // The steps are drawn again after it, so nothing on the page is older than the Save that got no answer.
      noAnswer.current.clear();
      const { drawn, at } = result;
      const values = drawn && Object.assign({}, ...sent.map((card) =>
        drawnOfCard(leaveTypeCardFields(card.kind, (name) => card.entries.find(([posted]) => posted === name)?.[1], card.drawn), drawn))) as LeaveTypeDrawn | undefined;
      entries.forEach(([, card], i) => card.saved(sent[i]!.entries));
      setPhase('saved');
      const saved: TabSaved = { at: at ?? Date.now(), selection: result.selection ?? null, leaving };
      latest.current.onSaved(values ? { values, at: saved.at } : null, leaving);
      for (const told of savedTold.current) told(saved);
      return true;
    }
    let message: GeneralProblem | null = null;
    const failed: [string, CardHandle][] = [];
    for (const e of result.errors) {
      const entry = e.index >= 0 ? entries[e.index] : undefined;
      if (!entry) {
        message = { message: e.error, code: e.code };
        continue;
      }
      const perhapsOwn = e.code === 'changed' && noAnswer.current.has(entry[0]);
      entry[1].showProblem({ message: perhapsOwn ? tBar('changedPerhapsByYou') : e.error, code: e.code });
      failed.push(entry);
    }
    fail({ ids: failed.map(([id]) => id), first: changedInScreenOrder(new Map(failed), new Set(failed.map(([id]) => id)))[0]?.[1], general: message });
    return false;
  };
  const saving = useRef(save);
  useEffect(() => {
    saving.current = save;
  });

  const requestSave = useCallback(() => {
    if (busy.current) return;
    for (const card of cards.current.values()) card.settle();
    if (dirtyRef.current.size > 0) void saving.current(false);
  }, []);
  const discard = useCallback(() => {
    setPhase('idle');
    setGeneral(null);
    forgetStepRefused();
    setFailedIds(EMPTY);
    noAnswer.current.clear();
    latest.current.onDiscard();
  }, [forgetStepRefused]);
  useEffect(() => {
    if (!discardWait.running || discardWait.needed) return;
    discardWait.stop();
    discard();
  }, [discardWait, discard]);

  // 5bd47b9c, 10581fd1 — the screen around it asks before unsaved changes are lost, names the steps, and can save.
  const changedNow = useCallback(() => {
    for (const card of cards.current.values()) card.settle();
    return dirtyRef.current.size;
  }, []);
  useReportLeaveTypeUnsaved(leaveTypeId, dirty.size, changedNow);
  const saveToLeave = useCallback(() => saving.current(true), []);
  useLeaveTypeSave(saveToLeave, useMemo(() => named(marks.unsavedSteps), [named, marks.unsavedSteps]));

  const api = useMemo<PanelApi>(
    () => ({
      register,
      setDirty,
      requestSave,
      baseOf: (draw) => latest.current.baseOf?.(draw) ?? draw.drawn,
      changesOfABalance: () =>
        changedInScreenOrder(cards.current, dirtyRef.current).flatMap(([, card]) => {
          const title = card.balanceTitle();
          const on = stepOf(card);
          return title === null ? [] : [on ? `${latest.current.named([on])}: ${title}` : title];
        }),
      holdsChanges: () => changedNow() > 0,
      askToSaveFirst: () => setSaveFirst({ back: document.activeElement instanceof HTMLElement ? document.activeElement : null }),
      afterSave: (told) => {
        savedTold.current.add(told);
        return () => void savedTold.current.delete(told);
      },
    }),
    [register, setDirty, requestSave, changedNow],
  );
  const state = useMemo<PanelState>(
    () => ({ leaveTypeId, ...marks, phase, toCorrect, general, notOpened: stepRefused.text, named, requestSave, discard, discardWait }),
    [leaveTypeId, marks, phase, toCorrect, general, stepRefused.text, named, requestSave, discard, discardWait],
  );
  const answer = (yes: boolean) => {
    question?.answer(yes);
    setQuestion(null);
  };

  return (
    <PanelContext.Provider value={api}>
      <PanelStateContext.Provider value={state}>
        <div data-tab-save-panel={PANEL_NAME[step]} className={className}>
          {children}
        </div>
        {question ? (
          <ConfirmDialog
            variant="default"
            title={question.title}
            description={question.description}
            confirmLabel={question.confirmLabel}
            onConfirm={() => answer(true)}
            onCancel={() => answer(false)}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              question.back?.focus({ preventScroll: true });
            }}
          >
            {question.body}
          </ConfirmDialog>
        ) : null}
        {/* D2 — an action with a question of its own never runs over changes nobody saved. */}
        {saveFirst ? (
          <ConfirmDialog
            variant="default"
            title={tBar('saveFirst.title')}
            description={tBar('saveFirst.description', { steps: named(marks.unsavedSteps) })}
            confirmLabel={tLeave('save')}
            onConfirm={() => {
              setSaveFirst(null);
              void saving.current(false);
            }}
            onCancel={() => setSaveFirst(null)}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              saveFirst.back?.focus({ preventScroll: true });
            }}
          />
        ) : null}
      </PanelStateContext.Provider>
    </PanelContext.Provider>
  );
}

/**
 * 10581fd1 (D2) — around a control that writes something of its own (create, choose employees, stop, delete, switch carry forward).
 * While another change of the leave type is not saved, pressing it asks HR to save first, and does nothing else. The draft of a
 * new table is no such change. Without a leave type's Save around it, the control works as it always did. A question of its own that
 * is open goes when another step is shown.
 */
export function SaveFirst({ children }: { children: ReactNode }) {
  const saveFirst = useSaveFirst();
  const shown = useContext(StepShown);
  const [seen, setSeen] = useState({ shown, times: 0 });
  if (seen.shown !== shown) setSeen({ shown, times: seen.times + (shown ? 0 : 1) });
  const first = (event: { preventDefault: () => void; stopPropagation: () => void }) => {
    if (!saveFirst()) return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div className="contents" onClickCapture={first} onSubmitCapture={first}>
      <Fragment key={seen.times}>{children}</Fragment>
    </div>
  );
}
/** The same for a control that is not only pressed (a link can open it). True: HR is asked to save first, so do nothing. */
export function useSaveFirst(): () => boolean {
  const panel = useContext(PanelContext);
  return useCallback(() => {
    if (!panel?.holdsChanges()) return false;
    panel.askToSaveFirst();
    return true;
  }, [panel]);
}

/**
 * 45febbb2 — whether the step around this is drawn from before a Save of this page that changed `setting`, or something it has no such
 * text for (`savedAt`: when that Save was written). Something that starts only now would show the older value, so it waits for the page
 * after the Save.
 */
export function useDrawnBeforeSave(setting: string, savedAt: number | null): boolean {
  const panel = useContext(PanelContext);
  const draw = useContext(StepDrawContext);
  return panel !== null && draw !== null && ((savedAt !== null && draw.at <= savedAt) || panel.baseOf(draw)[setting] !== draw.drawn[setting]);
}

/** 45febbb2 — hears of every Save that went through. */
export function useAfterSave(told: (saved: TabSaved) => void): void {
  const panel = useContext(PanelContext);
  const now = useRef(told);
  useEffect(() => {
    now.current = told;
  });
  useEffect(() => panel?.afterSave((saved) => now.current(saved)), [panel]);
}

/**
 * 45febbb2 — THE ONE SAVE, for a place that covers the bar at the top: whether there is something to save, what it is doing, and why it
 * refused. The words are the bar's, but for a card that is refused here: its message stands on it, so no step is named. Null where no
 * Save is around.
 */
export function useOneSave(here: LeaveTypeScreenView): { changed: boolean; saving: boolean; failed: boolean; refusal: string | null; save: () => void } | null {
  const state = useContext(PanelStateContext);
  const words = useRefusal();
  const tBar = useTranslations('admin.leaveConfigTypes.saveBar');
  if (!state) return null;
  const { phase, general, toCorrect, failedSteps } = state;
  const onlyHere = general === null && failedSteps.length > 0 && failedSteps.every((step) => step === here);
  const failed = phase === 'failed';
  return {
    changed: state.unsavedSteps.length > 0,
    saving: phase === 'saving',
    failed,
    refusal: !failed ? null : !onlyHere ? words(state) : toCorrect > 0 ? tBar('correctHere', { count: toCorrect }) : tBar('failedHere'),
    save: state.requestSave,
  };
}
/** Why the last Save was refused, in words. */
function useRefusal(): (state: PanelState) => string {
  const tBar = useTranslations('admin.leaveConfigTypes.saveBar');
  return ({ general, toCorrect, failedSteps, named }) =>
    general?.message ?? (toCorrect > 0 ? tBar('correct', { count: toCorrect, steps: named(failedSteps) }) : tBar('failed', { steps: named(failedSteps) }));
}

/** Whether the leave type's one Save is around this: a form inside leaves its own Save out. */
export const useHasOneSave = () => useContext(PanelContext) !== null;
/** 10581fd1 — in the place of the Save a form had: the leave type's one Save has it. Nothing where the form keeps its own. */
export function SavedAtTheTop() {
  const tBar = useTranslations('admin.leaveConfigTypes.saveBar');
  return useHasOneSave() ? <p className="text-xs text-muted-foreground">{tBar('savedAtTheTop')}</p> : null;
}
/** D6 — see `PanelApi.changesOfABalance`; none where no Save is around. */
export function useChangesOfABalance(): () => string[] {
  const panel = useContext(PanelContext);
  return () => panel?.changesOfABalance() ?? [];
}

/** 10581fd1 — the dot each step of the bar carries: red where the last Save refused a card, amber where one is not saved yet. */
export function useStepMarks(): (view: LeaveTypeScreenView) => StepMark | undefined {
  const state = useContext(PanelStateContext);
  return (view) => (state?.failedSteps.includes(view) ? 'failed' : state?.unsavedSteps.includes(view) ? 'unsaved' : undefined);
}

/**
 * 69d66f90 Stage 1 — the dot on a section heading: red when the last Save refused a card in this section, amber
 * while a card in it holds an unsaved change (a failed Save outranks unsaved changes; both are named for screen
 * readers). It is what the step buttons carried before the tabs became one page (5bd47b9c).
 */
export function SectionMarker({ section }: { section: string }) {
  const state = useContext(PanelStateContext);
  const tTabs = useTranslations('admin.leaveConfigTypes');
  if (!state) return null;
  if (state.failedSections.has(section)) {
    return (
      <span data-testid={`step-marker-failed-${section}`} className="size-2 shrink-0 rounded-full bg-destructive" title={tTabs('stepFailed')}>
        <span className="sr-only">{tTabs('stepFailed')}</span>
      </span>
    );
  }
  if (state.unsavedSections.has(section)) {
    return (
      <span data-testid={`step-marker-unsaved-${section}`} className="size-2 shrink-0 rounded-full bg-amber-500" title={tTabs('stepUnsaved')}>
        <span className="sr-only">{tTabs('stepUnsaved')}</span>
      </span>
    );
  }
  return null;
}

/**
 * 10581fd1 revision 4 — BACK TO LEAVE SETTINGS, at the left end of the bar on every step. It took the place of Previous Step and
 * Next Step: every step in the bar below is a link of its own. A link too, so unsaved changes are asked about first
 * (components/leave-type-unsaved-guard.tsx). A bar as narrow as a phone's shows the arrow alone, and the name is still read out.
 */
function BackToLeaveSettings() {
  const t = useTranslations('leaveSettingsHub');
  return (
    <IntentLink
      href={LEAVE_SETTINGS_HREF}
      data-testid="leave-settings-back"
      className={cn(
        buttonVariants({ variant: 'outline', size: 'sm' }),
        'min-w-8 shrink-0 max-[641px]:min-h-11 max-[641px]:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11',
        // Monolith's small button names a height of its own, which would win over the one for a finger.
        'monolith:max-[641px]:min-h-11 monolith:pointer-coarse:min-h-11',
      )}
    >
      <span aria-hidden className="@max-xl:text-base">←</span>
      <span className="@max-xl:sr-only">{t('back')}</span>
    </IntentLink>
  );
}

/**
 * 10581fd1 — THE BAR AT THE TOP OF EVERY STEP: Back to Leave Settings, what there is to say, then Discard Changes and Save.
 * One drawing for all the steps, so the three buttons stand at the same place on each.
 *
 * IT HOLDS STILL. What it says stands in a place of fixed height, two lines, and a longer message scrolls in it: no word that
 * comes or goes moves a button. The place is between the way back and the two that save when they leave room for it, else on a
 * line of its own below them, which is kept while there is nothing to say.
 *
 * On a phone the page scrolls under it (leave-type-workspace.ts), so it stays at the top and carries the mark an open list
 * reads to end beside it and not under it (components/ui/fit-to-view.ts). In Atelier it also covers the page's room of 1rem
 * above it; the name of the leave type stands that far away, so nothing of it is covered before the page scrolls.
 */
function TopBar({
  says,
  nothingToSave,
  saving = false,
  onDiscard,
  onSave,
  children,
}: {
  says: ReactNode;
  nothingToSave: boolean;
  saving?: boolean;
  onDiscard?: () => void;
  onSave?: () => void;
  children?: ReactNode;
}) {
  const tBar = useTranslations('admin.leaveConfigTypes.saveBar');
  const tLeave = useTranslations('admin.leave');
  return (
    <div
      role="region"
      aria-label={tBar('label')}
      data-testid="tab-save-bar"
      {...{ [FLOATING_BAR_ATTR]: '' }}
      className="@container shrink-0 bg-canvas monolith:bg-background max-sm:sticky max-sm:top-0 max-sm:z-20 max-sm:py-1 atelier:max-sm:mt-2 atelier:max-sm:shadow-[0_-1rem_0_var(--background)]"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <BackToLeaveSettings />
        <div data-testid="tab-save-says" aria-live="polite" className="order-last flex h-9 w-full overflow-y-auto text-xs leading-4 @4xl:order-none @4xl:w-auto @4xl:min-w-0 @4xl:flex-1">
          <div className="my-auto w-full min-w-0">{says}</div>
        </div>
        {/* On one row with the way back, also in Tamil on a phone: there Discard Changes takes two lines inside its button, which
            stays as high as the others (Atelier's own room above and below the words would make it higher). */}
        <div className="flex min-w-0 flex-1 items-center justify-end gap-2 @4xl:flex-none">
          <Button type="button" size="sm" variant="outline" className="whitespace-normal py-1! leading-4" disabled={nothingToSave || saving} onClick={onDiscard}>
            {tLeave('discardChanges')}
          </Button>
          {/* 4a310717 — the button is as wide as "Saving…" with its spinner from the start (an unseen copy holds the room), so
              Discard Changes stays where it is while the page saves. */}
          <span className="inline-grid">
            <span
              aria-hidden
              data-label={tBar('saving')}
              className={cn(buttonVariants({ size: 'sm' }), 'invisible col-start-1 row-start-1 after:content-[attr(data-label)]')}
            >
              {/* Its size only: nothing turns on the page while nothing is being saved. */}
              <span className="action-spinner" style={{ animation: 'none' }} />
            </span>
            <Button type="button" size="sm" className="col-start-1 row-start-1" disabled={nothingToSave || saving} aria-busy={saving} onClick={onSave}>
              {saving ? tBar('saving') : tLeave('save')}
            </Button>
          </span>
        </div>
      </div>
      {children}
    </div>
  );
}

/** The leave type's one Save, with Discard Changes, and what there is to say: the steps that are not saved yet, or what a Save refused. */
export function TabSaveBar() {
  const state = useContext(PanelStateContext);
  const tBar = useTranslations('admin.leaveConfigTypes.saveBar');
  const tLeave = useTranslations('admin.leave');
  const tReview = useTranslations('admin.leaveConfigTypes.review');
  const tStep = useTranslations('admin.leaveConfigMap.item');
  // 5bd47b9c — Discard Changes asks first; it is only enabled while something has changed.
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const refusal = useRefusal();
  const waits = state?.discardWait.running ?? false;
  const [waited, setWaited] = useState(waits);
  if (waited !== waits) {
    setWaited(waits);
    // However the wait ended: carried out, given up, or not possible, which the bar then says.
    if (!waits) setConfirmDiscard(false);
  }
  if (!state) return null;
  const { leaveTypeId, unsavedSteps, phase, general, notOpened, named, requestSave, discard, discardWait } = state;
  const changed = unsavedSteps.length > 0;
  const says =
    notOpened ? (
      <p role="alert" className="text-destructive">
        {notOpened}
      </p>
    ) : phase === 'failed' ? (
      <p role="alert" className="text-destructive">
        {refusal(state)}
        {/* 4a310717 — the tables whose employees overlap are on the Entitlement Table step: straight to those employees. */}
        {general?.code === 'overlap' ? (
          <>
            {' '}
            <Link href={employeeCoverageHref(leaveTypeId, { status: 'review' })} className="font-medium underline underline-offset-4">
              {tReview('goTo', { step: tStep('entitlementTables') })}
            </Link>
          </>
        ) : null}
      </p>
    ) : phase === 'saved' && !changed ? (
      <p role="status" className="text-emerald-700 dark:text-emerald-400">
        {tBar('saved')}
      </p>
    ) : changed ? (
      <p role="status" className="text-amber-800 dark:text-amber-300">
        {tBar('notSaved', { steps: named(unsavedSteps) })}
      </p>
    ) : null;
  return (
    <TopBar
      says={says}
      nothingToSave={!changed}
      saving={phase === 'saving'}
      onDiscard={() => setConfirmDiscard(true)}
      onSave={requestSave}
    >
      {confirmDiscard ? (
        <ConfirmDialog
          title={tBar('discardConfirmTitle')}
          description={tBar('discardConfirmDescription', { steps: named(unsavedSteps) })}
          confirmLabel={tLeave('discardChanges')}
          cancelLabel={tBar('discardConfirmKeep')}
          busy={waits}
          onConfirm={() => {
            if (changed && discardWait.needed) return discardWait.start();
            setConfirmDiscard(false);
            if (changed) discard();
          }}
          onCancel={() => {
            discardWait.stop();
            setConfirmDiscard(false);
          }}
        />
      ) : null}
    </TopBar>
  );
}

/** 10581fd1 — asks the leave type's one Save, for a form inside it that keeps no Save of its own. Does nothing where there is none. */
export function useRequestSave(): (() => void) | null {
  return useContext(PanelContext)?.requestSave ?? null;
}

/** A field in which Enter means "done": a line of text, a number, a date, a tick. Not one that uses the key itself, nor a button. */
function entersFrom(target: EventTarget | null): target is HTMLInputElement {
  return (
    target instanceof HTMLInputElement
    && !['button', 'submit', 'reset', 'file', 'image'].includes(target.type)
    && target.closest(ENTER_OWNER_SELECTOR) === null
  );
}

/**
 * A card that is a form. Renders the <form> it replaces — same action, same fields — and takes part in the leave type's
 * one Save. Pressing Enter in a field asks the bar to save, as the bar's Save button does (D5).
 *
 * `confirmFields`: the fields whose change asks "Save changes?" before saving (the details card's Name and Code).
 * `ask` (ba72bef2): what the card asks the server about its change before the Save.
 *
 * `check` (d5444f97): the card's own check when the leave type is saved, which draws its messages at its fields. It answers the ids
 * of the fields to correct, or null; the first is brought into view and focused. `changed` is false when only another
 * card on the step was changed: the card is not sent then, and answers whether what is stored for it may stay.
 *
 * `outOfUse` (acf8325b): the choice above the card has switched it off. It then holds no change, is not sent and is asked nothing,
 * whatever was typed in it. When it is in use again, what was typed counts again.
 *
 * `needsBalance` (10581fd1, D6): the card's name, for a setting a No Balance leave type does not have. Once No Balance is chosen on
 * Basic Information, and before it is saved, the card is out of use the same way, dimmed in its place.
 *
 * `follows` (10581fd1): fields that only repeat a choice made on another card. A difference in them alone is not HR's change here.
 *
 * `onRefused` (45febbb2): told the code of a Save the server refused because of this card.
 */
export function TabCardForm({
  kind,
  confirmFields,
  ask,
  check,
  outOfUse = false,
  needsBalance,
  follows,
  onRefused,
  className,
  children,
  ...rest
}: {
  kind: LeaveTypeTabCard['kind'];
  confirmFields?: string[];
  ask?: () => Promise<TabCardAnswer>;
  check?: (changed: boolean) => string | readonly string[] | null;
  outOfUse?: boolean;
  needsBalance?: string;
  follows?: readonly string[];
  onRefused?: (code: string) => void;
  children?: ReactNode;
} & Omit<FormHTMLAttributes<HTMLFormElement>, 'children' | 'onSubmit'>) {
  const panel = useContext(PanelContext);
  const draw = useContext(StepDrawContext);
  const hold = useContext(HoldContext);
  const choice = useChosenEntitlementType();
  const tBar = useTranslations('admin.leaveConfigTypes.saveBar');
  const ref = useRef<HTMLFormElement>(null);
  const id = useId();
  const [problem, setProblem] = useState<TabCardProblem | null>(null);
  const confirmKey = (confirmFields ?? []).join('\u0001');
  const followsKey = (follows ?? []).join('\u0001');
  const asks = ask !== undefined;
  const withoutBalance = needsBalance !== undefined && choice.chosen === 'none' && choice.stored !== 'none';
  const off = outOfUse || withoutBalance;
  const now = useRef({ ask, check, draw, needsBalance, onRefused });
  useEffect(() => {
    now.current = { ask, check, draw, needsBalance, onRefused };
  });
  const out = useRef(off);
  const compareNow = useRef(() => {});

  useEffect(() => {
    const form = ref.current;
    if (!form || !panel) return;
    const fields = confirmKey ? confirmKey.split('\u0001') : [];
    const repeats = new Set(followsKey ? followsKey.split('\u0001') : []);
    const keyOf = (entries: Entries) => JSON.stringify(entries.filter(([name]) => !repeats.has(name)));
    let snapshot = entriesOf(form);
    let snapshotKey = keyOf(snapshot);
    // Until somebody edits the card, a change in what it would post is the component settling, not an edit.
    let touched = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tell = (changed: boolean) => {
      panel.setDirty(id, changed);
      hold?.(id, changed);
    };
    const compare = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      if (out.current) {
        tell(false);
        return;
      }
      const entries = entriesOf(form);
      const key = keyOf(entries);
      if (!touched) {
        snapshot = entries;
        snapshotKey = key;
        return;
      }
      tell(key !== snapshotKey);
    };
    compareNow.current = compare;
    // After React has applied whatever the edit changed (a controlled field, a row added by a button).
    const later = () => {
      if (timer === undefined) timer = setTimeout(compare, 0);
    };
    const edited = () => {
      touched = true;
      later();
    };
    const EDITS = ['input', 'change', 'click', 'keydown', 'focusin'] as const;
    for (const type of EDITS) form.addEventListener(type, edited);
    // 808b50ea — a control drawn elsewhere on the step that belongs to this card through the HTML `form` attribute
    // (the AI name box, drawn under Name inside the details card's markup but posted by its own card). Its events do
    // not reach this <form>, so they are heard on the document; `new FormData(form)` already includes it.
    const doc = form.ownerDocument;
    const outside = (event: Event) => {
      const target = event.target as (Element & { form?: HTMLFormElement | null }) | null;
      if (target && target.form === form && !form.contains(target)) edited();
    };
    for (const type of EDITS) doc.addEventListener(type, outside, true);
    const observer = new MutationObserver(later);
    observer.observe(form, { subtree: true, childList: true, attributes: true });
    /** The fields the card's own check asked for last, for `reveal`. */
    let toCorrect: readonly string[] = [];
    const passes = (changed: boolean) => {
      const wrong = now.current.check?.(changed) ?? [];
      toCorrect = typeof wrong === 'string' ? [wrong] : wrong;
      return toCorrect.length === 0;
    };
    const invalid = () =>
      [...form.elements].filter((el) => !(el instanceof HTMLFieldSetElement) && 'validity' in el && !(el as HTMLInputElement).validity.valid);
    const unregister = panel.register(id, {
      element: () => form,
      settle: () => {
        if (timer !== undefined) compare();
      },
      holds: () => keyOf(entriesOf(form)),
      balanceTitle: () => now.current.needsBalance ?? null,
      mayStay: () => out.current || passes(false),
      collect: () => {
        if (!passes(true)) return { refused: Math.max(toCorrect.length, invalid().length) };
        if (!form.checkValidity()) {
          setProblem({ invalid: true });
          return { refused: Math.max(1, invalid().length) };
        }
        const entries = entriesOf(form);
        if (!now.current.draw) return { card: { kind, entries } };
        // D4 — what this card's settings were when it was drawn, with what this page has saved since.
        const drawn = panel.baseOf(now.current.draw);
        const posted = (name: string) => entries.find(([field]) => field === name)?.[1];
        return { card: { kind, entries, drawn: { ...drawnOfCard(leaveTypeCardFields(kind, posted, drawn), drawn) } } };
      },
      needsConfirm: () => {
        if (fields.length === 0) return false;
        const entries = entriesOf(form);
        return fields.some((name) => valuesOf(snapshot, name) !== valuesOf(entries, name));
      },
      ...(asks ? { ask: async () => (await now.current.ask?.()) ?? null } : {}),
      saved: (sent) => {
        snapshot = sent;
        snapshotKey = keyOf(sent);
        setProblem(null);
        touched = keyOf(entriesOf(form)) !== snapshotKey;
        tell(touched);
      },
      showProblem: (found) => {
        setProblem(found);
        if (found?.code) now.current.onRefused?.(found.code);
      },
      reveal: () => {
        openFoldsAround(form);
        const own = toCorrect.length > 0 ? doc.getElementById(toCorrect[0]!) : null;
        const field = own ?? (invalid()[0] as HTMLElement | undefined);
        if (!field) {
          scrollToCard(form);
          return;
        }
        // After a dialog, if there was one, has given the focus back. To the field and not to its card: a long one (the open
        // entitlement table) can be on the screen without it. The browser's own message comes last, and by then the field has the focus
        // and is in its place: Safari scrolls to a field it gives the focus to, and hides the message when the page scrolls.
        setTimeout(() => {
          field.focus({ preventScroll: true });
          scrollToCard(field, own ? 'smooth' : 'instant');
          if (!own) form.reportValidity();
        }, 0);
      },
    });
    return () => {
      for (const type of EDITS) form.removeEventListener(type, edited);
      for (const type of EDITS) doc.removeEventListener(type, outside, true);
      observer.disconnect();
      if (timer !== undefined) clearTimeout(timer);
      unregister();
      hold?.(id, false);
    };
  }, [panel, hold, id, kind, confirmKey, followsKey, asks]);
  useEffect(() => {
    if (out.current === off) return;
    out.current = off;
    compareNow.current();
  }, [off]);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    // React hears the form of a panel opened from this card here too.
    if (!panel || event.target !== ref.current) return;
    // The card has no Save of its own: what submits it asks the bar, which saves every changed card.
    event.preventDefault();
    panel.requestSave();
  };
  // D5 — Enter in a field. Heard here because the browser submits a form without a button only when it has a single line of text.
  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (!panel || event.key !== 'Enter' || event.defaultPrevented || event.nativeEvent.isComposing || !entersFrom(event.target)) return;
    // A field of a panel this card opened belongs to that panel, although React hears it here.
    if (event.target.form !== ref.current) return;
    event.preventDefault();
    panel.requestSave();
  };

  return (
    <form
      ref={ref}
      {...rest}
      noValidate={panel !== null || undefined}
      onSubmit={onSubmit}
      onKeyDown={onKeyDown}
      inert={withoutBalance || undefined}
      data-tab-card={kind}
      data-card-problem={problem ? 'true' : undefined}
      className={cn(className, withoutBalance && 'opacity-50', problem && 'ring-2 ring-destructive/60')}
    >
      {children}
      {/* 4a310717 — under the fields, so the ones HR has to correct do not move when the reason appears. */}
      {problem ? (
        <p role="alert" className="col-span-full w-full basis-full text-xs font-medium text-destructive">
          {problem.invalid ? tBar('cardInvalid') : problem.message}
        </p>
      ) : null}
    </form>
  );
}
