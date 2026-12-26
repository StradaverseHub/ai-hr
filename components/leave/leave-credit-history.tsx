'use client';

/**
 * r389 bc3e203d · c507f512 · 2af612d5 · REPLACEMENT CREDIT REQUEST — the client half: the table (cards on a phone), the
 * read-only View panel, Cancel on a pending row, and the button that opens the filters on a phone.
 *
 * DB-free. Every row arrives as plain data from app/leave/credit/page.tsx, already joined, filtered, counted, sorted
 * and paged on the server by lib/leave-credit-history.ts; this file draws what it is given and filters nothing. All
 * copy comes from useTranslations INSIDE the island, so no translator crosses the server→client boundary. Labels are
 * reused from the catalogues that already own them:
 *   · status       — `leave.status.*` (the vocabulary every leave surface prints);
 *   · day type     — `replacementRequest.dayKind.*` (the request and approver screens' names);
 *   · credit days  — `leave.myLeave.daysValue`, through lib/day-format (one day-figure format).
 *
 * The panel says what was asked, what was credited and what HR adjusted, and leaves out a field with nothing in it. How
 * many of the days are used or left is not here and not in the rows either: the Replacement Leave balance card on Leave
 * Request lists that per credit.
 */
import { useId, useState, type ReactNode } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { btnGhost } from '@/components/ui';
import { Drawer } from '@/components/ui/drawer';
import { ConfirmSubmit } from '@/components/ui/confirm-submit';
import { formatDmy } from '@/lib/date-display';
import { DAY_DASH, dayPluralCategory, formatDays, formatSignedDays } from '@/lib/day-format';
import { hoursText } from '@/lib/replacement-credit-settings';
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

type Action = (fd: FormData) => void | Promise<void>;
/** Whose record the page is: shown once under the title, and in the panel. */
type Employee = { name: string; code: string | null };

function useLabels() {
  const t = useTranslations('leaveCreditHistory');
  const tLeave = useTranslations('leave');
  const tRR = useTranslations('replacementRequest');
  const locale = useLocale();
  const withUnit = (n: number, v: string) => tLeave('myLeave.daysValue', { v, cat: dayPluralCategory(Math.abs(n), locale) });
  return {
    t,
    status: (s: ApprovalStatus) => tLeave(`status.${s}`),
    source: (s: CreditRequestRow['source']) => (s === 'other' ? null : t(`source.${s}`)),
    dayType: (d: CreditRequestRow['dayType']) => (d ? tRR(DAY_TYPE_LABEL_KEY[d]) : null),
    days: (n: number) => withUnit(n, formatDays(n)),
    signedDays: (n: number) => withUnit(n, formatSignedDays(n)),
    hours: (r: Pick<CreditRequestRow, 'fromTime' | 'toTime' | 'hours'>) =>
      r.fromTime && r.toTime
        ? r.hours != null
          ? t('hoursValue', { from: hhmm(r.fromTime), to: hhmm(r.toTime), hours: hoursLabel(r.hours) })
          : `${hhmm(r.fromTime)} – ${hhmm(r.toTime)}`
        : r.hours != null
          ? tLeave('hoursUnit', { hours: hoursLabel(r.hours) })
          : null,
    shiftEndLabel: tRR('sectionB.shiftEnd'),
    clockOutLabel: tRR('sectionB.actualClockOut'),
  };
}
type Labels = ReturnType<typeof useLabels>;

const amountCls = (n: number) => `font-semibold ${n < 0 ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400'}`;

function StatusBadge({ status, L }: { status: ApprovalStatus; L: Labels }) {
  return (
    <span data-testid="lch-approval-badge" className={`inline-flex shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[status]}`}>
      {L.status(status)}
    </span>
  );
}

