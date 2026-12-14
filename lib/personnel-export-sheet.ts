/**
 * The Personnel export's sheet, cell by cell — ONE owner for the synchronous download (app/admin/personnel/export/route.ts,
 * "Current Page Information") and the background "All Employee Details" file (core/personnel-details-export.ts, board
 * 5b6320fd). Pure and i18n-free: the caller passes already-resolved text, so the web request (next-intl) and the worker
 * (the requester's captured locale) print the same headings and words. Values are neutral cells: a string, a number, a
 * boolean, a `{ date }` (a real Excel date) or null (no cell).
 */
import type { MasterCell } from './employee-master-report';
import type { PersonnelFieldDescriptor } from './personnel-field-registry';
import { employeeColumnText, type EmployeeColumnKey, type EmployeeColumnRow } from './employee-columns';
import { isCalendarDate } from './calendar-date';
import { PERSONNEL_DATE_COLUMNS } from './personnel-list-controls';
import { deriveEmploymentStatus, type EmploymentStatus, type EmploymentStatusInput } from '../core/employment-status';

export type PersonnelSheetCell = string | number | boolean | { date: string } | null;

/** Header key per column — the SAME people.list.col* keys the table's <th> row resolves. */
export const PERSONNEL_HEADER_KEY: Record<EmployeeColumnKey, string> = {
  code: 'colCode',
  name: 'colName',
  company: 'colCompany',
  department: 'colDepartment',
  position: 'colPosition',
  status: 'colStatus',
  jobGrade: 'colJobGrade',
  employmentType: 'colEmploymentType',
  reportingTo: 'colReportingTo',
  businessUnit: 'colBusinessUnit',
  costCenter: 'colCostCenter',
  workLocation: 'colWorkLocation',
  groupJoinDate: 'colHired',
  joinDate: 'colJoinDate',
  confirmationDate: 'colConfirmationDate',
  email: 'colEmail',
};

export const PERSONNEL_EMPLOYMENT_TYPE_KEY: Record<string, string> = {
  full_time: 'employmentFullTime',
  part_time: 'employmentPartTime',
  contract: 'employmentContract',
  intern: 'employmentIntern',
};

/** Resolved words: `list` is the people.list namespace, `status` people.employeeStatus. */
export type PersonnelSheetText = { list: (key: string) => string; status: (status: EmploymentStatus) => string };

export type PersonnelDetailColumn = { field: PersonnelFieldDescriptor; index: number; label: string };

/** The detail columns after the listing columns: one per field, skipping a label the sheet already carries (the first
 * occurrence wins, as it always has). `label` is the field's printed label (lib/personnel-field-label.ts). */
export function personnelDetailColumns(
  baseHeaders: readonly string[], fields: readonly PersonnelFieldDescriptor[], label: (field: PersonnelFieldDescriptor) => string,
): PersonnelDetailColumn[] {
  const labels = new Set(baseHeaders);
  return fields.flatMap((field, index) => {
    const text = label(field);
    if (labels.has(text)) return [];
    labels.add(text);
    return [{ field, index, label: text }];
  });
}

export function personnelBaseHeaders(columns: readonly EmployeeColumnKey[], text: PersonnelSheetText): string[] {
  return columns.map((key) => text.list(PERSONNEL_HEADER_KEY[key]));
}

const asDate = (value: string): PersonnelSheetCell => (isCalendarDate(value) ? { date: value } : value);

/** One employee's listing cells. A missing value is an empty text cell (the file has always printed ''), and the three
 * date columns are real dates. */
export function personnelBaseCells(
  row: EmployeeColumnRow & EmploymentStatusInput & { employmentType?: string | null },
  columns: readonly EmployeeColumnKey[], text: PersonnelSheetText, today: string,
): PersonnelSheetCell[] {
  return columns.map((key) => {
    const value = employeeColumnText(row, key, {
      status: text.status(deriveEmploymentStatus(row, today)),
      employmentType: row.employmentType ? text.list(PERSONNEL_EMPLOYMENT_TYPE_KEY[row.employmentType] ?? 'employmentType') : null,
    }) ?? '';
    return PERSONNEL_DATE_COLUMNS.has(key) ? asDate(value) : value;
  });
}

/** One detail cell: nothing when unavailable or blank; a date or number as itself; otherwise the shown text. */
export function personnelDetailCell(field: PersonnelFieldDescriptor, cell: MasterCell | undefined): PersonnelSheetCell {
  if (cell?.unavailable || cell?.value == null) return null;
  if (field.type === 'date' && typeof cell.value === 'string') return asDate(cell.value);
  if (['number', 'currency'].includes(field.type) && /^-?\d+(\.\d+)?$/.test(String(cell.value))) return Number(cell.value);
  return cell.display ?? cell.value;
}
