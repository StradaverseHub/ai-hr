import { getSession } from '@/lib/session';
import { journeyFeedbackOffers, type FeedbackOffer } from '@/packs/performance/onehr/journey-feedback-service';
import { JourneyFeedbackCard } from './journey-feedback-card';

/** Reads which finished parts have no card yet. A failed read shows nothing: the card never breaks a page. */
export async function JourneyFeedback() {
  const session = await getSession();
  if (!session) return null;
  let offers: FeedbackOffer[] | null = null;
  try {
    offers = await journeyFeedbackOffers(session);
  } catch (error) {
    console.error('journey feedback offers were not read', error);
  }
  return offers && <JourneyFeedbackCard offers={offers} />;
}
