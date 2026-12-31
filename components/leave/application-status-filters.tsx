'use client';

/**
 * Board 46df174c — the head of the list on Leave > HR > Application History: which rows are shown, the Filters button, and the
 * one line of filters it opens between the head and the table.
 *
 * The line is closed every time the page opens and stays as HR leaves it until they leave the page: that is state of this page,
 * not of the address. What narrows the list is only ever the address: applying writes every field into it, and the server reads
 * it, narrows, counts and pages. The number on the button is therefore counted from the address too, so a list that is shorter
 * than it looks always says so, whether the line is open or not.
 *
 * What HR chose and has not applied stays: when the line is closed, when a status is pressed and when the list turns a page.
 * A field starts again from the address only when the address says something new about that field.
 */
import { ChevronDown } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { Combobox, type ComboboxOption } from '@/components/ui/combobox';
import { DateField } from '@/components/ui/date-field';
import { useFitToView } from '@/components/ui/fit-to-view';
import { MultiSelectPopover } from '@/components/ui/multi-select-popover';
import { SameSpace } from '@/components/ui/same-space';
import {
  APPLICATION_STATUS_MAX_CHOICES, applicationFiltersInUse, applicationStatusHref, approverFilter, approverFilterValue,
  type ApplicationStatusFilters as Filters, type ApplicationStatusQuery,
} from '@/lib/leave-application-status';
import { cn } from '@/lib/utils';
import type { ApplicationApproverChoice } from '@/packs/leave/service';

/** The people applications wait for now, read once when the list is first opened. */
export const APPROVERS_ENDPOINT = '/api/leave/application-status/approvers';

/** What the fields hold: '' and an empty list are "nothing chosen". */
type Draft = {
  q: string; companies: string[]; departments: string[]; leaveTypes: string[]; from: string; to: string;
  appliedFrom: string; appliedTo: string; approver: string; cancelling: boolean;
};
const draftOf = (f: Filters): Draft => ({
  q: f.q ?? '', companies: f.companyIds ?? [], departments: f.departmentIds ?? [], leaveTypes: f.leaveTypeIds ?? [], from: f.from ?? '', to: f.to ?? '',
  appliedFrom: f.appliedFrom ?? '', appliedTo: f.appliedTo ?? '', approver: approverFilterValue(f.approver), cancelling: f.cancelling === true,
});
const NOTHING = draftOf({});
const NOTHING_MORE: Partial<Draft> = { appliedFrom: '', appliedTo: '', approver: '', cancelling: false };
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Two dates of a range, the earlier one first whichever box it was chosen in. */
const inOrder = (a: string, b: string): [string | undefined, string | undefined] => (a && b && a > b ? [b, a] : [a || undefined, b || undefined]);

type FilterProps = {
  /** What the address asks for. */
  query: ApplicationStatusQuery;
  companies: { id: string; name: string }[];
  /** `companyId` null: a department every company shares. */
  departments: { id: string; name: string; companyId: string | null; company: string | null }[];
  leaveTypes: { id: string; name: string }[];
  roles: ComboboxOption[];
  /** The person the address already names, so the field reads their name before the list is opened. */
  approver: ComboboxOption | null;
};

