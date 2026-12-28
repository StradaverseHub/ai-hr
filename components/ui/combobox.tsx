'use client';

import { useEffect, useId, useMemo, useRef, useState, type FocusEvent, type FormEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { inputCls } from '@/components/ui';
import { ENTER_OWNER_ATTR } from '@/lib/tab-save-dom';
import { useFitToView } from '@/components/ui/fit-to-view';

/**
 * Combobox (59047802) — a reusable, searchable, keyboard-navigable single-select. Built for the Personnel
 * Profile Nationality field, whose catalog grew to the full ISO 3166-1 demonym set (≈197 options) and needs
 * type-ahead filtering instead of a plain native <select>.
 *
 * FORM-COMPATIBLE by design: it renders a hidden <input name={name}> carrying the selected `value`, so it is
 * a drop-in for `ProfileOptionSelect` inside a server-action <form> — `setPersonAction` /
 * `assertProfileValueAllowed` are unchanged and still see a single scalar under the same field name.
 *
 * LEGACY-VALUE TOLERANCE (parity with ProfileOptionSelect): if the stored `value` is not among `options`
 * (renamed / deactivated / free-text-imported), it is shown as an extra, PRE-SELECTED entry tagged with
 * `legacySuffix` so a Save never blanks it. Clearing to "" (the placeholder row) is always allowed.
 *
 * IT OWNS THE ENTER KEY, and says so in the markup. Enter while the list is open commits the highlighted
 * row — the documented selection gesture — and a page-level listener that also acts on Enter must not run
 * first and read the value this keystroke is about to replace. 420ebab5: the Personnel tab-wide Save did
 * exactly that from a CAPTURE-phase listener (React dispatches this handler on the way back up), saving
 * the OLD nationality and then marking the tab clean, so the admin's pick vanished with a "Changes saved"
 * toast over it. `data-enter-owner` on the root is how such a listener is told to stand aside; see
 * ENTER_OWNER_SELECTOR in lib/tab-save-dom.ts. Nothing is lost by standing aside: `onKeyDown` below calls
 * `preventDefault()` whenever the list is open, so a surrounding <form> can never be implicitly submitted
 * by this keystroke either.
 *
 * 9d152a92 — BACKWARDS-COMPATIBLE ACCESSIBILITY AND KEYBOARD WORK. Every prop above keeps its meaning; what
 * was added is optional or presentational:
 *  · the open search box is the ARIA combobox (role, aria-expanded, aria-controls, aria-activedescendant)
 *    and every row has an id, so a screen reader follows the highlighted row while focus stays in the box;
 *  · `id` lands on the trigger, so `<label htmlFor>` names it the way it names a native <select>; when the
 *    trigger is named by a label the chosen value is announced as its description;
 *  · focus leaving the widget (Tab, Shift+Tab, a click elsewhere) closes the list and keeps the committed
 *    value — Tab never commits the highlighted row;
 *  · a printable key on the closed trigger opens the list with that key already in the search box;
 *  · the first case-insensitive match in each label is wrapped in <mark>, and the chosen row carries a tick;
 *  · rows are at least 44px tall under a coarse pointer;
 *  · `data-*` attributes reach the trigger (as they reached the native <select> this replaces), `required`
 *    is enforced by a visually hidden proxy (a hidden input never takes part in validation), and `form`,
 *    `disabled` and `clearable` behave as their native counterparts.
 *
 * Pure presentation — no data deps — so it is safe to import from either client or (indirectly) RSC trees.
 */
/** 68c84963 — optional, backward compatible: `description` is a muted second line that is also searched,
 *  `keywords` are searched but not shown, and a `disabled` row is visible but can never be committed. */
export type ComboboxOption = { value: string; label: string; description?: string; keywords?: string; disabled?: boolean };

/** `data-*` attributes handed through to the trigger, exactly as a native <select> carried them. */
export type ComboboxDataAttributes = { [key: `data-${string}`]: string | number | boolean | undefined };

/** A printable character typed on the closed trigger: it opens the list and seeds the search. Space is not
 *  one of them — on a button Space is the "open" gesture itself, and seeding it would also toggle it shut. */
function printableKey(e: React.KeyboardEvent): string | null {
  if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || e.key === ' ') return null;
  return e.key;
}

