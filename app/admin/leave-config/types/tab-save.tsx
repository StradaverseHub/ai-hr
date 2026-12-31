'use client';
/**
 * 3ac01b97 (owner-approved plan) — ONE SAVE PER TAB of Leave Setting › Entitlements › (a leave type).
 *
 * Every card on a tab used to carry its own Save, each saving only that card, so changing two cards and pressing
 * one Save lost the other change. Now each tab has exactly one Save, with "Discard Changes" beside it, and it saves every
 * changed card on the tab together. 10581fd1 moved the pair from the bottom of the tab into the bar at the top of every step
 * (`TopBar`), across from Back to Leave Settings; what it saves, asks and says did not change:
 *
 *   · each card still posts exactly what its own Save posted (its hidden `id`/`name` and tri-state marker), so the
 *     server reads it with the same translation and the same service — see `saveLeaveTypeTabAction`
 *     (app/admin/actions.ts) and core/leave-type-tab-save.ts, which runs every changed card in ONE transaction;
 *   · a card nobody changed is not sent, so nothing of it is written;
 *   · if any card has a problem nothing on the tab is saved, and that card is outlined with its message;
 *   · Save stays greyed out until something on the tab changes; changing the Name, Code or Paid setting still asks
 *     "Save changes?" first. ba72bef2: a card can also ask the server what its change does before the tab is saved
 *     (`ask`): the approval workflow shows who would approve, company by company, and HR confirms that instead;
 *   · after saving the administrator stays on the same tab and sees "Saved".
 *
 * HOW A CARD TAKES PART. A card that is a <form> renders <TabCardForm kind=…> in place of <form>. It snapshots what
 * the form would post when it appears, and compares again after each edit inside it, so a card is "changed" exactly
 * when what it would post differs from what it posted when it was drawn — the same test the details card's own Save
 * used. Changes a component makes to itself before anybody touches the card (a picker settling its hidden input)
 * refresh the snapshot instead.
 *
 * 5bd47b9c stage 1 — "Discard Changes" asks before throwing the edits away, and each tab reports a failed Save to the
 * scope.
 *
 * 69d66f90 Stage 1 — every tab is one page (no step buttons): the panel is the whole tab, so its Save sends every changed
 * card of every section on the tab, and Discard asks "Discard your changes on this tab?". The unsaved and failed dots
 * sit on the SECTION headings (<SectionMarker />): the panel works out which section (`data-step-section`) holds each
 * changed card, and each card its last Save refused.
 *
 * Non-save actions are untouched and stay immediate: Archive / Delete, and the benefit scheme rows (create, stop,
 * delete).
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type FormHTMLAttributes,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import IntentLink from '@/components/intent-link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui';
import { buttonVariants } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-submit';
import { FLOATING_BAR_ATTR, visibleBand } from '@/components/ui/fit-to-view';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { employeeCoverageHref } from '@/lib/leave-configuration-tabs';
import { cn } from '@/lib/utils';
import { LEAVE_SETTINGS_HREF } from '@/packs/leave';
import type { LeaveTypeTabCard, SaveLeaveTypeTabResult } from '@/app/admin/actions';

// 16282297 — `tab` names which tab's Save this is, so the Entitlement tab's Save also runs the entitlement table
// overlap check on the server.
export type SaveLeaveTypeTab = (input: { leaveTypeId: string; cards: LeaveTypeTabCard[]; tab?: string }) => Promise<SaveLeaveTypeTabResult>;

/** A card's problem, shown on the card: the server's words, or "a field here is missing or out of range". */
export type TabCardProblem = { message?: string; invalid?: boolean; code?: string };

/** What a card hands the bar when Save is pressed: what to send, or that its own check refused. */
export type TabCardCollected = { card: LeaveTypeTabCard } | { refused: true };

/** ba72bef2 — what a card's `ask` answers: the question HR confirms before the tab is saved, a problem that stops the save (shown
 *  on the card), or null when there is nothing to ask. */
export type TabCardQuestion = { title: string; description?: string; confirmLabel: string; body?: ReactNode };
export type TabCardAnswer = TabCardQuestion | { problem: string } | null;

