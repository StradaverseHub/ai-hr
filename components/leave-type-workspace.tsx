'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { ChevronDown, PanelLeftClose, PanelLeftOpen, Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LEAVE_COLORS, LEAVE_ICONS, isLeaveColorToken, isLeaveIconKey } from '@/lib/leave-visual';
import { LEAVE_CATEGORIES, LEAVE_CATEGORY_LABEL_KEYS, type LeaveCategory } from '@/lib/leave-category';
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
  archived: boolean;
  /** 030d6d8d — the category the type was created in (lib/leave-category.ts): the rail group it is listed under
   *  while active, and the group it returns to when it is unarchived. */
  category: LeaveCategory;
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

/** A group of the type rail: one per category, in the panel's order, then the archived types (030d6d8d). */
type RailGroup = LeaveCategory | 'archived';
const groupOf = (item: LeaveTypeWorkspaceItem): RailGroup => (item.archived ? 'archived' : item.category);
/** The folded set with `group` unfolded (the same set when it already was, so React skips the render). */
const unfolded = (folded: ReadonlySet<RailGroup>, group: RailGroup): ReadonlySet<RailGroup> => {
  if (!folded.has(group)) return folded;
  const next = new Set(folded);
  next.delete(group);
  return next;
};

/** 808b50ea — where the rail's folded state is remembered (this browser only). */
export const RAIL_FOLDED_KEY = 'leaveTypeRailFolded';

