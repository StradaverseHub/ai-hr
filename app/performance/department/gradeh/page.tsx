import { notFound } from 'next/navigation';
import { getFormatter, getTranslations } from 'next-intl/server';
import { Card, PageHeader } from '@/components/ui';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { gradehHelperOn, gradehHodThread } from '@/packs/performance/onehr/gradeh-agent-service';
import { gradehHodReview } from '@/packs/performance/onehr/gradeh-hod-service';
import { HodStageReview } from './stage-review';

/** The head of department's Grade H people: potential first, then performance. Switched off reads as not found. */
export default async function GradehHodPage() {
  await requireModule('performance');
  const { s } = await scopedSession();
  const v = await gradehHodReview(s).catch((error: unknown) => {
    if (error instanceof Error && error.message === 'Not found.') notFound();
    throw error;
  });
  const helperOn = await gradehHelperOn(s);
  const kept = await Promise.all(v.stages.map((stage) => stage.shut ? [] : gradehHodThread(s, v.cycleId, stage.key)));
  const t = await getTranslations('gradehHod'), format = await getFormatter();
  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <PageHeader title={t('title')} description={`${v.cycleName} · ${t('sub')}`} />
      {v.stages.map((stage, i) => (
        <section key={stage.key} className="space-y-3">
          <h2 className="font-semibold">{t(stage.key)}</h2>
          {stage.shut ? <Card className="p-5 text-sm">{stage.shut}</Card> : (
            <HodStageReview
              cycleId={v.cycleId} stage={stage} helperOn={helperOn} kept={kept[i]!}
              signedOn={stage.signedAt && format.dateTime(new Date(stage.signedAt), { dateStyle: 'medium', timeZone: 'Asia/Kuala_Lumpur' })}
            />
          )}
        </section>
      ))}
    </div>
  );
}
