'use client';

/**
 * Board ff39792c — the client parts of Leave > Leave Calendar: its links, buttons and filters, and the panel at the side.
 * The address is the view: each of these opens another address, and the server reads it, narrows and counts. Nothing is
 * filtered here, and nothing here changes a record.
 *
 * NOTHING MOVES while the next view is on its way: the calendar is dimmed in place, and every control keeps its box.
 */
import { X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { createContext, useContext, useEffect, useId, useRef, useState, useTransition, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { inputCls } from '@/components/ui';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { DateField } from '@/components/ui/date-field';
import { Drawer } from '@/components/ui/drawer';
import { useFitToView } from '@/components/ui/fit-to-view';
import { LEAVE_CALENDAR_MAX_PEOPLE, LEAVE_CALENDAR_PATH, LEAVE_CALENDAR_SEARCH_MAX, calendarMove, leaveCalendarHref, parseLeaveCalendarQuery, type AddressOver, type CalendarMove, type LeaveCalendarQuery } from '@/lib/leave-calendar';
import { cn } from '@/lib/utils';
import type { LeaveCalendarOrganisation, LeaveCalendarPerson } from '@/packs/leave/service';
import { useAddressDrawer } from './address-drawer';

type Shell = { go: (href: string) => void; /** This view with something changed, from the view that is on its way when there is one. */ change: (query: LeaveCalendarQuery, over: (from: LeaveCalendarQuery) => AddressOver) => void; pending: boolean; /** The button the open panel was opened from. */ openerRef: RefObject<string | null> };
const ShellContext = createContext<Shell | null>(null);
const useShell = () => {
  const shell = useContext(ShellContext);
  if (!shell) throw new Error('The leave calendar parts belong inside LeaveCalendarShell');
  return shell;
};

/** One transition for the whole page, so one thing says that the next view is on its way. */
export function LeaveCalendarShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const openerRef = useRef<string | null>(null);
  // The address that is on its way. What is pressed or chosen before it arrives is added to it: two presses of Next are two months, and no choice is lost.
  const asked = useRef<string | null>(null);
  useEffect(() => { if (!pending) asked.current = null; }, [pending]);
  const go = (href: string) => { asked.current = href; start(() => router.push(href, { scroll: false })); };
  const change: Shell['change'] = (query, over) => {
    const waiting = asked.current?.slice(LEAVE_CALENDAR_PATH.length + 1);
    const from = waiting === undefined ? query : parseLeaveCalendarQuery(Object.fromEntries(new URLSearchParams(waiting)), query.today, query.phone);
    go(leaveCalendarHref(from, over(from)));
  };
  return <ShellContext value={{ go, change, pending, openerRef }}>{children}</ShellContext>;
}

/** The part that the controls redraw. It is never shorter than a month, so a short List does not make the page jump. */
export function CalendarRegion({ children }: { children: ReactNode }) {
  const { pending } = useShell();
  return <div aria-busy={pending || undefined} data-testid="leave-calendar-region" className={cn('min-h-[48rem] transition-opacity', pending && 'opacity-60')}>{children}</div>;
}

/** Previous, Today, Next and the views. */
export function CalendarLink({ query, move, label, current, className, testId, children }: { query: LeaveCalendarQuery; move: CalendarMove; label?: string; current?: boolean; className: string; testId: string; children: ReactNode }) {
  const { change } = useShell();
  return (
    <Link href={leaveCalendarHref(query, calendarMove(query, move))} scroll={false} prefetch={false} aria-label={label} aria-current={current ? 'true' : undefined} data-testid={testId} className={className}
      onNavigate={(e) => { e.preventDefault(); change(query, (from) => calendarMove(from, move)); }}>
      {children}
    </Link>
  );
}

/** A leave, "+X more" or a person of the day panel. `inPanel`: pressed inside the panel, so the focus still belongs to what opened it. */
export function CalendarButton({ id, href, label, inPanel = false, className, style, children, ...data }: {
  id: string; href: string; label?: string; inPanel?: boolean; className?: string; style?: CSSProperties; children: ReactNode; [data: `data-${string}`]: string | number | undefined;
}) {
  const { go, openerRef } = useShell();
  return (
    <button type="button" id={id} aria-label={label} aria-haspopup={inPanel ? undefined : 'dialog'} style={style} className={className} {...data}
      onClick={() => { if (!inPanel) openerRef.current = id; go(href); }}>
      {children}
    </button>
  );
}

const field = 'block min-w-0';
const fieldLabel = 'mb-1 block text-xs font-medium text-muted-foreground';

/** One list to choose from. A choice opens at once: there is nothing to apply. */
function Choice({ query, stored, name, all, options, onChoose }: {
  query: LeaveCalendarQuery; /** The choice in the address, or '' when it is not among the options: the page says that it is not available. */ stored: string;
  name: 'company' | 'department' | 'team' | 'leaveType'; all: string; options: ComboboxOption[]; onChoose: (value: string | null, from: LeaveCalendarQuery) => AddressOver;
}) {
  const t = useTranslations('leaveCalendar.filter');
  const { change } = useShell();
  const [chosen, setChosen] = useState({ value: stored, stored });
  if (chosen.stored !== stored) setChosen({ value: stored, stored });
  return (
    <div className={field} data-testid={`leave-calendar-filter-${name}`}>
      <span className={fieldLabel} aria-hidden>{t(name)}</span>
      <Combobox controlled value={chosen.value} onValueChange={(value) => { setChosen({ value, stored }); change(query, (from) => onChoose(value || null, from)); }} ariaLabel={t(name)}
        placeholder={all} searchPlaceholder={t('search')} noResultsLabel={t('noResults')} searchValue={false} legacySuffix="" options={options} />
    </div>
  );
}
const among = (options: ComboboxOption[], value: string | undefined) => (options.some((o) => o.value === value) ? value! : '');

export type CalendarFiltersProps = {
  query: LeaveCalendarQuery;
  types: { id: string; name: string; active: boolean }[];
  /** The employees chosen, or null for somebody who sees nobody else: there is nobody to search. */
  people: LeaveCalendarPerson[] | null;
  /** HR's own three lists; null for everybody else. */
  organisation: LeaveCalendarOrganisation | null;
};

/** Employee, Company, Department, Team and Leave type: what the person may choose by, and nothing else. */
export function CalendarFilters({ query, types, people, organisation }: CalendarFiltersProps) {
  const t = useTranslations('leaveCalendar.filter');
  const typeOptions = types.map((type) => ({ value: type.id, label: type.active ? type.name : t('inactiveType', { name: type.name }) }));
  const companyName = new Map(organisation?.companies.map((c) => [c.id, c.name]));
  const companies = (organisation?.companies ?? []).map((c) => ({ value: c.id, label: c.name }));
  const all = (organisation?.departments ?? []).map((d) => ({ value: d.id, label: d.name, companyId: d.companyId, description: companies.length > 1 && d.companyId ? companyName.get(d.companyId) : undefined }));
  const ofCompany = (companyId: string | null | undefined) => (companyId ? all.filter((d) => d.companyId === null || d.companyId === companyId) : all);
  const teams = (organisation?.teams ?? []).map((team) => ({ value: team, label: team }));
  return (
    <div className="@container space-y-3">
      <div className={cn('grid grid-cols-1 gap-3 @lg:grid-cols-2', organisation ? (teams.length > 0 ? '@4xl:grid-cols-[minmax(0,1.6fr)_repeat(4,minmax(0,1fr))]' : '@4xl:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))]') : people ? '@4xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)_minmax(0,1.6fr)]' : '@4xl:grid-cols-4')}
        role="group" aria-label={t('label')} data-testid="leave-calendar-filter">
        {people && <PeopleSearch query={query} people={people} />}
        {organisation && (
          <>
            <Choice query={query} name="company" all={t('allCompanies')} options={companies} stored={among(companies, query.companyId)}
              // A department of another company would leave nothing: it goes with the company.
              onChoose={(companyId, from) => ({ companyId, ...(from.departmentId && !ofCompany(companyId).some((d) => d.value === from.departmentId) ? { departmentId: null } : {}) })} />
            <Choice query={query} name="department" all={t('allDepartments')} options={ofCompany(query.companyId).map(({ value, label, description }) => ({ value, label, description }))} stored={among(ofCompany(query.companyId), query.departmentId)}
              onChoose={(departmentId) => ({ departmentId })} />
            {teams.length > 0 && <Choice query={query} name="team" all={t('allTeams')} options={teams} stored={among(teams, query.team)} onChoose={(team) => ({ team })} />}
          </>
        )}
        <Choice query={query} name="leaveType" all={t('allLeaveTypes')} options={typeOptions} stored={among(typeOptions, query.leaveTypeId)} onChoose={(leaveTypeId) => ({ leaveTypeId })} />
      </div>
      {people && <ChosenPeople query={query} people={people} />}
    </div>
  );
}

export const LEAVE_CALENDAR_PEOPLE_ENDPOINT = '/api/leave/calendar/people';
const SEARCH_WAIT_MS = 250;
const personLabel = (p: LeaveCalendarPerson) => (p.employeeCode ? `${p.name} · ${p.employeeCode}` : p.name);

/** Search by name or Employee ID. The server searches, among the people this person may see; a choice is added to the ones chosen before. */
function PeopleSearch({ query, people }: { query: LeaveCalendarQuery; people: LeaveCalendarPerson[] }) {
  const t = useTranslations('leaveCalendar.filter');
  const { change } = useShell();
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [found, setFound] = useState<{ search: string; people: LeaveCalendarPerson[]; more: boolean } | { search: string; failed: true } | null>(null);
  const base = useId(), box = useRef<HTMLDivElement>(null), list = useRef<HTMLDivElement>(null);
  const search = text.trim(), answer = found?.search === search ? found : null;
  const full = people.length >= LEAVE_CALENDAR_MAX_PEOPLE;
  const rows = answer && 'people' in answer ? answer.people.filter((p) => !query.people.includes(p.id)) : [];
  const at = Math.min(active, Math.max(0, rows.length - 1));
  useFitToView(open, list, rows.length);
  useEffect(() => {
    if (!open || full || answer) return;
    const stop = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(LEAVE_CALENDAR_PEOPLE_ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', credentials: 'same-origin', signal: stop.signal, body: JSON.stringify({ search }) });
        if (!response.ok) throw new Error('unavailable');
        const read = (await response.json()) as { people: LeaveCalendarPerson[]; more: boolean };
        if (!stop.signal.aborted) setFound({ search, ...read });
      } catch {
        if (!stop.signal.aborted) setFound({ search, failed: true });
      }
    }, search ? SEARCH_WAIT_MS : 0);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [open, full, answer, search]);

  const pick = (person: LeaveCalendarPerson) => {
    setText(''); setOpen(false); setActive(0);
    change(query, (from) => ({ people: [...from.people.filter((id) => id !== person.id), person.id].slice(-LEAVE_CALENDAR_MAX_PEOPLE) }));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') { if (open) { e.preventDefault(); setOpen(false); } return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) setOpen(true);
      else if (rows.length > 0) setActive((at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length);
      return;
    }
    if (e.key === 'Enter') { e.preventDefault(); if (open && rows[at]) pick(rows[at]); }
  };
  const note = full ? t('peopleFull', { max: LEAVE_CALENDAR_MAX_PEOPLE }) : !answer ? t('searching') : 'failed' in answer ? t('searchFailed') : rows.length === 0 ? t('nobodyFound') : answer.more ? t('morePeople') : null;
  return (
    <div className={cn(field, 'relative')} ref={box} data-testid="leave-calendar-filter-people"
      onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node | null)) setOpen(false); }}>
      <label htmlFor={`${base}-box`} className={fieldLabel}>{t('employee')}</label>
      <input id={`${base}-box`} type="text" role="combobox" autoComplete="off" maxLength={LEAVE_CALENDAR_SEARCH_MAX} value={text} placeholder={t('employeePlaceholder')} className={inputCls}
        aria-expanded={open} aria-controls={`${base}-list`} aria-autocomplete="list" aria-activedescendant={open && rows[at] ? `${base}-${rows[at].id}` : undefined}
        onChange={(e) => { setText(e.target.value); setActive(0); setOpen(true); }} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onKeyDown={onKeyDown} />
      {open && (
        <div ref={list} className="absolute left-0 z-50 mt-1 max-h-80 w-full min-w-64 overflow-y-auto rounded-md border border-border bg-popover text-sm text-popover-foreground shadow-lg">
          <ul id={`${base}-list`} role="listbox" aria-label={t('employeeResults')}>
            {rows.map((p, i) => (
              // The box keeps the focus, so a press does not close the list before it counts.
              <li key={p.id} id={`${base}-${p.id}`} role="option" aria-selected={i === at} data-person-choice={p.id} onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActive(i)} onClick={() => pick(p)}
                className={cn('cursor-pointer px-3 py-2 [overflow-wrap:anywhere]', i === at && 'bg-accent text-accent-foreground')}>
                <span className="block font-medium">{p.name}</span>
                {(p.employeeCode || p.position) && <span className="block text-xs text-muted-foreground">{[p.employeeCode, p.position].filter(Boolean).join(' · ')}</span>}
              </li>
            ))}
          </ul>
          {note && <p role="status" className="px-3 py-2 text-xs text-muted-foreground">{note}</p>}
        </div>
      )}
    </div>
  );
}