/** The signed days of a row, and under them that HR took the credit back later. */
function AmountCell({ row, L }: { row: CreditRequestRow; L: Labels }) {
  return (
    <>
      {row.creditedDays == null ? DAY_DASH : <span className={amountCls(row.creditedDays)} data-testid="lch-amount">{formatSignedDays(row.creditedDays)}</span>}
      {row.reversedOn && (
        <span data-testid="lch-reversed" className="mt-0.5 block text-xs text-muted-foreground">
          {L.t('reversed', { date: formatDmy(row.reversedOn) })}
        </span>
      )}
    </>
  );
}

/** On a phone the filters open from a button, so the list is not pushed below four fields. From a tablet up they are
 *  always shown and the button is not there. */
export function CreditFilterPanel({ active, children }: { /** How many filters are set. */ active: number; children: ReactNode }) {
  const t = useTranslations('leaveCreditHistory');
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)} data-testid="lch-filters-toggle" className={`${btnGhost} min-h-11 md:hidden`}>
        {t('filters.toggle')}
        {active > 0 && <span className="ml-2 rounded-full bg-muted px-1.5 py-0.5 text-xs tabular-nums">{active}</span>}
      </button>
      <div id={id} className={`${open ? 'mt-3' : 'hidden'} md:mt-0 md:block`}>{children}</div>
    </div>
  );
}

