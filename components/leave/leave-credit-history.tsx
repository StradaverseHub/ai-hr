'use client';

/**
 * r389 bc3e203d · c507f512 · REPLACEMENT CREDIT REQUEST — the client half: the table (cards on a phone), the read-only
 * View panel and Cancel on a pending row.
 *
 * DB-free. Every row arrives as plain data from app/leave/credit/page.tsx, already joined, filtered, counted, sorted
 * and paged on the server by lib/leave-credit-history.ts; this file draws what it is given and filters nothing. All
 * copy comes from useTranslations INSIDE the island, so no translator crosses the server→client boundary. Labels are
 * reused from the catalogues that already own them:
 *   · status       — `leave.status.*` (the vocabulary every leave surface prints);
 *   · day type     — `replacementRequest.dayKind.*` (the request and approver screens' names);
 *   · credit days  — `leave.myLeave.daysValue`, through lib/day-format (one day-figure format).
 *
 * The panel says what was asked and what was approved. How many of the days are used or left is not here and not in
 * the rows either: the Replacement Leave balance card on Leave Request lists that per credit.
 */
import { useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Check, Clock, X } from 'lucide-react';
import { Drawer } from '@/components/ui/drawer';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { formatDmy } from '@/lib/date-display';
import { DAY_DASH, dayPluralCategory, formatDays } from '@/lib/day-format';
import {
  DAY_TYPE_LABEL_KEY,
  hhmm,
  hoursLabel,
  type ApprovalStatus,
  type CreditRequestRow,
} from '@/lib/leave-credit-history';

/** The colours the Leave Application History uses for the same four states. */
const STATUS_BADGE: Record<ApprovalStatus, string> = {
  pending: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400',
  approved: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400',
  rejected: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400',
  cancelled: 'bg-muted text-muted-foreground',
};
/** The same four states as the round mark beside the approval line. */
const STATUS_DOT: Record<ApprovalStatus, string> = {
  pending: 'bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400',
  approved: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
  rejected: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400',
  cancelled: 'bg-muted text-muted-foreground',
};

type Action = (fd: FormData) => void | Promise<void>;

function useLabels() {
  const t = useTranslations('leaveCreditHistory');
  const tLeave = useTranslations('leave');
  const tRR = useTranslations('replacementRequest');
  const locale = useLocale();
  return {
    t,
    status: (s: ApprovalStatus) => tLeave(`status.${s}`),
    dayType: (d: CreditRequestRow['dayType']) => (d ? tRR(DAY_TYPE_LABEL_KEY[d]) : DAY_DASH),
    days: (n: number | null) =>
      n == null ? DAY_DASH : tLeave('myLeave.daysValue', { v: formatDays(n), cat: dayPluralCategory(n, locale) }),
    /** The day it was submitted, or in its place how a credit without a request arrived. */
    submitted: (r: CreditRequestRow) =>
      r.submittedOn ? formatDmy(r.submittedOn) : r.source && r.source !== 'other' ? t(`source.${r.source}`) : DAY_DASH,
    hours: (r: Pick<CreditRequestRow, 'fromTime' | 'toTime' | 'hours'>) =>
      r.fromTime && r.toTime
        ? r.hours != null
          ? t('hoursValue', { from: hhmm(r.fromTime), to: hhmm(r.toTime), hours: hoursLabel(r.hours) })
          : `${hhmm(r.fromTime)} – ${hhmm(r.toTime)}`
        : r.hours != null
          ? tLeave('hoursUnit', { hours: hoursLabel(r.hours) })
          : DAY_DASH,
    shiftEndLabel: tRR('sectionB.shiftEnd'),
    clockOutLabel: tRR('sectionB.actualClockOut'),
  };
}
type Labels = ReturnType<typeof useLabels>;

