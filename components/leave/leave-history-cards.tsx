'use client';

/**
 * The Leave Application History on Leave Request — one row per application, and the slide-out details.
 *
 * c507f512: the plan's columns (Leave Type, Start Date, End Date, Duration, Submitted, Application ID, Status, View
 * Details), with who the application waits for, or who decided it, as a small line under its status. Below `lg` each
 * row is stacked and every value carries its column's name. Filtering, sorting, counting and paging are the server's
 * (components/leave/own-leave-history.tsx); nothing is filtered here.
 *
 * DB-free client island: every record arrives as a plain PRE-TRANSLATED entry from the RSC. The action dialogs
 * (EditLeaveDialog / CancelLeaveDialog / CancelDatesDialog) and the LeaveDateOutcome breakdown are RSC-rendered
 * nodes passed through `actions` / `dateOutcome` — each dialog is its own portal-based Radix form with the hidden
 * leaveRequestId INSIDE its own <form>, so submitting from within this panel posts the same server actions
 * unchanged. Rendered ONLY in the detail panel, never on a row.
 *
 * Substrate: read-only presentation → NO DomainEvent. // substrate: read-only, no event
 */
import { Fragment, type ReactNode, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Drawer } from '@/components/ui/drawer';
import { formatDmy } from '@/lib/date-display';
import { leaveVisual, type LeaveVisualInput } from '@/lib/leave-visual';
// 4a1abc4a: the paid/unpaid split lines are day figures off the same ledger, so they print like every
// other day figure rather than however JavaScript happened to stringify the number.
import { dayPluralCategory, formatDays } from '@/lib/day-format';

/** Status badge colours — shared with Upcoming Leave (incl. the derived 'partial' / 'pendingCancellation' keys). */
export const LEAVE_HISTORY_STATUS_BADGE: Record<string, string> = {
  pending: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400',
  approved: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400',
  rejected: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400',
  cancelled: 'bg-muted text-muted-foreground',
  partial: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400',
  // r301 (83511d3b) — an approved leave with a cancellation waiting for approval.
  pendingCancellation: 'bg-orange-50 text-orange-800 dark:bg-orange-500/10 dark:text-orange-400',
};

/** r301 — one line of a progress list: done (green), current (amber), upcoming (hollow); r302 adds rejected. */
const PROGRESS_DOT: Record<'done' | 'current' | 'upcoming' | 'rejected', string> = {
  done: 'bg-emerald-600 dark:bg-emerald-400',
  current: 'bg-amber-500 ring-4 ring-amber-200 dark:ring-amber-500/30',
  upcoming: 'border-2 border-muted-foreground/40 bg-transparent',
  rejected: 'bg-rose-600 dark:bg-rose-400',
};

export type LeaveProgressStep = {
  /** Pre-translated, e.g. "Level 2 · Department Head · Dora Head". */
  label: string;
  /** Pre-translated second line, e.g. "Approved 12 Oct 2026, 09:14" or "Waiting for approval". */
  detail: string | null;
  state: 'done' | 'current' | 'upcoming' | 'rejected';
};

/** Another of the same person's applications, and the address that opens it here. */
export type LeaveApplicationLink = { applicationId: string; href: string };

