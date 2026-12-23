import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { AdjustmentFilters, AdjustmentTable } from '@/components/leave/adjustment-list';
import { LEAVE_BALANCE_IMPORT_HREF, LEAVE_CONFIG_RECORDS_HREF, LeaveConfigMap, leaveConfigPageHeader } from '@/components/leave-config-map';
import { Pager } from '@/components/pager';
import { Card, PageHeader, SectionHeader, btnGhost, btnPrimary } from '@/components/ui';
import { listCompanies, listLeaveTypes } from '@/core/read';
import type { SessionContext } from '@/db/client';
import { todayInKualaLumpur } from '@/lib/hr-date';
import {
  ADJUSTMENTS_HISTORY_HREF,
  ADJUSTMENTS_HREF,
  ADJUSTMENTS_NEW_HREF,
  RECENT_ADJUSTMENT_MONTHS,
  adjustmentFilterParams,
  adjustmentFiltersInForce,
  adjustmentFiltersOf,
} from '@/lib/leave-adjustment-list';
import { DEFAULT_PAGE_SIZE, keysetPageState, parseKeysetPageQuery } from '@/lib/pagination';
import { listLeaveAdjustmentsPage } from '@/packs/leave/service';
import { readLeaveAdjustmentDetailsAction, reverseLeaveAdjustmentAction } from '../../leave/adjustments/actions';

export type AdjustmentListSearchParams = Record<string, string | string[] | undefined>;

/**
 * 864b2f2d — THE LIST OF LEAVE ADJUSTMENTS, drawn by two routes: the landing page (the last 12 months until a date is
 * chosen) and View History (every one ever made). Same filters, same table, same details, same access.
 *
 * SERVER COMPONENT. The two islands in components/leave/adjustment-list.tsx receive plain data and the server actions.
 */
export async function AdjustmentListScreen({
  session: s,
  view,
  searchParams,
}: {
  /** From the route's own `requireAdmin()`; the readers check it again. */
  session: SessionContext;
  view: 'recent' | 'history';
  searchParams: Promise<AdjustmentListSearchParams>;
}) {
  const history = view === 'history';
  const base = history ? ADJUSTMENTS_HISTORY_HREF : ADJUSTMENTS_HREF;
  const [t, tLeave, tNav, tRecords, header, sp] = await Promise.all([
    getTranslations('admin.leaveAdjustments'),
    getTranslations('admin.leave'),
    getTranslations('nav'),
    getTranslations('admin.leaveConfigRecords'),
    leaveConfigPageHeader('adjustments'),
    searchParams,
  ]);
  const filters = adjustmentFiltersOf(sp);
  const inForce = adjustmentFiltersInForce(filters, view, todayInKualaLumpur());
  const one = (key: string) => (typeof sp[key] === 'string' ? sp[key] : undefined);
  const query = parseKeysetPageQuery({
    page: one('page'), size: one('size'), after: one('after'), before: one('before'), last: one('last'), count: one('count'),
  });
  const [companies, leaveTypes, list] = await Promise.all([
    listCompanies(s),
    // An archived type can still be the one that was adjusted.
    listLeaveTypes(s, { includeArchived: true }),
    listLeaveAdjustmentsPage(s, inForce, query),
  ]);
  const state = keysetPageState(query, list, list.rows.map((r) => r.id));
  const params = adjustmentFilterParams(filters);
  const recentOnly = inForce !== filters;

  return (
    <div className="space-y-6">
      <PageHeader
        title={history ? t('historyTitle') : header.title}
        description={history ? t('historyDescription') : header.description}
        back={history ? { href: ADJUSTMENTS_HREF, label: tNav('leaveAdjustments') } : undefined}
        actions={
          history ? undefined : (
            <>
              <Link href={LEAVE_BALANCE_IMPORT_HREF} className={btnGhost}>{t('import')}</Link>
              <Link href={ADJUSTMENTS_HISTORY_HREF} className={btnGhost}>{t('viewHistory')}</Link>
              <Link href={ADJUSTMENTS_NEW_HREF} className={btnPrimary}>{t('add')}</Link>
            </>
          )
        }
      />
      {/* Draws nothing today: the row has one screen. Mounted like every other row page, so a second one would show here. */}
      {history ? null : <LeaveConfigMap current="adjustments" />}
      <AdjustmentFilters
        base={base}
        size={query.size === DEFAULT_PAGE_SIZE ? '' : String(query.size)}
        filters={filters}
        companies={companies.map((c) => ({ value: c.id, label: c.name }))}
        leaveTypes={leaveTypes.map((x) => ({ value: x.id, label: x.name }))}
      />
      <Card>
        <SectionHeader title={history ? t('allTitle') : tLeave('adjustmentsRecentTitle')} />
        <Pager basePath={base} params={params} state={state} />
        <AdjustmentTable
          rows={list.rows}
          filtered={Object.keys(filters).length > 0}
          readDetails={readLeaveAdjustmentDetailsAction}
          reverse={reverseLeaveAdjustmentAction}
        />
      </Card>
      {recentOnly ? (
        <p className="text-sm text-muted-foreground" data-testid="adjustments-recent-count">
          {t('list.recentCount', {
            count: list.total.count,
            total: list.total.capped ? `${list.total.count.toLocaleString('en-MY')}+` : list.total.count.toLocaleString('en-MY'),
            months: RECENT_ADJUSTMENT_MONTHS,
          })}
        </p>
      ) : null}
      {/* 7f69bd71 / 864b2f2d — the only way to the records of past resets: rows a reset took out, which is history. */}
      {history ? (
        <p className="text-xs text-muted-foreground">
          <Link href={LEAVE_CONFIG_RECORDS_HREF} className="underline hover:text-foreground">
            {tRecords('footLink')}
          </Link>
        </p>
      ) : null}
    </div>
  );
}
