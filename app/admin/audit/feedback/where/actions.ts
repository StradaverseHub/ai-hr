'use server';
/** The super admin's save of where the feedback card is asked. The rule, the stale check and the audit row are in the service. */
import { redrawPageKeepingFrame } from '@/app/performance/workspace-revalidation';
import { requireAdmin } from '@/lib/authz';
import { saveFeedbackWhere, type FeedbackWhereSaved } from '@/packs/performance/onehr/journey-feedback-report';

export async function saveFeedbackWhereAction(_prev: FeedbackWhereSaved | null, form: FormData): Promise<FeedbackWhereSaved> {
  const s = await requireAdmin();
  const result = await saveFeedbackWhere(s, form.getAll('where').map(String), String(form.get('seen') ?? ''));
  if (result === 'saved' || result === 'stale') redrawPageKeepingFrame();
  return result;
}