export function ApplicationStatusFilters({ range, steps, ...filters }: FilterProps & {
  /** "1 to 18 of 18, oldest first". */
  range: ReactNode;
  /** Previous and Next. */
  steps: ReactNode;
}) {
  const t = useTranslations('leaveApplicationStatus.filter');
  const [open, setOpen] = useState(false);
  const row = useId();
  const inUse = applicationFiltersInUse(filters.query.filters).all;
  return (
    <>
      <div className="flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-2.5">
        {range}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-expanded={open} aria-controls={row} onClick={() => setOpen(!open)} data-testid="application-status-filters" className={cn(btnGhost, 'gap-1.5 whitespace-nowrap tabular-nums')}>
            {/* The number has its room from the start: the buttons beside it stay where they are when it comes and goes. */}
            <SameSpace show={inUse > 0 ? 'some' : 'none'} options={[{ key: 'none', text: t('button') }, { key: 'some', text: t('buttonCount', { count: inUse || 8 }) }]} />
            <ChevronDown aria-hidden className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
          </button>
          {steps}
        </div>
      </div>
      {/* Closed, it takes no height and its fields keep what was typed. Above the table: its last column is a layer of its own. */}
      <div id={row} hidden={!open} data-testid="application-status-filter-row" className="relative z-10 border-b border-border bg-muted/30 px-4 py-3">
        <FilterForm {...filters} />
      </div>
    </>
  );
}

const caption = 'text-xs font-medium text-muted-foreground';
const field = 'flex min-w-0 flex-col gap-1.5';
/** Where the line only just fits (a 1280 screen beside the wide menu), the fields and buttons are drawn a little closer. */
const tight = '@min-[54rem]:@max-[68rem]:px-2 @min-[54rem]:@max-[68rem]:text-[13px]';
const control = cn(inputCls, 'px-2.5', tight);
/** A date box is as tall as the menus beside it, which the app makes 2.75rem on a phone and for a finger. */
const dateHeight = 'max-sm:h-11 pointer-coarse:h-11';
const button = cn('whitespace-nowrap px-3', tight);
/** A long name goes onto a second line in the list a menu opens; the list is never wider than the window. */
const wholeNames = 'w-80 [&_label>span]:whitespace-normal [&_label>span]:[overflow-wrap:anywhere]';

