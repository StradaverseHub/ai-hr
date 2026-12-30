import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Card, PageHeader, SectionHeader, tableAmountCls, tableDateCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { requireAdmin } from '@/lib/authz';
import { systemUsage, USAGE_MIN_PEOPLE } from '@/packs/performance/onehr/system-usage';

export default async function SystemUsagePage() {
  const usage = await systemUsage(await requireAdmin());
  if (!usage) notFound();
  const t = await getTranslations('admin.audit.usage');
  const share = (n: number) => t('ofPeople', { people: usage.people, pct: usage.people ? Math.round((100 * n) / usage.people) : 0 });
  const small = t('fewer', { min: USAGE_MIN_PEOPLE });
  const tiles = [
    { label: t('activeEver'), value: usage.activeEver, note: share(usage.activeEver) },
    { label: t('active7'), value: usage.active7, note: share(usage.active7) },
    { label: t('active30'), value: usage.active30, note: share(usage.active30) },
    { label: t('loginsToday'), value: usage.loginsToday ?? small },
    { label: t('feedbackSubmitted'), value: usage.feedbackSubmitted },
  ];
  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} description={t('description')} back={{ href: '/admin/audit', label: t('back') }} />
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {tiles.map((tile) => (
          <Card key={tile.label}>
            <div className="p-4">
              <dt className="text-sm text-muted-foreground">{tile.label}</dt>
              <dd className="text-2xl font-semibold tabular-nums">{tile.value}</dd>
              {tile.note && <dd className="text-xs text-muted-foreground">{tile.note}</dd>}
            </div>
          </Card>
        ))}
      </dl>
      <section className="space-y-3">
        <SectionHeader title={t('byDay')} />
        {usage.days.length === 0 ? <p className="text-sm text-muted-foreground">{t('empty')}</p> : (
          <div className={tableWrapCls}>
            <table className="w-full text-sm">
              <thead className={theadCls}>
                <tr><th className={thCls}>{t('date')}</th><th className={`${thCls} text-right`}>{t('people')}</th><th className={`${thCls} text-right`}>{t('logins')}</th></tr>
              </thead>
              <tbody className={tbodyCls}>
                {usage.days.map((d) => (
                  <tr key={d.day}>
                    <td className={`px-3 py-2 ${tableDateCls}`}>{d.day}</td>
                    <td className={`px-3 py-2 ${tableAmountCls}`}>{d.people ?? small}</td>
                    <td className={`px-3 py-2 ${tableAmountCls}`}>{d.logins ?? small}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
