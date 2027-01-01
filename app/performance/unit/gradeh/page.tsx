import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { z } from 'zod';
import { Card, PageHeader } from '@/components/ui';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { gradehBuThread, gradehHelperOn } from '@/packs/performance/onehr/gradeh-agent-service';
import { gradehBuReview } from '@/packs/performance/onehr/gradeh-buceo-service';
import { UnitReview } from './unit-review';

/** The BU CEO's Grade H people, one unit at a time. Another unit, or the feature switched off, reads as not found. */
export default async function GradehBuPage({ searchParams }: { searchParams: Promise<{ unit?: string | string[] }> }) {
  await requireModule('performance');
  const { s } = await scopedSession();
  const wanted = z.uuid().optional().safeParse((await searchParams).unit);
  if (!wanted.success) notFound();
  const v = await gradehBuReview(s, wanted.data).catch((error: unknown) => {
    if (error instanceof Error && error.message === 'Not found.') notFound();
    throw error;
  });
  const helperOn = await gradehHelperOn(s);
  const kept = v.review ? await gradehBuThread(s, v.cycleId, v.companyId) : [];
  const t = await getTranslations('gradehBuceo'), format = await getFormatter();
  const signedAt = v.review?.signedAt;
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title={t('title')} description={`${v.cycleName} · ${v.unitName}`} />
      {v.units.length > 1 && (
        <nav aria-label={t('units')} className="flex flex-wrap items-center gap-3 text-sm">
          {v.units.map((u) => (
            <Link key={u.companyId} href={`/performance/unit/gradeh?unit=${u.companyId}`} aria-current={u.companyId === v.companyId ? 'page' : undefined}
              className={u.companyId === v.companyId ? 'font-semibold' : 'opacity-70'}>
              {u.name}
            </Link>
          ))}
        </nav>
      )}
      {v.review ? (
        <UnitReview
          key={v.companyId} helperOn={helperOn} kept={kept} over={v.over !== null} cycleId={v.cycleId} companyId={v.companyId} unitName={v.unitName} review={v.review}
          signedOn={signedAt ? format.dateTime(new Date(signedAt), { dateStyle: 'medium', timeZone: 'Asia/Kuala_Lumpur' }) : null}
        />
      ) : <Card className="p-5 text-sm">{v.shut}</Card>}
    </div>
  );
}
