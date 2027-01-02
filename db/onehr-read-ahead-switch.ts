import { readAheadReviewStatus, type ReadAheadKind } from '../lib/ai/onehr-read-ahead-approvals';
import { providerDataReviewStatus } from '../lib/ai/provider-data-reviews';

/** AI readings worked out ahead, one kind at a time: off unless the server setting is on AND both that reading's
 * provider data review and the separate approval for preparing it ahead are approved. */
export const readAheadKindOn = (kind: ReadAheadKind): boolean =>
  process.env.ONEHR_READ_AHEAD === '1' && providerDataReviewStatus('performance_narrative_selection_v1') === 'approved'
  && readAheadReviewStatus(kind) === 'approved';

/** Whether any kind is on: the timer has nothing to do otherwise. */
export const readAheadOn = (): boolean => readAheadKindOn('pm_lm') || readAheadKindOn('comp_lm') || readAheadKindOn('pm_calib');
