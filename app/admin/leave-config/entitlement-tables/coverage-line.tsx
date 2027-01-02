'use client';

/**
 * 45febbb2 — WHO IS NOT LOOKED AFTER BY ANY TABLE, in one quiet line above the list, and only when there is somebody. The two cases
 * exclude each other (core/entitlement-coverage.ts): while a default table is in force nobody is without a table, and then it counts
 * those who receive only that one while a detail a table selects by is missing. Employees in two tables are not in it: the label
 * "Overlapped Tables" on the list has them. It comes with the page, from the summary the list's own figures are from, so nothing is
 * read for it and nothing moves when it is there.
 */
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { redrawPageKeepingFrame } from '@/lib/action-navigation';
import type { CoverageStatus, EntitlementCoverageSummary } from '@/lib/entitlement-coverage';
import { EDIT_TABLE_PARAM, employeeCoverageHref, NEW_TABLE_PARAM } from '@/lib/leave-configuration-tabs';
import { UNSAVED_GUARD_ATTR } from '@/lib/unsaved-changes';
import { COVERAGE_CLOSED, addressWith } from './coverage-address';
import { useTablesSearchParams } from './tables-address';

/**
 * ef42c78b — a number of employees that opens them in Employee Coverage. A plain click changes the address alone, which draws nothing
 * again, so nothing on the page moves and nothing typed on it is lost (the unsaved-changes question lets it through); a new tab or a
 * copied link opens the same list.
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
        if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        // The number counts every employee, so its list starts from all of them. A table the address still names, one that is not there
        // any more, would keep its place.
        window.history.pushState(null, '', addressWith(params, { ...COVERAGE_CLOSED, [EDIT_TABLE_PARAM]: null, [NEW_TABLE_PARAM]: null, coverage: '1', ...filter }));
      }}
    />
  );
}

/** `figures` null: they could not be read. The page still works, and the reader is offered another try. */
export function CoverageLine({ typeId, figures }: { typeId: string; figures: Pick<EntitlementCoverageSummary, 'uncovered' | 'review' | 'severalTables'> | null }) {
  const t = useTranslations('admin.entitlementCoverage');
  const router = useRouter();
  const link = 'font-medium text-primary underline underline-offset-4';
  if (!figures) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="coverage-unread">
        {t('figuresFailed')}{' '}
        <button type="button" onClick={() => redrawPageKeepingFrame(router)} className={link}>
          {t('tryAgain')}
        </button>
      </p>
    );
  }
  const onlyDefault = figures.review - figures.severalTables;
  const [status, count] = figures.uncovered > 0 ? (['uncovered', figures.uncovered] as const) : (['review', onlyDefault] as const);
  if (count <= 0) return null;
  return (
    <p className="text-sm text-muted-foreground" data-testid="coverage-line">
      {t(`line.${status}`, { count })}{' '}
      <CoverageLink leaveTypeId={typeId} filter={{ status }} className={link} data-testid="coverage-line-see">
        {t('line.see')}
      </CoverageLink>
    </p>
  );
}