/**
 * Leave Type configuration workspace (feedback c979aa8b): an internal LEFT PANEL listing every leave type
 * (colour dot / icon + name, selected one highlighted via the sidebar's aria-current + accent pattern,
 * components/sidebar.tsx) beside a RIGHT workspace showing the selected type's step-flow configuration
 * panel.
 *
 * Categories (board 030d6d8d): the rail is grouped by the four leave type categories in a fixed order
 * (lib/leave-category.ts), each group expanded when the screen opens, headed by its name and its count of active
 * types, and ending with its own "+ Add New Leave". A heading folds and unfolds its group (client state only).
 * Archived types sit in one trailing "Archived" group, folded by default, with its count; selecting one opens its
 * panel, whose Unarchive button returns it to the category it was created in. The category is never shown or
 * changed on the right-hand panel. This replaces a3411394's Active / Archived / All filter and the single Add
 * button; a3411394's findability holds: the archived group is on the screen whenever there is an archived type,
 * with its count, and each row still says "archived" in words.
 *
 * Add New Leave (8cc268c4, components/leave-type-add-dialog.tsx): each group's button opens the pop-up for that
 * category, titled "Add New Leave - <category>", OVER the current view. The dialog body is the SAME server-rendered
 * create form passed in via `addForm`; its hidden category field and its Cancel button read the dialog's context.
 * Save posts createLeaveTypeAction, whose redirect carries #type-<new id>: the hash effect below then selects the
 * new type in its group AND closes the dialog.
 *
 * `panels` is a server-rendered slot map (id → that type's <LeaveTypePanel>, actions bound server-side) —
 * only the SELECTED panel mounts, so switching types is pure client state: no page reload, no nested tabs.
 *
 * Selection state + URL: the hash `#type-<id>` stays the deep-link contract (feedback 097de541 — the Leave
 * Types tab's Edit links, and the stay-on-save redirect's anchor, app/admin/actions.ts) — the workspace
 * selects the targeted type on mount and on hashchange, unfolds the group that holds it (the Archived group for
 * an archived type), and writes the hash back via history.replaceState on selection so the current choice
 * survives the stay-on-save redirect. Default selection: first type.
 *
 * Mobile: the left panel collapses to a dropdown (a <select> with one <optgroup> per category, then Archived)
 * beside one Add button, whose dialog first asks which category to add the leave type to.
 *
 * List display (feedback 1bd9a911): `items` arrives already ordered by the server page (active types first, by
 * category, then archived, each A–Z) — this component groups that order and never re-sorts it. On desktop the
 * rail stays in view beside the panel while it scrolls (sticky), with its own scrollbar when it is taller than
 * the window, and the selected row is scrolled into view within it (deep link / just-added type).
 *
 * 5bd47b9c stage 1 (owner-approved plan) — THE SCREEN FRAME, on large screens (lg+; narrower keeps the layout above):
 *   · the workspace fills the space the page leaves it; the rail and the panel each scroll on their own, so the
 *     page itself does not scroll (the rail's sticky/max-height trick is for md only);
 *   · a search box at the top of the rail filters the types by name or code (case- and accent-insensitive); a
 *     group with no match is hidden while searching, and clearing the box brings back the groups as they were
 *     folded; group headings stay visible while their types scroll past;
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
  // 8cc268c4 — the Add New Leave dialog, and (030d6d8d) the category it adds to: a group's button sets it, the
  // phone's single button leaves it null so the dialog asks first. One dialog for every trigger, so the hash
  // effect can close it after a save.
  const [addOpen, setAddOpen] = useState(false);
  const [addCategory, setAddCategory] = useState<LeaveCategory | null>(null);
  // 030d6d8d — the folded groups. Every category opens expanded; the Archived group opens folded.
  const [folded, setFolded] = useState<ReadonlySet<RailGroup>>(() => new Set<RailGroup>(['archived']));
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

  const toggle = (group: RailGroup) =>
    setFolded((prev) => {
      const next = new Set(prev);
      if (next.has(group)) next.delete(group);
      else next.add(group);
      return next;
    });

  // Hash deep-link (#type-<id>): select the targeted type on mount and on later hashchange. After a create, the
  // action's redirect lands here with the NEW id — `items` gains the type, the key changes, the effect re-runs, and
  // the new type is selected while the Add dialog closes (8cc268c4's "save selects the new type" promise).
  // 030d6d8d — the key pairs each id with its group, so the effect can unfold the group that holds the target: a
  // deep link to an archived type (the Leave Types tab's Edit links, every stay-on-save redirect) opens Archived.
  const groupsKey = items.map((i) => `${i.id}:${groupOf(i)}`).join(',');
  useEffect(() => {
    const groupById = new Map(
      (groupsKey === '' ? [] : groupsKey.split(',')).map((entry) => {
        const at = entry.lastIndexOf(':');
        return [entry.slice(0, at), entry.slice(at + 1) as RailGroup] as const;
      }),
    );
    const applyHash = () => {
      const m = window.location.hash.match(/^#type-(.+)$/);
      const group = m ? groupById.get(m[1]) : undefined;
      if (m && group) {
        setSelected(m[1]);
        setAddOpen(false);
        setFolded((prev) => unfolded(prev, group));
      }
    };
    applyHash();
    window.addEventListener('hashchange', applyHash);
    return () => window.removeEventListener('hashchange', applyHash);
  }, [groupsKey]);

  // 1bd9a911 — keep the selected type visible inside the rail: a type reached via the #type-<id> deep link or
  // created just now can sit below its fold. block:'nearest' scrolls the rail the minimum amount and is a no-op
  // when the row is already visible, so ordinary clicks never jump.
  useEffect(() => {
    railRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [selected, folded]);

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

  const openAdd = (category: LeaveCategory | null) => {
    setAddCategory(category);
    setAddOpen(true);
  };

  // The groups, read off the one `items` array in the order the server put it in. Nothing is re-sorted here.
  const groups: { key: RailGroup; label: string; rows: LeaveTypeWorkspaceItem[] }[] = [
    ...LEAVE_CATEGORIES.map((category) => ({
      key: category,
      label: t(LEAVE_CATEGORY_LABEL_KEYS[category]),
      rows: items.filter((i) => !i.archived && i.category === category),
    })),
    { key: 'archived' as const, label: t('workspaceArchivedGroup'), rows: items.filter((i) => i.archived) },
  ];
  // Every category is listed, even with no type yet (its Add button is how the first one is made). The Archived
  // group is listed whenever there is an archived type.
  const railGroups = groups.filter((g) => g.key !== 'archived' || g.rows.length > 0);
  // 5bd47b9c — while searching, only the groups holding a match, each showing its matches (whatever its fold).
  const searching = query.trim() !== '';
  const shownGroups = searching
    ? railGroups
        .map((g) => ({ ...g, rows: g.rows.filter((item) => matchesLeaveTypeSearch(item, query)) }))
        .filter((g) => g.rows.length > 0)
    : railGroups;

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
              {t('archivedBadge')}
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
              {/* 030d6d8d — one <optgroup> per category with a type, then Archived: the rail's groups. */}
              {groups
                .filter((g) => g.rows.length > 0)
                .map((g) => (
                  <optgroup key={g.key} label={g.label}>
                    {g.rows.map((item) => (
                      /* The mobile control is a native <select>, which can hold no badge — the alert and the
                         archived state (a3411394) ride in the option text so the dropdown says the same thing
                         the desktop list does. `opacity-60` cannot cross into an <option> at all. */
                      <option key={item.id} value={item.id}>
                        {[item.name, item.archived ? t('archivedBadge') : null, item.alert]
                          .filter(Boolean)
                          .join(' — ')}
                      </option>
                    ))}
                  </optgroup>
                ))}
            </select>
          </label>
          {/* 030d6d8d — one button for the phone; its dialog asks which category first. */}
          <Button type="button" size="sm" variant="outline" onClick={() => openAdd(null)}>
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
      {/* Desktop: the internal left panel — the category groups, each with its Add New Leave, then Archived. It
          stays in view (sticky) while the panel beside it scrolls through the steps. */}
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
        <div ref={railRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
          {searching && shownGroups.length === 0 ? (
            <p role="status" className="px-1 py-2 text-xs text-muted-foreground">{t('workspaceSearchNoMatch')}</p>
          ) : null}
          {shownGroups.map((g) => {
            const open = searching || !folded.has(g.key);
            const listId = `${railId}-${g.key}`;
            // The category a group's Add New Leave creates in; the Archived group has none (a type is added to a
            // category, never to the archive).
            const addTo = g.key === 'archived' ? null : g.key;
            return (
              <div key={g.key} role="group" aria-label={g.label}>
                <h3 className="sticky top-0 z-10 bg-card">
                  <button
                    type="button"
                    onClick={() => toggle(g.key)}
                    disabled={searching}
                    aria-expanded={open}
                    aria-controls={listId}
                    className="flex w-full items-center gap-1 rounded-md px-1 py-1 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground transition-colors hover:text-foreground"
                  >
                    <ChevronDown className={cn('size-3.5 shrink-0 transition-transform', !open && '-rotate-90')} aria-hidden />
                    <span className="min-w-0 flex-1">{t('workspaceGroupHeading', { group: g.label, count: g.rows.length })}</span>
                  </button>
                </h3>
                {open ? (
                  <div id={listId}>
                    <ul className="mt-1 space-y-1">{g.rows.map(row)}</ul>
                    {addTo ? (
                      <button
                        type="button"
                        onClick={() => openAdd(addTo)}
                        className="mt-1 w-full rounded-md px-3 py-1.5 text-left text-xs font-medium text-primary transition-colors hover:bg-accent/60 hover:underline"
                      >
                        {t('addNewLeave')}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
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

      {/* 8cc268c4 / 030d6d8d — the Add New Leave pop-up, for the category whose button opened it. A successful save
          is dismissed by the redirect's #type-<id> via the hash effect above. */}
      <LeaveTypeAddDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        category={addCategory}
        onChooseCategory={setAddCategory}
        form={addForm}
      />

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
