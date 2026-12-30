import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Card, PageHeader, SectionHeader, tableAmountCls, tableWrapCls, tbodyCls, thCls, theadCls } from '@/components/ui';
import { requireAdmin } from '@/lib/authz';
import { AI_USE_MIN_PEOPLE, aiUseReport, type AiUseRow } from '@/packs/performance/onehr/ai-use-report';

const FEATURES = ['performance_360', 'performance_assistant', 'performance_calib', 'performance_idp', 'performance_pm', 'performance_review', 'performance_tc'] as const;

export default async function AiUsePage() {
  const report = await aiUseReport(await requireAdmin());
  if (!report) notFound();
  const t = await getTranslations('admin.audit.aiUse');
  const withheld = t('withheld');
  const feature = (key: string) => {
    const known = FEATURES.find((f) => f === key);
    return known ? t(`feature_${known}`) : key;
  };
  const tiles = (['requests', 'people', 'blocked', 'tokens'] as const).map((k) => ({ label: t(k), value: report.total[k]?.toLocaleString('en-MY') ?? t('underMin', { min: AI_USE_MIN_PEOPLE }) }));
  const table = (first: string, rows: AiUseRow[], name: (key: string) => string) =>
    rows.length === 0 ? <p className="text-sm text-muted-foreground">{t('empty')}</p> : (
      <div className={tableWrapCls}>
        <table className="w-full text-sm">
          <thead className={theadCls}>
            <tr>
              <th className={thCls}>{first}</th>
              {(['people', 'requests', 'blocked', 'tokens'] as const).map((k) => <th key={k} className={`${thCls} text-right`}>{t(k)}</th>)}
            </tr>
          </thead>
          <tbody className={tbodyCls}>
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="px-3 py-2">{name(r.key)}</td>
                {r.requests === null ? <td colSpan={4} className={`px-3 py-2 ${tableAmountCls}`}>{withheld}</td> : (
                  [r.people, r.requests, r.blocked, r.tokens].map((n, i) => <td key={i} className={`px-3 py-2 ${tableAmountCls}`}>{n?.toLocaleString('en-MY')}</td>)
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  return (
    <div className="space-y-6">
      <PageHeader title={t('title')} description={t('description')} back={{ href: '/admin/audit', label: t('back') }} />
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((tile) => (
          <Card key={tile.label}>
            <div className="p-4">
              <dt className="text-sm text-muted-foreground">{tile.label}</dt>
              <dd className="text-2xl font-semibold tabular-nums">{tile.value}</dd>
            </div>
          </Card>
        ))}
      </dl>
      <section className="space-y-3">
        <SectionHeader title={t('byFeature')} />
        {table(t('feature'), report.features, feature)}
      </section>
      <section className="space-y-3">
        <SectionHeader title={t('byDay')} />
        {table(t('date'), report.days, (d) => d)}
      </section>
    </div>
  );
}
