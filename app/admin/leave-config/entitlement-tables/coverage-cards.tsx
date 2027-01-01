'use client';

/**
 * ef42c78b: the four figures of one leave type. Covered, Uncovered and Requires Review add up to every active employee the
 * administrator may see. Each opens its own records in Employee Coverage below. Total Tables goes to the table list.
 */
import { useRouter } from 'next/navigation';
import { ClipboardList } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import { COVERAGE_STATUSES, type CoverageStatus } from '@/lib/entitlement-coverage';
import { EMPLOYEE_COVERAGE_ID, employeeCoverageHref } from '@/lib/leave-configuration-tabs';
import { UNSAVED_GUARD_ATTR } from '@/lib/unsaved-changes';
import { cn } from '@/lib/utils';
import { addressWith, coverageViewFrom } from './coverage-address';
import { STATUS_LOOK } from './coverage-words';
import { useTablesSearchParams } from './tables-address';

export const ENTITLEMENT_TABLE_LIST_ID = 'entitlement-table-list';

/** Everything the list can be narrowed by, cleared: a figure counts every employee, so its list starts from all of them. */
export const NO_FILTERS = { q: null, company: null, grade: null, type: null, table: null, status: null, cursor: null, employee: null, asOf: null } as const;

/** Brings a section into view when it is not, and gives it the keyboard. Nothing scrolls when it is on screen already. */
export function goToSection(id: string) {
  const section = document.getElementById(id);
  if (!section) return;
  const top = section.getBoundingClientRect().top;
  if (top < 0 || top > window.innerHeight * 0.75) section.scrollIntoView({ block: 'start' });
  section.focus({ preventScroll: true });
}

/** A plain left click; anything else (a new tab, a new window) is the browser's. */
export const isPlainClick = (e: React.MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

/**
 * A figure that opens its own records in Employee Coverage. A plain click sets the filter in the address without drawing the
 * page again, so nothing on it moves and nothing typed on it is lost (the unsaved-changes question lets it through); a new tab
 * or a copied link opens the same list.
 */
export function CoverageLink({
  leaveTypeId,
  filter,
  ...props
}: { leaveTypeId: string; filter: { status?: CoverageStatus; table?: string } } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'onClick'>) {
  const params = useTablesSearchParams();
  return (
    <a
      {...props}
      {...{ [UNSAVED_GUARD_ATTR]: 'ignore' }}
      href={employeeCoverageHref(leaveTypeId, filter)}
      onClick={(e) => {
        if (!isPlainClick(e)) return;
        e.preventDefault();
        window.history.pushState(null, '', addressWith(params, { ...NO_FILTERS, coverage: '1', ...filter }));
        goToSection(EMPLOYEE_COVERAGE_ID);
      }}
    />
  );
}

export type CoverageFigures = Record<CoverageStatus, number> & { tables: number };

const cardCls =
  'flex min-w-0 flex-col gap-1 rounded-lg border bg-card p-4 text-left shadow-sm outline-none transition-colors hover:border-primary/60 focus-visible:ring-2 focus-visible:ring-ring/40';

/** `figures` null: they could not be read. The page still works, and the reader is offered another try. */
export function CoverageCards({ typeId, figures }: { typeId: string; figures: CoverageFigures | null }) {
  const t = useTranslations('admin.entitlementCoverage');
  const router = useRouter();
  const params = useTablesSearchParams();
  const { asked, filter } = coverageViewFrom(params);
  const only = asked && !filter.q && !filter.companyIds?.length && !filter.gradeIds?.length && !filter.employmentTypes?.length && !filter.tableLineageIds?.length && filter.statuses?.length === 1 ? filter.statuses[0] : null;
  const number = (n: number | undefined) => <span className="text-2xl font-semibold tabular-nums">{n ?? '—'}</span>;

  return (
    <section aria-label={t('figuresLabel')} className="space-y-2">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="coverage-cards">
        {COVERAGE_STATUSES.map((status) => {
          const { icon: Icon, figure } = STATUS_LOOK[status];
          return (
            <CoverageLink
              key={status}
              leaveTypeId={typeId}
              filter={{ status }}
              aria-current={only === status ? 'true' : undefined}
              className={cn(cardCls, only === status ? 'border-primary' : 'border-border')}
              data-testid={`coverage-card-${status}`}
            >
              <span className="flex items-center gap-2 text-sm font-medium">
                <Icon className={cn('size-4 shrink-0', figure)} aria-hidden />
                {t(`status.${status}`)}
              </span>
              {number(figures?.[status])}
              <span className="text-xs text-muted-foreground">{t(`cardNote.${status}`)}</span>
            </CoverageLink>
          );
        })}
        <a
          href={`#${ENTITLEMENT_TABLE_LIST_ID}`}
          onClick={(e) => {
            if (!isPlainClick(e)) return;
            e.preventDefault();
            goToSection(ENTITLEMENT_TABLE_LIST_ID);
          }}
          className={cn(cardCls, 'border-border')}
          data-testid="coverage-card-tables"
        >
          <span className="flex items-center gap-2 text-sm font-medium">
            <ClipboardList className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            {t('totalTables')}
          </span>
          {number(figures?.tables)}
          <span className="text-xs text-muted-foreground">{t('cardNote.tables')}</span>
        </a>
      </div>
      <p className="text-xs text-muted-foreground" data-testid="coverage-sum">
        {figures ? (
          t('sum', {
            covered: figures.covered,
            uncovered: figures.uncovered,
            review: figures.review,
            total: figures.covered + figures.uncovered + figures.review,
          })
        ) : (
          <>
            {t('figuresFailed')}{' '}
            <button type="button" onClick={() => redrawPageKeepingFrame(router)} className="font-medium text-primary underline underline-offset-4">
              {t('tryAgain')}
            </button>
          </>
        )}
      </p>
    </section>
  );
}