/** As tall as the buttons in it, which the app makes 2.75rem on a phone and for a finger. */
const chosenRow = 'h-9 max-sm:h-11 pointer-coarse:h-11';
/** Who is chosen. One line that is always there, so choosing somebody moves nothing; many of them slide inside it. */
function ChosenPeople({ query, people }: { query: LeaveCalendarQuery; people: LeaveCalendarPerson[] }) {
  const t = useTranslations('leaveCalendar.filter');
  const { change } = useShell();
  if (people.length === 0) return <p className={cn('flex items-center text-sm text-muted-foreground', chosenRow)} data-testid="leave-calendar-everyone"><span className="truncate">{t('everyone')}</span></p>;
  return (
    <div className={cn('flex min-w-0 items-center gap-2', chosenRow)} data-testid="leave-calendar-chosen">
      <ul aria-label={t('chosen')} className="flex h-full min-w-0 items-center gap-2 overflow-x-auto overflow-y-hidden">
        {people.map((p) => (
          <li key={p.id} data-chosen={p.id} className="flex h-8 shrink-0 items-center gap-1 rounded-full bg-muted pl-3 pr-1 text-sm max-sm:h-10 max-sm:pr-0 pointer-coarse:h-10 pointer-coarse:pr-0">
            {/* Where the filters are narrow (a phone, or a tablet beside the menu) the name alone, and a long one cut: the first can be removed as it stands, and the next one shows that there are more. */}
            <span className="whitespace-nowrap font-medium @max-xl:max-w-32 @max-xl:truncate @max-sm:max-w-24">{p.name}{p.employeeCode && <span className="@max-xl:hidden"> · {p.employeeCode}</span>}</span>
            <button type="button" aria-label={t('remove', { name: personLabel(p) })} onClick={() => change(query, (from) => ({ people: from.people.filter((id) => id !== p.id) }))}
              className="grid size-7 place-items-center rounded-full text-muted-foreground outline-none hover:bg-border hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"><X aria-hidden className="size-4" /></button>
          </li>
        ))}
      </ul>
      {/* On a phone it takes two lines, and is never narrower than its longest word. The words say so themselves: a phone gives every button its own least width (app/globals.css). */}
      <button type="button" onClick={() => change(query, () => ({ people: [] }))} className="h-8 shrink-0 rounded-md px-2 text-sm font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:h-11 max-sm:px-0 max-sm:text-right max-sm:leading-5"><span className="max-sm:block max-sm:min-w-min max-sm:max-w-28">{t('showEveryone')}</span></button>
    </div>
  );
}

