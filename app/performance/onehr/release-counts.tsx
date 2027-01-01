import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/session';
import { onehrReleaseCounts } from '@/packs/performance/onehr/release-service';

/** For an administrator who does not release: how far results have gone out to their own people. */
export async function ReleaseCounts({ cycleId }: { cycleId: string }) {
  const t = await getTranslations('onehr');
  const c = await onehrReleaseCounts(await getSession(), cycleId);
  if (!c.people) return null;
  return (
    <section className="space-y-1 border-t border-border pt-3 text-sm">
      <h3 className="font-semibold">{t('releaseCounts.title')}</h3>
      <dl className="grid w-fit grid-cols-[auto_auto] gap-x-6">
        <dt>{t('releaseCounts.leaders')}</dt><dd>{t('releaseCounts.of', { n: c.leaders, total: c.people })}</dd>
        <dt>{t('releaseCounts.person')}</dt><dd>{t('releaseCounts.of', { n: c.person, total: c.people })}</dd>
      </dl>
      <p className="text-muted-foreground">{t('releaseCounts.note')}</p>
    </section>
  );
}
