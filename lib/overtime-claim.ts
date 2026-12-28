/** b0cdd1da — OT Claimable Condition: the words of one answer and its typed refusals. Client-safe, no imports.
 *
 * HR's ordered templates say what an employee may claim for a date: Overtime Pay, Replacement Leave, both or neither. The
 * answer itself is given by packs/attendance/overtime-claim.ts; this module only reads it. No refusal carries the template,
 * its salary range or the reason, because the person who applies may never see them. */
export const OVERTIME_CLAIM_ENTITLEMENTS = ['pay', 'leave', 'both', 'none'] as const;
export type OvertimeClaimEntitlement = (typeof OVERTIME_CLAIM_ENTITLEMENTS)[number];

/** At most this many templates are switched on in one customer (the database refuses the next one). */
export const OVERTIME_CLAIM_MAX_ACTIVE = 100;

/** The employee filters a template may use, in the order the panel draws them: the shared criteria (core/org-criteria.ts) without the
 *  company, which the template has of its own, and without gender, nationality, religion and race. The database refuses any other. */
export const OVERTIME_CLAIM_FILTERS = [
  'businessUnitIds', 'departmentIds', 'orgDivision', 'orgSection', 'orgTeam', 'orgBranch', 'orgRegion', 'workLocationIds', 'orgLine', 'orgBase',
  'gradeIds', 'positionIds', 'costCenterIds', 'employmentTypes', 'employmentCategory', 'employmentStatuses', 'confirmationStatuses',
] as const;
export type OvertimeClaimFilter = (typeof OVERTIME_CLAIM_FILTERS)[number];
export type OvertimeClaimCriteria = Partial<Record<OvertimeClaimFilter, string[]>>;
/** The filters whose values are record ids; the others hold label values or a fixed vocabulary. */
export const OVERTIME_CLAIM_ID_FILTERS: readonly OvertimeClaimFilter[] = ['businessUnitIds', 'departmentIds', 'workLocationIds', 'gradeIds', 'positionIds', 'costCenterIds'];

/** The parts of a template's form, for a refusal that names one. */
export type OvertimeClaimField = 'code' | 'name' | 'description' | 'companies' | 'filters' | 'schedule' | 'salary' | 'entitlement';
/** What the form sends. Amounts are the text HR typed; the service reads them. */
export type OvertimeClaimTemplateInput = {
  code: string; name: string; description: string; allCompanies: boolean; companyIds: string[]; criteria: OvertimeClaimCriteria;
  shiftIds: string[]; scheduleGroupIds: string[]; salaryFrom: string; salaryTo: string; salaryCurrency: string; entitlement: OvertimeClaimEntitlement;
  legalNoteChecked: boolean;
};
/** The legal note is shown for these two: they can take Overtime Pay away. */
export const overtimeClaimNeedsLegalNote = (entitlement: OvertimeClaimEntitlement) => entitlement === 'none' || entitlement === 'leave';

/** The answer for one employee and date. */
export type OvertimeClaim = {
  entitlement: OvertimeClaimEntitlement;
  /** Replacement Leave Only, and the employee keeps the right to Overtime Pay (D3). */
  payKept: boolean;
  /** The template version that decided; null when none matched, so both are allowed. */
  versionId: string | null;
  /** The shift and the Schedule Group the templates were compared with; null when no template asks for one. */
  shiftId: string | null;
  scheduleGroupId: string | null;
};

/** What is refused when overtime is asked for as pay. `leaveOnly`: Replacement Leave is still open, in My Leave. */
export type OvertimeClaimRefusal = 'none' | 'leaveOnly';

export function overtimePayRefusal(claim: Pick<OvertimeClaim, 'entitlement' | 'payKept'>): OvertimeClaimRefusal | null {
  if (claim.entitlement === 'none') return 'none';
  return claim.entitlement === 'leave' && !claim.payKept ? 'leaveOnly' : null;
}
export function replacementLeaveRefused(claim: Pick<OvertimeClaim, 'entitlement'>): boolean {
  return claim.entitlement === 'pay' || claim.entitlement === 'none';
}

/** Refusal raised by the one submission owner (core/attendance.ts). Every door maps it to a translated sentence. */
export class OvertimeClaimNotAllowedError extends Error {
  constructor(readonly kind: OvertimeClaimRefusal, readonly date: string) {
    super(kind === 'none'
      ? 'You are not eligible to apply for Overtime Pay or Replacement Leave. Please contact your HR Administrator for assistance.'
      : 'Overtime Pay cannot be applied for on this date. Apply for Replacement Leave in My Leave.');
    this.name = 'OvertimeClaimNotAllowedError';
  }
}

/** The answer could not be given: the employment, its records of the date or the templates could not be read, or a template
 *  changed while it was being read. Never "both allowed": nothing is filed and the person tries again. */
export class OvertimeClaimUnavailableError extends Error {
  constructor(options?: { cause?: unknown }) {
    super('What this employee may claim could not be checked. Try again. If it happens again, contact your HR Administrator.', options);
    this.name = 'OvertimeClaimUnavailableError';
  }
}
