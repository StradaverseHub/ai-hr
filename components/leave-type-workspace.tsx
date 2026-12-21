'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDown, PanelLeftClose, PanelLeftOpen, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LEAVE_COLORS, LEAVE_ICONS, isLeaveColorToken, isLeaveIconKey } from '@/lib/leave-visual';
import { matchesLeaveTypeSearch } from '@/lib/leave-type-search';
import { LeaveTypeAddDialog } from './leave-type-add-dialog';
import { LeaveTypeUnsavedContext, type LeaveTypeUnsavedReporter } from './leave-type-unsaved';
import { Button, inputCls } from './ui';
import { ConfirmDialog } from './ui/confirm-submit';

/** One row of the internal left panel — the identity + visual config the list entry renders. */
export type LeaveTypeWorkspaceItem = {
  id: string;
  name: string;
  code: string;
  /** Archived — shown to HR as a REMOVED leave type (a32e894e): off the list and the apply screens, history kept. */
  archived: boolean;
  /** Visual config (639fdf77): colour token + icon key for the list entry's dot/icon. null = default. */
  color: string | null;
  icon: string | null;
  /**
   * r224 — "this leave type's entitlement tables reach nobody", as a SHORT TRANSLATED STRING prepared by
   * the server page, or null when there is nothing to say.
   *
   * ⚠️ IT IS A STRING, NOT A BOOLEAN, and that is the boundary rule rather than a style choice: this is a
   * client component and the page that mounts it is a server one, so a flag would force this file to own a
   * second copy of the wording and a `useTranslations` for a namespace it otherwise never reads. Only plain
   * data crosses (test/server-client-boundary.test.ts).
   *
   * WHY IT IS ON THE LIST AT ALL. The finding itself has been derived since r209 and rendered inside each
   * type's own Entitlement step — which is precisely the reporter's complaint: nine of eleven leave types
   * were reaching nobody and you had to open each one, on the right step, to find out. The list is the one
   * surface where every type is visible at once, so this is where "which of these is not working" belongs.
   */
  alert?: string | null;
};

/** 808b50ea — where the rail's folded state is remembered (this browser only). */
export const RAIL_FOLDED_KEY = 'leaveTypeRailFolded';

/**
 * Leave Type configuration workspace (feedback c979aa8b): an internal LEFT PANEL listing every leave type
 * (colour dot / icon + name, selected one highlighted via the sidebar's aria-current + accent pattern,
 * components/sidebar.tsx) beside a RIGHT workspace showing the selected type's step-flow configuration
 * panel.
 *
 * a32e894e Stage 1 (owner-approved plan) — NO GROUPING. 030d6d8d's four category groups are gone: the rail is one
 * A–Z list of the active leave types under ONE "+ Add New Leave". The removed (archived) leave types are not on the
 * list; a "Removed leave types (n)" link at its foot opens them, and selecting one opens its panel, whose Restore
 * brings it back. a3411394's findability holds: the link is on the screen whenever a type has been removed, with its
 * count, and each removed row says so in words.
 *
 * Add New Leave (8cc268c4, components/leave-type-add-dialog.tsx): the button opens the pop-up OVER the current view.
 * The dialog body is the SAME server-rendered create form passed in via `addForm`; its Cancel button reads the
 * dialog. Save posts createLeaveTypeAction, whose redirect carries #type-<new id>: the hash effect below then selects
 * the new type AND closes the dialog.
 *
 * `panels` is a server-rendered slot map (id → that type's <LeaveTypePanel>, actions bound server-side) —
 * only the SELECTED panel mounts, so switching types is pure client state: no page reload, no nested tabs.
 *
 * Selection state + URL: the hash `#type-<id>` stays the deep-link contract (feedback 097de541 — the Leave
 * Types tab's Edit links, and the stay-on-save redirect's anchor, app/admin/actions.ts) — the workspace
 * selects the targeted type on mount and on hashchange, opens the removed list when the type is a removed one, and
 * writes the hash back via history.replaceState on selection so the current choice
 * survives the stay-on-save redirect. Default selection: first type.
 *
 * Mobile: the left panel collapses to a dropdown (a <select>: the active types, then an <optgroup> of the removed
 * ones) beside the one Add button.
 *
 * List display (feedback 1bd9a911): `items` arrives already ordered by the server page (active types first, then
 * the removed ones, each A–Z) — this component keeps that order and never re-sorts it. On desktop the
 * rail stays in view beside the panel while it scrolls (sticky), with its own scrollbar when it is taller than
 * the window, and the selected row is scrolled into view within it (deep link / just-added type).
 *
 * 5bd47b9c stage 1 (owner-approved plan) — THE SCREEN FRAME, on large screens (lg+; narrower keeps the layout above):
 *   · the workspace fills the space the page leaves it; the rail and the panel each scroll on their own, so the
 *     page itself does not scroll (the rail's sticky/max-height trick is for md only);
 *   · a search box at the top of the rail filters the types by name or code (case- and accent-insensitive); while
 *     searching, removed types that match are listed too, under their heading;
 *   · a dot marks the type with unsaved changes (reported by its tabs through LeaveTypeUnsavedContext);
 *   · choosing another type, or following a link off the page, while it holds unsaved changes asks "Leave without
 *     saving?" — Stay keeps the edits; closing or reloading the tab gets the browser's own warning.
 *
 * 808b50ea (owner-approved plan) — THE RAIL FOLDS AWAY, from tablet width up (phones already have the drop-down). The
 * button beside the search folds the list to a narrow strip naming the selected leave type, and the panel beside it
 * takes the width it gave up. Clicking the strip, or its button, opens the list again. The choice is remembered in
 * this browser (RAIL_FOLDED_KEY). Folding only hides the list: selection, the hash, search and the unsaved-changes
 * guard are unchanged, and the global menu is not touched.
 */
