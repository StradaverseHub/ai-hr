'use server';

import { getTranslations } from 'next-intl/server';
import { getSession } from '@/lib/session';
import { FEEDBACK_COMMENT_MAX } from '@/packs/performance/onehr/journey-feedback-model';
import { writeJourneyFeedback, type FeedbackWrite } from '@/packs/performance/onehr/journey-feedback-service';

export async function journeyFeedbackAction(input: FeedbackWrite): Promise<{ ok: true } | { ok: false; message: string }> {
  const t = await getTranslations('onehrFeedback');
  try {
    const session = await getSession();
    if (!session) return { ok: false, message: t('failed') };
    const result = await writeJourneyFeedback(session, input);
    if (result.ok) return { ok: true };
    return { ok: false, message: t(`refused.${result.error}`, { max: FEEDBACK_COMMENT_MAX, length: result.length ?? 0 }) };
  } catch (error) {
    console.error('journey feedback was not saved', error);
    return { ok: false, message: t('failed') };
  }
}
