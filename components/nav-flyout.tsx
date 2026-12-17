'use client';

import Link from '@/components/intent-link';
import { Fragment, useEffect, useRef, type Ref } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronRight, X, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ApprovalCountBadge } from '@/components/approval-count-badge';
import { NavigationSubmenus, submenuHeading } from '@/components/navigation-submenus';
import type { NavHoverRegion, NavTriggerHandlers } from '@/components/nav-hover';

/**
 * Flyout navigation for modules with sub-items (fdc20776 — replaces the accordion in
 * nav-collapsible-group.tsx). Two pieces, both owned by the sidebar:
 *
 *  - `NavFlyout`   — the parent row rendered INSIDE the rail: a button (icon + label + right
 *    chevron) that opens/closes the panel. No in-place expansion, so the rail keeps a constant
 *    height regardless of how many sub-items a module has.
 *  - `NavFlyoutPanel` — the full-height card rendered BESIDE the rail (a DOM sibling of the
 *    aside, since the aside is overflow-hidden), listing only the open module's sub-items.
 *
 * Single-open behaviour, dismissal and positioning are the sidebar's concern (it owns the
 * `openKey` state and the wrapper the panel anchors to); this file is presentational plus the
 * shared query-aware active predicates.
 *
 * Dismissal uses the repo's popover idiom, NOT a document click listener: a fixed inset-0
 * backdrop (language-switcher.tsx / company-switcher.tsx pattern). The rail sits ABOVE the
 * backdrop (z-50 vs z-40) so clicking another module swaps the panel in a single click — no
 * close-then-reopen race between an outside-click listener and the trigger's own onClick.
 *
 * Board 7c0525d3 — WHEN a panel opens and closes is the shared hover controller's concern
 * (components/nav-hover.ts): a panel a MOUSE opened has no backdrop and does not take focus, so the
 * first click outside reaches its target; keyboard and touch panels keep the backdrop and the focus.
 */

export type FlyoutChild = {
  submenuKey?: string;
  submenuHeadingKey?: string;
  pendingCount?: number;
  sectionKey?: string;
  navigationHref?: string;
  href: string;
  labelKey: string;
  icon: LucideIcon;
  tour?: string;
};

/**
 * Query-aware active predicate. usePathname excludes the query string, so a plain
 * `pathname === href` can never match an href like `/reports?cat=leave` — split each href on
 * the `?`: the path part must match the pathname (exact or segment prefix), and every query
 * param the href carries (e.g. `cat`) must be present with the same value in the current
 * search string.
 */
export function isHrefActive(pathname: string, search: string, href: string): boolean {
  const [path, query] = href.split('?');
  const pathMatches =
    path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(`${path}/`);
  if (!pathMatches) return false;
  if (!query) return true;
  const want = new URLSearchParams(query);
  const have = new URLSearchParams(search);
  for (const [key, value] of want.entries()) {
    if (have.get(key) !== value) return false;
  }
  return true;
}

/**
 * 388e53c2 — the FLAT-ROW active predicate, for the two cases a segment-prefix match gets wrong.
 *
 * `isHrefActive` matches a prefix, which is exactly right for a parent row and exactly wrong for
 * `/leave`: every `/leave/*` screen is a different destination owned by a different row, so the prefix
 * lit "My Leave" while an administrator was reading somebody else's leave record. That was the
 * reporter's original complaint, and after the entry point moved it also lit TWO rows on
 * `/leave/tracker`.
 *
 * A row opts out with `exactHref`, and claims paths that are not below its own href with
 * `ownedSubpaths` — the two leave-inquiry screens kept their `/leave/*` addresses so saved links and
 * export links stay valid, so the row they are reached from has to claim them explicitly.
 *
 * NEITHER FLAG IS A PERMISSION. They decide highlighting only; `adminOnly` / `managerUp` are the gates.
 *
 * Exported (rather than living inside the sidebar) so the truth table can be driven through the real
 * function instead of a copy of it — a copied predicate passes its own test on the day it is written
 * and then drifts.
 */
