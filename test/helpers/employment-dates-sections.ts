/** Board 14ea8ebd — one fictional employee as the Employment tab's sections receive them, and the four origins a
 *  resignation date can have. Shared by the jsdom and the real-browser tests. */
import type { ResignationInformation } from '../../core/movement';
import type { EmploymentDatesValues } from '../../app/admin/personnel/[employmentId]/employment-dates-sections';

export const EMPLOYEE: EmploymentDatesValues = {
  hiredOn: '2026-09-01', joinDate: '2026-09-01',
  probationValue: 3, probationUnit: 'month', probationMonths: null,
  confirmationDate: '2026-12-01', extendedConfirmationDate: null,
  noticeBeforeConfirmationValue: 1, noticeBeforeConfirmationUnit: 'month', resignationNoticeMonths: null,
  noticeAfterConfirmationValue: 2, noticeAfterConfirmationUnit: 'month', shortNoticeMonths: null,
  contractNumber: 'FX-CONTRACT-1', contractStartDate: null, contractEndDate: '2027-08-31', contractRemark: 'Fictional remark',
  internshipEndDate: null, provisionalEndOn: '2027-02-28',
};

type Fact = ResignationInformation[keyof ResignationInformation];
const none: Fact = { value: null, source: { kind: 'empty' } };
const scheduled = (value: string, movementId = 'exit'): Fact => ({ value, source: { kind: 'scheduled', movementId, effectiveDate: '2027-01-09' } });
const applied = (value: string, movementId = 'exit'): Fact => ({ value, source: { kind: 'movement', movementId, effectiveDate: '2026-11-20' } });
const legacy = (value: string): Fact => ({ value, source: { kind: 'legacy' } });

export const RESIGNATION = {
  none: { tenderResignationDate: none, resignationDate: none, lastWorkingDate: none },
  scheduled: { tenderResignationDate: scheduled('2026-12-10'), resignationDate: scheduled('2027-01-09'), lastWorkingDate: scheduled('2027-01-09') },
  applied: { tenderResignationDate: applied('2026-10-20'), resignationDate: applied('2026-11-20'), lastWorkingDate: applied('2026-11-13') },
  // A termination that named no tender date is still one movement.
  appliedWithoutTender: { tenderResignationDate: none, resignationDate: applied('2026-11-20'), lastWorkingDate: applied('2026-11-20') },
  legacy: { tenderResignationDate: none, resignationDate: legacy('2024-06-30'), lastWorkingDate: legacy('2024-06-30') },
  mixed: { tenderResignationDate: legacy('2026-10-20'), resignationDate: applied('2026-11-20'), lastWorkingDate: none },
} satisfies Record<string, ResignationInformation>;