function FilterForm({ query, companies, departments, leaveTypes, roles, approver }: FilterProps) {
  const t = useTranslations('leaveApplicationStatus.filter');
  const router = useRouter();
  const applied = draftOf(query.filters);
  const [draft, setDraft] = useState(applied);
  const [seen, setSeen] = useState(applied);
  const [sent, setSent] = useState<Draft | null>(null);
  if (!same(applied, seen)) {
    // Another address: a field it says something new about follows it. One that was applied from here and changed again while the
    // list was on its way keeps what it holds now.
    const keep = (key: keyof Draft) => same(applied[key], seen[key]) || (sent !== null && same(applied[key], sent[key]));
    setDraft({ ...applied, ...(Object.fromEntries((Object.keys(applied) as (keyof Draft)[]).filter(keep).map((key) => [key, draft[key]])) as Partial<Draft>) });
    setSeen(applied);
    setSent(null);
  }
  const set = (change: Partial<Draft>) => setDraft((now) => ({ ...now, ...change }));
  const approvers = useApprovers(roles, approver);

  const [more, setMore] = useState(false);
  const moreRoot = useRef<HTMLDivElement>(null), moreButton = useRef<HTMLButtonElement>(null);
  /** Closes More Filters; a field that had the focus gives it back to the button. */
  const closeMore = () => {
    if (moreRoot.current?.contains(document.activeElement)) moreButton.current?.focus();
    setMore(false);
  };

  /** All of the companies or leave types is no filter. Not so for departments: an employee can have none. */
  const some = (chosen: string[], offered?: readonly unknown[]) => (chosen.length === 0 || chosen.length === offered?.length ? undefined : chosen);
  const apply = () => {
    const [from, to] = inOrder(draft.from, draft.to), [appliedFrom, appliedTo] = inOrder(draft.appliedFrom, draft.appliedTo);
    const filters: Filters = {
      q: draft.q.trim() || undefined, companyIds: some(draft.companies, companies), departmentIds: some(draft.departments), leaveTypeIds: some(draft.leaveTypes, leaveTypes),
      from, to, appliedFrom, appliedTo, approver: approverFilter(draft.approver || undefined), cancelling: draft.cancelling || undefined,
    };
    const next = draftOf(filters);
    setDraft(next);
    setSent(next);
    closeMore();
    // Leave waiting to be cancelled is approved leave: asking for it opens Approved.
    router.push(applicationStatusHref({ ...query, filters }, { status: filters.cancelling ? 'approved' : query.status, page: null, requestId: null }), { scroll: false });
  };

  const several = companies.length > 1;
  const offered = departments.filter((d) => d.companyId === null || draft.companies.length === 0 || draft.companies.includes(d.companyId));
  const pickCompanies = (next: string[]) => {
    const inOthers = new Set(next.length === 0 ? [] : departments.filter((d) => d.companyId !== null && !next.includes(d.companyId)).map((d) => d.id));
    set({ companies: next, departments: draft.departments.filter((id) => !inOthers.has(id)) });
  };
  /** Enter in a menu belongs to the menu: it does not send the form from under it. */
  const keepEnter = (e: KeyboardEvent) => { if (e.key === 'Enter' && e.target instanceof HTMLInputElement) e.preventDefault(); };
  /** One menu of several choices. `every`: choosing all of them is allowed whatever their number, for it is the same as "All". */
  const menu = (label: string, options: { id: string; name: string }[], chosen: string[], choose: (next: string[]) => void, every: boolean) => (
    <div className="min-w-0" onKeyDown={keepEnter}>
      <MultiSelectPopover
        label={label}
        allLabel={t('all')}
        options={options}
        selected={new Set(chosen)}
        onChange={(next) => choose(every && next.size >= options.length ? [...next] : [...next].slice(0, APPLICATION_STATUS_MAX_CHOICES))}
        searchPlaceholder={t('search')}
        selectAllLabel={t('selectAll')}
        clearAllLabel={t('clearChoice')}
        selectedCount={(count) => t('chosen', { count })}
        emptyLabelFor={() => t('noResults')}
        nameWhenOne
        triggerClassName={cn('w-full gap-1 px-2.5', tight, chosen.length === 0 && 'text-muted-foreground')}
        panelClassName={wholeNames}
        footer={chosen.length === APPLICATION_STATUS_MAX_CHOICES && options.length > chosen.length
          ? () => <p role="status" className="w-full px-1 text-xs text-muted-foreground">{t('limit', { count: APPLICATION_STATUS_MAX_CHOICES })}</p> : undefined}
      />
    </div>
  );
  const date = (key: 'from' | 'to' | 'appliedFrom' | 'appliedTo', label: string, emptyText: string, className: string) => (
    // Read out as its name, and with a date chosen as its name and the date.
    <DateField value={draft[key]} onChange={(e) => set({ [key]: e.target.value })} label={label} aria-label={draft[key] ? undefined : label} emptyText={emptyText} className={className} />
  );
  const leaveDate = useId();

  return (
    <form
      noValidate
      data-testid="application-status-filter"
      onSubmit={(e) => {
        e.preventDefault();
        apply();
      }}
      className="@container"
    >
      <div className={cn(
        'grid grid-cols-1 gap-3 @xl:grid-cols-2',
        // The two dates always show whole; Leave Type has a little more room than Company and Department, for "Annual Leave".
        '[--dates:13rem] @min-[68rem]:[--dates:14.25rem]',
        '@min-[54rem]:grid-cols-[minmax(var(--dates),1.3fr)_repeat(2,minmax(0,.95fr))_repeat(2,minmax(0,1.1fr))_auto] @min-[54rem]:items-end @min-[54rem]:gap-2',
      )}>
        <div role="group" aria-labelledby={leaveDate} className={field}>
          <span id={leaveDate} className={caption}>{t('leave')}</span>
          {/* One box for the two dates. A calendar for each opens from its own half. */}
          <div className={cn(control, dateHeight, 'items-center gap-1 py-0 has-[:focus-visible]:border-ring [&_[data-date-field]]:min-w-0 [&_[data-date-field]]:flex-1 [&_[data-date-field]>svg]:hidden')}>
            {date('from', t('fromLabel', { field: t('leave') }), t('from'), 'h-full rounded-sm')}
            <span aria-hidden className="text-muted-foreground">–</span>
            {date('to', t('toLabel', { field: t('leave') }), t('to'), 'h-full rounded-sm')}
          </div>
        </div>
        {menu(t('company'), companies, draft.companies, pickCompanies, true)}
        {menu(t('department'), offered.map((d) => ({ id: d.id, name: several && d.company ? `${d.name} · ${d.company}` : d.name })), draft.departments, (next) => set({ departments: next }), false)}
        {menu(t('leaveType'), leaveTypes, draft.leaveTypes, (next) => set({ leaveTypes: next }), true)}
        <label className={field}>
          <span className={caption}>{t('employee')}</span>
          <input type="search" maxLength={100} value={draft.q} onChange={(e) => set({ q: e.target.value })} placeholder={t('employeePlaceholder')} className={control} />
        </label>
        <div className="relative flex flex-wrap items-center gap-2 @xl:col-span-2 @min-[54rem]:static @min-[54rem]:col-span-1 @min-[54rem]:flex-nowrap">
          <MoreFilters root={moreRoot} trigger={moreButton} open={more} onOpenChange={setMore} onClose={closeMore} inUse={applicationFiltersInUse(query.filters).more}>
            <div className="grid grid-cols-1 gap-3 @sm:grid-cols-2">
              {(['appliedFrom', 'appliedTo'] as const).map((key) => (
                <div key={key} className={field}>
                  <span aria-hidden className={caption}>{t(key)}</span>
                  {date(key, t(key), t('chooseDate'), cn(inputCls, dateHeight, 'min-w-0 px-2.5'))}
                </div>
              ))}
            </div>
            <div className={field} onFocus={() => void approvers.load()}>
              <span aria-hidden className={caption}>{t('approver')}</span>
              <Combobox controlled value={draft.approver} onValueChange={(value) => set({ approver: value })} ariaLabel={t('approver')} placeholder={t('anyone')} searchPlaceholder={t('search')}
                noResultsLabel={approvers.nothingFound} legacySuffix="" options={approvers.options} className={cn(inputCls, 'px-2.5')} />
            </div>
            <label className="flex items-center gap-2.5 text-sm">
              <input type="checkbox" checked={draft.cancelling} onChange={(e) => set({ cancelling: e.target.checked })} className="size-4 shrink-0 accent-[var(--color-primary)]" />
              {t('onlyCancelling')}
            </label>
            <button type="button" onClick={() => set(NOTHING_MORE)} className="inline-flex items-center self-start text-sm font-medium text-primary hover:underline">{t('clearMore')}</button>
          </MoreFilters>
          {/* Green in every look, also in Atelier, which draws the main button of a card with a table in ink: this card has no table while the
              list is empty, and the button must not change its colour with it. */}
          <button type="submit" className={cn(btnPrimary, 'bg-(--primary) atelier:rounded-lg', button)}>{t('apply')}</button>
          <Link
            href={applicationStatusHref({ ...query, filters: {} }, { status: 'pending', page: null, requestId: null })}
            scroll={false}
            prefetch={false}
            // Also clears what was chosen but never applied, when the address already shows the opening view.
            onClick={() => { setDraft(NOTHING); closeMore(); }}
            className={cn(btnGhost, button)}
          >
            {t('clear')}
          </Link>
        </div>
      </div>
    </form>
  );
}

