import { getTranslations } from 'next-intl/server';
import { Card, ErrorBanner, PageHeader } from '@/components/ui';
import { scopedSession } from '@/lib/scope';
import { getRaterPage } from '@/packs/performance/onehr/rater-service';
import { RaterCard } from '../../../onehr/rater-card';
import { RaterList } from '../../../onehr/rater-list';

export default async function Page({ params, searchParams }: { params: Promise<{ requestId: string }>; searchParams: Promise<{ error?: string }> }) {
  const { s } = await scopedSession();
  const { requestId } = await params, { error } = await searchParams, t = await getTranslations('onehr');
  const { card, relationship, colleagues, blocked, midMaxPct } = await getRaterPage(s, requestId);
  const locked = card.submitted || card.closed || card.frozen || !!blocked;
  const draft = !locked && card.draft?.payload.kind === 'feedback' ? card.draft.payload : null;
  const notice = card.submitted ? null : card.closed ? t('cycleArchived') : card.frozen ? t('finalized') : blocked;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHeader back={{ href: '/me/performance', label: t('back') }} title={t('feedback360')} description={t('anonymousHelp')} />
      <ErrorBanner message={error} />
      <RaterList colleagues={colleagues} current={requestId} />
      <Card>
        <div className="space-y-4 p-5">
          {card.resetAt && <p className="text-sm">{t('feedbackResubmission')}</p>}
          {notice && <p role="status" className="text-sm">{notice}</p>}
          <RaterCard
            key={`${card.requestId}.${card.draft?.revision ?? 0}`}
            data={{
              requestId: card.requestId, reviewId: card.reviewId, name: card.subject, relationship, statements: card.statements,
              answers: (draft?.answers ?? card.answers ?? {}) as Record<string, 'yes' | 'no'>,
              remark: draft?.remark ?? card.remark, midMaxPct, submitted: card.submitted, locked,
              touched: !!(draft || card.answers), draftRevision: card.draft?.revision ?? null,
              labels: { saving: t('draftSaving'), saved: t('draftSaved'), privateDraft: t('draftPrivate'), failed: t('draftFailed'), confirm: t('confirmAssessment') },
            }}
          />
        </div>
      </Card>
    </div>
  );
}
