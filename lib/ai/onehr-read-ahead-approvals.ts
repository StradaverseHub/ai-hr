/** Owner approval for AI readings prepared before anyone asks: one record for each kind of reading, separate from the
 * approval of the reading a person asks for. The records are literal, in provider-data-approvals.ts; pending never authorizes. */
import {providerDataReviewStatus} from './provider-data-reviews';

/** pm_lm, comp_lm: the line manager's AI performance and competency readings of a team member.
 * pm_calib: the calibration reading of the HOD, the BU calibrator and the BG CEO. */
export type ReadAheadKind='pm_lm'|'comp_lm'|'pm_calib';
export const readAheadReviewStatus=(kind:ReadAheadKind):'pending'|'approved'=>providerDataReviewStatus(`onehr_read_ahead_${kind}_v1`);