/** The button and the filters it opens over the table, so that the line above never becomes two. */
function MoreFilters({ root, trigger, open, onOpenChange, onClose, inUse, children }: {
  root: RefObject<HTMLDivElement | null>;
  trigger: RefObject<HTMLButtonElement | null>;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onClose: () => void;
  /** How many of these filters the address uses. */
  inUse: number;
  children: ReactNode;
}) {
  const t = useTranslations('leaveApplicationStatus.filter');
  const panel = useRef<HTMLDivElement>(null), id = useId();
  useFitToView(open, panel);
  const latest = useRef(onClose);
  useEffect(() => { latest.current = onClose; });
  useEffect(() => {
    if (!open) return;
    const pressed = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) latest.current(); };
    // A list opened inside it closes first: that field marks the key as used.
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) latest.current(); };
    document.addEventListener('mousedown', pressed);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', pressed);
      document.removeEventListener('keydown', key);
    };
  }, [open, root]);
  return (
    // On a narrow screen the panel is as wide as the line of buttons and stands under it, or above it where there is more room; beside the
    // fields, under its own button.
    <div ref={root} className="@min-[54rem]:relative" onBlur={(e) => { if (open && e.relatedTarget && !root.current?.contains(e.relatedTarget)) onOpenChange(false); }}>
      <button ref={trigger} type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => onOpenChange(!open)} data-testid="application-status-more-filters" className={cn(btnGhost, 'relative gap-1', button)}>
        {t('moreFilters')}
        <ChevronDown aria-hidden className={cn('size-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} />
        {/* On the corner, so the button is as wide with it as without. */}
        {inUse > 0 && <span className="absolute -right-1.5 -top-1.5 grid size-4 place-items-center rounded-full bg-primary text-[10px] font-semibold leading-none text-primary-foreground tabular-nums">{inUse}</span>}
      </button>
      {open && (
        <div id={id} ref={panel} role="group" aria-label={t('moreFilters')} data-testid="application-status-more-panel"
          className="absolute inset-x-0 top-full z-50 mt-1 flex max-w-[27rem] flex-col gap-4 rounded-lg border border-border bg-popover p-4 text-popover-foreground shadow-lg @min-[54rem]:left-auto @min-[54rem]:w-[27rem]">
          {children}
        </div>
      )}
    </div>
  );
}

