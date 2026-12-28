'use client';

/**
 * Board ff39792c — the client parts of Leave > Leave Calendar: its links, buttons and filters, and the panel at the side.
 * The address is the view: each of these opens another address, and the server reads it, narrows and counts. Nothing is
 * filtered here, and nothing here changes a record.
 *
 * NOTHING MOVES while the next view is on its way: the calendar is dimmed in place, and every control keeps its box.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { createContext, useContext, useEffect, useRef, useState, useTransition, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { inputCls } from '@/components/ui';
import { Combobox } from '@/components/ui/combobox';
import { DateField } from '@/components/ui/date-field';
import { Drawer } from '@/components/ui/drawer';
import { leaveCalendarHref, type LeaveCalendarQuery } from '@/lib/leave-calendar';
import { cn } from '@/lib/utils';
import { useAddressDrawer } from './address-drawer';

type Shell = { go: (href: string) => void; pending: boolean; /** The button the open panel was opened from. */ openerRef: RefObject<string | null> };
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
  return <ShellContext value={{ go: (href) => start(() => router.push(href, { scroll: false })), pending, openerRef }}>{children}</ShellContext>;
}

/** The part that the controls redraw. It is never shorter than a month, so a short List does not make the page jump. */
export function CalendarRegion({ children }: { children: ReactNode }) {
  const { pending } = useShell();
  return <div aria-busy={pending || undefined} data-testid="leave-calendar-region" className={cn('min-h-[48rem] transition-opacity', pending && 'opacity-60')}>{children}</div>;
}

/** Previous, Today, Next and the views. */
export function CalendarLink({ href, label, current, className, testId, children }: { href: string; label?: string; current?: boolean; className: string; testId: string; children: ReactNode }) {
  const { go } = useShell();
  return (
    <Link href={href} scroll={false} prefetch={false} aria-label={label} aria-current={current ? 'true' : undefined} data-testid={testId} className={className}
      onNavigate={(e) => { e.preventDefault(); go(href); }}>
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

/** Leave type. A choice opens at once: there is nothing to apply. */
export function LeaveTypeFilter({ query, types }: { query: LeaveCalendarQuery; types: { id: string; name: string; active: boolean }[] }) {
  const t = useTranslations('leaveCalendar.filter');
  const { go } = useShell();
  // One that is not among the choices is not printed as its id; the page says that it is not available.
  const stored = types.some((type) => type.id === query.leaveTypeId) ? query.leaveTypeId! : '';
  const [chosen, setChosen] = useState({ id: stored, stored });
  if (chosen.stored !== stored) setChosen({ id: stored, stored });
  return (
    <div className={field}>
      <span className={fieldLabel} aria-hidden>{t('leaveType')}</span>
      <Combobox controlled value={chosen.id} onValueChange={(id) => { setChosen({ id, stored }); go(leaveCalendarHref(query, { leaveTypeId: id || null })); }} ariaLabel={t('leaveType')}
        placeholder={t('allLeaveTypes')} searchPlaceholder={t('search')} noResultsLabel={t('noResults')} searchValue={false} legacySuffix="" data-testid="leave-calendar-type"
        options={types.map((type) => ({ value: type.id, label: type.active ? type.name : t('inactiveType', { name: type.name }) }))} />
    </div>
  );
}

/** A date typed one key at a time passes through other dates ("0002-01-11"), so what is typed waits until the typing stops. */
const TYPING_MS = 700;
const usable = (iso: string) => iso >= '1900-01-01' && iso <= '2999-12-31';

/** From and To. They always show the period on the screen; choosing one opens the List for the two dates. */
export function CalendarDates({ query, from, to }: { query: LeaveCalendarQuery; from: string; to: string }) {
  const t = useTranslations('leaveCalendar.filter');
  const { go } = useShell();
  const shown = `${from} ${to}`;
  const [dates, setDates] = useState({ from, to, shown });
  // Another period came from the server: the fields follow it.
  if (dates.shown !== shown) setDates({ from, to, shown });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const open = (next: { from: string; to: string }) => {
    clearTimeout(timer.current);
    if (!usable(next.from) || !usable(next.to) || (next.from === from && next.to === to)) return;
    go(leaveCalendarHref(query, { view: 'list', period: { date: next.from, range: next } }));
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
