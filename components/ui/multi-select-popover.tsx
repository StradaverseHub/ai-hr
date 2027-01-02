'use client';

/**
 * MultiSelectPopover (2449fbb7 — standardize multi-select dropdown auto-close).
 *
 * One shared searchable multi-select popover, extracted from two near-identical copies: the local
 * `MultiSelect` of the Run Earned Accrual card (removed, ea0042b0) and the inline company picker in
 * components/festive-grant-card.tsx. Both copies rendered their outside-click backdrop as a DOM
 * descendant of <Field> (a <label>): the backdrop click closed the panel, then the label's activation
 * behaviour forwarded a synthetic click to its first labelable descendant — the trigger button — whose
 * functional toggle re-opened it in the same batch. Net effect: click-outside never closed the panel,
 * and clicking an option's TEXT (non-interactive content inside the outer label) snapped it shut.
 *
 * Fixes here, by construction:
 * - No <Field>/<label> wrapper. The component owns its caption: a plain <div> + <span>, with a useId
 *   id on the span and aria-labelledby on the trigger so the accessible name survives dropping the
 *   implicit label association.
 * - No full-viewport backdrop. Outside click closes via a document `mousedown` listener on a root ref
 *   (the components/ui/combobox.tsx idiom), which also lets a click on a neighbouring trigger open
 *   that dropdown on the SAME click instead of being swallowed by a fixed inset-0 layer.
 * - `disabled` also force-closes an already-open panel (festive: ticking group-wide while open must
 *   not leave a stale interactive panel floating over a disabled trigger).
 *
 * FORM CONTRACT (mirrors components/ui/chip-multi-select.tsx): when `name` is set, the component emits
 * one hidden <input name={name} value={id}> per selected id, rendered OUTSIDE the `open` conditional,
 * so the posted ids survive the panel actually closing. The visible checkboxes are presentation only.
 * Do NOT change this without checking every server action that consumes the field
 * (festive grant → formData.getAll('companyIds') in app/admin/actions.ts).
 *
 * Presentation-only: all copy arrives already translated via props, so t() lookups stay static at the
 * call sites and the i18n coverage test keeps working. No translation hook belongs in this file.
 *
 * ── r287 (ff1c935f) — TWO OPT-IN PROPS, BOTH DEFAULTED, NO CALL SITE CHANGES ──────────────────────────
 * `matchOption` and `emptyLabelFor` were added for the Generate Entitlement employee picker. Omit either
 * and this component behaves EXACTLY as it did for all five pre-existing call sites.
 *
 * · `emptyLabelFor` is not polish. The reported defect on that screen was a control that searched, found
 *   nothing, and said nothing — so the operator sat on "Working it out…" with no idea why. Filtering to
 *   zero rows here previously rendered an EMPTY BOX, which asserts nothing. The terminal state must name
 *   what was searched, or it is the same silence in a different font.
 *
 * · `matchOption` exists because the default filter is a plain substring over `name`, and this repo
 *   already owns the "find an employee by partial ID or partial name" rule in `lib/employee-search.ts`
 *   (folding, so "emp0008" finds "EMP-0008"). A picker that shows an Employee ID on screen and then fails
 *   to find it when typed is the same broken promise one layer down. Callers with a domain search rule
 *   pass it in; everyone else keeps the substring default.
 *
 * Both are FUNCTIONS, matching the `selectedCount` prop this component has always required — so they add
 * no constraint that was not already there: every call site is a client component. A SERVER page cannot
 * mount this control at all (see components/attendance/location-assignment.tsx, which crosses the
 * boundary with plain strings and builds the functions on the client side of it).
 *
 * ── r293 — A THIRD OPT-IN PROP, SAME CONTRACT: `optionNote` ───────────────────────────────────────────
 * Omit it and this component behaves EXACTLY as it did for every earlier call site. Run Earned Accrual (removed, ea0042b0)
 * offered every ACTIVE leave type, but `accrueEarnedLeave` filters `code IN STANDING_LEAVE_CODES` before
 * it reads a single employment — so the list has always contained rows that can never produce a day, and
 * the only signal was an empty preview AFTER the operator picked one and pressed Preview. The note marks
 * them where the choice is made. It is a MARKER, not a filter: hiding the row would replace one silence
 * with another.
 *
 * ── r299 (3de1453a) — A FOURTH OPT-IN PROP, `optionDisabled`, AND A TONE ON THE NOTE ─────────────────────
 * `optionDisabled` returns true for a row that must stay LISTED but cannot be ticked: its checkbox is disabled,
 * Select all skips it, and a click on its label does nothing. `optionNote` returns `{ label, tone }` so the two tags the
 * reporter's mockup draws can differ ("Earned accrual" in the positive tone, "Entitlement-based" in the neutral one).
 * Omit both props and this component behaves EXACTLY as it did for every other call site. What they do is held by
 * test/multi-select-popover-rows.dom.test.tsx.
 *
 * ── 29246f3d — THREE OPT-IN PROPS FOR A CHOICE THAT OPENS A PAGE ─────────────────────────────────────────
 * Replacement Credit Configuration opens on the companies ticked here, so ticking must not open it box by box: `footer` draws
 * the caller's button under the list, `onClose` tells the caller the panel went away without it, and `align` keeps the panel
 * inside the window when the box stands at its right edge. Omit them and nothing changes for any other call site.
 *
 * ── 4a310717 — ONE MORE: `nameWhenOne` ───────────────────────────────────────────────────────────────────
 * A single choice shows its own name on the button instead of "1 selected". Omit it and nothing changes.
 *
 * ── 0c66303a — ONE MORE: `instead` ───────────────────────────────────────────────────────────────────────
 * A caller that reads its options when they are asked for has none to show yet. What it says then stands in the place of the
 * list, and the menu does not claim that a search found nothing. Omit it and nothing changes.
 *
 * ── 1deea391 — ONE MORE: `listClassName` ─────────────────────────────────────────────────────────────────
 * Classes for the part that scrolls, the options. Employee Coverage gives it a scrollbar that is always drawn. Omit it and nothing
 * changes.
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NoSearchResults } from './no-search-results';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { inputCls } from '@/components/ui';
import { useFitToView } from '@/components/ui/fit-to-view';

export type MultiSelectPopoverOption = { id: string; name: string };
/** r299 — a row's tag and the tone it is drawn in. `positive` for a row the caller wants read as included,
 *  `neutral` for one that is listed but out of scope. Presentation only. */