export function isNavRowActive(
  pathname: string,
  search: string,
  row: { href: string; exactHref?: boolean; ownedSubpaths?: string[] },
): boolean {
  const own = row.exactHref
    ? pathname === row.href.split('?')[0]
    : isHrefActive(pathname, search, row.href);
  if (own) return true;
  return (row.ownedSubpaths ?? []).some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** A parent module is active when any child's PATH part matches the pathname — the query is
 *  deliberately ignored so e.g. Reports lights up on /reports whatever category is shown. */
export const isParentActive = (pathname: string, hrefs: string[]): boolean =>
  hrefs.some((href) => {
    const path = href.split('?')[0];
    return path === '/' ? pathname === '/' : pathname === path || pathname.startsWith(`${path}/`);
  });

/** Parent row inside the rail. Renders in both rail widths — in the collapsed (icon-only) rail
 *  the icon opens the same panel, replacing the old link-to-first-child shortcut, so admin-only
 *  sub-items stay reachable in slim mode. */
export function NavFlyout({
  labelKey,
  icon: ParentIcon,
  open,
  active,
  collapsed,
  rowBase,
  panelId,
  trigger,
  triggerRef,
  tour,
}: {
  /** Parent label key in the `nav` namespace (also the sidebar's `openKey` identity). */
  labelKey: string;
  icon: LucideIcon;
  /** Whether THIS module's panel is the open one (single-open state lives in the sidebar). */
  open: boolean;
  /** Whether any child route is the current one (query-insensitive; see isParentActive). */
  active: boolean;
  /** Whole-rail icon-only mode. */
  collapsed: boolean;
  /** Shared row base class from the sidebar so this matches the flat rows visually. */
  rowBase: string;
  /** id of the panel this trigger controls (aria-controls). */
  panelId: string;
  /** Board 7c0525d3 — open / toggle on pointer and keyboard, from the shared controller (components/nav-hover.ts). */
  trigger: NavTriggerHandlers;
  /** Registered with the sidebar so Escape can return focus here. */
  triggerRef: Ref<HTMLButtonElement>;
  tour?: string;
}) {
  const t = useTranslations('nav');
  const label = t(labelKey);
  return (
    <button
      ref={triggerRef}
      data-tour={tour}
      type="button"
      {...trigger}
      aria-haspopup="true"
      aria-expanded={open}
      aria-controls={panelId}
      aria-label={label}
      title={collapsed ? label : undefined}
      className={cn(
        rowBase,
        collapsed ? 'size-11 justify-center' : 'w-full gap-3 px-3 py-2',
        active || open
          ? 'bg-accent font-medium text-accent-foreground'
          : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
      )}
    >
      <ParentIcon className={cn('size-[20px] shrink-0', active && 'text-primary')} strokeWidth={2} />
      {!collapsed && (
        <>
          <span className="truncate text-sm">{label}</span>
          <ChevronRight
            className="ml-auto size-4 shrink-0 text-muted-foreground/70"
            strokeWidth={2}
            aria-hidden
          />
        </>
      )}
    </button>
  );
}

/** The flyout card beside the rail, plus its dismissal backdrop. Mounted only while open. */
export function NavFlyoutPanel({
  labelKey,
  items,
  isActive,
  rowBase,
  panelId,
  onClose,
  onEscape,
  layout = 'overlay',
  mouseOpened = false,
  region,
  className,
}: {
  labelKey: string;
  /** Already permission-filtered children, in display order. */
  items: FlyoutChild[];
  /** Query-aware active predicate shared with the sidebar. */
  isActive: (href: string) => boolean;
  rowBase: string;
  panelId: string;
  /** Close paths: pick an item, click the backdrop. */
  onClose: () => void;
  /** Escape: close AND return focus to the trigger (the sidebar owns the trigger ref). */
  onEscape: () => void;
  layout?: 'overlay' | 'atelier';
  /** Board 7c0525d3 — opened by a mouse: no backdrop (the first outside click lands) and no focus move. */
  mouseOpened?: boolean;
  /** Board 7c0525d3 — the panel is half of the hover region (components/nav-hover.ts). */
  region?: NavHoverRegion;
  /** Extra classes merged over the panel's own (Classic: the offset beside a peeking rail). */
  className?: string;
}) {
  const t = useTranslations('nav');
  const common = useTranslations('common');
  const label = t(labelKey);
  const firstLinkRef = useRef<HTMLAnchorElement | null>(null);
  const panelClass = layout === 'atelier' ? 'atelier-flyout z-50 flex min-h-0 flex-col overflow-hidden px-3 py-4' : 'fixed inset-0 z-50 flex w-full flex-col overflow-hidden rounded-[1.25rem] sm:absolute sm:inset-auto sm:bottom-0 sm:left-[calc(100%+0.75rem)] sm:top-0 sm:w-64 border border-border bg-sidebar px-3 py-4 shadow-[var(--shadow-card)] lg:left-[calc(100%+1rem)]';

  // The panel is a DOM sibling of the aside, so programmatic focus keeps the keyboard flow
  // coherent: focus lands on the first sub-item on open; Escape returns it to the trigger.
  // Board 7c0525d3: not for a mouse — the pointer is already where the person is looking.
  useEffect(() => {
    if (!mouseOpened) firstLinkRef.current?.focus();
  }, [mouseOpened]);

  // Close on Escape (filter-panel.tsx pattern: the component is mounted only while open, so the
  // listener exists only while open and is removed on close/unmount).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onEscape();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onEscape]);

  return (
    <>
      {/* b953a339: Atelier's panel floats over the page (positioned in app/atelier.css) instead of taking
          width from it, exactly as the overlay layout below does. */}
      {/* Backdrop dismissal (language-switcher.tsx idiom). The rail is raised to z-50 by the
          sidebar while open, so its rows stay clickable above this z-40 layer. A mouse-opened
          panel has none: an outside pointerdown closes it and the click still lands (nav-hover.ts). */}
      {!mouseOpened && <div className="fixed inset-0 z-40" onClick={onClose} />}
      {/* Phones replace the drawer with a viewport-bounded panel; wider screens keep the side flyout. */}
      <div
        id={panelId}
        aria-label={label}
        {...region}
        className={className ? cn(panelClass, className) : panelClass}
      >
        <div className={layout === 'atelier' ? 'mb-2 flex items-center justify-between gap-2 px-2 text-sm font-semibold' : 'flex items-center justify-between gap-2 px-3 pb-2 pt-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground/80'}>
          <span>{label}</span>
          <button type="button" onClick={onEscape} aria-label={common('close')} className={layout === 'atelier' ? 'inline-flex size-9 shrink-0 items-center justify-center rounded-md hover:bg-accent' : 'inline-flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-accent sm:hidden'}><X aria-hidden className="size-4"/></button>
        </div>
        <nav aria-label={label} className="flex flex-1 flex-col gap-1 overflow-y-auto">
          {(() => { const renderChild = (child: FlyoutChild, i: number) => {
            const active = isActive(child.href);
            const ChildIcon = child.icon;
            const childLabel = t(child.labelKey);
            const caption = child.submenuKey ? submenuHeading(items, i) : child.sectionKey && child.sectionKey!==items[i-1]?.sectionKey ? child.sectionKey : undefined;
            return (
              <Fragment key={child.href}>
              {caption && (layout === 'atelier' ? <h3 className="atelier-subheading">{t(caption)}</h3> : <p className="mb-0 mt-3 px-3 text-xs font-medium text-muted-foreground">{t(caption)}</p>)}
              <Link
                prefetchOnIntentOnly
                key={child.href}
                ref={i === 0 ? firstLinkRef : undefined}
                href={child.navigationHref ?? child.href}
                data-tour={child.tour}
                aria-label={child.pendingCount ? `${childLabel}, ${t('approvalsCount',{count:child.pendingCount})}` : childLabel}
                aria-current={active ? 'page' : undefined}
                // Mandatory, not belt-and-braces: all Reports children share the /reports
                // pathname and differ only in the `cat` query param, so a usePathname effect
                // never fires when switching report categories — the click itself must close.
                onClick={onClose}
                className={cn(
                  rowBase,
                  'w-full gap-3 px-3 py-2',
                  active
                    ? 'bg-accent font-medium text-accent-foreground'
                    : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
                )}
              >
                <ChildIcon
                  className={cn('size-[18px] shrink-0', active && 'text-primary')}
                  strokeWidth={2}
                />
                <span className={child.submenuKey ? 'min-w-0 text-sm' : 'truncate text-sm'}>{childLabel}</span>
                {child.pendingCount!=null&&child.pendingCount>0&&<ApprovalCountBadge count={child.pendingCount} collapsed={false}/>}
              </Link>
              </Fragment>
            );
          }; return items.some(item => item.submenuKey)
            ? <NavigationSubmenus items={items} isActive={isActive} renderItem={renderChild} triggerClassName={rowBase}/>
            : items.map(renderChild); })()}
        </nav>
      </div>
    </>
  );
}
