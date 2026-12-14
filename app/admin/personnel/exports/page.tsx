import { getFormatter, getTranslations } from 'next-intl/server';
import { Button, Card, PageHeader, pageWideCls } from '@/components/ui';
import { requireWorkforceAccess } from '@/lib/workforce-authz';
import { bulkJobActive } from '@/lib/bulk-job';
import { listPersonnelDetailsExports, PERSONNEL_DETAILS_EXPORT_FAILURE } from '@/core/personnel-details-export';
import { RefreshPersonnelExports } from './refresh';

/**
 * Board 5b6320fd — Personnel › Prepared exports: the caller's own "All Employee Details" files, newest first, while they
 * are being prepared, when they are ready (Download, for one day) or why they could not be prepared. Guarded by the same
 * Workforce gate as Personnel; a file shows only while the caller's Workforce view reaches every company in it.
 */
export default async function PersonnelExportsPage({
  searchParams,
}: { searchParams: Promise<{ job?: string; unavailable?: string; running?: string; installing?: string }> }) {
  const { s, companyIds } = await requireWorkforceAccess({ personnelList: true });
  const { job, unavailable, running, installing } = await searchParams;
  const t = await getTranslations('people.list.exportsPage');
  const format = await getFormatter();
  const exports = await listPersonnelDetailsExports(s, companyIds);
  const preparing = exports.filter((item) => bulkJobActive(item.state)).map((item) => item.id);
  const reason = (stored: string | null) =>
    stored === PERSONNEL_DETAILS_EXPORT_FAILURE.empty ? t('failedEmpty')
      : stored === PERSONNEL_DETAILS_EXPORT_FAILURE.access ? t('failedAccess')
        : stored === PERSONNEL_DETAILS_EXPORT_FAILURE.changed ? t('failedChanged')
          : t('failed');

  return (
    <main className={pageWideCls}>
      <PageHeader title={t('title')} back={{ href: '/admin/personnel', label: t('back') }} />
      <p className="text-sm text-muted-foreground">{t('intro')}</p>
      {(unavailable || (job && !exports.some((item) => item.id === job))) && (
        <p role="alert" className="text-sm text-destructive">{t('unavailable')}</p>
      )}
      {running && <p role="status" className="text-sm text-muted-foreground">{t('running')}</p>}
      {installing && <p role="alert" className="text-sm text-destructive">{t('installing')}</p>}
      {/* Polls the small preparing route and re-renders once when none is left; keyed so a render that still shows a
          file being prepared (for example one started in another tab) starts a fresh poll. */}
      {preparing.length > 0 && <RefreshPersonnelExports key={preparing.join(',')} />}
      <Card className="overflow-hidden">
        {exports.length === 0 ? <p className="p-4 text-sm text-muted-foreground">{t('empty')}</p> : (
          <ul className="divide-y divide-border">
            {exports.map((item) => {
              const expired = item.finishedAt && Date.now() - item.finishedAt.getTime() >= 86_400_000;
              return (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                  aria-current={item.id === job ? 'true' : undefined}>
                  <div>
                    <p className="font-medium">{t('file')}</p>
                    <p className="text-sm text-muted-foreground">
                      {format.dateTime(item.createdAt, { dateStyle: 'medium', timeStyle: 'short' })}
                      {item.rows !== null && <> · {t('employees', { count: item.rows })}</>}
                    </p>
                    {item.state === 'failed' && <p className="text-sm text-destructive">{reason(item.reason)}</p>}
                  </div>
                  {item.state === 'completed' && !expired ? (
                    // Button asChild, never buttonVariants() (a 'use client' function; see the Workbooks list).
                    <Button asChild variant="outline" size="sm">
                      <a href={`/admin/personnel/exports/${item.id}`}>{t('download')}</a>
                    </Button>
                  ) : (
                    <span className="text-sm text-muted-foreground">
                      {bulkJobActive(item.state) ? t('preparing')
                        : item.state === 'completed' ? t('expired')
                          : item.state === 'cancelled' ? t('cancelled') : null}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </main>
  );
}
