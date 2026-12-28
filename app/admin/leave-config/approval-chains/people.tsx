'use client';

/**
 * bf9cab9e — CHOOSING EMPLOYEES ON THE LEAVE APPROVAL SCREENS: the approvers of a Selected Employees source, the CC people,
 * and the one employee a Preview is for.
 *
 * NEVER EVERY EMPLOYEE IN THE BROWSER. The server searches by name or Employee ID and answers a page at a time, under the
 * administrator's own company access (searchEmployeePicksAction, core/employee-selection.ts). Names are loaded with the page
 * only for people a template already holds (`readEmployeePicks`), whoever of them has left; `usePeople` remembers those and
 * the ones picked since.
 */
import { useCallback, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Badge, inputCls } from '@/components/ui';
import type { EmployeeSearchFieldLabels } from '@/components/employee-search-field';
import { PagedSearchBox, PagedSearchPager, usePagedSearch, type SearchAnswer } from '@/components/paged-search';
import { useFitToView } from '@/components/ui/fit-to-view';
import { employeeLabel } from '@/lib/employee-code';
import type { EmployeePick, EmployeePickPage, SelectionCursor } from '@/packs/leave/service';

export type ChosenPerson = Pick<EmployeePick, 'id' | 'name' | 'employeeCode' | 'left'>;
/** The server action. It must keep its identity between renders: a new one reads the list again. */
export type SearchPeople = (input: { search: string; after: SelectionCursor | null; left?: boolean }) => Promise<SearchAnswer<EmployeePickPage>>;

export const personLabel = (person: Pick<ChosenPerson, 'name' | 'employeeCode'>) =>
  person.employeeCode ? `${person.name} (${person.employeeCode})` : person.name;

/** The people this form can name: the ones the page came with, and every one picked since. */
export function usePeople(loaded: readonly ChosenPerson[]) {
  const [picked, setPicked] = useState<readonly ChosenPerson[]>([]);
  const byId = useMemo(() => new Map([...loaded, ...picked].map((person) => [person.id, person])), [loaded, picked]);
  const remember = useCallback((people: readonly ChosenPerson[]) => setPicked((now) => [...now, ...people]), []);
  return { byId, remember };
}
export type People = ReturnType<typeof usePeople>;

/** A page of the search, with the text it answers: a row is chosen by keyboard only when it belongs to what is typed. */
function useEmployeeSearch(search: SearchPeople, active = true) {
  const load = useCallback(async (input: { search: string; after: SelectionCursor | null }) => {
    const answer = await search({ ...input, left: true });
    return answer.ok ? { ok: true as const, value: { ...answer.value, answers: input.search } } : answer;
  }, [search]);
  return usePagedSearch<EmployeePick, SelectionCursor, EmployeePickPage & { answers: string }>(load, active);
}