export function LeaveTypeWorkspace({
  items,
  panels,
  addForm,
  sharedGroups,
}: {
  items: LeaveTypeWorkspaceItem[];
  panels: Record<string, ReactNode>;
  addForm: ReactNode;
  /** r88 1ef1cf95 — the Shared Leave Group manager, mounted at the foot of the type rail because that is the
   *  level a group is defined at: a group names leave types, not a benefit scheme. A slot rather than a direct
   *  import so this workspace keeps knowing nothing about server actions. Optional: hosts that render the
   *  workspace without the manager (none today) simply omit it. */
  sharedGroups?: ReactNode;
}) {
  const t = useTranslations('admin.leave');
  const railId = useId();
  const [selected, setSelected] = useState<string>(items[0]?.id ?? '');
  // 8cc268c4 — the Add New Leave dialog. One dialog for every trigger, so the hash effect can close it after a save.
  const [addOpen, setAddOpen] = useState(false);
  // a32e894e — the "Removed leave types" list at the rail's foot: closed until opened (or a removed type is linked to).
  const [removedOpen, setRemovedOpen] = useState(false);
  // 1bd9a911 — the rail's scroll area. Kept so the highlighted row can be revealed inside it.
  const railRef = useRef<HTMLDivElement | null>(null);
  // 5bd47b9c — the rail search, the per-type unsaved counts its tabs report, and the switch/leave waiting on a
  // "Leave without saving?" answer.
  const [query, setQuery] = useState('');
  const [unsaved, setUnsaved] = useState<Record<string, number>>({});
  const [pending, setPending] = useState<{ kind: 'type'; id: string } | { kind: 'href'; href: string } | null>(null);
  const report = useCallback((typeId: string, changed: number) => {
    setUnsaved((prev) => ((prev[typeId] ?? 0) === changed ? prev : { ...prev, [typeId]: changed }));
  }, []);
  const reporter = useMemo<LeaveTypeUnsavedReporter>(() => ({ report }), [report]);
  const hasUnsaved = Object.values(unsaved).some((n) => n > 0);
  // Set once the administrator has answered "Leave without saving", so the browser does not ask a second time.
  const leaving = useRef(false);
  // 808b50ea — the rail folded away to a narrow strip (tablet width and up), so the settings take the full width. A
  // per-browser UI preference, remembered in localStorage: not a business fact, never sent to the server.
  const navId = `${railId}-nav`;
  const [railFolded, setRailFolded] = useState(false);
  useEffect(() => {
    try {
      if (window.localStorage.getItem(RAIL_FOLDED_KEY) === '1') setRailFolded(true);
    } catch {
      /* storage unavailable ⇒ the list starts open */
    }
  }, []);
  const foldRail = (folded: boolean) => {
    setRailFolded(folded);
    try {
      window.localStorage.setItem(RAIL_FOLDED_KEY, folded ? '1' : '0');
    } catch {
      /* storage write blocked ⇒ the fold still works, it is simply not remembered */
    }
  };

  // Hash deep-link (#type-<id>): select the targeted type on mount and on later hashchange. After a create, the
  // action's redirect lands here with the NEW id — `items` gains the type, the key changes, the effect re-runs, and
  // the new type is selected while the Add dialog closes (8cc268c4's "save selects the new type" promise).
  // a32e894e — the key pairs each id with whether it is removed, so a deep link to a removed type (every stay-on-save
  // redirect, the Delete confirmation's return) opens the removed list.
  const itemsKey = items.map((i) => `${i.id}:${i.archived ? 'removed' : 'active'}`).join(',');
  useEffect(() => {
    const stateById = new Map(
      (itemsKey === '' ? [] : itemsKey.split(',')).map((entry) => {
        const at = entry.lastIndexOf(':');
        return [entry.slice(0, at), entry.slice(at + 1)] as const;
      }),
    );
    const applyHash = () => {
      const m = window.location.hash.match(/^#type-(.+)$/);
      const state = m ? stateById.get(m[1]) : undefined;
      if (m && state) {
        setSelected(m[1]);
        setAddOpen(false);
        if (state === 'removed') setRemovedOpen(true);
      }
    };
    applyHash();
    window.addEventListener('hashchange', applyHash);
    return () => window.removeEventListener('hashchange', applyHash);
  }, [itemsKey]);

  // 1bd9a911 — keep the selected type visible inside the rail: a type reached via the #type-<id> deep link or
  // created just now can sit below its fold. block:'nearest' scrolls the rail the minimum amount and is a no-op
  // when the row is already visible, so ordinary clicks never jump.
  useEffect(() => {
    railRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected, removedOpen]);

  const choose = (next: string) => {
    setSelected(next);
    // Keep the URL's #type-<id> in sync (replaceState — no navigation, no history spam) so reloads and the
    // stay-on-save redirect land back on the same type.
    try {
      const url = new URL(window.location.href);
      url.hash = `type-${next}`;
      window.history.replaceState(null, '', url.toString());
    } catch {
      /* URL/history unavailable ⇒ selection still works, just not deep-linkable */
    }
  };

  // 5bd47b9c — choosing another type unmounts the open one's tabs, and its unsaved edits with them: ask first.
  const select = (next: string) => {
    if (next !== selected && (unsaved[selected] ?? 0) > 0) setPending({ kind: 'type', id: next });
    else choose(next);
  };

  // 5bd47b9c — leaving the page with unsaved changes: the browser's own prompt on close/reload, and ours on a link
  // inside the app (a client navigation never fires beforeunload).
  useEffect(() => {
    if (!hasUnsaved) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (leaving.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const anchor = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor || (anchor.target && anchor.target !== '_self') || anchor.hasAttribute('download')) return;
      let url: URL;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      event.preventDefault();
      event.stopPropagation();
      setPending({ kind: 'href', href: url.pathname + url.search + url.hash });
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [hasUnsaved]);

  const openAdd = () => setAddOpen(true);

  // a32e894e — one A–Z list (the server's order, never re-sorted here), then the removed types.
  const active = items.filter((i) => !i.archived);
  const removed = items.filter((i) => i.archived);
  // 5bd47b9c — while searching, the matches only; removed types that match are listed too, under their heading.
  const searching = query.trim() !== '';
  const shownActive = searching ? active.filter((item) => matchesLeaveTypeSearch(item, query)) : active;
  const shownRemoved = searching ? removed.filter((item) => matchesLeaveTypeSearch(item, query)) : removed;
  const removedListId = `${railId}-removed`;

  const row = (item: LeaveTypeWorkspaceItem) => {
    const active = selected === item.id;
    const Icon = item.icon && isLeaveIconKey(item.icon) ? LEAVE_ICONS[item.icon].Icon : null;
    const colorCls =
      item.color && isLeaveColorToken(item.color)
        ? `${LEAVE_COLORS[item.color].bg} ${LEAVE_COLORS[item.color].text}`
        : 'bg-muted text-muted-foreground';
    return (
      <li key={item.id}>
        <button
          type="button"
          onClick={() => select(item.id)}
          aria-current={active ? 'true' : undefined}
          className={cn(
            'flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors',
            active
              ? 'bg-accent font-medium text-accent-foreground'
              : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
            item.archived && 'opacity-60',
          )}
        >
          <span
            className={cn(
              'flex size-6 shrink-0 items-center justify-center rounded-full',
              colorCls,
            )}
            aria-hidden
          >
            {Icon ? (
              <Icon className="size-3.5" aria-hidden />
            ) : (
              <span className="size-2 rounded-full bg-current opacity-70" aria-hidden />
            )}
          </span>
          <span className="min-w-0 flex-1 truncate">{item.name}</span>
          {(unsaved[item.id] ?? 0) > 0 ? (
            <span data-testid="leave-type-unsaved-dot" className="size-2 shrink-0 rounded-full bg-amber-500" title={t('workspaceUnsavedDot')}>
              <span className="sr-only">{t('workspaceUnsavedDot')}</span>
            </span>
          ) : null}
          {/* a3411394 — the state, in words, on the row. The dimming stays (it is still a useful secondary
              cue) but it was the ONLY cue, and "a little lighter than the rest" is not something a reader can
              look for. Same message key and same treatment as the panel header's badge (leave-type-tabs.tsx),
              so the rail and the open type say one word. */}
          {item.archived ? (
            <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
              {t('removedBadge')}
            </span>
          ) : null}
          {/* r224 — the flag, on the row. Amber rather than red: the leave type is misconfigured,
              not broken, and red is already spoken for by the blocking findings inside the step. */}
          {item.alert ? (
            <span
              className="shrink-0 rounded-full border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
              title={item.alert}
            >
              {item.alert}
            </span>
          ) : null}
        </button>
      </li>
    );
  };

  return (
    <LeaveTypeUnsavedContext.Provider value={reporter}>
    <div className="flex flex-col gap-4 p-4 md:flex-row lg:min-h-0 lg:flex-1 lg:overflow-hidden">
      {/* Mobile: the left panel collapses to a dropdown of the types + the Add button opening the dialog. */}
      <div className="flex flex-col gap-2 md:hidden">
        <div className="flex items-center gap-2">
          <label className="min-w-0 flex-1">
            <span className="sr-only">{t('workspaceTypeListLabel')}</span>
            <select
              value={selected}
              onChange={(e) => select(e.target.value)}
              aria-label={t('workspaceTypeListLabel')}
              className={`${inputCls} w-full`}
            >
              {/* a32e894e — the active types A–Z, then the removed ones in their own <optgroup>. The mobile control is a
                  native <select>, which can hold no badge — the alert and the removed state (a3411394) ride in the
                  option text so the dropdown says the same thing the desktop list does. */}
              {active.map((item) => (
                <option key={item.id} value={item.id}>
                  {[item.name, item.alert].filter(Boolean).join(' — ')}
                </option>
              ))}
              {removed.length > 0 ? (
                <optgroup label={t('workspaceRemovedLink', { count: removed.length })}>
                  {removed.map((item) => (
                    <option key={item.id} value={item.id}>
                      {[item.name, t('removedBadge'), item.alert].filter(Boolean).join(' — ')}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
          </label>
          <Button type="button" size="sm" variant="outline" onClick={openAdd}>
            {t('addNewLeave')}
          </Button>
          {sharedGroups}
        </div>
      </div>

      {/* 808b50ea — the folded rail: a narrow strip naming the selected type. The strip and its button open the list. */}
      {railFolded ? (
        <nav
          id={navId}
          aria-label={t('workspaceTypeListLabel')}
          data-testid="leave-type-rail-folded"
          className="hidden w-11 shrink-0 flex-col items-center gap-2 md:sticky md:top-4 md:flex md:max-h-[calc(100vh-2rem)] md:self-start lg:static lg:max-h-none lg:min-h-0 lg:self-stretch"
        >
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => foldRail(false)}
            aria-expanded={false}
            aria-controls={navId}
            aria-label={t('workspaceRailExpand')}
            title={t('workspaceRailExpand')}
            data-testid="leave-type-rail-toggle"
            className="size-8 p-0"
          >
            <PanelLeftOpen aria-hidden className="size-4" />
          </Button>
          <button
            type="button"
            onClick={() => foldRail(false)}
            title={t('workspaceRailExpand')}
            data-testid="leave-type-rail-strip"
            className="min-h-0 flex-1 rounded-md px-1 py-2 text-xs font-medium text-muted-foreground transition-colors [writing-mode:vertical-rl] hover:bg-accent/60 hover:text-foreground"
          >
            <span className="line-clamp-1">{items.find((i) => i.id === selected)?.name ?? t('workspaceTypeListLabel')}</span>
          </button>
        </nav>
      ) : (
      /* Desktop: the internal left panel — the one A–Z list under one Add New Leave, then the removed types. It
         stays in view (sticky) while the panel beside it scrolls through the steps. */
      <nav
        id={navId}
        aria-label={t('workspaceTypeListLabel')}
        className="hidden w-56 shrink-0 flex-col gap-3 md:sticky md:top-4 md:flex md:max-h-[calc(100vh-2rem)] md:self-start lg:static lg:max-h-none lg:min-h-0 lg:self-stretch"
      >
        {/* 5bd47b9c — search by name or code; 808b50ea — beside it, the button that folds the list away. */}
        <div className="flex shrink-0 items-center gap-1">
        <label className="relative block min-w-0 flex-1">
          <span className="sr-only">{t('workspaceSearchLabel')}</span>
          <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('workspaceSearchPlaceholder')}
            aria-label={t('workspaceSearchLabel')}
            data-testid="leave-type-search"
            className={`${inputCls} w-full pl-8`}
          />
        </label>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => foldRail(true)}
          aria-expanded
          aria-controls={navId}
          aria-label={t('workspaceRailCollapse')}
          title={t('workspaceRailCollapse')}
          data-testid="leave-type-rail-toggle"
          className="size-8 shrink-0 p-0"
        >
          <PanelLeftClose aria-hidden className="size-4" />
        </Button>
        </div>
        {/* a32e894e — the ONE "+ Add New Leave". */}
        <Button type="button" size="sm" variant="outline" onClick={openAdd} data-testid="leave-type-add" className="shrink-0 justify-start">
          {t('addNewLeave')}
        </Button>
        <div ref={railRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          {searching && shownActive.length === 0 && shownRemoved.length === 0 ? (
            <p role="status" className="px-1 py-2 text-xs text-muted-foreground">{t('workspaceSearchNoMatch')}</p>
          ) : null}
          <ul data-testid="leave-type-list" className="space-y-1">{shownActive.map(row)}</ul>
          {/* a32e894e — "Removed leave types (n)": the deleted types whose history is kept. Opening one shows its panel,
              whose Restore brings it back. Shown while searching only when a removed type matches. */}
          {removed.length > 0 && (!searching || shownRemoved.length > 0) ? (
            <div className="border-t border-border pt-2">
              <button
                type="button"
                onClick={() => setRemovedOpen((open) => !open)}
                disabled={searching}
                aria-expanded={searching || removedOpen}
                aria-controls={removedListId}
                data-testid="leave-type-removed-toggle"
                className="flex w-full items-center gap-1 rounded-md px-1 py-1 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground hover:underline"
              >
                <ChevronDown className={cn('size-3.5 shrink-0 transition-transform', !(searching || removedOpen) && '-rotate-90')} aria-hidden />
                <span className="min-w-0 flex-1">{t('workspaceRemovedLink', { count: removed.length })}</span>
              </button>
              {searching || removedOpen ? (
                <ul id={removedListId} data-testid="leave-type-removed-list" className="mt-1 space-y-1">
                  {shownRemoved.map(row)}
                </ul>
              ) : null}
            </div>
          ) : null}
        </div>
        {/* r88 1ef1cf95 — Shared Leave Groups sits at the foot of the type list: a leave-TYPE-level structural
            action, and a group is defined over these very types. */}
        {sharedGroups ? <div className="mt-auto flex flex-col gap-2">{sharedGroups}</div> : null}
      </nav>
      )}

      {/* Right workspace: the selected type's step-flow panel — never swapped for the add form (8cc268c4). */}
      <div className="min-w-0 flex-1 md:border-l md:border-border md:pl-4 lg:flex lg:min-h-0 lg:flex-col lg:overflow-hidden">
        {panels[selected] ?? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t('noLeaveTypes')}</p>
        )}
      </div>

      {/* 8cc268c4 — the Add New Leave pop-up. A successful save is dismissed by the redirect's #type-<id> via the hash
          effect above. */}
      <LeaveTypeAddDialog open={addOpen} onOpenChange={setAddOpen} form={addForm} />

      {/* 5bd47b9c — "Leave without saving?": Stay keeps the edits where they are; Leave goes on without them. */}
      {pending ? (
        <ConfirmDialog
          variant="default"
          title={t('workspaceLeaveUnsavedTitle')}
          description={t('workspaceLeaveUnsavedDescription')}
          confirmLabel={t('workspaceLeaveUnsavedLeave')}
          cancelLabel={t('workspaceLeaveUnsavedStay')}
          onConfirm={() => {
            const next = pending;
            setPending(null);
            if (next.kind === 'type') choose(next.id);
            // A full navigation: the edits are being left behind on purpose, and the page's own router is not
            // reachable from this shared component.
            else {
              leaving.current = true;
              window.location.assign(next.href);
            }
          }}
          onCancel={() => setPending(null)}
        />
      ) : null}
    </div>
    </LeaveTypeUnsavedContext.Provider>
  );
}