export type MultiSelectOptionNote = { label: string; tone: 'positive' | 'neutral' };

const NOTE_TONE: Record<MultiSelectOptionNote['tone'], string> = {
  positive: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  neutral: 'bg-muted text-muted-foreground',
};

/** 0c66303a — stands where the options will. A focus inside it (on "Try again") goes to the search field when the options take its place. */
function InPlaceOfOptions({ toSearch, children }: { toSearch: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(toSearch);
  useLayoutEffect(() => {
    const box = ref.current, move = moveFocus.current;
    return () => { if (box?.contains(document.activeElement)) move(); };
  }, []);
  return <div ref={ref} role="status" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-2 py-3 text-center text-sm text-muted-foreground">{children}</div>;
}

export function MultiSelectPopover({
  label,
  allLabel,
  options,
  selected,
  onChange,
  searchPlaceholder,
  selectAllLabel,
  clearAllLabel,
  selectedCount,
  name,
  disabled,
  matchOption,
  emptyLabelFor,
  optionNote,
  optionDisabled,
  selectAllScope = 'visible',
  footer,
  onClose,
  align = 'start',
  triggerClassName,
  panelClassName,
  listClassName,
  nameWhenOne = false,
  instead,
}: {
  /** Translated caption shown above the trigger (owned by the component — no <Field> at the call site). */
  label: string;
  /** Translated trigger text when nothing is selected (empty selection ⇒ "all" at both call sites). */
  allLabel: string;
  options: MultiSelectPopoverOption[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
  searchPlaceholder: string;
  selectAllLabel: string;
  clearAllLabel: string;
  /** Translated "{n} selected", e.g. (n) => t('multiSelectSelectedCount', { count: n }). */
  selectedCount: (n: number) => string;
  /** Opt-in form contract: emit one hidden <input name={name} value={id}> per selected id. */
  name?: string;
  disabled?: boolean;
  /**
   * Opt-in: the caller's own search rule, e.g. `(o, q) => matchesEmployeeSearch(rowFor(o.id), q)`.
   * Omitted ⇒ a case-insensitive substring over `name`, which is what every earlier call site had.
   */
  matchOption?: (option: MultiSelectPopoverOption, query: string) => boolean;
  /**
   * Opt-in: translated "nothing matched {query}" line, rendered INSTEAD of the (empty) row list when a
   * non-blank search matches no option. Omitted ⇒ an empty panel, the pre-r287 behaviour.
   */
  emptyLabelFor?: (query: string) => string;
  /**
   * r293 — opt-in: a short translated marker rendered beside an option's name. Return `null`/`undefined`
   * for the options that carry no marker; omit the prop entirely and no option carries one, which is what
   * every pre-r293 call site has. r299: it carries a tone as well as its label. Presentation only — whether
   * the row can be ticked is `optionDisabled`'s business, never the note's.
   */
  optionNote?: (option: MultiSelectPopoverOption) => MultiSelectOptionNote | null | undefined;
  /**
   * r299 — opt-in: true ⇒ the row stays LISTED but cannot be ticked (disabled checkbox, skipped by Select
   * all). Omitted ⇒ every row is selectable, which is what every other call site has. The caller decides
   * WHICH rows from facts it was handed; this component owns no rule about them.
   */
  optionDisabled?: (option: MultiSelectPopoverOption) => boolean;
  /**
   * a16382b4 — opt-in: 'all' ⇒ Select all ticks every selectable option, not only the rows the current
   * search shows (Recalculate Income Tax Value: "Select All Companies shall select all companies
   * accessible to the logged-in user"). Omitted ⇒ 'visible', what every earlier call site has. Clear all
   * is unchanged: it still removes only the visible rows.
   */
  selectAllScope?: 'visible' | 'all';
  /** 29246f3d — opt-in: what stands under the option list, given the call that closes the panel. */
  footer?: (close: () => void) => ReactNode;
  /** 29246f3d — opt-in: the panel closed by a click outside, Escape or the trigger, not through `footer`. */
  onClose?: () => void;
  /** 29246f3d — opt-in: 'end' ⇒ the panel's right edge is the trigger's (its left edge on a phone, where it fills the width). */
  align?: 'start' | 'end';
  /**
   * ef42c78b — opt-in: classes for the button and for the list it opens, where the filters fill a grid (a button as wide as its
   * column, a list that opens leftwards at the right edge). Omitted ⇒ the fixed 14rem button and a list from its left edge.
   */
  triggerClassName?: string;
  panelClassName?: string;
  /** 1deea391 — opt-in: classes for the option list, the part of the panel that scrolls. */
  listClassName?: string;
  /** 4a310717 — opt-in: with one option selected, the button shows its name rather than the count. */
  nameWhenOne?: boolean;
  /** 0c66303a — opt-in: what stands in the place of the options while there are none to show: they are being read, or could not be. */
  instead?: ReactNode;
}) {
  const captionId = useId();
  const summaryId = useId();
  const panelId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  const visible = useMemo(() => {
    const q = search.trim();
    if (!q) return options;
    if (matchOption) return options.filter((o) => matchOption(o, q));
    const lower = q.toLowerCase();
    return options.filter((o) => o.name.toLowerCase().includes(lower));
  }, [options, search, matchOption]);
  const visibleIds = useMemo(() => new Set(visible.map((o) => o.id)), [visible]);
  // Opened near the bottom of the window or inside a dialog, the panel opens upwards or shrinks to fit;
  // the option list is the part that gives up height (min-h-0), the search box and bulk links stay.
  useFitToView(open, panelRef, visible.length);
  // r299 — what Select all may tick: the visible rows the caller has not disabled. Clear all is unchanged
  // (it only ever removes), so a disabled row can never be ADDED by either bulk control.
  const selectableVisibleIds = useMemo(
    () => new Set(visible.filter((o) => !optionDisabled?.(o)).map((o) => o.id)),
    [visible, optionDisabled],
  );
  // r287 — THE TERMINAL EMPTY STATE. `search.trim()` rather than `search`, so a box holding only spaces
  // (which filters nothing and shows everything) never claims a failed search.
  const noMatches = search.trim() !== '' && visible.length === 0;

  // 29246f3d — the caller hears of a dismissal; the latest callback, so a new one each render re-binds no listener.
  const dismissed = useRef(onClose);
  useEffect(() => {
    dismissed.current = onClose;
  }, [onClose]);
  const dismiss = useCallback(() => {
    setOpen(false);
    dismissed.current?.();
  }, []);

  // Close on outside click — document mousedown against the root ref (combobox.tsx idiom). No backdrop
  // element exists, so no future <label> wrapper can ever re-activate the trigger and undo the close.
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) dismiss();
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open, dismiss]);

  // Radix dialogs listen in document capture. Handle the active picker in window capture
  // first, so Escape cannot dismiss the containing form and discard its draft.
  useEffect(() => {
    if (!open) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      dismiss();
      triggerRef.current?.focus();
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [open, dismiss]);

  // Disabling the control (festive: group-wide ticked while the panel is open) must also close it —
  // a plain `disabled` on the trigger alone would leave a stale open panel over a dead button.
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(next);
  };
  // Select/Clear All act on the currently VISIBLE (search-filtered) options, matching both prior copies.
  const selectAll = () =>
    onChange(
      new Set([
        ...selected,
        ...(selectAllScope === 'all' ? options.filter((o) => !optionDisabled?.(o)).map((o) => o.id) : selectableVisibleIds),
      ]),
    );
  const clearAll = () => onChange(new Set([...selected].filter((id) => !visibleIds.has(id))));

  const only = nameWhenOne && selected.size === 1 ? options.find((o) => selected.has(o.id))?.name : undefined;
  const triggerLabel = selected.size === 0 ? allLabel : (only ?? selectedCount(selected.size));

  return (
    <div ref={rootRef} className="flex flex-col gap-1.5">
      <span id={captionId} className="text-xs font-medium text-muted-foreground">
        {label}
      </span>
      {/* FORM CONTRACT — outside the `open` guard on purpose: the posted ids must survive the panel
          closing before submit. See the docblock before touching this. */}
      {name != null &&
        [...selected].map((id) => <input key={id} type="hidden" name={name} value={id} />)}
      <div className="relative">
        <button
          ref={triggerRef}
          type="button"
          onClick={() => (open ? dismiss() : setOpen(true))}
          aria-expanded={open}
          aria-controls={open ? panelId : undefined}
          aria-labelledby={captionId}
          aria-describedby={summaryId}
          disabled={disabled}
          className={cn(
            inputCls,
            'flex w-56 items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-50',
            triggerClassName,
          )}
        >
          <span id={summaryId} className="truncate">{triggerLabel}</span>
          <ChevronDown
            className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')}
          />
        </button>
        {open && (
          <div id={panelId} ref={panelRef} className={cn('absolute left-0 z-50 mt-1 flex w-72 max-w-[calc(100vw-2rem)] flex-col rounded-lg border border-border bg-popover p-2 text-popover-foreground shadow-lg', align === 'end' && 'sm:left-auto sm:right-0', panelClassName)}>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className={`${inputCls} mb-2`}
            />
            <div className="mb-2 flex items-center gap-3 px-1 text-xs">
              <button type="button" onClick={selectAll} className="font-medium text-primary hover:underline">
                {selectAllLabel}
              </button>
              <button type="button" onClick={clearAll} className="font-medium text-muted-foreground hover:underline">
                {clearAllLabel}
              </button>
              <span className="ml-auto text-muted-foreground">{selectedCount(selected.size)}</span>
            </div>
            {/* r287 — said out loud, naming what was typed. An empty box asserts nothing (CLAUDE.md §8);
                this is the difference between "no such employee" and "the screen is still thinking". */}
            {instead != null && (
              <InPlaceOfOptions toSearch={() => panelRef.current?.querySelector('input')?.focus()}>{instead}</InPlaceOfOptions>
            )}
            {instead == null && noMatches && (
              <NoSearchResults message={emptyLabelFor?.(search.trim())}/>
            )}
            <div className={cn('max-h-56 min-h-0 overflow-y-auto', listClassName)}>
              {options.map((o) => {
                // r293 — computed per row and rendered ONLY when the caller returns one. It sits INSIDE the
                // <label>, so it is part of the option's accessible name too — a screen reader hears
                // "…, Entitlement-based".
                const note = optionNote?.(o);
                // r299 — a disabled row is LISTED, greyed and inert: nobody wonders where it went, and
                // nobody can tick it. `disabled` on the checkbox is what makes it inert — the label cannot
                // toggle a disabled control — and `toggle` is not reachable from it.
                const disabledRow = optionDisabled?.(o) === true;
                return (
                  <label
                    key={o.id}
                    data-disabled={disabledRow ? 'true' : undefined}
                    className={cn(
                      'flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm',
                      disabledRow ? 'cursor-not-allowed text-muted-foreground' : 'cursor-pointer hover:bg-muted',
                      !visibleIds.has(o.id) && 'hidden',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={selected.has(o.id)}
                      disabled={disabledRow}
                      onChange={() => {
                        if (!disabledRow) toggle(o.id);
                      }}
                      className="size-4 accent-[var(--color-primary)] disabled:cursor-not-allowed disabled:opacity-50"
                    />
                    <span className="truncate">{o.name}</span>
                    {note ? (
                      <span
                        data-testid="multi-select-option-note"
                        data-tone={note.tone}
                        className={cn('ml-auto shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium', NOTE_TONE[note.tone])}
                      >
                        {note.label}
                      </span>
                    ) : null}
                  </label>
                );
              })}
            </div>
            {footer ? <div className="mt-2 flex shrink-0 justify-end">{footer(() => setOpen(false))}</div> : null}
          </div>
        )}
      </div>
    </div>
  );
}
