/** 5b6320fd — the Personnel export's one cell owner (lib/personnel-export-sheet.ts), shared by the synchronous download
 * and the background All Employee Details file. Pure: no database, no translations (the words are passed in). */
import { describe, expect, it } from 'vitest';
import type { PersonnelFieldDescriptor } from '../lib/personnel-field-registry';
import {
  personnelBaseCells, personnelBaseHeaders, personnelDetailCell, personnelDetailColumns, type PersonnelSheetText,
} from '../lib/personnel-export-sheet';
import type { EmployeeListRow } from '../core/read';

const text: PersonnelSheetText = {
  list: (key) => `list.${key}`, status: (status) => `status.${status}`, labelColumn: (field) => `${field} Label`,
};
const field = (id: string, type: string, label = id) => ({ id, type, label, labelKey: '' }) as unknown as PersonnelFieldDescriptor;

describe('personnel export sheet', () => {
  it('names the listing columns with the table\'s keys, in the given order', () => {
    expect(personnelBaseHeaders(['code', 'name', 'joinDate'], text)).toEqual(['list.colCode', 'list.colName', 'list.colJoinDate']);
  });

  it('adds one detail column per field and skips a label the sheet already has (the first wins)', () => {
    const columns = personnelDetailColumns(['Employee ID', 'Name'], [field('a', 'text', 'Name'), field('b', 'text', 'Tax number'),
      field('c', 'text', 'Tax number'), field('d', 'date', 'Birth date')], (f) => f.label);
    expect(columns.map((c) => [c.field.id, c.index, c.label])).toEqual([['b', 1, 'Tax number'], ['d', 3, 'Birth date']]);
  });

  it('prints a detail cell as a real date, a number or its shown text, and nothing when unavailable or blank', () => {
    expect(personnelDetailCell(field('d', 'date'), { value: '2026-01-31' })).toEqual({ date: '2026-01-31' });
    expect(personnelDetailCell(field('d', 'date'), { value: 'not a date' })).toBe('not a date');
    expect(personnelDetailCell(field('n', 'currency'), { value: '1234.50', display: 'RM 1,234.50' })).toBe(1234.5);
    expect(personnelDetailCell(field('n', 'number'), { value: 'n/a' })).toBe('n/a');
    expect(personnelDetailCell(field('t', 'text'), { value: 'raw', display: 'Shown' })).toBe('Shown');
    expect(personnelDetailCell(field('b', 'boolean'), { value: true })).toBe(true);
    expect(personnelDetailCell(field('t', 'text'), { value: 'x', unavailable: 'no-access' } as never)).toBeNull();
    expect(personnelDetailCell(field('t', 'text'), { value: null })).toBeNull();
    expect(personnelDetailCell(field('t', 'text'), undefined)).toBeNull();
  });

  it('prints the listing cells with the screen\'s words, empty text for a missing value and real dates', () => {
    const row = {
      employmentId: 'fixture', employeeCode: 'FX-1', name: 'Fictional Person', email: '', company: 'Fictional Co',
      department: null, position: null, jobGrade: null, reportingTo: null, businessUnit: null, costCenter: null,
      workLocation: null, hiredOn: '2020-01-02', joinDate: '2020-01-02', groupJoinDate: '2019-05-06', confirmationDate: '2020-04-02',
      finalConfirmationDate: '2020-04-02', employmentType: 'full_time',
    } as unknown as EmployeeListRow;
    const cells = personnelBaseCells(row, ['code', 'name', 'department', 'employmentType', 'joinDate', 'status'], text, '2026-12-08');
    expect(cells.slice(0, 5)).toEqual(['FX-1', 'Fictional Person', '', 'list.employmentFullTime', { date: '2020-01-02' }]);
    expect(String(cells[5])).toMatch(/^status\./);
  });
});
