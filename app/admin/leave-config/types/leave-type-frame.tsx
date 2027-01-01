'use client';
/**
 * 10581fd1 — THE FRAME OF A LEAVE TYPE'S STEPS: the bar with the one Save, the steps, a message, and the part that scrolls
 * (leave-type-workspace.ts).
 *
 * EVERY OPENED STEP STAYS HERE. Each has a scrolling part of its own; the one on the screen is shown, the others are hidden and inert, so
 * what HR typed is kept, while nothing of a hidden step takes the focus, is read out or is reached by a key. They are never taken away:
 * a step that went off the page would take its unsaved changes with it.
 *
 * It draws what it is given. Which step is shown and what each was drawn from is decided around it: leave-type-screen.tsx on the page,
 * `LeaveTypeTabs` (leave-type-tabs.tsx) for one step alone.
 */
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import { leaveWorkspaceSectionId, type LeaveTypeScreenView, type LeaveWorkspaceSection } from '@/lib/leave-configuration-tabs';
import { cn } from '@/lib/utils';
import { WORKSPACE_BODY_CLS, WORKSPACE_PASS_CLS } from './leave-type-workspace';
import { DrawnWith, LEAVE_STEP_ATTR, StepShown, TabSaveBar, TabSavePanel, type StepDraw } from './tab-save';

/** One opened step. A new `drawn` draws its cards again from the start; `draw` is what they were drawn with. */
export type FrameStep = { view: LeaveTypeScreenView; drawn: string | number; draw: StepDraw | null; content: ReactNode };

const bodyOf = (leaveTypeId: string, view: LeaveTypeScreenView) =>
  document.querySelector<HTMLElement>(`#type-${leaveTypeId} [${LEAVE_STEP_ATTR}="${view}"]`);

export function LeaveTypeFrame({
  leaveTypeId,
  view,
  opened,
  place,
  stepBar,
  notice,
  openStep,
  onDiscard,
  ...save
}: {
  /** The opened steps, in the order of the bar. */
  opened: readonly FrameStep[];
  /** The step on the screen. */
  view: LeaveTypeScreenView;
  /** The section, or a place inside one, the address asks for. */
  place?: LeaveWorkspaceSection | null;
  stepBar: ReactNode;
  notice: ReactNode;
} & Omit<ComponentProps<typeof TabSavePanel>, 'step' | 'className' | 'children'>) {
  /**
   * 69d66f90 Stage 1 — OPEN A PLACE. A link names a section of a step, or a place inside one: every folded section around it (and the
   * place itself, when it is a fold) is opened, then it is scrolled into view. On another opened step, that step is shown first.
   * Returns whether the place is on this page.
   */
  const waiting = useRef<{ place: string; on: LeaveTypeScreenView } | null>(null);
  const reveal = useCallback(
    (asked: string): boolean => {
      const el = document.getElementById(leaveWorkspaceSectionId(asked as LeaveWorkspaceSection, leaveTypeId));
      if (!el) return false;
      const on = el.closest(`[${LEAVE_STEP_ATTR}]`)?.getAttribute(LEAVE_STEP_ATTR) as LeaveTypeScreenView | undefined;
      if (on && on !== view) {
        if (!openStep) return false;
        waiting.current = { place: asked, on };
        openStep(on);
        return true;
      }
      if (el instanceof HTMLDetailsElement) el.open = true;
      for (let fold = el.parentElement?.closest('details') ?? null; fold; fold = fold.parentElement?.closest('details') ?? null) {
        fold.open = true;
      }
      if (typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      return true;
    },
    [leaveTypeId, view, openStep],
  );

  // A step opens at its top, before it is painted. On a phone the page itself scrolls.
  const shownBefore = useRef(view);
  useLayoutEffect(() => {
    if (shownBefore.current === view) return;
    shownBefore.current = view;
    const body = bodyOf(leaveTypeId, view);
    if (!body) return;
    body.scrollTop = 0;
    const page = body.closest('main');
    if (page) page.scrollTop = 0;
  }, [leaveTypeId, view]);

  const isHere = opened.some((step) => step.view === view);
  const went = useRef<string | null>(null);
  useEffect(() => {
    if (waiting.current?.on === view) {
      const { place: asked } = waiting.current;
      waiting.current = null;
      reveal(asked);
      return;
    }
    // The address asks once: a step drawn again stays where HR has scrolled it.
    const ask = place ? `${view} ${place}` : null;
    if (ask === null || !isHere) {
      if (ask === null) went.current = null;
      return;
    }
    if (went.current !== ask && reveal(place!)) went.current = ask;
  }, [view, place, isHere, reveal]);

  /** A link that names a place on this page (`data-leave-section`) goes there instead of loading the page; a modified
   *  click (new tab, new window) and a link to a step that is not here keep their address. ef42c78b: heard on the document, before the
   *  link itself. */
  useEffect(() => {
    const onPlaceLinkClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.('a[data-leave-section]');
      const named = link?.getAttribute('data-leave-section');
      if (named && reveal(named)) event.preventDefault();
    };
    document.addEventListener('click', onPlaceLinkClick, true);
    return () => document.removeEventListener('click', onPlaceLinkClick, true);
  }, [reveal]);

  // Discard Changes draws every step again: the one on the screen stays where it was scrolled. Safari moved it, and a phone's page.
  const scrolledTo = useRef<{ cards: number; page: number } | null>(null);
  useLayoutEffect(() => {
    const at = scrolledTo.current;
    scrolledTo.current = null;
    const body = at && bodyOf(leaveTypeId, view);
    if (!body) return;
    body.scrollTop = at.cards;
    const page = body.closest('main');
    if (page) page.scrollTop = at.page;
  });
  const discard = () => {
    const body = bodyOf(leaveTypeId, view);
    scrolledTo.current = body && { cards: body.scrollTop, page: body.closest('main')?.scrollTop ?? 0 };
    onDiscard();
  };

  return (
    // a32e894e revision 4 — the leave type's name and code stand above, in the one header all the steps share
    // (leave-type-screen-header.tsx).
    <div id={`type-${leaveTypeId}`} className={WORKSPACE_PASS_CLS}>
      <TabSavePanel {...save} leaveTypeId={leaveTypeId} step={view} openStep={openStep} onDiscard={discard} className={WORKSPACE_PASS_CLS}>
        <TabSaveBar />
        {stepBar}
        {notice}
        {opened.map((step) => {
          const shown = step.view === view;
          return (
            <div key={step.view} {...{ [LEAVE_STEP_ATTR]: step.view }} data-testid="leave-type-scroll-body" hidden={!shown} inert={!shown} className={cn(WORKSPACE_BODY_CLS, !shown && 'hidden')}>
              <StepShown.Provider value={shown}>
                <DrawnWith draw={step.draw}>
                  <Fragment key={step.drawn}>{step.content}</Fragment>
                </DrawnWith>
              </StepShown.Provider>
            </div>
          );
        })}
      </TabSavePanel>
    </div>
  );
}