/** Search on top, a table to tick, the pages under it. One height whatever the search finds, so nothing moves while typing. */
export function EmployeeTable({ search, searchId, lead, describedBy, chosen, blocked, full = false, onToggle }: {
  search: SearchPeople;
  /** The id of the search box, for the caller's focus. */
  searchId: string;
  /** What stands left of the search box: the source type. */
  lead?: ReactNode;
  describedBy?: string;
  chosen: ReadonlySet<string>;
  /** Why this person cannot be ticked here, or null. They stay in the list, greyed. */
  blocked?: (employmentId: string) => string | null;
  /** Nobody more can be ticked. */
  full?: boolean;
  onToggle: (person: EmployeePick, on: boolean) => void;
}) {
  const t = useTranslations('leaveApprovalTemplates.people');
  const words = useTranslations('components.employeePicker');
  const list = useEmployeeSearch(search);
  const root = useId();
  const typed = list.search.trim();
  return (
    <div role="group" aria-label={words('chooseTitle')} aria-describedby={describedBy} className="min-w-0 space-y-3" data-testid="employee-table"
      // Enter in the search box or on a tick box would submit the form around it.
      onKeyDown={(e) => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault(); }}>
      <div className="grid gap-3 md:grid-cols-[minmax(max-content,1fr)_minmax(0,2fr)]">
        {lead}
        <div className={`space-y-1 text-sm ${lead ? '' : 'md:col-span-2'}`}>
          <span aria-hidden="true" className="block font-medium">{words('search')}</span>
          <PagedSearchBox id={searchId} list={list} label={words('search')} placeholder={words('searchPlaceholder')} className="min-h-11" />
        </div>
      </div>
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="h-72 overflow-y-auto" aria-busy={list.busy}>
          <table className="w-full table-fixed text-left text-sm">
            <thead className="sticky top-0 z-10 bg-card text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="w-11 px-3 py-2 font-medium"><span className="sr-only">{t('select')}</span></th>
                <th scope="col" className="py-2 pr-3 font-medium">{t('name')}</th>
                <th scope="col" className="hidden w-36 py-2 pr-3 font-medium sm:table-cell">{t('employeeId')}</th>
                <th scope="col" className="hidden py-2 pr-3 font-medium sm:table-cell">{t('position')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {list.rows.map((row) => {
                const on = chosen.has(row.id);
                const reason = on ? null : blocked?.(row.id) ?? null;
                const off = !on && (full || reason !== null);
                const box = `${root}${row.id}`;
                return (
                  <tr key={row.id} className={off ? 'text-muted-foreground' : 'hover:bg-muted/50'}>
                    <td className="px-3">
                      <input type="checkbox" id={box} className="block size-4" checked={on} disabled={off} aria-label={personLabel(row)}
                        aria-describedby={reason ? `${box}-why` : undefined} onChange={(e) => onToggle(row, e.target.checked)} />
                    </td>
                    {/* The whole cell answers to a finger, whatever room the theme leaves round the name. */}
                    <td className="relative h-11 pr-3">
                      <label htmlFor={box} className={`flex flex-col before:absolute before:inset-0 ${off ? '' : 'cursor-pointer'}`}>
                        <span className="break-words">
                          {row.name}
                          {row.left && <Badge variant="danger" className="ml-2">{t('left')}</Badge>}
                        </span>
                        <span className="break-words text-xs text-muted-foreground sm:hidden">{[row.employeeCode, row.position].filter(Boolean).join(' · ')}</span>
                        {reason && <span id={`${box}-why`} className="text-xs">{reason}</span>}
                      </label>
                    </td>
                    <td className="hidden break-words pr-3 sm:table-cell">{row.employeeCode}</td>
                    <td className="hidden break-words pr-3 sm:table-cell">{row.position}</td>
                  </tr>
                );
              })}
              {list.page && list.rows.length === 0 && (
                <tr><td colSpan={4} className="px-3 py-3 text-muted-foreground">{typed ? words('noMatch', { query: typed }) : words('nobody')}</td></tr>
              )}
            </tbody>
          </table>
        </div>
        <PagedSearchPager list={list} className="h-12 border-t border-border px-3" />
      </div>
    </div>
  );
}