type CardHandle = {
  element: () => HTMLElement | null;
  collect: () => TabCardCollected;
  /** Whether this card's change needs the "Save changes?" confirmation (Name, Code or Paid). */
  needsConfirm: () => boolean;
  /** ba72bef2 — the card's own question about its change, asked of the server; absent on a card that has none. */
  ask?: () => Promise<TabCardAnswer>;
  /** The save committed: what the card shows now is what is stored. */
  saved: () => void;
  showProblem: (problem: TabCardProblem | null) => void;
  /** Bring the card into view (opening a folded section around it) and point at what needs fixing. */
  reveal: () => void;
  /** d5444f97 — asked of a card nobody changed when the tab is saved: whether what is stored for it may stay. False draws
   *  its message and keeps the tab from saving. A card without one never holds the tab back. */
  mayStay?: () => boolean;
};

type PanelApi = {
  register: (id: string, handle: CardHandle) => () => void;
  setDirty: (id: string, dirty: boolean) => void;
  requestSave: () => void;
};

/** A problem of the whole tab, in the server's words. */
type GeneralProblem = { message: string; code?: string };

type Phase = 'idle' | 'saving' | 'saved' | 'failed';

type PanelState = {
  tab: string;
  changed: number;
  /** 69d66f90 — the sections of the tab (`data-step-section`) holding a changed card, and a card the last Save refused. */
  unsavedSections: ReadonlySet<string>;
  failedSections: ReadonlySet<string>;
  phase: Phase;
  general: GeneralProblem | null;
  requestSave: () => void;
  discard: () => void;
};

/** What the leave type's tabs share: which type, the action, and which tabs hold unsaved changes. */
export type TabSaveScopeValue = {
  leaveTypeId: string;
  saveTab: SaveLeaveTypeTab;
  /** Tab keys in walk order with their labels, for the reminder. */
  tabs: { key: string; label: string }[];
  /** How many changed cards each tab holds now. */
  unsaved: Record<string, number>;
  report: (tab: string, changed: number) => void;
  /** 5bd47b9c — whether the tab's last Save failed, for the step's marker. Optional: hosts without markers omit it. */
  reportFailed?: (tab: string, failed: boolean) => void;
  discard: (tab: string) => void;
  goTo: (tab: string) => void;
};

const ScopeContext = createContext<TabSaveScopeValue | null>(null);
const PanelContext = createContext<PanelApi | null>(null);
const PanelStateContext = createContext<PanelState | null>(null);

export function TabSaveScope({ value, children }: { value: TabSaveScopeValue; children: ReactNode }) {
  return <ScopeContext.Provider value={value}>{children}</ScopeContext.Provider>;
}

/** Everything a form would post, in order — the same pairs `new FormData(form)` sends. */
export function entriesOf(form: HTMLFormElement): [string, string][] {
  const out: [string, string][] = [];
  new FormData(form).forEach((value, name) => {
    out.push([name, typeof value === 'string' ? value : value.name]);
  });
  return out;
}

const valuesOf = (entries: [string, string][], name: string) =>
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

/** The changed cards, in the order they appear on the tab — the order the server applies them in. */
function changedInScreenOrder(cards: Map<string, CardHandle>, dirty: ReadonlySet<string>): CardHandle[] {
  return changedEntriesInScreenOrder(cards, dirty).map(([, handle]) => handle);
}
function changedEntriesInScreenOrder(cards: Map<string, CardHandle>, dirty: ReadonlySet<string>): [string, CardHandle][] {
  return [...cards.entries()]
    .filter(([id]) => dirty.has(id))
    .sort(([, a], [, b]) => {
      const ea = a.element();
      const eb = b.element();
      if (!ea || !eb || ea === eb) return 0;
      return ea.compareDocumentPosition(eb) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });
}

/** 69d66f90 — the section of the tab a card is drawn in (its nearest `data-step-section`), or null. */
function sectionOf(handle: CardHandle | undefined): string | null {
  return handle?.element()?.closest('[data-step-section]')?.getAttribute('data-step-section') ?? null;
}
const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((x) => b.has(x));
const EMPTY: ReadonlySet<string> = new Set();

/** 10581fd1 — whether all of it, and a message under it, is on the screen now: below the bar and above the end of the part that
 *  scrolls. Then a refused save scrolls nothing, so the fields HR is looking at stay where they are. */