/** A date typed one key at a time passes through other dates ("0002-01-11"), so what is typed waits until the typing stops. */
const TYPING_MS = 700;
const usable = (iso: string) => iso >= '1900-01-01' && iso <= '2999-12-31';

/** From and To. They always show the period on the screen; choosing one opens the List for the two dates. */
export function CalendarDates({ query, from, to }: { query: LeaveCalendarQuery; from: string; to: string }) {
  const t = useTranslations('leaveCalendar.filter');
  const { change: ask } = useShell();
  const shown = `${from} ${to}`;
  const [dates, setDates] = useState({ from, to, shown });
  // Another period came from the server: the fields follow it.
  if (dates.shown !== shown) setDates({ from, to, shown });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const open = (next: { from: string; to: string }) => {
    clearTimeout(timer.current);
    if (!usable(next.from) || !usable(next.to) || (next.from === from && next.to === to)) return;
    ask(query, () => ({ view: 'list', period: { date: next.from, range: next } }));
  };
  const change = (end: 'from' | 'to', value: string) => {
    let next = { from: dates.from, to: dates.to, [end]: value };
    // The other date follows, so the period never ends before it starts.
    if (usable(value) && next.from > next.to) next = { from: value, to: value };
    setDates({ ...next, shown });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => open(next), TYPING_MS);
  };
  const box = (end: 'from' | 'to') => (
    <div className={cn(field, 'sm:w-44')}>
      <span className={fieldLabel} aria-hidden>{t(end)}</span>
      <DateField label={t(end)} value={dates[end]} min="1900-01-01" max="2999-12-31" className={inputCls} data-testid={`leave-calendar-${end}`}
        onChange={(e) => change(end, e.target.value)} onBlur={() => open(dates)} onKeyDown={(e) => { if (e.key === 'Enter') open(dates); }} />
    </div>
  );
  return (
    <div className="grid grid-cols-2 items-end gap-x-3 gap-y-2 sm:flex sm:flex-wrap">
      {box('from')}
      {box('to')}
      <p className="col-span-2 text-sm text-muted-foreground sm:flex sm:min-h-9 sm:items-center">{t('rangeNote')}</p>
    </div>
  );
}

