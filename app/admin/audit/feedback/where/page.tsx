import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui';
import { requireAdmin } from '@/lib/authz';
import { reviewFeedbackPersonas } from '@/packs/performance/onehr/journey-feedback-model';
import { feedbackWhereSetting } from '@/packs/performance/onehr/journey-feedback-report';
import { WhereForm } from './where-form';

export default async function FeedbackWherePage() {
  const setting = await feedbackWhereSetting(await requireAdmin());
  if (!setting) notFound();
  const t = await getTranslations('admin.audit.feedback');
  const rows = reviewFeedbackPersonas.map((persona) => ({ persona, label: t(`persona_${persona}`), on: setting.where[persona] }));
  return (
    <div className="space-y-6">
      <PageHeader title={t('where.title')} description={t('where.description')} back={{ href: '/admin/audit/feedback', label: t('title') }} />
      <WhereForm key={setting.seen} rows={rows} seen={setting.seen} />
    </div>
  );
}