function inFullView(el: Element): boolean {
  const { top, bottom, height } = el.getBoundingClientRect();
  const band = visibleBand(el);
  const bar = el.closest('[data-tab-save-panel]')?.querySelector(`[${FLOATING_BAR_ATTR}]`)?.getBoundingClientRect().bottom ?? 0;
  return height > 0 && top >= Math.max(band.top, bar) && bottom + 32 <= band.bottom;
}
function scrollToCard(el: Element) {
  if (inFullView(el)) return;
  if (typeof (el as HTMLElement).scrollIntoView === 'function') {
    (el as HTMLElement).scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

/**
 * One tab's save: the registry of its cards and the state its bar shows. Wraps the tab's content and its bar, <TabSaveBar />,
 * which stands above it.
 */
export function TabSavePanel({ tab, hidden, className, children }: { tab: string; hidden?: boolean; className?: string; children: ReactNode }) {
  const scope = useContext(ScopeContext);
  const router = useRouter();
  const tBar = useTranslations('admin.leaveConfigTypes.saveBar');
  const cards = useRef(new Map<string, CardHandle>());
  const [dirty, setDirtyIds] = useState<ReadonlySet<string>>(() => new Set());
  const [phase, setPhase] = useState<Phase>('idle');
  const [general, setGeneral] = useState<GeneralProblem | null>(null);
  const [confirming, setConfirming] = useState(false);
  // ba72bef2 — a card's own question, with the control that had the focus when Save was pressed.
  const [question, setQuestion] = useState<(TabCardQuestion & { back: HTMLElement | null }) | null>(null);
  // 69d66f90 — the cards the last Save refused (their own check, or the server), for their sections' failed dots.
  const [failedIds, setFailedIds] = useState<ReadonlySet<string>>(EMPTY);
  const [unsavedSections, setUnsavedSections] = useState<ReadonlySet<string>>(EMPTY);
  const [failedSections, setFailedSections] = useState<ReadonlySet<string>>(EMPTY);
  // The changed cards as of the last report — what Save sends. Kept in step with `dirty` where it changes.
  const dirtyRef = useRef<ReadonlySet<string>>(dirty);
  const busy = useRef(false);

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
      // A card that newly holds a change: the bar's last "Saved" or "nothing was saved" no longer describes the tab.
      setPhase((p) => (p === 'saving' ? p : 'idle'));
      setGeneral(null);
    }
  }, []);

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

  const report = scope?.report;
  useEffect(() => {
    report?.(tab, dirty.size);
  }, [report, tab, dirty.size]);
  const reportFailed = scope?.reportFailed;
  useEffect(() => {
    reportFailed?.(tab, phase === 'failed');
  }, [reportFailed, tab, phase]);
  useEffect(() => () => reportFailed?.(tab, false), [reportFailed, tab]);

  // 69d66f90 — which sections hold a changed card, and which a card the last Save refused (only while it reads failed).
  useEffect(() => {
    const unsavedNow = new Set([...dirty].map((cardId) => sectionOf(cards.current.get(cardId))).filter((x): x is string => !!x));
    const failedNow =
      phase === 'failed'
        ? new Set([...failedIds].map((cardId) => sectionOf(cards.current.get(cardId))).filter((x): x is string => !!x))
        : EMPTY;
    setUnsavedSections((prev) => (sameSet(prev, unsavedNow) ? prev : unsavedNow));
    setFailedSections((prev) => (sameSet(prev, failedNow) ? prev : failedNow));
  }, [dirty, failedIds, phase]);

  const save = async () => {
    if (!scope || busy.current) return;
    const entries = changedEntriesInScreenOrder(cards.current, dirtyRef.current);
    const list = entries.map(([, handle]) => handle);
    if (list.length === 0) return;
    setGeneral(null);
    setFailedIds(EMPTY);
    for (const card of list) card.showProblem(null);
    const sent: LeaveTypeTabCard[] = [];
    const refused: CardHandle[] = [];
    const refusedIds: string[] = [];
    for (const [cardId, card] of entries) {
      const collected = card.collect();
      if ('refused' in collected) {
        refused.push(card);
        refusedIds.push(cardId);
      } else sent.push(collected.card);
    }
    // d5444f97 — a card nobody changed is not sent, but it may still miss something this leave type needs.
    for (const [cardId, card] of cards.current) {
      if (dirtyRef.current.has(cardId) || card.mayStay?.() !== false) continue;
      refused.push(card);
      refusedIds.push(cardId);
    }
    if (refused.length > 0) {
      // A card's own check refused (a required value missing, a number out of range, a rule list that does not
      // hold together): nothing is sent, so nothing on the tab is saved.
      setFailedIds(new Set(refusedIds));
      setPhase('failed');
      refused[0].reveal();
      return;
    }
    busy.current = true;
    setPhase('saving');
    let result: SaveLeaveTypeTabResult;
    try {
      result = await scope.saveTab({ leaveTypeId: scope.leaveTypeId, cards: sent, tab });
    } catch {
      busy.current = false;
      setPhase('failed');
      setGeneral({ message: tBar('unexpected') });
      return;
    }
    busy.current = false;
    if (result.ok) {
      for (const card of list) card.saved();
      setPhase('saved');
      redrawPageKeepingFrame(router);
      return;
    }
    setPhase('failed');
    let first: CardHandle | null = null;
    const failedNow = new Set<string>();
    for (const e of result.errors) {
      const card = e.index >= 0 ? list[e.index] : undefined;
      if (!card) {
        setGeneral({ message: e.error, code: e.code });
        continue;
      }
      card.showProblem({ message: e.error, code: e.code });
      failedNow.add(entries[e.index][0]);
      first ??= card;
    }
    setFailedIds(failedNow);
    first?.reveal();
  };
  /** "Save changes?" for the Name, Code or Paid, or straight to the save. */
  const confirmOrSave = () => {
    if (changedInScreenOrder(cards.current, dirtyRef.current).some((card) => card.needsConfirm())) setConfirming(true);
    else void save();
  };
  /** ba72bef2 — the card's question first (one card of a tab asks at most). The bar reads "Saving…" while the server answers, and
   *  nothing has been sent: Cancel leaves the tab as it was. Confirming it is the confirmation of the whole Save. */
  const askFirst = async (cardId: string, card: CardHandle) => {
    const back = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    busy.current = true;
    setGeneral(null);
    setFailedIds(EMPTY);
    card.showProblem(null);
    setPhase('saving');
    let answer: TabCardAnswer;
    try {
      answer = (await card.ask?.()) ?? null;
    } catch {
      answer = { problem: tBar('unexpected') };
    }
    busy.current = false;
    if (answer && 'problem' in answer) {
      setFailedIds(new Set([cardId]));
      setPhase('failed');
      card.showProblem({ message: answer.problem });
      card.reveal();
      return;
    }
    setPhase('idle');
    if (dirtyRef.current.size === 0) return;
    if (answer) setQuestion({ ...answer, back });
    else confirmOrSave();
  };
  const latest = useRef({ save, confirmOrSave, askFirst });
  useEffect(() => {
    latest.current = { save, confirmOrSave, askFirst };
  });

  const requestSave = useCallback(() => {
    if (busy.current || dirtyRef.current.size === 0) return;
    const asking = changedEntriesInScreenOrder(cards.current, dirtyRef.current).find(([, card]) => card.ask);
    if (asking) void latest.current.askFirst(asking[0], asking[1]);
    else latest.current.confirmOrSave();
  }, []);

  const api = useMemo<PanelApi>(() => ({ register, setDirty, requestSave }), [register, setDirty, requestSave]);
  const discard = useCallback(() => scope?.discard(tab), [scope, tab]);
  const state = useMemo<PanelState>(
    () => ({ tab, changed: dirty.size, unsavedSections, failedSections, phase, general, requestSave, discard }),
    [tab, dirty.size, unsavedSections, failedSections, phase, general, requestSave, discard],
  );
  const tLeave = useTranslations('admin.leave');

  return (
    <PanelContext.Provider value={api}>
      <PanelStateContext.Provider value={state}>
        <div hidden={hidden} data-tab-save-panel={tab} className={className}>
          {children}
        </div>
        {confirming ? (
          <ConfirmDialog
            variant="default"
            title={tLeave('saveConfirmTitle')}
            description={tLeave('saveConfirmDescription')}
            confirmLabel={tLeave('saveConfirmConfirm')}
            onConfirm={() => {
              setConfirming(false);
              void latest.current.save();
            }}
            onCancel={() => setConfirming(false)}
          />
        ) : null}
        {question ? (
          <ConfirmDialog
            variant="default"
            title={question.title}
            description={question.description}
            confirmLabel={question.confirmLabel}
            onConfirm={() => {
              setQuestion(null);
              void latest.current.save();
            }}
            onCancel={() => setQuestion(null)}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              question.back?.focus();
            }}
          >
            {question.body}
          </ConfirmDialog>
        ) : null}
      </PanelStateContext.Provider>
    </PanelContext.Provider>
  );
}

