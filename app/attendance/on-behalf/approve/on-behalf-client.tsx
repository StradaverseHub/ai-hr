'use client';

/**
 * Board 1d8bcf8e — the client parts of Attendance > Approve On Behalf: the filters, the links that open an approver or a request,
 * and the decision. The address is the view (lib/attendance-on-behalf-query.ts): nothing is filtered, counted or permitted here.
 */
import Link, { useLinkStatus } from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { AttendanceDecisionButton, AttendanceSubmissionError, AttendanceSubmissionForm, type AttendanceSubmissionAction } from '@/components/attendance-submission-form';
import { filterFormQuery } from '@/components/leave/own-list-filter';
import { useShellApprovalFacts } from '@/components/shell-approval-facts';
import { btnGhost, btnPrimary, inputCls } from '@/components/ui';
import { AnchoredPanel, useAnchoredPanel } from '@/components/ui/anchored-panel';
import { DateField } from '@/components/ui/date-field';
import { useActionFeedbackToast } from '@/components/ui/toast-trigger';
import { inAppHref, splitActionFeedback } from '@/lib/action-navigation';
import { ON_BEHALF_APPROVE_PATH, ON_BEHALF_REQUEST_TYPES, ON_BEHALF_WAITING_DAYS, type OnBehalfFilters } from '@/lib/attendance-on-behalf-query';
import { formatDmy } from '@/lib/date-display';
import { cn } from '@/lib/utils';

const label = 'mb-1 block text-xs font-medium text-muted-foreground';

export function OnBehalfFilter({ filters }: { filters: OnBehalfFilters }) {
  // Applying or clearing arrives as a new address; the fields start again from it.
  return <FilterForm key={JSON.stringify(filters)} filters={filters} />;
}

function FilterForm({ filters }: { filters: OnBehalfFilters }) {
  const t = useTranslations('attendanceApproveOnBehalf'), h = useTranslations('attendanceHistory');
  const router = useRouter();
  const [round, setRound] = useState(0);
  return (
    <form
      key={round}
      method="GET"
      action={ON_BEHALF_APPROVE_PATH}
      role="search"
      aria-label={t('filter.title')}
      onSubmit={(event) => {
        event.preventDefault();
        const qs = filterFormQuery(new FormData(event.currentTarget).entries());
        router.push(qs ? `${ON_BEHALF_APPROVE_PATH}?${qs}` : ON_BEHALF_APPROVE_PATH, { scroll: false });
      }}
      className="@container"
      data-testid="on-behalf-filter"
    >
      <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2 @4xl:grid-cols-5">
        {(['approver', 'employee'] as const).map((name) => (
          <label key={name} className="block min-w-0">
            <span className={label}>{t(`filter.${name}`)}</span>
            <input name={name} type="search" maxLength={100} defaultValue={filters[name] ?? ''} placeholder={t('filter.person')} className={inputCls} />
          </label>
        ))}
        <label className="block min-w-0">
          <span className={label}>{t('filter.type')}</span>
          <select name="type" defaultValue={filters.type ?? ''} className={inputCls}>
            <option value="">{t('filter.anyType')}</option>
            {ON_BEHALF_REQUEST_TYPES.map((type) => <option key={type} value={type}>{h(`types.${type}`)}</option>)}
          </select>
        </label>
        <SubmittedDate from={filters.from ?? ''} to={filters.to ?? ''} />
        <label className="block min-w-0">
          <span className={label}>{t('filter.waiting')}</span>
          <select name="waiting" defaultValue={filters.waiting ?? ''} className={inputCls}>
            <option value="">{t('filter.anyWait')}</option>
            {ON_BEHALF_WAITING_DAYS.map((days) => <option key={days} value={days}>{t('filter.days', { days })}</option>)}
          </select>
        </label>
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {/* Also clears what was typed but never applied, when the address already shows everything. */}
        <Link href={ON_BEHALF_APPROVE_PATH} scroll={false} prefetch={false} onClick={() => setRound((n) => n + 1)} className={btnGhost}>{t('filter.clear')}</Link>
        <button type="submit" className={btnPrimary}>{t('filter.apply')}</button>
      </div>
    </form>
  );
}