export function LeaveCalendarDrawer({ panel, day, leaveId, title, description, closeHref, closeLabel, children }: {
  /** What the address opens: a leave, a day, or nothing. */
  panel: string | null;
  day: string | null;
  leaveId: string | null;
  title: string;
  description: string | null;
  closeHref: string;
  closeLabel: string;
  children: ReactNode;
}) {
  const { go, openerRef } = useShell();
  const { open, body, startClosing } = useAddressDrawer(panel, { day, leaveId, title, description, children });
  return (
    <Drawer
      open={open}
      onOpenChange={(next) => { if (!next) { startClosing(); go(closeHref); } }}
      title={body?.title ?? ''}
      description={body?.description ?? undefined}
      closeLabel={closeLabel}
      onCloseAutoFocus={(event) => {
        event.preventDefault();
        // Back to what opened it. A shared link opens the panel with nothing pressed: then to the entry it shows, or the period.
        const from = openerRef.current ? document.getElementById(openerRef.current) : null;
        const entry = body?.leaveId ? document.querySelector<HTMLElement>(`[data-leave-request="${body.leaveId}"]`) : body?.day ? document.querySelector<HTMLElement>(`[data-more-day="${body.day}"]`) : null;
        (from ?? entry ?? document.getElementById('leave-calendar-period'))?.focus({ preventScroll: true });
        openerRef.current = null;
      }}
    >
      {body?.children}
    </Drawer>
  );
}