function StatusCell({ row, L }: { row: CreditRequestRow; L: Labels }) {
  return (
    <>
      <span data-testid="lch-approval-badge" className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[row.status]}`}>
        {L.status(row.status)}
      </span>
      {row.reversedOn && (
        <span data-testid="lch-reversed" className="mt-1 block max-w-56 text-xs text-muted-foreground">
          {L.t('reversed', { date: formatDmy(row.reversedOn) })}
        </span>
      )}
    </>
  );
}

export function CreditRequestTable({
  rows,
  requestDates,
  cancelAction,
  back,
}: {
  /** This page's rows, already filtered, sorted and sliced on the server. */
  rows: CreditRequestRow[];
  /** request id → every date worked in it, so Cancel can say exactly what it withdraws. */
  requestDates: Record<string, string[]>;
  cancelAction: Action;
  /** This view's query string, so a cancellation returns to the same filters and page. */
  back: string;
}) {
  const L = useLabels();
  const { t } = L;
  // The selection outlives the close, so the drawer can slide out with its content still in it.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const selected = rows.find((r) => r.rowId === selectedId) ?? null;

  const cancelForm = (r: CreditRequestRow, phone: boolean) =>
    r.status === 'pending' && r.requestId ? (
      <form action={cancelAction} className="inline">
        <input type="hidden" name="requestId" value={r.requestId} />
        <input type="hidden" name="back" value={back} />
        <ConfirmSubmit
          variant="ghost"
          size="sm"
          className={`${phone ? 'min-h-11 ' : ''}h-auto px-1 py-0 text-sm font-semibold text-rose-600 hover:bg-transparent hover:underline dark:text-rose-400`}
          title={t('cancelTitle')}
          description={t('cancelDescription', { dates: (requestDates[r.requestId] ?? [r.workedDate]).map((d) => formatDmy(d)).join(', ') })}
          confirmLabel={t('cancelConfirm')}
          data-testid="lch-cancel"
        >
          {t('cancel')}
        </ConfirmSubmit>
      </form>
    ) : null;

  const viewButton = (r: CreditRequestRow, phone: boolean) => (
    <button
      type="button"
      onClick={() => {
        setSelectedId(r.rowId);
        setOpen(true);
      }}
      aria-label={t('viewAria', { date: formatDmy(r.workedDate) })}
      data-testid="lch-view"
      className={`${phone ? 'min-h-11 ' : ''}px-1 text-sm font-semibold text-primary underline-offset-2 hover:underline`}
    >
      {t('view')}
    </button>
  );

  return (
    <>
      {/* ── Desktop and tablet: the table, in the reporter's column order ─────────────────────────────── */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[56rem] text-sm" data-testid="lch-table">
          <thead className="bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">{t('col.dateWorked')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('col.submittedDate')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('col.approvedDate')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('col.approvedCredit')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('col.expiryDate')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('col.status')}</th>
              <th scope="col" className="px-3 py-2 font-medium"><span className="sr-only">{t('view')}</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.rowId} className="align-top" data-testid="lch-row" data-request-id={r.requestId ?? undefined}>
                <td className="whitespace-nowrap px-3 py-3 font-semibold tabular-nums">{formatDmy(r.workedDate)}</td>
                <td className="whitespace-nowrap px-3 py-3 tabular-nums">{L.submitted(r)}</td>
                <td className="whitespace-nowrap px-3 py-3 tabular-nums">{formatDmy(r.approvedOn)}</td>
                <td className="whitespace-nowrap px-3 py-3 tabular-nums">{L.days(r.approvedDays)}</td>
                <td className="whitespace-nowrap px-3 py-3 tabular-nums">{formatDmy(r.expiresOn)}</td>
                <td className="px-3 py-3"><StatusCell row={r} L={L} /></td>
                <td className="whitespace-nowrap px-3 py-3">
                  <span className="flex items-center justify-end gap-3">
                    {viewButton(r, false)}
                    {cancelForm(r, false)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ── Phone: one card per date worked ───────────────────────────────────────────────────────────── */}
      <ul className="space-y-3 p-3 md:hidden" data-testid="lch-cards">
        {rows.map((r) => (
          <li key={r.rowId} className="rounded-xl border border-border bg-card p-4" data-testid="lch-card">
            <div className="flex items-start justify-between gap-3">
              <p className="font-semibold tabular-nums">{formatDmy(r.workedDate)}</p>
              <div className="text-right"><StatusCell row={r} L={L} /></div>
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-border pt-3 text-sm">
              {(
                [
                  ['col.submittedDate', L.submitted(r)],
                  ['col.approvedDate', formatDmy(r.approvedOn)],
                  ['col.approvedCredit', L.days(r.approvedDays)],
                  ['col.expiryDate', formatDmy(r.expiresOn)],
                ] as const
              ).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-muted-foreground">{t(label)}</dt>
                  <dd className="tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="mt-2 flex items-center justify-end gap-3">
              {viewButton(r, true)}
              {cancelForm(r, true)}
            </div>
          </li>
        ))}
      </ul>

      {selected && <CreditDrawer row={selected} open={open} onClose={() => setOpen(false)} />}
    </>
  );
}

/** One label/value pair in a drawer section. */
function Fact({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,10rem)_1fr] gap-3 py-1.5 text-sm">
      <dt className="text-muted-foreground">
        {label}
        {hint && <span className="block text-xs">{hint}</span>}
      </dt>
      <dd className="text-foreground">{children}</dd>
    </div>
  );
}

function CreditDrawer({ row: r, open, onClose }: { row: CreditRequestRow; open: boolean; onClose: () => void }) {
  const L = useLabels();
  const { t } = L;
  const notRecorded = <span className="text-muted-foreground">{t('drawer.notRecorded')}</span>;
  const decided = { date: formatDmy(r.decidedOn), time: r.decidedTime ?? '' };
  const approvalLine =
    r.status === 'approved'
      ? t('drawer.approved', decided)
      : r.status === 'rejected'
        ? t('drawer.rejected', decided)
        : r.status === 'cancelled'
          ? r.decidedOn
            ? t('drawer.cancelled', decided)
            : t('drawer.cancelledUndated')
          : t('drawer.waiting');
  const StatusIcon = r.status === 'pending' ? Clock : r.status === 'approved' ? Check : X;

  return (
    <Drawer
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      width="narrow"
      closeLabel={t('drawer.close')}
      title={
        <span data-testid="lch-drawer">
          <span className="block text-xs font-medium text-muted-foreground">
            {r.requestRef ? t('drawer.kicker', { ref: r.requestRef }) : t('drawer.credit')}
          </span>
          <span className="mt-2 block text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('col.dateWorked')}</span>
          <span className="block text-xl font-semibold tabular-nums">
            {formatDmy(r.workedDate)} <span className="text-sm font-normal text-muted-foreground">· {L.dayType(r.dayType)}</span>
          </span>
        </span>
      }
      description={<span className="mt-2 block"><StatusCell row={r} L={L} /></span>}
      footer={
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="min-h-11 rounded-md border border-border px-4 text-sm font-medium">
            {t('drawer.close')}
          </button>
        </div>
      }
    >
      <div className="space-y-5 text-sm">
        <section>
          <h3 className="font-semibold">{r.requestId ? t('drawer.request') : t('drawer.credit')}</h3>
          <dl className="mt-1">
            <Fact label={t('col.dateWorked')}>{formatDmy(r.workedDate)}</Fact>
            <Fact label={t('col.dayType')}>{L.dayType(r.dayType)}</Fact>
            <Fact label={t('col.extendedHours')} hint={r.requestId ? t('drawer.extendedHoursHint') : undefined}>
              {L.hours(r)}
            </Fact>
            <Fact label={t('drawer.reason')}>{r.reason ?? DAY_DASH}</Fact>
            <Fact label={t('col.submittedDate')}>{L.submitted(r)}</Fact>
          </dl>
        </section>

        {r.requestId && (
          <section className="border-t border-border pt-4" data-testid="lch-attendance">
            <h3 className="font-semibold">
              {t('drawer.attendance')} <span className="text-xs font-normal text-muted-foreground">{t('drawer.attendanceNote')}</span>
            </h3>
            <dl className="mt-1">
              <Fact label={L.shiftEndLabel}>{r.shiftEnd ? hhmm(r.shiftEnd) : notRecorded}</Fact>
              <Fact label={L.clockOutLabel}>{r.actualClockOut ? hhmm(r.actualClockOut) : notRecorded}</Fact>
              <Fact label={t('drawer.eligibleMinutes')}>{r.eligibleMinutes != null ? r.eligibleMinutes : notRecorded}</Fact>
            </dl>
          </section>
        )}

        <section className="border-t border-border pt-4" data-testid="lch-approval">
          <h3 className="font-semibold">{t('drawer.approval')}</h3>
          <div className="mt-2 flex items-start gap-3">
            <span aria-hidden className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full ${STATUS_DOT[r.status]}`}>
              <StatusIcon className="size-3.5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-medium">{approvalLine}</p>
              {r.requestId
                ? r.status !== 'cancelled' && (
                    <p className="text-muted-foreground" data-testid="lch-approval-level">
                      {r.decidedByName ? t('drawer.levelNamed', { level: 1, name: r.decidedByName }) : t('drawer.level', { level: 1 })}
                    </p>
                  )
                : r.decidedByName && <p className="text-muted-foreground">{r.decidedByName}</p>}
              {r.decisionNote && (
                <div className="mt-2 rounded-lg border border-border bg-muted/40 px-3 py-2">
                  <p className="text-xs text-muted-foreground">{t('drawer.remarks')}</p>
                  <p className="whitespace-pre-wrap">{r.decisionNote}</p>
                </div>
              )}
            </div>
          </div>
          <dl className="mt-3">
            <Fact label={t('col.approvedDate')}>{formatDmy(r.approvedOn)}</Fact>
            <Fact label={t('col.approvedCredit')}>{L.days(r.approvedDays)}</Fact>
            <Fact label={t('col.expiryDate')}>{formatDmy(r.expiresOn)}</Fact>
          </dl>
        </section>
      </div>
    </Drawer>
  );
}