/** Wraps the first case-insensitive occurrence of `query` in `label` with <mark>. A label whose lower-cased
 *  form changes length (a handful of Unicode letters) is left unmarked rather than marked at the wrong place. */
function highlight(label: string, query: string): ReactNode {
  if (!query) return label;
  const lower = label.toLowerCase();
  if (lower.length !== label.length) return label;
  const at = lower.indexOf(query);
  if (at < 0) return label;
  return (
    <>
      {label.slice(0, at)}
      <mark className="rounded-sm bg-amber-200/80 text-inherit dark:bg-amber-400/30">{label.slice(at, at + query.length)}</mark>
      {label.slice(at + query.length)}
    </>
  );
}

export function Combobox({
  name,
  value,
  options,
  placeholder,
  searchPlaceholder,
  noResultsLabel,
  legacySuffix,
  className,
  onValueChange,
  controlled = false,
  ariaLabel,
  id,
  form,
  required = false,
  disabled = false,
  clearable = true,
  searchValue = true,
  'aria-labelledby': ariaLabelledBy,
  'aria-describedby': ariaDescribedBy,
  'aria-invalid': ariaInvalid,
  ...rest
}: {
  /** OPTIONAL (35b7af0a group 8). Omit it and no hidden input is rendered at all — the controlled mode of
   *  a shared field group must post nothing, so a source guard grepping for name="…" can never conclude
   *  that the wizard's copy submits. Every pre-existing caller passes one and is unaffected. */
  name?: string;
  value: string | null | undefined;
  options: ComboboxOption[];
  placeholder: string;
  searchPlaceholder: string;
  noResultsLabel: string;
  legacySuffix: string;
  className?: string;
  // Item e3ce0d4d — fires whenever the selection changes (in addition to the hidden <input> the form posts).
  // Lets a client parent react live to the choice (e.g. flip IC ⇄ passport identification by nationality)
  // without waiting for a form submit. Optional → existing form-only usages are unaffected.
  onValueChange?: (value: string) => void;
  controlled?: boolean;
  ariaLabel?: string;
  /** 9d152a92 — the trigger's id, so `<label htmlFor={id}>` names it as it names a native <select>. */
  id?: string;
  /** 9d152a92 — the owning form's id, carried by the hidden input (and the required proxy), as `form=` on a native control. */
  form?: string;
  /** 9d152a92 — blocks the owning form's submit while the value is empty: see the required proxy below. */
  required?: boolean;
  /** 9d152a92 — disables the trigger and stops the hidden input posting, as a disabled native <select> posts nothing. */
  disabled?: boolean;
  /** 9d152a92 — false drops the empty placeholder row, for a list whose native <select> offered no blank option. */
  clearable?: boolean;
  /** ba72bef2 — false searches the words of a row only, for a list whose values are ids: typing "a" must not find a row by a letter
   *  of an id nobody sees. */
  searchValue?: boolean;
  'aria-labelledby'?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
} & ComboboxDataAttributes) {
  const listId = useId();
  const valueId = `${listId}-value`;
  const optionId = (index: number) => `${listId}-option-${index}`;
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<(HTMLLIElement | null)[]>([]);
  const panelRef = useRef<HTMLDivElement>(null);
  /** The key that opened the list from the closed trigger; the open effect moves it into the search box. */
  const seedRef = useRef('');
  /** Where the mouse pointer was last seen on this open list, null before it was: see `onPointer`. */
  const pointerAt = useRef<{ x: number; y: number } | null>(null);

  const initial = value ?? '';
  const [localValue, setLocalValue] = useState(initial);
  const selected = controlled ? initial : localValue;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  /** Whether something other than the trigger's own text names it (a label, aria-label, aria-labelledby). */
  const [externallyNamed, setExternallyNamed] = useState(false);

  // The stored value may be off-catalog (legacy). Surface it as an extra pre-selected option so it renders
  // as the current selection and survives a save. Empty selection just shows the placeholder.
  // 9d152a92 — memoized on its inputs: a list that renders one field per row (up to 1,280 on an import review
  // page) re-renders without rescanning every field's choices, and `allRows` below keeps its identity.
  const legacy = useMemo(
    () =>
      selected !== '' && !options.some((o) => o.value === selected)
        ? { value: selected, label: `${selected} ${legacySuffix}` }
        : null,
    [selected, options, legacySuffix],
  );

  // The full row set the dropdown offers: an empty "clear" row, then any legacy value, then the catalog.
  const allRows = useMemo<ComboboxOption[]>(
    () => [...(clearable ? [{ value: '', label: placeholder }] : []), ...(legacy ? [legacy] : []), ...options],
    [options, legacy, placeholder, clearable],
  );

  const needle = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!needle) return allRows;
    // Always keep the clear/placeholder row reachable; filter the rest by case-insensitive substring.
    return allRows.filter((r) => (r.value === '' ? !controlled : r.label.toLowerCase().includes(needle) || (searchValue && r.value.toLowerCase().includes(needle)) || !!r.description?.toLowerCase().includes(needle) || !!r.keywords?.toLowerCase().includes(needle)));
  }, [allRows, controlled, needle, searchValue]);
  // Opened near the bottom of the window or inside a dialog, the list opens upwards or shrinks to fit.
  useFitToView(open, panelRef, filtered.length);

  const selectedLabel = useMemo(
    () => allRows.find((r) => r.value === selected)?.label ?? placeholder,
    [allRows, selected, placeholder],
  );

  // A label (or aria-label/-labelledby) names the trigger, which hides its text from the accessible name;
  // the chosen value is then announced as the description instead, so it is never lost.
  useEffect(() => {
    const labels = triggerRef.current?.labels;
    setExternallyNamed(Boolean(ariaLabel || ariaLabelledBy || (labels && labels.length > 0)));
  });

  // Close on outside click.
  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  // 9d152a92 — Escape inside a dialog. While the list is open, Escape closes the LIST, as it closes a native
  // select's popup. A dialog's dismiss layer (Radix) listens on the document in the capture phase, so it hears the
  // key before this field does and would close the whole dialog, losing what was typed in it. A window capture
  // listener runs first: it marks the event handled (Radix skips an event already defaultPrevented), and the
  // field's own Escape handler below still closes the list. Once the list is closed, Escape reaches the dialog.
  useEffect(() => {
    if (!open) return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && rootRef.current?.contains(e.target as Node)) e.preventDefault();
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, [open]);

  // On open: focus the search box and point the active row at the current selection — or, when a key typed
  // on the closed trigger opened it, put that key in the box and point at the first match.
  useEffect(() => {
    if (!open) return;
    pointerAt.current = null;
    const seed = seedRef.current;
    seedRef.current = '';
    setQuery(seed);
    setActiveIdx(seed ? 0 : Math.max(0, allRows.findIndex((r) => r.value === selected)));
    const raf = requestAnimationFrame(() => {
      const box = searchRef.current;
      if (!box) return;
      box.focus();
      box.setSelectionRange?.(box.value.length, box.value.length);
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Keep the active option scrolled into view as the highlight moves.
  useEffect(() => {
    if (!open) return;
    optionRefs.current[activeIdx]?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIdx, open]);

  // A pointer that moves highlights the row it is on. One that only rests on the list does not when the rows change under it: the
  // browser reports the row that came to lie there all the same, and Enter would then pick that one, not the keyboard's. So a row
  // counts only when the pointer is somewhere else than it was last seen on this open list. Typing makes this list shorter and
  // longer again, so a pointer that left it is forgotten: wherever it rests now, the list growing over it is not a move.
  const onPointer = (e: ReactMouseEvent<HTMLUListElement>) => {
    const last = pointerAt.current;
    pointerAt.current = { x: e.clientX, y: e.clientY };
    if (!last || (last.x === e.clientX && last.y === e.clientY)) return;
    const index = optionRefs.current.findIndex((row) => row?.contains(e.target as Node));
    if (index >= 0) setActiveIdx(index);
  };

  /** Closes the list and hands focus back to the trigger, as a native <select> keeps focus after a pick. */
  const closeToTrigger = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const commit = (v: string) => {
    if (!controlled) setLocalValue(v);
    closeToTrigger();
    onValueChange?.(v);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) return setOpen(true);
      setActiveIdx((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return setOpen(true);
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      if (open) {
        e.preventDefault();
        const row = filtered[activeIdx];
        if (row && !row.disabled) commit(row.value);
      }
    } else if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        closeToTrigger();
      }
    } else if (e.key === 'Tab' && open && e.shiftKey && e.target === searchRef.current) {
      // Shift+Tab from the box lands on this field's own trigger: close on the way, keeping the value.
      e.preventDefault();
      closeToTrigger();
    } else if (e.key === 'Home' && open) {
      e.preventDefault();
      setActiveIdx(0);
    } else if (e.key === 'End' && open) {
      e.preventDefault();
      setActiveIdx(filtered.length - 1);
    } else if (e.target === triggerRef.current) {
      // Type-to-open: a printable key on the trigger opens the list and starts the search with it. A key
      // that arrives on the trigger while the list is opening (before the box takes focus) is appended.
      const key = printableKey(e);
      if (!key) return;
      e.preventDefault();
      if (open) {
        setQuery((q) => q + key);
        setActiveIdx(0);
        searchRef.current?.focus();
      } else {
        seedRef.current = key;
        setOpen(true);
      }
    }
  };

  // Tab (or anything else) moving focus out of the widget closes the list; the committed value stands.
  // Mousedowns inside the widget never move focus (see the trigger and panel below), so a focusout whose
  // new target is outside the root — or nowhere — really is focus leaving.
  const onBlur = (e: FocusEvent<HTMLDivElement>) => {
    if (!open) return;
    const next = e.relatedTarget as Node | null;
    if (next && rootRef.current?.contains(next)) return;
    setOpen(false);
  };

  // REQUIRED: a hidden input never takes part in constraint validation, so `required` is carried by a
  // visually hidden proxy holding the same value. The browser refuses the submit on it and focuses it to
  // show its message; the proxy hands that focus straight to the trigger. `onInvalid` does the same for the
  // FIRST invalid control of the form, so the field is focused even where nothing reports it interactively.
  const onProxyInvalid = (e: FormEvent<HTMLInputElement>) => {
    const proxy = e.currentTarget;
    const first = proxy.form
      ? Array.from(proxy.form.elements).find((el) => {
          const control = el as HTMLInputElement;
          return control.willValidate && control.validity && !control.validity.valid;
        })
      : proxy;
    if (first === proxy) triggerRef.current?.focus();
  };

  const dataAttributes = Object.fromEntries(Object.entries(rest).filter(([key]) => key.startsWith('data-')));
  const describedBy = [externallyNamed && selected !== '' ? valueId : null, ariaDescribedBy].filter(Boolean).join(' ') || undefined;
  const activeRow = open ? filtered[activeIdx] : undefined;

  return (
    <div ref={rootRef} className="relative" {...{ [ENTER_OWNER_ATTR]: 'combobox' }} onBlur={onBlur}>
      {/* The value the surrounding <form> submits — same field name a native <select> would post. Absent
          when no `name` was given: a controlled caller holds the value in state and submits it as JSON. */}
      {name !== undefined && <input type="hidden" name={name} value={selected} form={form} disabled={disabled || undefined} />}
      <button
        ref={triggerRef}
        type="button"
        id={id}
        disabled={disabled || undefined}
        className={`${className ?? inputCls} flex items-center justify-between gap-2 text-left`}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={describedBy}
        aria-invalid={ariaInvalid}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        {...dataAttributes}
        // While the list is open the search box keeps focus through a click on the trigger (Safari would
        // otherwise drop it to the page first); the click closes the list and focus returns here.
        onMouseDown={(e) => {
          if (open) e.preventDefault();
        }}
        onClick={() => (open ? closeToTrigger() : setOpen(true))}
        onFocus={(e) => {
          if (open && panelRef.current?.contains(e.relatedTarget as Node)) setOpen(false);
        }}
        onKeyDown={onKeyDown}
      >
        <span id={valueId} className={selected === '' ? 'truncate text-muted-foreground' : 'truncate'}>{selectedLabel}</span>
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" className="shrink-0 opacity-60" aria-hidden="true">
          <path d="M6 9l6 6 6-6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {/* After the trigger, never before it: a wrapping <label> names its FIRST labelable descendant. */}
      {required && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          required
          form={form}
          disabled={disabled || undefined}
          value={selected}
          onChange={() => {}}
          onInvalid={onProxyInvalid}
          onFocus={() => triggerRef.current?.focus()}
          data-combobox-required=""
          className="pointer-events-none absolute inset-x-0 bottom-0 h-px w-full opacity-0"
        />
      )}
      {open && (
        <div
          ref={panelRef}
          className="absolute z-20 mt-1 flex w-full flex-col rounded-md border border-border bg-card shadow-lg"
          // A press anywhere in the panel but the search box (padding, the "No results" line, a scrollbar)
          // must not move focus out of the box — that would read as focus leaving and close the list.
          onMouseDown={(e) => {
            if (e.target !== searchRef.current) e.preventDefault();
          }}
        >
          <div className="relative shrink-0 p-1.5">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true"
              className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground">
              <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" />
              <path d="M20 20l-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <input
              ref={searchRef}
              type={controlled ? 'search' : 'text'}
              role="combobox"
              aria-expanded={true}
              aria-controls={listId}
              aria-activedescendant={activeRow ? optionId(activeIdx) : undefined}
              aria-autocomplete="list"
              aria-label={searchPlaceholder}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveIdx(0);
              }}
              onKeyDown={onKeyDown}
              placeholder={searchPlaceholder}
              className={`${inputCls} pl-8 pointer-coarse:min-h-11`}
            />
          </div>
          {/* tabIndex -1: a scrolling list with no focusable rows is otherwise a Tab stop in current Chrome,
              which would keep Tab inside the widget instead of moving on to the next field. */}
          <ul
            id={listId}
            role="listbox"
            tabIndex={-1}
            onMouseOver={onPointer}
            onMouseMove={onPointer}
            onMouseLeave={() => {
              pointerAt.current = null;
            }}
            className="max-h-60 min-h-0 overflow-y-auto p-1 text-sm"
          >
            {filtered.length === 0 ? (
              <li className="px-2 py-2 text-muted-foreground">{noResultsLabel}</li>
            ) : (
              filtered.map((r, i) => {
                const isSelected = r.value === selected;
                const isActive = i === activeIdx;
                return (
                  <li
                    key={r.value === '' ? '__empty__' : r.value}
                    id={optionId(i)}
                    ref={(el) => {
                      optionRefs.current[i] = el;
                    }}
                    role="option"
                    aria-selected={isSelected}
                    aria-disabled={r.disabled || undefined}
                    onMouseDown={(e) => {
                      // mousedown (not click) so we commit before the outside-click handler closes us.
                      e.preventDefault();
                      if (!r.disabled) commit(r.value);
                    }}
                    className={`${r.disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'} flex items-center gap-2 rounded px-2 py-1.5 pointer-coarse:min-h-11 ${
                      isActive ? 'bg-accent text-accent-foreground' : ''
                    } ${isSelected ? 'font-medium' : ''} ${r.value === '' ? 'text-muted-foreground' : ''}`}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{highlight(r.label, needle)}</span>
                      {r.description && <span className="block truncate text-xs text-muted-foreground">{r.description}</span>}
                    </span>
                    {isSelected && (
                      <svg data-selected-tick="" width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true" className="shrink-0 text-primary">
                        <path d="M5 12.5l4.5 4.5L19 7.5" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )}
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