export function CreditRequestTable({
  rows,
  employee,
  requestDates,
  cancelAction,
  back,
}: {
  /** This page's rows, already filtered, sorted and sliced on the server. */
  rows: CreditRequestRow[];
  employee: Employee;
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
          description={t('cancelDescription', { dates: (requestDates[r.requestId] ?? (r.workedDate ? [r.workedDate] : [])).map((d) => formatDmy(d)).join(', ') })}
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
      aria-label={
        r.kind === 'request' && r.workedDate
          ? t('viewAria', { date: formatDmy(r.workedDate) })
          : t('viewRecordAria', { source: L.source(r.source) ?? t('drawer.credit'), amount: formatSignedDays(r.creditedDays), date: formatDmy(r.date) })
      }
      data-testid="lch-view"
      className={`${phone ? 'min-h-11 ' : ''}px-1 text-sm font-semibold text-primary underline-offset-2 hover:underline`}
    >
      {t('view')}
    </button>
  );

  const th = 'px-2.5 py-2 font-medium';
  return (
    <>
      {/* ── Desktop and tablet: the table, in the approved column order ──────────────────────────────── */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full min-w-[60rem] text-sm" data-testid="lch-table">
          <thead className="bg-muted/50 text-left align-bottom text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th scope="col" className={`${th} pl-4`}>{t('col.date')}</th>
              <th scope="col" className={th}>{t('col.dateWorked')}</th>
              <th scope="col" className={th}>{t('col.dayType')}</th>
              <th scope="col" className={`${th} text-right`}>{t('col.requested')}</th>
              <th scope="col" className={`${th} text-right`}>{t('col.credited')}</th>
              <th scope="col" className={th}>{t('col.expiryDate')}</th>
              <th scope="col" className={th}>{t('col.status')}</th>
              <th scope="col" className={th}>{t('col.source')}</th>
              <th scope="col" className={`${th} pr-4`}>{t('col.actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => (
              <tr key={r.rowId} className="align-top" data-testid="lch-row" data-request-id={r.requestId ?? undefined}>
                <td className="whitespace-nowrap py-3 pl-4 pr-2.5 tabular-nums">{formatDmy(r.date)}</td>
                <td className="whitespace-nowrap px-2.5 py-3 font-semibold tabular-nums">{r.workedDate ? formatDmy(r.workedDate) : DAY_DASH}</td>
                <td className="px-2.5 py-3">{L.dayType(r.dayType) ?? DAY_DASH}</td>
                <td className="whitespace-nowrap px-2.5 py-3 text-right tabular-nums">{formatDays(r.requestedDays)}</td>
                <td className="px-2.5 py-3 text-right tabular-nums"><AmountCell row={r} L={L} /></td>
                <td className="whitespace-nowrap px-2.5 py-3 tabular-nums">{r.expiresOn ? formatDmy(r.expiresOn) : DAY_DASH}</td>
                <td className="px-2.5 py-3">{r.status ? <StatusBadge status={r.status} L={L} /> : DAY_DASH}</td>
                <td className="px-2.5 py-3">{L.source(r.source) ?? DAY_DASH}</td>
                <td className="whitespace-nowrap py-3 pl-2.5 pr-4">
                  <span className="flex items-center gap-3">
                    {viewButton(r, false)}
                    {cancelForm(r, false)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ── Phone: one card per row ───────────────────────────────────────────────────────────────────── */}
      <ul className="space-y-3 p-3 md:hidden" data-testid="lch-cards">
        {rows.map((r) => (
          <li key={r.rowId} className="rounded-xl border border-border bg-card p-4" data-testid="lch-card">
            <div className="flex items-start justify-between gap-3">
              <p className="font-semibold tabular-nums">{r.workedDate ? formatDmy(r.workedDate) : DAY_DASH}</p>
              {r.status ? <StatusBadge status={r.status} L={L} /> : <span className="text-right text-sm text-muted-foreground">{L.source(r.source) ?? DAY_DASH}</span>}
            </div>
            <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-border pt-3 text-sm">
              {(
                [
                  ['col.date', formatDmy(r.date)],
                  ['col.dayType', L.dayType(r.dayType) ?? DAY_DASH],
                  ['col.requested', formatDays(r.requestedDays)],
                  ['col.credited', <AmountCell key="amount" row={r} L={L} />],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="min-w-0">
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

      {selected && <CreditDrawer row={selected} employee={employee} open={open} onClose={() => setOpen(false)} />}
    </>
  );
}

type FactRow = { label: string; hint?: string; value: ReactNode };

/** One titled group of label/value pairs. A pair with no value is left out, and so is a group with no pair. */
function Facts({ title, facts, testId, note }: { title: string; facts: FactRow[]; testId: string; note?: string | null }) {
  const shown = facts.filter((f) => f.value != null && f.value !== '');
  if (shown.length === 0) return null;
  return (
    <section className="border-t border-border pt-4 first:border-t-0 first:pt-0" data-testid={testId}>
      <h3 className="font-semibold">{title}</h3>
      <dl className="mt-1">
        {shown.map((f) => (
          <div key={f.label} className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-3 py-1.5 text-sm">
            <dt className="text-muted-foreground">
              {f.label}
              {f.hint && <span className="block text-xs">{f.hint}</span>}
            </dt>
            <dd className="whitespace-pre-wrap break-words text-foreground">{f.value}</dd>
          </div>
        ))}
      </dl>
      {note && <p className="mt-2 text-xs text-muted-foreground">{note}</p>}
    </section>
  );
}

function CreditDrawer({ row: r, employee, open, onClose }: { row: CreditRequestRow; employee: Employee; open: boolean; onClose: () => void }) {
  const L = useLabels();
  const { t } = L;
  const date = (d: string | null) => (d ? formatDmy(d) : null);
  const acted = r.actedOn ? [formatDmy(r.actedOn), r.actedTime].filter(Boolean).join(' ') : null;
  const amount = r.creditedDays == null ? null : <span className={amountCls(r.creditedDays)}>{L.signedDays(r.creditedDays)}</span>;
  const source = L.source(r.source) ?? t('drawer.credit');
  const adjusted = r.source === 'hr';
  const adjustmentType = r.kind === 'deduction' ? t('drawer.deductCredit') : t('drawer.addCredit');

  const who: FactRow = { label: t('drawer.employee'), value: [employee.name, employee.code].filter(Boolean).join(' · ') };
  const dateWorked: FactRow = { label: t('col.dateWorked'), value: date(r.workedDate) };
  const dayType: FactRow = { label: t('col.dayType'), value: L.dayType(r.dayType) };
  const hours: FactRow = { label: t('col.extendedHours'), hint: r.kind === 'request' ? t('drawer.extendedHoursHint') : undefined, value: L.hours(r) };
  const reason: FactRow = { label: t('drawer.reason'), value: r.reason };
  const expiry: FactRow = { label: t('col.expiryDate'), value: date(r.expiresOn) };
  const reversed = r.reversedOn ? t('drawer.reversed', { date: formatDmy(r.reversedOn) }) : null;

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
          <span className="block text-xs font-medium text-muted-foreground">{r.requestRef ? `${source} · ${r.requestRef}` : source}</span>
          <span className="mt-1 block text-xl font-semibold tabular-nums">
            {adjusted || !r.workedDate ? adjustmentType : `${t('col.dateWorked')} ${formatDmy(r.workedDate)}`}
          </span>
        </span>
      }
      description={<span className="mt-1.5 block text-sm">{r.status ? <StatusBadge status={r.status} L={L} /> : amount}</span>}
      footer={
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="min-h-11 rounded-md border border-border px-4 text-sm font-medium">
            {t('drawer.close')}
          </button>
        </div>
      }
    >
      <div className="space-y-5 text-sm">
        {r.status ? (
          <>
            <Facts
              testId="lch-request"
              title={t('drawer.requestInfo')}
              facts={[
                who,
                { label: t('drawer.requestDate'), value: date(r.date) },
                dateWorked,
                dayType,
                hours,
                { label: t('drawer.requested'), value: r.requestedDays == null ? null : L.days(r.requestedDays) },
                reason,
              ]}
            />
            <Facts
              testId="lch-attendance"
              title={t('drawer.attendance')}
              facts={[
                { label: L.shiftEndLabel, value: hhmm(r.shiftEnd) },
                { label: L.clockOutLabel, value: hhmm(r.actualClockOut) },
                { label: t('drawer.eligibleMinutes'), value: r.eligibleMinutes === null ? null : hoursText(r.eligibleMinutes) },
              ]}
            />
            <Facts
              testId="lch-approval"
              title={t('drawer.approvalInfo')}
              note={reversed}
              facts={[
                { label: t('col.status'), value: L.status(r.status) },
                ...(r.status === 'pending'
                  ? []
                  : [
                      { label: t(`drawer.${r.status}On`), value: acted },
                      ...(r.status === 'cancelled' ? [] : [{ label: t(`drawer.${r.status}By`), value: r.actedByName }]),
                    ]),
                { label: t('drawer.approvedAmount'), value: amount },
                expiry,
                { label: t('drawer.approvalRemarks'), value: r.remarks },
              ]}
            />
          </>
        ) : (
          <Facts
            testId={adjusted ? 'lch-adjustment' : 'lch-credit'}
            title={adjusted ? t('drawer.adjustmentInfo') : t('drawer.creditInfo')}
            note={reversed}
            facts={[
              who,
              { label: t('drawer.adjustmentType'), value: adjusted ? adjustmentType : null },
              dateWorked,
              dayType,
              hours,
              { label: adjusted ? t('drawer.adjustmentAmount') : t('drawer.creditedAmount'), value: amount },
              expiry,
              { label: t('drawer.createdBy'), value: r.actedByName },
              { label: t('drawer.createdOn'), value: acted },
              // An older adjustment may count from another day than the one HR entered it on.
              { label: t('drawer.effectiveOn'), value: r.date === r.actedOn ? null : date(r.date) },
              reason,
              { label: t('drawer.remarks'), value: r.remarks },
              { label: t('drawer.reverses'), value: r.reverses ? t('drawer.reversesValue', { amount: L.signedDays(r.reverses.days), date: formatDmy(r.reverses.on) }) : null },
            ]}
          />
        )}
      </div>
    </Drawer>
  );
}
