import { readAheadReviewStatus } from '../lib/ai/onehr-read-ahead-approvals';
import { providerDataReviewStatus } from '../lib/ai/provider-data-reviews';

/** AI readings worked out ahead: off unless the server setting is on AND both the reading's provider data review and the
 * separate approval for preparing it ahead are approved. */
export const readAheadOn = (): boolean =>
  process.env.ONEHR_READ_AHEAD === '1' && providerDataReviewStatus('performance_narrative_selection_v1') === 'approved'
  && readAheadReviewStatus('pm_lm') === 'approved';