/**
 * 69d66f90 Stage 1 — the dot on a section heading: red when the tab's last Save refused a card in this section, amber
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

/** The tab's one Save, with Discard Changes, the count of changed cards, "Saved", and other tabs' unsaved work. */
export function TabSaveBar() {
  const state = useContext(PanelStateContext);
  const scope = useContext(ScopeContext);
  const tBar = useTranslations('admin.leaveConfigTypes.saveBar');
  const tLeave = useTranslations('admin.leave');
  const tReview = useTranslations('admin.leaveConfigTypes.review');
  const tStep = useTranslations('admin.leaveConfigMap.item');
  // 5bd47b9c — Discard Changes asks first; it is only enabled while something on the tab has changed.
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  if (!state) return null;
  const { tab, changed, phase, general, requestSave, discard } = state;
  const elsewhere = (scope?.tabs ?? []).filter((x) => x.key !== tab && (scope?.unsaved[x.key] ?? 0) > 0);
  const says = (
    <>
      {phase === 'failed' ? (
        <p role="alert" className="text-destructive">
          {general?.message ?? tBar('failed')}
          {/* 4a310717 — the tables whose employees overlap are on the Entitlement Table step: straight to those employees. */}
          {general?.code === 'overlap' && scope ? (
            <>
              {' '}
              <Link href={employeeCoverageHref(scope.leaveTypeId, { status: 'review' })} className="font-medium underline underline-offset-4">
                {tReview('goTo', { step: tStep('entitlementTables') })}
              </Link>
            </>
          ) : null}
        </p>
      ) : phase === 'saved' && changed === 0 ? (
        <p role="status" className="text-emerald-700 dark:text-emerald-400">
          {tBar('saved')}
        </p>
      ) : changed > 0 ? (
        <p role="status" className="text-amber-800 dark:text-amber-300">
          {tBar('changed', { count: changed })}
        </p>
      ) : null}
      {elsewhere.length > 0 ? (
        <p data-testid="tab-save-reminder" className="text-amber-800 dark:text-amber-300">
          {tBar('otherTabs')}{' '}
          {elsewhere.map((x) => (
            <Button key={x.key} type="button" size="sm" variant="link" className="mr-1.5 h-auto p-0 text-xs" onClick={() => scope?.goTo(x.key)}>
              {x.label}
            </Button>
          ))}
          <span className="text-muted-foreground">{tBar('otherTabsHelp')}</span>
        </p>
      ) : null}
    </>
  );
  return (
    <TopBar
      says={says}
      nothingToSave={changed === 0}
      saving={phase === 'saving'}
      onDiscard={() => setConfirmDiscard(true)}
      onSave={requestSave}
    >
      {confirmDiscard ? (
        <ConfirmDialog
          title={tBar('discardConfirmTitle')}
          description={tBar('discardConfirmDescription')}
          confirmLabel={tLeave('discardChanges')}
          cancelLabel={tBar('discardConfirmKeep')}
          onConfirm={() => {
            setConfirmDiscard(false);
            if (changed > 0) discard();
          }}
          onCancel={() => setConfirmDiscard(false)}
        />
      ) : null}
    </TopBar>
  );
}

