/** Owner approval for AI readings prepared before anyone asks: one record for each kind of reading, separate from the
 * approval of the reading a person asks for. The records are literal, in provider-data-approvals.ts; pending never authorizes. */
import {providerDataReviewStatus} from './provider-data-reviews';

/** pm_lm: the line manager's AI performance reading of a team member. */
export const readAheadReviewStatus=(kind:'pm_lm'):'pending'|'approved'=>providerDataReviewStatus(`onehr_read_ahead_${kind}_v1`);