export type LeaveHistoryEntry = {
  id: string;
  /** What HR and the employee quote: the first eight characters, or an imported application's own reference. */
  applicationId: string;
  leaveType: string;
  /** The leave type's configured look, for the round icon beside its name. */
  typeVisual: LeaveVisualInput;
  /** Emergency-Leave child tag (0106) — pre-translated; null for ordinary requests. */
  groupLabel: string | null;
  /** ISO yyyy-mm-dd bounds. */
  startDate: string;
  endDate: string;
  days: number;
  /** r302 — the date the request was submitted, tenant-local ISO yyyy-mm-dd. Null when it is not known (a split made
   *  before r299 recorded its lineage). */
  appliedOn: string | null;
  /** c507f512 — pre-translated; when some of the application's days were given back, this row was made that day. */
  separatedLine: string | null;
  /** r302 — the employee's own reason, as submitted. */
  reason: string | null;
  /** fef49b9a — the paid/unpaid breakdown, PRE-TRANSLATED and pre-split by lib/leave-split.ts on the
   *  server (this island translates nothing). null when the request was fully covered by the balance,
   *  which is the common case and renders exactly as before. */
  splitRows: { label: string; days: number; unpaid: boolean }[] | null;
  /** Pre-translated card duration suffix (half-day / hourly session); null for full-day rows. */
  sessionSuffix: string | null;
  /** Pre-translated panel Session value — always present ("Full day" default, hourly incl. its window). */
  sessionLabel: string;
  /** Badge colour key: 'partial' for the derived partially-approved display, else the DB status. */
  statusKey: string;
  /** Pre-translated status text (incl. "Partially approved"). */
  statusLabel: string;
  /**
   * r302 — the small line under the row's status, pre-translated: "Waiting for Marcus Manager · Level 2 of 2" on a pending
   * request, "Approved by …" / "Rejected by …" on a decided one. Names come from migration 0472's read of the
   * caller's OWN requests; a role level (HR, Payroll) is named by its label, never by a person. null ⇒ no line.
   */
  approverLine: string | null;
  /**
   * r302 — the approval progress for the View panel: Submitted → each level (kind label, approver name, decision
   * and time) → the outcome, the current level highlighted. Pre-translated. null when there is nothing to show.
   */
  approvalProgress: LeaveProgressStep[] | null;
  /** r302 — the whole-request rejection reason (the `leave-request.rejected` event), pre-trimmed. */
  rejectionReason: string | null;
  /**
   * r302 fix pass (verifier defect 7) — a PER-DATE rejection: each rejected date (ISO yyyy-mm-dd, formatted here
   * like every other date in the history) with its own reason. Replaces the audit string
   * of raw ISO dates the event also carries. Absent or null for a whole-request rejection.
   */
  rejectedDates?: { date: string; reason: string | null }[] | null;
  /** a57a182b — pre-translated: what approved Sick Leave did to this Annual Leave, or the Annual Leave this application took dates
   *  from, with links that open the other application here. `adjusted` is the label beside an approved status. */
  replacement?: { adjusted: string | null; text: string; links: { href: string; text: string; label: string }[] } | null;
  /** r302 — who cancelled the request and when (and the cancellation's reason), pre-translated lines. */
  cancellation: { lines: string[]; reason: string | null } | null;
  /** Pre-translated ADR-0065 pending-cancellation pill; null when none. */
  cancelPendingLabel: string | null;
  /**
   * r301 (83511d3b) — where a pending cancellation stands, pre-translated on the server: requested (date),
   * each approval LEVEL of the copied chain (approved / waiting / not reached — levels only, no approver
   * names), then "Cancelled · days returned to your balance". null when nothing is pending.
   */
  cancelProgress: {
    steps: { label: string; state: 'done' | 'current' | 'upcoming' }[];
    dates: string;
    note: string | null;
  } | null;
  /** Own-attachment link + pre-translated label; null when the request carries no document. */
  documentHref: string | null;
  documentLabel: string | null;
  /** RSC-rendered Edit / Cancel / Cancel-dates dialogs — detail panel ONLY, never on the row. */
  actions: ReactNode | null;
  /** c507f512 — the Edit & Resubmit button of a rejected or cancelled application that may be sent again. */
  resubmit?: ReactNode | null;
  /** c507f512 — the application this one was resubmitted as, in the button's place, with its status today. */
  resubmittedAs?: LeaveApplicationLink & { statusLabel: string } | null;
  /** c507f512 — pre-translated: why there is no such button here, and what to use instead. */
  resubmitNote?: string | null;
  /** c507f512 — the application this one is a resubmission of. */
  resubmissionOf?: LeaveApplicationLink | null;
  /** RSC-rendered per-date outcome breakdown (LeaveDateOutcome) — detail panel ONLY. */
  dateOutcome: ReactNode | null;
};

