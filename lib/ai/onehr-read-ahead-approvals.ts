/** Owner approval for AI readings prepared before anyone asks: one record for each kind of reading. This is separate
 * from the approval of the reading a person asks for. Literal records; pending never authorizes. */
import {isCompleteProviderDataReview,type ProviderDataReviewRecord} from './provider-data-reviews';
import {PROVIDER_DATA_TRANSFORM_SOURCE_DIGEST} from './provider-data-source-manifest';

export const READ_AHEAD_REVIEW_RECORDS:readonly ProviderDataReviewRecord[]=Object.freeze([
  // The line manager's AI performance reading of a team member.
  {contractId:'onehr_read_ahead_pm_lm_v1',status:'pending',sourceDigest:'',reviewer:'pending',evidence:'pending',reviewedAt:'pending'},
]);

export function readAheadReviewStatus(kind:'pm_lm'):'pending'|'approved'{
  const review=READ_AHEAD_REVIEW_RECORDS.find(row=>row.contractId===`onehr_read_ahead_${kind}_v1`);
  return review&&isCompleteProviderDataReview(review,PROVIDER_DATA_TRANSFORM_SOURCE_DIGEST)?'approved':'pending';
}
