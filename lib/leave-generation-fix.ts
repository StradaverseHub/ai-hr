/**
 * 470dbc9d — WHERE HR PUTS A FAILED EMPLOYEE RIGHT: the exact place, by the reason. The words are the screen's (`admin.leaveGenerate.
 * failed`), one `why_`, one `do_` and one `link_` for each; the addresses are the ones those screens own. Whoever opens one is checked
 * there again, for the employee and the leave type it names.
 *
 * SAFE IN THE BROWSER.
 */
import { adjustmentForHref } from './leave-adjustment-list';
import { employeeEntitlementHref, entitlementTableHref, leaveConfigTabHref, leaveTypeSectionHref, LEAVE_TABLES_HREF } from './leave-configuration-tabs';
import { detailValues, type GenerationFailedRow } from './leave-generation-people';
import type { GenerationCorrectable } from './leave-generation-status';

/** A reason as the list says it: two of them mean the same to HR as another one. */
export type GenerationFailedKey = Exclude<GenerationCorrectable, 'no_band' | 'information_correction_review'>;
export const generationFailedKey = (reason: GenerationCorrectable): GenerationFailedKey =>
  reason === 'no_band' ? 'no_entitlement' : reason === 'information_correction_review' ? 'information_correction' : reason;

export const employeeProfileHref = (employmentId: string): string => `/personnel/${employmentId}`;

export function generationFixHref(row: Pick<GenerationFailedRow, 'employmentId' | 'leaveTypeId' | 'reason' | 'detail'>): string {
  const { employmentId, leaveTypeId, detail } = row;
  const employee = employeeProfileHref(employmentId);
  switch (generationFailedKey(row.reason)) {
    case 'no_table':
    case 'no_entitlement':
      return employeeEntitlementHref(employmentId, { leaveTypeId });
    case 'no_tables':
      return leaveTypeId ? leaveConfigTabHref(LEAVE_TABLES_HREF, leaveTypeId) : employee;
    case 'no_tier':
    case 'zero_days':
      return leaveTypeId && detail?.tableId ? entitlementTableHref(leaveTypeId, detail.tableId) : employeeEntitlementHref(employmentId, { leaveTypeId });
    case 'unconfigured_method':
      return leaveTypeId ? leaveTypeSectionHref(leaveTypeId, 'earning') : employee;
    case 'table_later':
    case 'information_correction':
      return adjustmentForHref(employmentId, leaveTypeId);
    default:
      return employee;
  }
}

/** The facts of the sentences and of the link: the leave type, and the table with its years. */
export const generationFailedValues = (row: Pick<GenerationFailedRow, 'leaveTypeName' | 'detail'>): Record<string, string | number> => ({
  type: row.leaveTypeName ?? '',
  ...detailValues(row.detail),
});
