'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { inputCls } from '@/components/ui';
import { useFitToView } from '@/components/ui/fit-to-view';
import { employeeLabel } from '@/lib/employee-code';
import type { EmploymentStatus } from '@/core/employment-status';
import type { SavedSignatory, SignatoryCandidate } from '@/lib/signatory-candidate';

/**
 * Board 3c2cbc4e — THE AUTHORISED SIGNATORY BOX of every statutory card (components/statutory-setup-screen.tsx).
 *
 * A thin sibling of components/employee-search-field.tsx, which stays as it is for its other consumers (the Leave
 * Inquiry pickers and the approval builder search a list they already hold). This one asks the server as the
 * administrator types: active employees of every company they manage, the edited company's first, at most ten
 * (app/admin/organization/statutory-tab-actions.ts `searchStatutorySignatoriesAction`). Each result shows the name
 * and Employee ID, then position, department, company and Employee Status; a person from another company carries an
 * "Other company" tag, so the choice is deliberate.
 *
 * THE FORM CONTRACT IS THE ONE THE SHARED FIELD HAS, because the save scope (lib/tab-save-dom.ts) reads it:
 *   • the chosen PERSON id travels in a hidden input named `name` (signatoryPersonId), with `data-field-label`;
 *   • beside it, in the same parent, a text `[role="combobox"]` whose value is what the change summary prints
 *     ("EMP-0001 · Aminah binti Ali"), never the id;
 *   • typing clears the committed value, and leaving without picking snaps the text back to the committed person.
 *
 * Debounced: one request per pause in typing (250 ms), and an answer to an older text is dropped, so a slow
 * response can never overwrite a newer one. A result list grants nothing: the save checks the person again.
 */

const DEBOUNCE_MS = 250;

/** What the field shows under the box for the committed person. */
export type SignatorySelection = {
  personId: string;
  name: string;
  employeeCode: string | null;
  position: string | null;
  companyName: string | null;
  sameCompany: boolean;
  /** A fresh pick is always active; a saved one may have left. */
  active: boolean;
  employed: boolean;
  status: EmploymentStatus | null;
};

export type SignatorySearchLabels = {
  placeholder: string;
  ariaLabel: string;
  resultsLabel: string;
  noMatches: string;
  searching: string;
  clear: string;
  /** Group heading for the other companies' employees. */
  otherCompanies: string;
  otherCompany: string;
  /** "Last: …" — the second line of a saved signatory who has left. */
  last: (details: string) => string;
  inactive: string;
  notEmployee: string;
  status: Record<EmploymentStatus, string>;
};

export function selectionFromSaved(s: SavedSignatory): SignatorySelection {
  return {
    personId: s.personId,
    name: s.name,
    employeeCode: s.employeeCode,
    position: s.position,
    companyName: s.companyName,
    sameCompany: s.sameCompany,
    active: s.active,
    employed: s.employed,
    status: null,
  };
}

function selectionFromCandidate(c: SignatoryCandidate): SignatorySelection {
  return {
    personId: c.personId,
    name: c.name,
    employeeCode: c.employeeCode,
    position: c.position,
    companyName: c.company,
    sameCompany: c.sameCompany,
    active: true,
    employed: true,
    status: c.status,
  };
}

const chip = {
  status:
    'whitespace-nowrap rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400',
  probation:
    'whitespace-nowrap rounded-full bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:bg-sky-500/10 dark:text-sky-400',
  other:
    'whitespace-nowrap rounded-full border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[10px] font-medium text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-300',
  inactive:
    'whitespace-nowrap rounded-full bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 dark:bg-rose-500/10 dark:text-rose-400',
};

const joinDetails = (parts: (string | null | undefined)[]) => parts.filter((p): p is string => !!p && !!p.trim()).join(' · ');

