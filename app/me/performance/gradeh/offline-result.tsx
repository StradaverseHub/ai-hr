import { getTranslations } from 'next-intl/server';
import { Card, PageHeader } from '@/components/ui';
import { GRADEH_PERF_BANDS } from '@/packs/performance/onehr/gradeh-model';
import type { GradehSelf } from '@/packs/performance/onehr/gradeh-self-service';
import { Ask } from './self-form';

/** The page of someone rated on paper: their final result once it is released. Nothing to fill in or acknowledge. */
export async function OfflineResult({ v }: { v: Extract<GradehSelf, { offline: true }> }) {
  const t = await getTranslations('gradehSelf'), { final } = v;
  const level = final ? (GRADEH_PERF_BANDS as readonly string[]).indexOf(final.perf) + 1 : 0;
  return (
    <div className={`mx-auto max-w-6xl gap-4 ${v.questions.length ? 'lg:grid lg:grid-cols-[18rem_minmax(0,1fr)]' : ''}`}>
      {v.questions.length > 0 && <Ask questions={v.questions} />}
      <div className="space-y-4">
        <PageHeader back={{ href: '/me/performance', label: t('link') }} title={t('title')} description={v.past ? t('pastLine', { cycle: v.cycleName }) : v.cycleName} />
        {!v.past && (
          <Card>
            <ol aria-label={t('steps')} className="flex flex-wrap gap-4 text-sm">
              <li className="opacity-70">✓ {t('stepOffline')}</li>
              <li aria-current={final ? undefined : 'step'} className={final ? 'opacity-70' : 'font-semibold'}>{final ? '✓' : 2} {t('stepFinal')}</li>
            </ol>
          </Card>
        )}
        <Card>
          <h2 className="font-semibold">{t('stepFinal')}</h2>
          {final ? (
            <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
              <div className="rounded-lg border p-3"><dt>{t('finalPerf')}</dt><dd className="font-semibold">{v.text?.[`level.${level}`] ?? final.perf}</dd></div>
              <div className="rounded-lg border p-3"><dt>{t('finalPot')}</dt><dd className="font-semibold">{t(`pot.${final.pot}`)}</dd></div>
            </dl>
          ) : <p className="mt-2 text-sm">{t('offlineWait')}</p>}
        </Card>
      </div>
    </div>
  );
}