/** One field for the two ends of the submission date. The dates are chosen in a panel under it and posted by the field itself. */
function SubmittedDate({ from: firstFrom, to: firstTo }: { from: string; to: string }) {
  const t = useTranslations('attendanceApproveOnBehalf');
  const [from, setFrom] = useState(firstFrom);
  const [to, setTo] = useState(firstTo);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const close = () => { setOpen(false); button.current?.focus(); };
  const { at, anchorTo } = useAnchoredPanel({ open, onClose: close, width: 288, flipHeight: 230, align: 'start' });
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => { if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);
  const words = from && to ? t('filter.range', { from: formatDmy(from), to: formatDmy(to) }) : from ? t('filter.since', { date: formatDmy(from) }) : to ? t('filter.until', { date: formatDmy(to) }) : t('filter.anyDate');
  return (
    <div ref={root} className="min-w-0" onBlur={(event) => { if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
      <span id={`${id}-label`} className={label}>{t('filter.submitted')}</span>
      <input type="hidden" name="from" value={from} />
      <input type="hidden" name="to" value={to} />
      <button
        ref={button}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? `${id}-panel` : undefined}
        aria-labelledby={`${id}-label ${id}-value`}
        onClick={(event) => { if (!open) anchorTo(event.currentTarget); setOpen(!open); }}
        className={cn(inputCls, 'items-center justify-between gap-2 text-left')}
      >
        <span id={`${id}-value`} className={cn('truncate tabular-nums', !from && !to && 'text-muted-foreground')}>{words}</span>
        <ChevronDown aria-hidden className="size-4 shrink-0 opacity-60" />
      </button>
      {open && (
        <AnchoredPanel at={at} id={`${id}-panel`} role="dialog" aria-labelledby={`${id}-label`} className="w-72 space-y-3">
          <div className="space-y-1">
            <span aria-hidden className={label}>{t('filter.from')}</span>
            <DateField label={t('filter.fromLabel')} value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} className={inputCls} />
          </div>
          <div className="space-y-1">
            <span aria-hidden className={label}>{t('filter.to')}</span>
            <DateField label={t('filter.toLabel')} value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} className={inputCls} />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" className={btnGhost} onClick={() => { setFrom(''); setTo(''); }}>{t('filter.clearDates')}</button>
            <button type="button" className={btnPrimary} onClick={close}>{t('filter.done')}</button>
          </div>
        </AnchoredPanel>
      )}
    </div>
  );
}

/** The line that says how many are waiting. When what had the keyboard has left the page (an approver whose last request was just
 *  decided), this line takes it, so the next Tab continues in the list and the new numbers are read out. */
export function OnBehalfWaiting({ id, className, children }: { id: string; className?: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null), had = useRef<Element | null>(null);
  useEffect(() => {
    const note = () => { had.current = document.activeElement; };
    document.addEventListener('focusin', note);
    return () => document.removeEventListener('focusin', note);
  }, []);
  useEffect(() => {
    if (had.current && !had.current.isConnected && document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
  });
  return <h2 ref={heading} id={id} tabIndex={-1} className={cn('outline-none!', className)}>{children}</h2>;
}

/** Dimmed, never resized, while the view it opens is on its way. */
function LinkBody({ className, children }: { className?: string; children: ReactNode }) {
  const { pending } = useLinkStatus();
  return <span className={cn(className, pending && 'opacity-50')} aria-busy={pending || undefined}>{children}</span>;
}
export function OnBehalfLink({ bodyClassName, children, ...props }: Omit<ComponentProps<typeof Link>, 'scroll' | 'prefetch'> & { bodyClassName?: string }) {
  return <Link {...props} scroll={false} prefetch={false}><LinkBody className={bodyClassName}>{children}</LinkBody></Link>;
}

/** Approve or reject for the assigned approver. A refusal is shown beside the buttons and keeps what was typed; an accepted
 *  decision opens the same view again inside the app frame, with the numbers read again. */
export function OnBehalfDecisionForm({ action, fields, focusId }: {
  action: AttendanceSubmissionAction;
  /** What the decision names, and the address to come back to. */
  fields: Readonly<Record<string, string>>;
  /** The approver's own heading, which stays on the page: the keyboard goes there when this form leaves it. */
  focusId: string;
}) {
  const t = useTranslations('attendanceApproveOnBehalf'), o = useTranslations('attendanceOnBehalf');
  const router = useRouter();
  const shell = useShellApprovalFacts();
  const showFeedback = useActionFeedbackToast();
  const remarks = useRef<HTMLTextAreaElement>(null);
  const need = (reason: boolean) => remarks.current?.setCustomValidity(reason && !remarks.current.value.trim() ? t('remarksRequired') : '');
  return (
    <AttendanceSubmissionForm
      action={action}
      errorPlaced
      onNavigate={(result) => {
        const target = inAppHref(result.navigate);
        if (!target) return;
        const { href, feedback } = splitActionFeedback(target);
        showFeedback(feedback);
        document.getElementById(focusId)?.focus({ preventScroll: true });
        router.push(href, { scroll: false });
        if (result.refreshShellApprovals) void shell?.refresh();
      }}
    >
      {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <label className="block">
        <span className={label}>{t('remarks')}</span>
        <textarea ref={remarks} name="remarks" rows={3} maxLength={1000} placeholder={t('remarksPlaceholder')} onInput={() => need(false)} className={cn(inputCls, 'block h-auto min-h-20 resize-y py-2')} />
      </label>
      {/* The refusal stands beside the buttons, or under them on a phone: neither place moves a field or a button. */}
      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1 text-sm"><AttendanceSubmissionError>{null}</AttendanceSubmissionError></div>
        <div className="flex flex-wrap justify-end gap-2">
          <AttendanceDecisionButton name="decision" value="rejected" className={btnGhost} onClick={() => need(true)}>{o('rejectOnBehalf')}</AttendanceDecisionButton>
          <AttendanceDecisionButton name="decision" value="approved" className={btnPrimary} onClick={() => need(false)}>{o('approveOnBehalf')}</AttendanceDecisionButton>
        </div>
      </div>
    </AttendanceSubmissionForm>
  );
}