/** Who an application can wait for: an approver type, or a person. The people are read when the field is first reached, and kept
 *  while the page is open, so that somebody chosen from them keeps their name when More Filters closes. */
function useApprovers(roles: ComboboxOption[], named: ComboboxOption | null) {
  const t = useTranslations('leaveApplicationStatus.filter');
  const [people, setPeople] = useState<{ state: 'idle' | 'loading' | 'failed' } | { state: 'ready'; people: ApplicationApproverChoice[]; more: boolean }>({ state: 'idle' });
  const load = async () => {
    if (people.state === 'loading' || people.state === 'ready') return;
    setPeople({ state: 'loading' });
    try {
      const response = await fetch(APPROVERS_ENDPOINT, { cache: 'no-store' });
      if (!response.ok) throw new Error('unavailable');
      const read = (await response.json()) as { people: ApplicationApproverChoice[]; more: boolean };
      setPeople({ state: 'ready', people: read.people, more: read.more });
    } catch {
      setPeople({ state: 'failed' });
    }
  };
  const note = (key: 'loading' | 'loadFailed' | 'more', count = 0): ComboboxOption => ({ value: `note:${key}`, label: t(key, { count }), disabled: true });
  const listed: ComboboxOption[] = people.state === 'ready' ? people.people.map((p) => ({ value: p.id, label: p.name, description: p.code ?? undefined })) : [];
  const options: ComboboxOption[] = [
    ...roles,
    // The chosen person stays a choice even when nothing waits for them any more.
    ...(named && !listed.some((p) => p.value === named.value) ? [named] : []),
    ...listed,
    ...(people.state === 'ready' ? (people.more ? [note('more', people.people.length)] : []) : [note(people.state === 'failed' ? 'loadFailed' : 'loading')]),
  ];
  return { load, options, nothingFound: t(people.state === 'ready' ? 'noResults' : people.state === 'failed' ? 'loadFailed' : 'loading') };
}