/**
 * 10581fd1 — the same bar on the Entitlement Table step, where each table is saved in its own form: Discard Changes and Save
 * stand at their place, greyed out, and `says` why, so the buttons never jump from step to step.
 */
export function NoSaveBar({ says }: { says?: ReactNode }) {
  return <TopBar says={says ? <p className="text-muted-foreground">{says}</p> : null} nothingToSave />;
}

/**
 * A card that is a form. Renders the <form> it replaces — same action, same fields — and takes part in the tab's
 * one Save. Pressing Enter in a field asks the bar to save, as the bar's Save button does.
 *
 * `confirmFields`: the fields whose change asks "Save changes?" before saving (the details card's Name, Code and
 * Paid). `ask` (ba72bef2): what the card asks the server about its change before the tab is saved.
 *
 * `check` (d5444f97): the card's own check when the tab is saved, which draws its messages at its fields. It answers the id
 * of the first field to correct, or null; that field is brought into view and focused. `changed` is false when only another
 * card on the tab was changed: the card is not sent then, and answers whether what is stored for it may stay.
 *
 * `outOfUse` (acf8325b): the choice above the card has switched it off. It then holds no change, is not sent and is asked nothing,
 * whatever was typed in it. When it is in use again, what was typed counts again.
 */
export function TabCardForm({
  kind,
  confirmFields,
  ask,
  check,
  outOfUse = false,
  className,
  children,
  ...rest
}: {
  kind: LeaveTypeTabCard['kind'];
  confirmFields?: string[];
  ask?: () => Promise<TabCardAnswer>;
  check?: (changed: boolean) => string | null;
  outOfUse?: boolean;
  children?: ReactNode;
} & Omit<FormHTMLAttributes<HTMLFormElement>, 'children' | 'onSubmit'>) {
  const panel = useContext(PanelContext);
  const tBar = useTranslations('admin.leaveConfigTypes.saveBar');
  const ref = useRef<HTMLFormElement>(null);
  const id = useId();
  const [problem, setProblem] = useState<TabCardProblem | null>(null);
  const confirmKey = (confirmFields ?? []).join('\u0001');
  const latestAsk = useRef(ask);
  useEffect(() => {
    latestAsk.current = ask;
  });
  const asks = ask !== undefined;
  const checkRef = useRef(check);
  useEffect(() => {
    checkRef.current = check;
  });
  const out = useRef(outOfUse);
  const compareNow = useRef(() => {});

  useEffect(() => {
    const form = ref.current;
    if (!form || !panel) return;
    const fields = confirmKey ? confirmKey.split('\u0001') : [];
    let snapshot = entriesOf(form);
    let snapshotKey = JSON.stringify(snapshot);
    // Until somebody edits the card, a change in what it would post is the component settling, not an edit.
    let touched = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const compare = () => {
      timer = undefined;
      if (out.current) {
        panel.setDirty(id, false);
        return;
      }
      const now = entriesOf(form);
      const nowKey = JSON.stringify(now);
      if (!touched) {
        snapshot = now;
        snapshotKey = nowKey;
        return;
      }
      panel.setDirty(id, nowKey !== snapshotKey);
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
    // 808b50ea — a control drawn elsewhere on the tab that belongs to this card through the HTML `form` attribute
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
    /** The field the card's own check asked for last, for `reveal`. */
    let toCorrect: string | null = null;
    const passes = (changed: boolean) => (toCorrect = checkRef.current?.(changed) ?? null) === null;
    const unregister = panel.register(id, {
      element: () => form,
      mayStay: () => out.current || passes(false),
      collect: () => {
        if (!passes(true)) return { refused: true };
        if (!form.checkValidity()) {
          setProblem({ invalid: true });
          return { refused: true };
        }
        return { card: { kind, entries: entriesOf(form) } };
      },
      needsConfirm: () => {
        if (fields.length === 0) return false;
        const now = entriesOf(form);
        return fields.some((name) => valuesOf(snapshot, name) !== valuesOf(now, name));
      },
      ...(asks ? { ask: async () => (await latestAsk.current?.()) ?? null } : {}),
      saved: () => {
        snapshot = entriesOf(form);
        snapshotKey = JSON.stringify(snapshot);
        touched = false;
        setProblem(null);
        panel.setDirty(id, false);
      },
      showProblem: setProblem,
      reveal: () => {
        openFoldsAround(form);
        const field = toCorrect ? doc.getElementById(toCorrect) : null;
        scrollToCard(field ?? form);
        // After the "Save changes?" dialog, if there was one, has given the focus back.
        if (field) setTimeout(() => field.focus({ preventScroll: true }), 0);
        else if (!form.checkValidity()) form.reportValidity();
      },
    });
    return () => {
      for (const type of EDITS) form.removeEventListener(type, edited);
      for (const type of EDITS) doc.removeEventListener(type, outside, true);
      observer.disconnect();
      if (timer !== undefined) clearTimeout(timer);
      unregister();
    };
  }, [panel, id, kind, confirmKey, asks]);
  useEffect(() => {
    if (out.current === outOfUse) return;
    out.current = outOfUse;
    compareNow.current();
  }, [outOfUse]);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    if (!panel) return;
    // The card has no Save of its own: Enter in a field asks the tab's bar, which saves every changed card.
    event.preventDefault();
    panel.requestSave();
  };

  return (
    <form
      ref={ref}
      {...rest}
      onSubmit={onSubmit}
      data-tab-card={kind}
      data-card-problem={problem ? 'true' : undefined}
      className={cn(className, problem && 'ring-2 ring-destructive/60')}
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