/** Who is ticked, as chips. `onMove` is given where the order says who is asked first. */
export function ChosenPeople({ ids, nameOf, isLeft, domId, onRemove, onMove }: {
  ids: readonly string[];
  nameOf: (employmentId: string) => string;
  isLeft: (employmentId: string) => boolean;
  domId: (employmentId: string, part: 'up' | 'down' | 'remove') => string;
  onRemove: (index: number) => void;
  onMove?: (from: number, to: number) => void;
}) {
  const t = useTranslations('leaveApprovalTemplates.people');
  const step = 'grid size-11 shrink-0 place-items-center rounded-full text-muted-foreground enabled:hover:bg-border enabled:hover:text-foreground disabled:opacity-40';
  return (
    <div className="space-y-2">
      <p role="status" className="text-sm font-medium">{t('selected', { count: ids.length })}</p>
      {ids.length > 0 && (
        <ol className="flex flex-wrap gap-2" aria-label={t('chosen')}>
          {ids.map((id, i) => {
            const name = nameOf(id);
            return (
              <li key={id} className="flex min-w-0 max-w-full items-center rounded-full bg-muted pl-3 text-sm">
                <span className="min-w-0 break-words py-1">
                  {onMove && `${i + 1}. `}{name}
                  {isLeft(id) && <Badge variant="danger" className="ml-2">{t('left')}</Badge>}
                </span>
                {onMove && (
                  <>
                    <button type="button" className={step} id={domId(id, 'up')} disabled={i === 0} aria-label={t('moveUp', { name })} onClick={() => onMove(i, i - 1)}><span aria-hidden="true">↑</span></button>
                    <button type="button" className={step} id={domId(id, 'down')} disabled={i === ids.length - 1} aria-label={t('moveDown', { name })} onClick={() => onMove(i, i + 1)}><span aria-hidden="true">↓</span></button>
                  </>
                )}
                <button type="button" className={step} id={domId(id, 'remove')} aria-label={t('remove', { name })} onClick={() => onRemove(i)}><span aria-hidden="true">×</span></button>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

/**
 * ONE EMPLOYEE, for a Preview: type a name or an Employee ID and choose from the answer. The box shows who is chosen; typing
 * again starts over. With `name` it posts the employment id in a hidden field, as components/employee-search-field.tsx does
 * for a list the page already holds.
 */
export function EmployeePickBox({ search, name, value = null, labels, id, className, onChange }: {
  search: SearchPeople;
  name?: string;
  value?: ChosenPerson | null;
  labels: EmployeeSearchFieldLabels;
  id?: string;
  className?: string;
  onChange?: (person: ChosenPerson | null) => void;
}) {
  const [chosen, setChosen] = useState<ChosenPerson | null>(value);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const list = useEmployeeSearch(search, open);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const root = useId();
  const rows = list.rows;
  const at = Math.min(active, rows.length - 1);
  useFitToView(open, listRef, rows.length);

  const choose = (person: ChosenPerson) => {
    setChosen(person);
    setOpen(false);
    setActive(0);
    onChange?.(person);
  };
  const clear = () => {
    setOpen(false);
    list.setSearch('');
    if (!chosen) return;
    setChosen(null);
    onChange?.(null);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) { if (!chosen) setOpen(true); return; }
      if (rows.length) setActive((at + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
    } else if (e.key === 'Enter') {
      // Closed, Enter sends the form this box posts to; without a `name` it posts to none, so it never saves the page.
      if (!open) { if (!name) e.preventDefault(); return; }
      e.preventDefault();
      if (list.page?.answers !== list.search || list.busy) list.searchNow();
      else if (rows[at]) choose(rows[at]);
    }
  };
  return (
    <div ref={boxRef} className={`relative ${className ?? 'w-full sm:w-72'}`}
      // Leaving without a choice empties the box: it only ever shows who will be used.
      onBlur={(e) => {
        if (boxRef.current?.contains(e.relatedTarget as Node | null)) return;
        setOpen(false);
        if (!chosen && list.search) list.setSearch('');
      }}>
      {name ? <input type="hidden" name={name} value={chosen?.id ?? ''} /> : null}
      <input ref={inputRef} id={id} type="text" role="combobox" autoComplete="off" aria-expanded={open} aria-controls={`${root}list`} aria-autocomplete="list"
        aria-label={labels.ariaLabel} aria-activedescendant={open && rows.length ? `${root}${at}` : undefined}
        className={`${inputCls} pr-8`} placeholder={labels.placeholder}
        value={chosen ? employeeLabel(chosen.employeeCode, chosen.name) : list.search}
        onChange={(e) => {
          if (chosen) { setChosen(null); onChange?.(null); }
          setActive(0);
          setOpen(true);
          list.setSearch(e.target.value);
        }}
        onKeyDown={onKeyDown} />
      {(chosen || list.search !== '') && (
        <button type="button" aria-label={labels.clear} onClick={() => { clear(); inputRef.current?.focus(); }}
          className="absolute right-1 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
          <span aria-hidden="true">×</span>
        </button>
      )}
      {open && (
        <div ref={listRef} className="absolute left-0 z-50 mt-1 w-[min(24rem,90vw)] rounded-md border border-border bg-popover text-popover-foreground shadow-lg">
          <div id={`${root}list`} role="listbox" aria-label={labels.resultsLabel} aria-busy={list.busy} className="h-64 overflow-y-auto">
            {rows.map((row, i) => (
              <button key={row.id} id={`${root}${i}`} type="button" role="option" aria-selected={i === at} tabIndex={-1} onMouseEnter={() => setActive(i)}
                // mousedown, not click: choose before the blur can close the list.
                onMouseDown={(e) => { e.preventDefault(); choose(row); }}
                className={`flex min-h-11 w-full flex-col items-start justify-center gap-0.5 px-3 py-1.5 text-left text-sm hover:bg-muted ${i === at ? 'bg-muted' : ''}`}>
                <span className="block w-full truncate font-medium text-foreground">{employeeLabel(row.employeeCode, row.name)}</span>
                {row.position && <span className="block w-full truncate text-xs text-muted-foreground">{row.position}</span>}
              </button>
            ))}
            {list.page && rows.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted-foreground">{labels.noMatches}</p>}
          </div>
          <PagedSearchPager list={list} className="h-11 border-t border-border px-3" />
        </div>
      )}
    </div>
  );
}