export function SignatorySearchField({
  id,
  name,
  fieldLabel,
  companyId,
  companyName,
  initial,
  search,
  labels,
  onSelectionChange,
}: {
  id?: string;
  /** The form field the chosen person id posts under. */
  name: string;
  /** The caption the consolidated save's "Review changes" prints for this control (data-field-label). */
  fieldLabel?: string;
  /** The company whose statutory body is being edited: its employees are listed first. */
  companyId: string;
  /** Heading of the first result group. */
  companyName: string;
  /** The saved signatory, or null. */
  initial: SignatorySelection | null;
  /** The server search (a server action passed by reference). */
  search: (companyId: string, query: string) => Promise<SignatoryCandidate[]>;
  labels: SignatorySearchLabels;
  /** Fires when the committed person changes ('' when cleared). */
  onSelectionChange?: (selection: SignatorySelection | null) => void;
}) {
  const listId = useId();
  const optionIdBase = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const requestRef = useRef(0);

  const labelOf = (s: { name: string; employeeCode: string | null }) => employeeLabel(s.employeeCode, s.name);

  const [selected, setSelected] = useState<SignatorySelection | null>(initial);
  const [query, setQuery] = useState(initial ? labelOf(initial) : '');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [results, setResults] = useState<SignatoryCandidate[]>([]);
  /** The text the current `results` answer; differs from `query` while a request is pending. */
  const [answered, setAnswered] = useState<string | null>(null);

  const text = query.trim();
  const searching = selected === null && text !== '';
  useEffect(() => {
    if (!searching) return;
    const ticket = ++requestRef.current;
    const timer = setTimeout(() => {
      search(companyId, text).then(
        (rows) => {
          if (ticket !== requestRef.current) return;
          setResults(rows);
          setAnswered(text);
          setActive(0);
        },
        () => {
          if (ticket !== requestRef.current) return;
          setResults([]);
          setAnswered(text);
        },
      );
    }, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searching, text, companyId, search]);

  const current = answered === text ? results : [];
  const pending = searching && answered !== text;
  const showList = open && searching;
  useFitToView(showList, listRef, current.length);

  const commit = (c: SignatoryCandidate) => {
    const next = selectionFromCandidate(c);
    setSelected(next);
    setQuery(labelOf(next));
    setOpen(false);
    onSelectionChange?.(next);
  };

  const clear = () => {
    setSelected(null);
    setQuery('');
    setOpen(false);
    setActive(0);
    inputRef.current?.focus();
    onSelectionChange?.(null);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (!open) return;
      e.preventDefault();
      setOpen(false);
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      const step = e.key === 'ArrowDown' ? 1 : -1;
      if (current.length) setActive((i) => (i + step + current.length) % current.length);
      return;
    }
    if (e.key === 'Enter') {
      // Enter picks only while there is something to pick; otherwise the surrounding form keeps its own Enter.
      if (!showList || !current.length) return;
      e.preventDefault();
      const pick = current[Math.min(active, current.length - 1)];
      if (pick) commit(pick);
    }
  };

  const statusChip = (status: EmploymentStatus) => (
    <span className={status === 'probation' ? chip.probation : chip.status}>{labels.status[status]}</span>
  );

  // The two groups the results fall into: the edited company's employees, then everyone else's (already ranked so).
  const firstOther = current.findIndex((c) => !c.sameCompany);

  const details = selected
    ? selected.active
      ? joinDetails([selected.position, selected.companyName])
      : selected.employed
        ? labels.last(joinDetails([selected.position, selected.companyName]))
        : ''
    : '';

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div
        ref={boxRef}
        className="relative w-full"
        // Closing on blur keeps this island free of document listeners; contains() keeps a click on a RESULT from
        // closing the list before it commits.
        onBlur={(e) => {
          if (boxRef.current?.contains(e.relatedTarget as Node | null)) return;
          setOpen(false);
          setQuery(selected ? labelOf(selected) : '');
        }}
      >
        <input type="hidden" name={name} value={selected?.personId ?? ''} data-field-label={fieldLabel} />
        <input
          ref={inputRef}
          id={id}
          type="text"
          role="combobox"
          autoComplete="off"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-label={labels.ariaLabel}
          aria-activedescendant={showList && current.length ? `${optionIdBase}-${Math.min(active, current.length - 1)}` : undefined}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            // What was typed is not the committed choice: until a row is picked this field posts nothing.
            if (selected) onSelectionChange?.(null);
            setSelected(null);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder={labels.placeholder}
          className={`${inputCls} pr-8`}
        />
        {(query !== '' || selected !== null) && (
          <button
            type="button"
            onClick={clear}
            aria-label={labels.clear}
            className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </button>
        )}
        {showList && (
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label={labels.resultsLabel}
            aria-busy={pending}
            className="absolute left-0 z-50 mt-1 max-h-96 w-[min(32rem,90vw)] overflow-y-auto rounded-md border border-border bg-popover text-popover-foreground shadow-lg"
          >
            {current.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-muted-foreground" data-signatory-search-empty>
                {pending ? labels.searching : labels.noMatches}
              </p>
            ) : (
              current.map((c, i) => (
                <div key={c.personId}>
                  {(i === 0 || i === firstOther) && (
                    <div
                      role="presentation"
                      className="border-b border-border/60 bg-muted/40 px-3 py-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground"
                    >
                      {c.sameCompany ? companyName : labels.otherCompanies}
                    </div>
                  )}
                  <button
                    id={`${optionIdBase}-${i}`}
                    type="button"
                    role="option"
                    aria-selected={i === active}
                    data-signatory-option={c.personId}
                    onMouseEnter={() => setActive(i)}
                    // mousedown, not click: commit before the wrapper's blur handler closes the list.
                    onMouseDown={(e) => {
                      e.preventDefault();
                      commit(c);
                    }}
                    className={`flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left text-sm transition-colors hover:bg-muted ${
                      i === active ? 'bg-muted' : ''
                    }`}
                  >
                    <span className="flex w-full min-w-0 flex-wrap items-center gap-1.5">
                      <span className="min-w-0 break-words font-medium text-foreground">{labelOf(c)}</span>
                      {statusChip(c.status)}
                      {!c.sameCompany && <span className={chip.other}>{labels.otherCompany}</span>}
                    </span>
                    <span className="block w-full break-words text-xs text-muted-foreground">
                      {joinDetails([c.position, c.department, c.company])}
                    </span>
                  </button>
                </div>
              ))
            )}
          </div>
        )}
      </div>
      {selected && (
        <p className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-muted-foreground" data-signatory-selection>
          {details && <span className="min-w-0 break-words">{details}</span>}
          {selected.active && selected.status && selected.status !== 'active' && statusChip(selected.status)}
          {!selected.active && <span className={chip.inactive}>{selected.employed ? labels.inactive : labels.notEmployee}</span>}
          {selected.employed && !selected.sameCompany && <span className={chip.other}>{labels.otherCompany}</span>}
        </p>
      )}
    </div>
  );
}
