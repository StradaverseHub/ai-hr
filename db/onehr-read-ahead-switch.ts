import { providerDataReviewStatus } from '../lib/ai/provider-data-reviews';

/** AI readings worked out ahead: off unless the server setting is on AND the reading's provider data review is approved. */
export const readAheadOn = (): boolean =>
  process.env.ONEHR_READ_AHEAD === '1' && providerDataReviewStatus('performance_narrative_selection_v1') === 'approved';
