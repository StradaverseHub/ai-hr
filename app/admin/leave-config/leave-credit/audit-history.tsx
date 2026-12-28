'use client';

import { useCallback, useId, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { EmployeeName, btnGhost, inputCls, tableDateCls } from '@/components/ui';
import { DateField } from '@/components/ui/date-field';
import { Drawer } from '@/components/ui/drawer';
import { StackedBody, StackedHead, StackedRow, StackedTable, StackedTd, StackedTh } from '@/components/ui/stacked-table';
import { formatDmy, formatDmyTime } from '@/lib/date-display';
import { DAY_DASH, formatDays, formatSignedDays } from '@/lib/day-format';
import {
  LEAVE_CREDIT_MOVEMENTS,
  type CreditEmployee,
  type CreditHistoryQuestion,
  type LeaveCreditHistoryLine,
  type LeaveCreditMovement,
  type LeaveCreditStatus,
  type ReadCreditHistory,
  type SearchCreditEmployees,
} from '@/lib/leave-credit-movements';
import { askableDate, datesReversed } from '@/lib/replacement-credit-list';
import { cn } from '@/lib/utils';
import { useAnswer } from '../entitlement-tables/use-answer';
import { EmployeeSearch } from './employee-search';
import { DatesMessage, FilterField } from './list-filter';
import { NumberedPager } from './numbered-pager';

type Reads = { read: ReadCreditHistory; search: SearchCreditEmployees };

/**
 * 939767d3 — AUDIT HISTORY: every movement of Replacement Credit, in a panel over the page. Closing it leaves the page as it was
 * and puts the keyboard back on this button. It is for looking only (D2): Reverse is on the list of credits.
 */
export function AuditHistoryButton({ employee, ...reads }: Reads & { /** Chosen on the page: the panel starts with them (D3). */ employee: CreditEmployee | null }) {
  const t = useTranslations('admin.leaveCredit');
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  /** Every opening starts afresh: with the employee of the page, no other filter, and lines read now. */
  const [opening, setOpening] = useState(0);
  return (
    <>
      <button
        ref={button}
        type="button"
        aria-haspopup="dialog"
        className={btnGhost}
        data-testid="replacement-credit-audit-history"
        onClick={() => {
          setOpening((n) => n + 1);
          setOpen(true);
        }}
      >
        {t('audit.title')}
      </button>
      <Drawer
        open={open}
        onOpenChange={setOpen}
        title={t('audit.title')}
        description={t('audit.description')}
        width="wide"
        // Wide enough for all 11 columns; full screen on a phone and a tablet, as every drawer.
        className="lg:w-[max(70vw,66rem)]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          button.current?.focus({ preventScroll: true });
        }}
      >
        <AuditHistory key={opening} employee={employee} {...reads} />
      </Drawer>
    </>
  );
}

type Filters = { employee: CreditEmployee | null; movement: LeaveCreditMovement | ''; from: string; to: string };
const NO_FILTERS: Filters = { employee: null, movement: '', from: '', to: '' };
const question = (filters: Filters, page = 1): CreditHistoryQuestion => ({ employee: filters.employee?.id ?? '', movement: filters.movement, from: filters.from, to: filters.to, page });

/**
 * The filters answer at once, and they live here only: an address with an employee in it would be kept by the browser. While the
 * next lines are on their way the last ones stay, dimmed; an answer to an older question is dropped (useAnswer). A To before its
 * From says so and asks for nothing.
 */
