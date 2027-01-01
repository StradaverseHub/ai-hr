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
 * Its children are keyed by those ids, so no client state survives a change of employee. 1e25a432: the loading state is as tall
 * as what it replaces, so the tabs, and the employee list beside them, stand still while HR goes from one employee to the next.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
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
  viewScope = 'tab',
  loadingLabel,
  children,
}: {
  employeeId: string;
  /** The view this content belongs to (tab, leave year, leave type). Ignored unless `watchViews`. */
  viewKey: string;
  /** The header listens to employee changes only; the tab content to view changes as well. */
  watchViews: boolean;
  /** e69ea031 — the view changes this guard answers to (see WorkspaceViewPendingDetail.scope). */
  viewScope?: string;
  loadingLabel: string;
  children: ReactNode;
}) {
  const shown = `${employeeId}|${viewKey}`;
  const content = useRef<HTMLDivElement>(null);
  /** The height of what was taken away, while its successor is on its way. */
  const [pending, setPending] = useState<number | null>(null);
  const [lastShown, setLastShown] = useState(shown);
  // The page for the new selection has arrived: show it (state reset during render, React's documented pattern).
  if (lastShown !== shown) {
    setLastShown(shown);
    setPending(null);
  }
  useEffect(() => {
    const clear = () => {
      const height = content.current?.offsetHeight ?? 0;
      setPending((was) => was ?? height);
    };
    const onSelect = (event: Event) => {
      const id = (event as CustomEvent<EmployeePanelSelectDetail>).detail?.id;
      if (id && id !== employeeId) clear();
      // Back to the person shown before the next one's page was there: nothing is on its way any more.
      else if (id) setPending(null);
    };
    const onView = (event: Event) => {
      const detail = (event as CustomEvent<WorkspaceViewPendingDetail>).detail;
      if (detail?.key && (detail.scope ?? 'tab') === viewScope && detail.key !== viewKey) clear();
    };
    // Back/forward restores another page entirely; never leave the guard stuck on its loading state.
    const onPop = () => setPending(null);
    window.addEventListener(EMPLOYEE_PANEL_SELECT_EVENT, onSelect);
    if (watchViews) window.addEventListener(WORKSPACE_VIEW_PENDING_EVENT, onView);
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener(EMPLOYEE_PANEL_SELECT_EVENT, onSelect);
      window.removeEventListener(WORKSPACE_VIEW_PENDING_EVENT, onView);
      window.removeEventListener('popstate', onPop);
    };
  }, [employeeId, viewKey, watchViews, viewScope]);
  if (pending !== null) {
    return (
      <div role="status" aria-live="polite" aria-busy="true" data-testid="leave-management-switching" className="space-y-2" style={{ minHeight: pending }}>
        <span className="text-sm text-muted-foreground">{loadingLabel}</span>
        <div aria-hidden className="h-4 w-2/3 animate-pulse rounded bg-muted/70 motion-reduce:animate-none" />
        <div aria-hidden className="h-4 w-1/2 animate-pulse rounded bg-muted/50 motion-reduce:animate-none" />
      </div>
    );
  }
  return <div key={shown} ref={content}>{children}</div>;
}

/** Tell the guards a change of view is on its way (the workspace's own controls: tab, leave year, leave type). */
export function announceWorkspaceView(key: string, scope?: string) {
  window.dispatchEvent(new CustomEvent<WorkspaceViewPendingDetail>(WORKSPACE_VIEW_PENDING_EVENT, { detail: scope ? { key, scope } : { key } }));
}

/**
 * e69ea031 — a link that changes one view of the workspace (View details, Back to Overview): it tells that view's
 * guard first, so the previous leave type's details are never on screen under the next one's heading.
 */
export function WorkspaceViewLink({
  href,
  viewKey,
  scope,
  className,
  scroll,
  children,
  ...rest
}: {
  href: string;
  viewKey: string;
  scope: string;
  className?: string;
  /** 6da9ffc4 — false keeps the page where it is (the Details drawer opens over the overview). */
  scroll?: boolean;
  children: ReactNode;
  id?: string;
  'aria-label'?: string;
  'aria-current'?: 'true';
  'aria-haspopup'?: 'dialog';
  'data-testid'?: string;
  'data-leave-type-id'?: string;
}) {
  return (
    <Link href={href} className={className} {...(scroll === false ? { scroll: false } : {})} onClick={() => announceWorkspaceView(viewKey, scope)} {...rest}>
      {children}
    </Link>
  );
}

export type WorkspaceTab = { key: string; label: string; href: string; viewKey: string };

/** The tabs. Links (each tab has its own address, so a tab survives a reload and a change of employee). */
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

/**
 * faec69d3 — THE LEAVE YEAR SELECTOR above the overview. A plain GET form (it works without script, as My Leave's
 * does): its choices are the years `offeredLeaveYears` offered, and it carries the employee, tab and panel search as
 * hidden fields so choosing a year changes nothing else. With script, choosing a year navigates at once and tells
 * the guard first, so the previous year's figures are never on screen beside the new year's heading.
 */
export function LeaveYearSelect({
  action,
  hidden,
  years,
  selected,
  label,
  applyLabel,
  viewKeyFor,
}: {
  action: string;
  hidden: Record<string, string>;
  years: number[];
  selected: number;
  label: string;
  applyLabel: string;
  /** The tab content's view key for a year (the guard compares it with what it is showing). */
  viewKeyFor: Record<string, string>;
}) {
  const router = useRouter();
  const go = (year: string) => {
    if (year === String(selected)) return;
    const qs = new URLSearchParams(hidden);
    qs.set('leaveYear', year);
    announceWorkspaceView(viewKeyFor[year] ?? year);
    router.push(`${action}?${qs.toString()}`, { scroll: false });
  };
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    go(String(new FormData(event.currentTarget).get('leaveYear') ?? ''));
  };
  return (
    <form method="GET" action={action} onSubmit={onSubmit} className="flex items-center gap-1.5" data-testid="leave-management-year">
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <label htmlFor="leave-management-year" className="text-xs text-muted-foreground">{label}</label>
      <select
        id="leave-management-year"
        name="leaveYear"
        defaultValue={String(selected)}
        onChange={(event) => go(event.currentTarget.value)}
        className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
      >
        {years.map((y) => <option key={y} value={String(y)}>{y}</option>)}
      </select>
      <button
        type="submit"
        className="h-9 rounded-md border border-input bg-background px-3 text-xs font-medium text-foreground hover:bg-muted dark:hover:bg-muted/40"
      >
        {applyLabel}
      </button>
    </form>
  );
}
