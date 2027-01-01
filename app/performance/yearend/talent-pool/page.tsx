import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PageHeader, btnGhost } from '@/components/ui';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { loadTalentPool } from '@/packs/performance/onehr/talent-pool-service';
import { TalentPoolTable } from './list';

/** The released Super Stars and Stars of a CEO seat's own people. A login with no ticked CEO seat gets not found. */
export default async function TalentPoolPage() {
  await requireModule('performance');
  const { s } = await scopedSession();
  const pool = await loadTalentPool(s);
  if (!pool) notFound();
  const t = await getTranslations('onehr.talentPool');
  const when = pool.year === null ? undefined : pool.releasedOn ? t('released', { year: String(pool.year), date: pool.releasedOn }) : t('year', { year: String(pool.year) });
  return <div className="mx-auto max-w-6xl space-y-6">
    <PageHeader back={{ href: '/performance', label: t('back') }} title={t('title')} description={when}
      actions={pool.hasBox && <Link href="/performance/yearend/talent-pool/box" className={btnGhost}>{t('openBox')}</Link>} />
    <TalentPoolTable pool={pool} />
  </div>;
}