function AuditHistory({ employee, read, search }: Reads & { employee: CreditEmployee | null }) {
  const t = useTranslations('admin.leaveCredit');
  const tl = useTranslations('components.pagedSearch');
  const id = useId();
  const top = useRef<HTMLDivElement>(null);
  const [filters, setFilters] = useState<Filters>({ ...NO_FILTERS, employee });
  const [asked, setAsked] = useState(() => question(filters));
  const answer = useAnswer(JSON.stringify(asked), useCallback((text: string) => read(JSON.parse(text)), [read]));
  const reversed = datesReversed(filters.from, filters.to);
  const shown = answer.error === null ? answer.latest : undefined;

  const change = (next: Filters) => {
    setFilters(next);
    if (askableDate(next.from) && askableDate(next.to) && !datesReversed(next.from, next.to)) setAsked(question(next));
  };

  return (
    <div ref={top} className="flex min-h-full flex-col text-sm" data-testid="audit-history">
      <div className="@container">
        <div className="grid grid-cols-1 items-end gap-3 @md:grid-cols-2 @4xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_9.5rem_9.5rem_auto]">
          <FilterField id={`${id}-employee`} label={t('filterEmployee')}>
            <EmployeeSearch id={`${id}-employee`} value={filters.employee} onChange={(next) => change({ ...filters, employee: next })} search={search} />
          </FilterField>
          <FilterField id={`${id}-movement`} label={t('filterMovement')}>
            <select id={`${id}-movement`} value={filters.movement} onChange={(event) => change({ ...filters, movement: event.target.value as Filters['movement'] })} className={inputCls}>
              <option value="">{t('filterAllMovements')}</option>
              {LEAVE_CREDIT_MOVEMENTS.map((movement) => <option key={movement} value={movement}>{t(MOVEMENT_KEY[movement])}</option>)}
            </select>
          </FilterField>
          <FilterField id={`${id}-from`} label={t('filterFrom')}>
            <DateField id={`${id}-from`} label={t('filterFrom')} value={filters.from} onChange={(event) => change({ ...filters, from: event.target.value })} className={inputCls} />
          </FilterField>
          <FilterField id={`${id}-to`} label={t('filterTo')}>
            <DateField id={`${id}-to`} label={t('filterTo')} value={filters.to} onChange={(event) => change({ ...filters, to: event.target.value })} aria-invalid={reversed} aria-describedby={`${id}-dates`} className={inputCls} />
          </FilterField>
          <div>
            <button type="button" onClick={() => change(NO_FILTERS)} className={btnGhost}>{t('filterClear')}</button>
          </div>
        </div>
      </div>
      <DatesMessage id={`${id}-dates`} shown={reversed} text={t('audit.datesReversed')} />

      <div className="mt-2" aria-busy={answer.busy}>
        {answer.error !== null ? (
          <p role="alert" className="px-3 py-10 text-center text-muted-foreground" data-testid="audit-history-failed">
            {tl('failed')} {answer.error && <span className="block">{answer.error}</span>}
            <button type="button" onClick={answer.retry} className="mt-2 font-medium text-primary underline underline-offset-4">{tl('retry')}</button>
          </p>
        ) : shown === undefined ? (
          <p role="status" className="px-3 py-10 text-center text-muted-foreground">{tl('loading')}</p>
        ) : (
          <div className={cn('transition-opacity', answer.busy && 'opacity-60')}>
            <Movements rows={shown.rows} />
          </div>
        )}
      </div>

      <p className="mt-4 text-xs text-muted-foreground">{t('orderFootnote')}</p>
      {/* At the foot of the panel whatever the number of lines, so it stands still when a filter or a page changes them. */}
      <div className="sticky bottom-0 mt-auto pt-4">
        <div className="-mx-5 -mb-4 min-h-14 border-t border-border bg-popover px-5 py-3">
          {shown && (
            <NumberedPager
              page={shown.page}
              matched={shown.matched}
              go={{
                open: (page) => {
                  setAsked({ ...asked, page });
                  top.current?.closest('[data-drawer-body]')?.scrollTo({ top: 0 });
                },
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

const MOVEMENT_KEY = {
  earned_request: 'movement.earnedRequest',
  earned_roster: 'movement.earnedRoster',
  earned_attendance: 'movement.earnedAttendance',
  earned_other: 'movement.earnedOther',
  added_hr: 'movement.addedHr',
  used: 'movement.used',
  returned: 'movement.returned',
  reversed: 'movement.reversed',
  expired: 'movement.expired',
  paid_out: 'movement.paidOut',
  other: 'movement.other',
} as const satisfies Record<LeaveCreditMovement, string>;

const KIND_KEY = { workday: 'dayKind.workday', rest_day: 'dayKind.restDay', off_day: 'dayKind.offDay', holiday: 'dayKind.holiday' } as const;

const STATUS = {
  available: { key: 'status.available', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400' },
  used: { key: 'status.used', cls: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300' },
  reversed: { key: 'status.reversed', cls: 'bg-muted text-muted-foreground' },
  expired: { key: 'status.expired', cls: 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-400' },
  paid_out: { key: 'status.paidOut', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400' },
} as const satisfies Record<LeaveCreditStatus, { key: string; cls: string }>;

/** The columns ask for a share of the panel, whatever is in them, so a filter or a page does not move a heading. */
const COLUMNS = [
  ['date', 'w-[9.5%]'],
  ['employee', 'w-[13%]'],
  ['movement', 'w-[11.5%]'],
  ['dateWorked', 'w-[9.5%]'],
  ['before', 'w-[6.5%] text-right'],
  ['amount', 'w-[7%] text-right'],
  ['after', 'w-[6%] text-right'],
  ['expires', 'w-[9.5%]'],
  ['reason', 'w-[9%]'],
  ['by', 'w-[9.5%]'],
  ['status', 'w-[9%]'],
] as const;

function Movements({ rows }: { rows: readonly LeaveCreditHistoryLine[] }) {
  const t = useTranslations('admin.leaveCredit');
  if (rows.length === 0) return <p role="status" className="px-3 py-10 text-center text-muted-foreground" data-testid="audit-history-empty">{t('empty')}</p>;
  const figure = cn(tableDateCls, '@3xl:text-right');
  return (
    <StackedTable label={t('audit.title')} tableClassName="@3xl:[&_td]:px-1.5 @3xl:[&_th]:px-1.5 [&_[data-ui-employee-name]]:flex-wrap [&_[data-ui-employee-name]]:gap-y-0 [&_[data-ui-employee-name]>:last-child]:whitespace-normal!">
      <StackedHead>
        {COLUMNS.map(([column, cls]) => <StackedTh key={column} className={cn('normal-case tracking-normal', cls)}>{t(`col.${column}`)}</StackedTh>)}
      </StackedHead>
      <StackedBody>
        {rows.map((row) => (
          <StackedRow key={row.ledgerEntryId}>
            <StackedTd label={t('col.date')} className={tableDateCls}>{formatDmy(row.effectiveOn)}</StackedTd>
            <StackedTd label={t('col.employee')} role="title"><EmployeeName code={row.employeeCode} name={row.employeeName} /></StackedTd>
            <StackedTd label={t('col.movement')}>{t(MOVEMENT_KEY[row.movement])}</StackedTd>
            <StackedTd label={t('col.dateWorked')}>
              <span className={tableDateCls}>{row.workedDate ? formatDmy(row.workedDate) : DAY_DASH}</span>
              {row.workedDayKind && <span className="block text-xs text-muted-foreground">{t(KIND_KEY[row.workedDayKind])}</span>}
            </StackedTd>
            <StackedTd label={t('col.before')} className={figure}>{formatDays(row.balanceBefore)}</StackedTd>
            <StackedTd label={t('col.amount')} className={cn(figure, 'font-medium', row.days < 0 ? 'text-red-700 dark:text-red-400' : 'text-emerald-700 dark:text-emerald-400')}>{formatSignedDays(row.days)}</StackedTd>
            <StackedTd label={t('col.after')} className={figure}>{formatDays(row.balanceAfter)}</StackedTd>
            <StackedTd label={t('col.expires')} className={tableDateCls}>{row.expiresOn ? formatDmy(row.expiresOn) : DAY_DASH}</StackedTd>
            <StackedTd label={t('col.reason')} className="break-words text-muted-foreground">{row.reason ?? DAY_DASH}</StackedTd>
            <StackedTd label={t('col.by')}>
              {row.actorName ?? (row.actorIsSystem ? t('bySystem') : DAY_DASH)}
              <span className="block text-xs text-muted-foreground">
                {formatDmyTime(row.recordedAt).split(' ').map((part) => <span key={part} className={tableDateCls}>{part} </span>)}
              </span>
            </StackedTd>
            <StackedTd label={t('col.status')} role="aside">
              {row.status && <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${STATUS[row.status].cls}`}>{t(STATUS[row.status].key)}</span>}
            </StackedTd>
          </StackedRow>
        ))}
      </StackedBody>
    </StackedTable>
  );
}
