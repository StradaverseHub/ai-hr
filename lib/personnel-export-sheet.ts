/**
 * The Personnel export's sheet, cell by cell — ONE owner for the synchronous download (app/admin/personnel/export/route.ts,
 * "Current Page Information") and the background "All Employee Details" file (core/personnel-details-export.ts, board
 * 5b6320fd). Pure and i18n-free: the caller passes already-resolved text, so the web request (next-intl) and the worker
 * (the requester's captured locale) print the same headings and words. Values are neutral cells: a string, a number, a
 * boolean, a `{ date }` (a real Excel date) or null (no cell).
 *
 * Board 07593f98: a "<heading> Label" column follows every column from Settings › System Labels
 * (lib/personnel-export-labels.ts). personnelSheetColumns lays the file out and personnelSheetRow fills one row; the
 * listing and detail cells are the ones below, unchanged.
 */
import type { MasterCell } from './employee-master-report';
import type { PersonnelFieldDescriptor } from './personnel-field-registry';
import { employeeColumnText, type EmployeeColumnKey, type EmployeeColumnRow } from './employee-columns';
import {
  PERSONNEL_LISTING_LABEL_SOURCES, personnelDetailLabelSource, personnelOptionLabel, personnelOrgLabel, personnelOrgLabelId,
  type PersonnelExportLabels, type PersonnelLabelRow, type PersonnelLabelSource,
} from './personnel-export-labels';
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

/** Resolved words: `list` is the people.list namespace, `status` people.employeeStatus, `labelColumn` the heading of the
 * Label column beside a column (people.list.exportLabelColumn, "{field} Label"). */
export type PersonnelSheetText = {
  list: (key: string) => string; status: (status: EmploymentStatus) => string; labelColumn: (field: string) => string;
};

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

/** One column of the file, in order: a listing column (`position` in the listing columns), a detail column (`index` in
 * the plan's fields), or the Label column that follows a System Labels one. */
export type PersonnelSheetColumn = { header: string } & (
  | { kind: 'base'; key: EmployeeColumnKey; position: number }
  | { kind: 'detail'; field: PersonnelFieldDescriptor; index: number }
  | { kind: 'baseLabel'; key: EmployeeColumnKey; position: number; source: PersonnelLabelSource }
  | { kind: 'detailLabel'; field: PersonnelFieldDescriptor; index: number; source: PersonnelLabelSource }
);

/** The file's columns: the listing columns, then the detail columns (personnelDetailColumns, chosen against the listing
 * headings exactly as before, so a Label heading can never drop or reorder one), each System Labels column followed by
 * its Label column. Current Page Information passes only the chosen listing columns and no detail columns. */
export function personnelSheetColumns(
  columns: readonly EmployeeColumnKey[], baseHeaders: readonly string[], detailColumns: readonly PersonnelDetailColumn[],
  labelColumn: (header: string) => string,
): PersonnelSheetColumn[] {
  const out: PersonnelSheetColumn[] = [];
  columns.forEach((key, position) => {
    const header = baseHeaders[position];
    out.push({ kind: 'base', key, position, header });
    const source = PERSONNEL_LISTING_LABEL_SOURCES[key];
    if (source) out.push({ kind: 'baseLabel', key, position, source, header: labelColumn(header) });
  });
  for (const { field, index, label } of detailColumns) {
    out.push({ kind: 'detail', field, index, header: label });
    const source = personnelDetailLabelSource(field);
    if (source) out.push({ kind: 'detailLabel', field, index, source, header: labelColumn(label) });
  }
  return out;
}

/** One row of the file. `base` is the row's listing cells (personnelBaseCells, or a draft's), `extra` its detail cells.
 * A listing Label cell is text like its column ('' when blank); a detail Label cell is null when its column has no cell. */
export function personnelSheetRow(
  layout: readonly PersonnelSheetColumn[], base: readonly PersonnelSheetCell[], row: PersonnelLabelRow,
  extra: readonly (MasterCell | undefined)[] | undefined, labels: PersonnelExportLabels,
): PersonnelSheetCell[] {
  return layout.map((column) => {
    switch (column.kind) {
      case 'base':
        return base[column.position] ?? null;
      case 'detail':
        return personnelDetailCell(column.field, extra?.[column.index]);
      case 'baseLabel': {
        const shown = base[column.position];
        const text = typeof shown === 'string' && shown !== '' ? shown : null;
        const label = column.source.kind === 'org'
          ? personnelOrgLabel(labels, column.source.owner, personnelOrgLabelId(row, column.source.owner), text)
          : personnelOptionLabel(labels, column.source.category, text, row.companyId);
        return label ?? '';
      }
      case 'detailLabel': {
        const cell = extra?.[column.index];
        const shown = personnelDetailCell(column.field, cell);
        if (shown === null) return null;
        return column.source.kind === 'org'
          ? personnelOrgLabel(labels, column.source.owner, cell?.referenceId, String(shown))
          : personnelOptionLabel(labels, column.source.category, cell?.value, row.companyId);
      }
    }
  });
}
