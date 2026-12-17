'use client';
/**
 * 73772a36 — LEAVE MANAGEMENT, the client half: the switch guard and the tab strip. Plain-data props only.
 *
 * THE SWITCH GUARD ("the previous person's details are cleared first"). The employee panel and the tab strip both
 * navigate inside a React transition, so without this the outgoing person's header and tab would stay on screen
 * until the incoming person's page arrived — two people's records side by side for a moment. The panel (mounted
 * with `announceSelection`) and the tab strip dispatch an event before navigating; a guard that hears a change
 * away from what it is showing swaps its content for the loading state AT ONCE, and returns to content only when
 * the server has rendered the page for the new employee / view (its `employeeId` / `viewKey` props change).
 * Its children are keyed by those ids, so no client state survives a change of employee.
 */
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import {
  EMPLOYEE_PANEL_SELECT_EVENT,
  WORKSPACE_VIEW_PENDING_EVENT,
  type EmployeePanelSelectDetail,
  type WorkspaceViewPendingDetail,
} from '@/lib/employee-panel-events';

export function WorkspaceSwitchGuard({
  employeeId,
  viewKey,
  watchViews,
  loadingLabel,
  children,
}: {
  employeeId: string;
  /** The view this content belongs to (tab, leave year, leave type). Ignored unless `watchViews`. */
  viewKey: string;
  /** The header listens to employee changes only; the tab content to view changes as well. */
  watchViews: boolean;
  loadingLabel: string;
  children: ReactNode;
}) {
  const shown = `${employeeId}|${viewKey}`;
  const [pending, setPending] = useState(false);
  const [lastShown, setLastShown] = useState(shown);
  // The page for the new selection has arrived: show it (state reset during render, React's documented pattern).
  if (lastShown !== shown) {
    setLastShown(shown);
    setPending(false);
  }
  useEffect(() => {
    const onSelect = (event: Event) => {
      const id = (event as CustomEvent<EmployeePanelSelectDetail>).detail?.id;
      if (id && id !== employeeId) setPending(true);
    };
    const onView = (event: Event) => {
      const key = (event as CustomEvent<WorkspaceViewPendingDetail>).detail?.key;
      if (key && key !== viewKey) setPending(true);
    };
    // Back/forward restores another page entirely; never leave the guard stuck on its loading state.
    const onPop = () => setPending(false);
    window.addEventListener(EMPLOYEE_PANEL_SELECT_EVENT, onSelect);
    if (watchViews) window.addEventListener(WORKSPACE_VIEW_PENDING_EVENT, onView);
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener(EMPLOYEE_PANEL_SELECT_EVENT, onSelect);
      window.removeEventListener(WORKSPACE_VIEW_PENDING_EVENT, onView);
      window.removeEventListener('popstate', onPop);
    };
  }, [employeeId, viewKey, watchViews]);
  if (pending) {
    return (
      <div role="status" aria-live="polite" aria-busy="true" data-testid="leave-management-switching" className="space-y-2 py-2">
        <span className="text-sm text-muted-foreground">{loadingLabel}</span>
        <div aria-hidden className="h-4 w-2/3 animate-pulse rounded bg-muted/70 motion-reduce:animate-none" />
        <div aria-hidden className="h-4 w-1/2 animate-pulse rounded bg-muted/50 motion-reduce:animate-none" />
      </div>
    );
  }
  return <div key={shown}>{children}</div>;
}

/** Tell the guards a change of view is on its way (the workspace's own controls: tab, leave year, leave type). */
export function announceWorkspaceView(key: string) {
  window.dispatchEvent(new CustomEvent<WorkspaceViewPendingDetail>(WORKSPACE_VIEW_PENDING_EVENT, { detail: { key } }));
}

export type WorkspaceTab = { key: string; label: string; href: string; viewKey: string };

/** The four tabs. Links (each tab has its own address, so a tab survives a reload and a change of employee). */
export function WorkspaceTabs({ tabs, active, label }: { tabs: WorkspaceTab[]; active: string; label: string }) {
  return (
    <div role="tablist" aria-label={label} data-testid="leave-management-tabs" className="flex flex-wrap gap-1 border-b border-border">
      {tabs.map((tab) => {
        const selected = tab.key === active;
        return (
          <Link
            key={tab.key}
            href={tab.href}
            role="tab"
            id={`leave-management-tab-${tab.key}`}
            aria-selected={selected}
            data-state={selected ? 'active' : 'inactive'}
            aria-controls="leave-management-tabpanel"
            scroll={false}
            onClick={() => { if (!selected) announceWorkspaceView(tab.viewKey); }}
            className={`-mb-px border-b-2 px-3 py-2 text-sm transition-colors ${
              selected
                ? 'border-primary font-semibold text-foreground'
                : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground'
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </div>
  );
}