export function LeaveHistoryCards({
  entries,
  openEntry = null,
  locale,
}: {
  entries: LeaveHistoryEntry[];
  /** The application `?request=` names, on this page of the list or not. Always one of the viewer's own. */
  openEntry?: LeaveHistoryEntry | null;
  locale: string;
}) {
  const t = useTranslations('leave');
  const tDrawer = useTranslations('components.drawer');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  // A link to one application opens its details; closing them takes the name out of the address, so a reload or a
  // later save does not open them again.
  const requested = useSearchParams()?.get('request')?.toLowerCase() ?? null;
  const openId = openEntry && openEntry.id === requested ? openEntry.id : null;
  useEffect(() => {
    if (!openId) return;
    setSelectedId(openId);
    setOpen(true);
  }, [openId]);
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next || !openId) return;
    const url = new URL(window.location.href);
    url.searchParams.delete('request');
    window.history.replaceState(null, '', url);
  };

  const selected = entries.find((e) => e.id === selectedId) ?? (openEntry?.id === selectedId ? openEntry : null);

  const badgeCls = (key: string) => LEAVE_HISTORY_STATUS_BADGE[key] ?? 'bg-muted text-muted-foreground';
  const range = (e: LeaveHistoryEntry) =>
    e.startDate === e.endDate ? formatDmy(e.startDate) : `${formatDmy(e.startDate)} – ${formatDmy(e.endDate)}`;
  // 4a1abc4a: the duration is the request's day count — the same figure the ledger row carries — so it prints
  // at 2dp like it. `cat` SELECTS, `v` PRINTS — see dayPluralCategory for why.
  const duration = (e: LeaveHistoryEntry, key: 'durationLine' | 'myLeave.daysValue') =>
    `${t(key, { v: formatDays(e.days), cat: dayPluralCategory(e.days, locale) })}${e.sessionSuffix ? ` · ${e.sessionSuffix}` : ''}`;

  /** One labelled row of the detail view. */
  const field = (label: string, value: ReactNode) => (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-sm text-foreground">{value}</dd>
    </div>
  );

  /** Opens another of the person's applications in this panel. */
  const applicationLink = (to: LeaveApplicationLink, text: ReactNode = to.applicationId) => (
    <Link href={to.href} scroll={false} className="font-mono font-semibold text-primary underline-offset-2 hover:underline">{text}</Link>
  );

  /** "Automatically replaced by approved Sick Leave. View" */
  const replacementLine = (r: NonNullable<LeaveHistoryEntry['replacement']>) => (
    <span className="mt-1 block text-xs text-muted-foreground" data-testid="leave-replacement">
      {r.text}
      {r.links.map((link) => (
        <Fragment key={link.href}>
          {' '}
          {/* Underlined without the class `underline`: in a table the theme draws that one as a button of its own. */}
          <span className="whitespace-nowrap">· <Link href={link.href} scroll={false} aria-label={link.label} className="font-medium text-primary [text-decoration-line:underline] underline-offset-2">{link.text}</Link></span>
        </Fragment>
      ))}
    </span>
  );
  const adjustedChip = (label: string) => (
    <span className="inline-flex rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground" data-testid="leave-adjusted">{label}</span>
  );

  /** A header cell that doubles as the narrow layout's label of the value beside it. */
  const cellLabel = (label: string) => (
    <span className="mr-2 text-xs font-medium text-muted-foreground lg:hidden">{label}</span>
  );
  const typeIcon = (visual: LeaveVisualInput) => {
    const { Icon, chipClass } = leaveVisual(visual);
    return (
      <span aria-hidden className={`inline-flex size-8 shrink-0 items-center justify-center rounded-full ${chipClass || 'bg-muted text-foreground'}`}>
        <Icon className="size-4" />
      </span>
    );
  };

  const splitLine = (rows: NonNullable<LeaveHistoryEntry['splitRows']>) =>
    rows.map((row, i) => (
      <span key={row.label + i}>
        {i > 0 && ' · '}
        <span className={row.unpaid ? 'text-amber-700 dark:text-amber-400' : undefined}>
          {row.label} {formatDays(row.days)}
        </span>
      </span>
    ));

  const COLUMNS = ['leaveType', 'startDate', 'endDate', 'duration', 'submitted', 'applicationId', 'status'] as const;
  const cell = 'block py-0.5 lg:table-cell lg:py-2.5 lg:pr-3 lg:align-top';

  return (
    <>
      {entries.length > 0 && (
        <div className="relative overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead className="hidden lg:table-header-group">
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                {COLUMNS.map((c) => <th key={c} scope="col" className="py-2 pr-3 font-medium">{t(`applications.${c}`)}</th>)}
                <th scope="col" className="py-2 font-medium"><span className="sr-only">{t('applications.viewDetails')}</span></th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} className="block border-b border-border py-2.5 lg:table-row lg:py-0" data-testid="leave-history-row">
                  <td className={`${cell} font-medium`}>
                    <span className="flex items-center gap-2.5">
                      {typeIcon(e.typeVisual)}
                      <span>
                        {e.leaveType}
                        {e.groupLabel && (
                          <span className="ml-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                            {e.groupLabel}
                          </span>
                        )}
                        {/* fef49b9a — the breakdown, when the balance did not cover the whole application. */}
                        {e.splitRows && <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{splitLine(e.splitRows)}</span>}
                      </span>
                    </span>
                  </td>
                  <td className={`${cell} whitespace-nowrap tabular-nums`}>
                    {cellLabel(t('applications.startDate'))}
                    {formatDmy(e.startDate)}
                  </td>
                  <td className={`${cell} whitespace-nowrap tabular-nums`}>
                    {cellLabel(t('applications.endDate'))}
                    {formatDmy(e.endDate)}
                  </td>
                  <td className={`${cell} tabular-nums`}>
                    {cellLabel(t('applications.duration'))}
                    {duration(e, 'myLeave.daysValue')}
                  </td>
                  <td className={`${cell} tabular-nums`}>
                    {cellLabel(t('applications.submitted'))}
                    <span className="whitespace-nowrap">{formatDmy(e.appliedOn)}</span>
                    {e.separatedLine && <span className="block max-w-52 text-xs text-muted-foreground">{e.separatedLine}</span>}
                  </td>
                  <td className={`${cell} break-all`}>
                    {cellLabel(t('applications.applicationId'))}
                    <span className="font-mono text-xs">{e.applicationId}</span>
                  </td>
                  {/* On a small screen the theme gives a cell one height; this one grows with its lines. */}
                  <td className={`${cell} max-lg:h-auto! max-lg:min-h-11`}>
                    <span className="inline-flex flex-wrap items-center gap-1.5">
                      <span className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${badgeCls(e.statusKey)}`}>
                        {e.statusLabel}
                      </span>
                      {e.replacement?.adjusted && adjustedChip(e.replacement.adjusted)}
                    </span>
                    {e.approverLine && <span className="mt-1 block text-xs text-muted-foreground">{e.approverLine}</span>}
                    {e.replacement && replacementLine(e.replacement)}
                  </td>
                  <td className="block py-0.5 lg:table-cell lg:py-2.5 lg:text-right lg:align-top">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedId(e.id);
                        setOpen(true);
                      }}
                      aria-label={`${t('applications.viewDetails')} ${e.applicationId}`}
                      className="whitespace-nowrap text-xs font-semibold text-primary underline-offset-2 hover:underline"
                    >
                      {t('applications.viewDetails')}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* The shared drawer: focus held inside, Escape and the backdrop close it, the actions stay in view. Keyed per
          record, so what is open in one application's dialogs never carries into another's. */}
      {selected && (
        <Drawer
          key={selected.id}
          open={open}
          onOpenChange={onOpenChange}
          title={t('details.title')}
          description={selected.leaveType}
          // Actions live HERE, not on the row: Edit + Cancel Leave (pending) or Cancel dates (approved give-back).
          // Each is its own portal-based dialog posting its own form.
          // c507f512: or Edit & Resubmit (rejected and cancelled), beside a Close of its own that stays once it was resubmitted.
          footer={selected.actions ? <div className="flex flex-wrap gap-2">{selected.actions}</div> : selected.resubmit || selected.resubmittedAs ? (
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => onOpenChange(false)}>{tDrawer('close')}</Button>
              {selected.resubmit}
            </div>
          ) : undefined}
        >
          <div className="space-y-4">
            <dl className="space-y-4">
              {field(t('applications.applicationId'), <span className="break-all font-mono">{selected.applicationId}</span>)}
              {selected.resubmissionOf && field(t('resubmit.resubmissionOf'), applicationLink(selected.resubmissionOf))}
              {field(
                t('details.leaveType'),
                <>
                  {selected.leaveType}
                  {selected.groupLabel && (
                    <span className="ml-1.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                      {selected.groupLabel}
                    </span>
                  )}
                  {/* fef49b9a — how much of it was actually paid. */}
                  {selected.splitRows && (
                    <span className="mt-1 block text-xs text-muted-foreground">{splitLine(selected.splitRows)}</span>
                  )}
                </>,
              )}
              {field(
                t('details.duration'),
                <>
                  <span className="tabular-nums">{range(selected)}</span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">{duration(selected, 'durationLine')}</span>
                </>,
              )}
              {field(t('details.session'), selected.sessionLabel)}
              {field(t('myLeave.reason'), selected.reason?.trim() ? selected.reason : '—')}
              {field(
                t('myLeave.submitted'),
                <>
                  <span className="tabular-nums">{formatDmy(selected.appliedOn)}</span>
                  {selected.separatedLine && <span className="mt-0.5 block text-xs text-muted-foreground">{selected.separatedLine}</span>}
                </>,
              )}
              {field(
                t('details.status'),
                <span className="flex flex-wrap items-center gap-2">
                  <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${badgeCls(selected.statusKey)}`}>
                    {selected.statusLabel}
                  </span>
                  {selected.replacement?.adjusted && adjustedChip(selected.replacement.adjusted)}
                  {/* r301: the status badge already reads "Pending Cancellation" — the pill would repeat it. */}
                  {selected.cancelPendingLabel && selected.statusKey !== 'pendingCancellation' && (
                    <span className="inline-flex rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-amber-700 dark:bg-amber-500/10 dark:text-amber-400">
                      {selected.cancelPendingLabel}
                    </span>
                  )}
                  {selected.replacement && <span className="basis-full">{replacementLine(selected.replacement)}</span>}
                </span>,
              )}
              {field(
                t('details.attachment'),
                selected.documentHref ? (
                  <a
                    href={selected.documentHref}
                    target="_blank"
                    rel="noreferrer"
                    className="text-sm font-medium text-primary underline-offset-2 hover:underline"
                  >
                    {selected.documentLabel}
                  </a>
                ) : (
                  '—'
                ),
              )}
              {(selected.rejectionReason || (selected.rejectedDates?.length ?? 0) > 0) &&
                field(
                  t('myLeave.rejectionReason'),
                  <>
                    {selected.rejectionReason && <span className="block">{selected.rejectionReason}</span>}
                    {selected.rejectedDates && selected.rejectedDates.length > 0 && (
                      <ul className="space-y-0.5">
                        {selected.rejectedDates.map((d) => (
                          <li key={d.date}>
                            <span className="tabular-nums">{formatDmy(d.date)}</span>
                            {d.reason ? ` · ${d.reason}` : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </>,
                )}
              {selected.cancellation &&
                field(
                  t('myLeave.cancellation'),
                  <>
                    {selected.cancellation.lines.map((line) => (
                      <span key={line} className="block">
                        {line}
                      </span>
                    ))}
                    {selected.cancellation.reason && (
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {t('myLeave.cancellationReason', { reason: selected.cancellation.reason })}
                      </span>
                    )}
                  </>,
                )}
            </dl>

            {/* r302 — the approval progress, step by step, the current level highlighted. */}
            {selected.approvalProgress && selected.approvalProgress.length > 0 && (
              <div data-testid="approval-progress">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('myLeave.approvalProgress')}</p>
                <ol className="mt-2 space-y-2.5">
                  {selected.approvalProgress.map((step, i) => (
                    <li
                      key={i}
                      aria-current={step.state === 'current' ? 'step' : undefined}
                      className={`flex items-start gap-2.5 text-sm ${step.state === 'current' ? 'font-semibold text-foreground' : step.state === 'upcoming' ? 'text-muted-foreground' : 'text-foreground'}`}
                    >
                      <span aria-hidden className={`mt-1.5 inline-block size-2.5 shrink-0 rounded-full ${PROGRESS_DOT[step.state]}`} />
                      <span>
                        {step.label}
                        {step.detail && <span className="block text-xs font-normal text-muted-foreground">{step.detail}</span>}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {/* r301 (83511d3b) — Pending Cancellation progress: the same levels, in the same order, as the
                original request, and nothing about who holds each one. */}
            {selected.cancelProgress && (
              <div>
                <p className="text-xs text-muted-foreground">{selected.cancelProgress.dates}</p>
                <ol className="mt-2 space-y-2">
                  {selected.cancelProgress.steps.map((step, i) => (
                    <li
                      key={i}
                      className={`flex items-center gap-2.5 text-sm ${step.state === 'current' ? 'font-medium text-foreground' : step.state === 'upcoming' ? 'text-muted-foreground' : 'text-foreground'}`}
                    >
                      <span aria-hidden className={`inline-block size-2.5 shrink-0 rounded-full ${PROGRESS_DOT[step.state]}`} />
                      {step.label}
                    </li>
                  ))}
                </ol>
                {selected.cancelProgress.note && (
                  <p className="mt-2 text-xs text-muted-foreground">{selected.cancelProgress.note}</p>
                )}
              </div>
            )}

            {/* Per-date outcome breakdown for a partially-approved record (R17 600be8ac ask #6). */}
            {selected.dateOutcome}

            {/* c507f512 — an application is resubmitted once: from then on this stands where the button was. */}
            {selected.resubmittedAs && (
              <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-sm text-foreground dark:border-amber-700 dark:bg-amber-950/40" data-testid="resubmitted-as">
                {t.rich('resubmit.resubmittedAs', {
                  reference: selected.resubmittedAs.applicationId,
                  status: selected.resubmittedAs.statusLabel,
                  link: (chunks) => applicationLink(selected.resubmittedAs!, chunks),
                })}
              </p>
            )}
            {selected.resubmitNote && <p className="text-xs text-muted-foreground" data-testid="resubmit-note">{selected.resubmitNote}</p>}
          </div>
        </Drawer>
      )}
    </>
  );
}
