/** Board 07593f98 — the Personnel export's "<field> Label" columns (lib/personnel-export-labels.ts and the layout in
 * lib/personnel-export-sheet.ts). Pure: no database, no translations. The database half (the one read per export, both
 * downloads and the background file, company scope and tenant isolation) is test/personnel-export-labels-07593f98.test.ts. */
import { describe, expect, it } from 'vitest';
import { PERSONNEL_FIELDS, type PersonnelFieldDescriptor } from '../lib/personnel-field-registry';
import {
  NO_PERSONNEL_EXPORT_LABELS, PERSONNEL_LISTING_LABEL_SOURCES, personnelDetailLabelSource, personnelExportLabels,
  personnelLabelRequest, personnelLabelSources, personnelOptionLabel, personnelOrgLabel,
} from '../lib/personnel-export-labels';
import {
  personnelBaseCells, personnelBaseHeaders, personnelDetailCell, personnelDetailColumns, personnelSheetColumns,
  personnelSheetRow, type PersonnelSheetText,
} from '../lib/personnel-export-sheet';
import { EMPLOYEE_COLUMN_KEYS } from '../lib/employee-columns';
import type { EmployeeListRow } from '../core/read';
import type { MasterCell } from '../lib/employee-master-report';

const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b';
const DEPT = '00000000-0000-4000-8000-0000000000d1', POS = '00000000-0000-4000-8000-0000000000e1', BU = '00000000-0000-4000-8000-0000000000f1';
const text: PersonnelSheetText = {
  list: (key) => `list.${key}`, status: (status) => `status.${status}`, labelColumn: (field) => `${field} Label`,
};
const field = (id: string) => {
  const found = PERSONNEL_FIELDS.find((candidate) => candidate.id === id);
  expect(found, id).toBeTruthy();
  return found!;
};

/** The fields the Personnel export can print as detail columns (core/personnel-list-export-details.ts planTx). */
const EXPORTED = PERSONNEL_FIELDS.filter((f) => f.report.enabled && f.grain === 'single' && f.scope !== 'draft'
  && ['Profile', 'Employment', 'Bank & Statutory', 'Payroll'].includes(f.tab) && f.sensitivity !== 'documents');

describe('07593f98 which exported columns come from System Labels', () => {
  it('marks the Profile Options and Organisation Labels detail fields, and only those', () => {
    const marked = EXPORTED.flatMap((f) => {
      const source = personnelDetailLabelSource(f);
      return source ? [[f.id, source.kind === 'option' ? source.category : source.owner]] : [];
    });
    expect(Object.fromEntries(marked)).toEqual({
      'profile.personal_details.salutation': 'salutation',
      'profile.personal_details.nationality': 'nationality',
      'profile.personal_details.religion': 'religion',
      'profile.personal_details.race': 'race',
      'profile.contact_and_permanent_address.permanentstate': 'state',
      'profile.contact_and_permanent_address.permanentcountry': 'country',
      'profile.correspondence_address.correspondencestate': 'state',
      'profile.correspondence_address.correspondencecountry': 'country',
      'employment.organisation_assignment.businessunitname': 'business_unit',
      'employment.organisation_assignment.departmentname': 'department',
      'employment.organisation_assignment.positionname': 'position',
      'employment.additional_organisation_labels.orgdivision': 'division',
      'employment.additional_organisation_labels.orgbranch': 'branch',
      'employment.additional_organisation_labels.orgregion': 'region',
      'employment.additional_organisation_labels.orgline': 'line',
      'employment.additional_organisation_labels.orgsection': 'section',
      'employment.additional_organisation_labels.orgteam': 'team',
      'employment.additional_organisation_labels.orgbase': 'base',
      'employment.additional_organisation_labels.employmentcategory': 'category',
    });
    // Fixed choices that are not System Labels stay without a Label column.
    for (const id of ['profile.personal_details.gender', 'profile.personal_details.maritalstatus',
      'employment.organisation_assignment.employmenttype', 'bank_statutory.socso_eis_and_others_statutory.socsocategory'])
      expect(personnelDetailLabelSource(field(id)), id).toBeNull();
  });

  it('marks the Department, Position and Business Unit listing columns', () => {
    expect(EMPLOYEE_COLUMN_KEYS.filter((key) => PERSONNEL_LISTING_LABEL_SOURCES[key]))
      .toEqual(['department', 'position', 'businessUnit']);
  });
});

describe('07593f98 the label an employee\'s value shows', () => {
  const labels = personnelExportLabels([
    { category: 'branch', value: 'KLHQ', label: 'Kuala Lumpur Headquarters', description: null, scopeCompanyIds: null },
    { category: 'branch', value: 'PG01', label: 'Penang Office', description: null, scopeCompanyIds: [B] },
    { category: 'section', value: 'S-PLAIN', label: '  ', description: 'Planning section', scopeCompanyIds: null },
    { category: 'nationality', value: 'MY', label: 'MY', description: 'Malaysian', scopeCompanyIds: null },
  ], [
    { owner: 'department', id: DEPT, name: 'D-FIN', code: 'D-FIN', label: 'Finance', description: 'Finance and accounts', title: null },
    { owner: 'position', id: POS, name: null, code: 'Clerk', label: null, description: null, title: 'Clerk' },
    { owner: 'business_unit', id: BU, name: 'Fictional Retail Unit', code: 'BU-R', label: 'Retail', description: null, title: null },
  ]);

  it('is the System Labels label, falling back like the profile: label, then description, then the stored value', () => {
    expect(personnelOptionLabel(labels, 'branch', 'KLHQ', A)).toBe('Kuala Lumpur Headquarters');
    expect(personnelOptionLabel(labels, 'section', 'S-PLAIN', A)).toBe('Planning section');
    // A label equal to the code is still the label (organisationChoiceLabel takes the label first).
    expect(personnelOptionLabel(labels, 'nationality', 'MY', A)).toBe('MY');
  });

  it('uses a company-scoped label only for an employee of that company', () => {
    expect(personnelOptionLabel(labels, 'branch', 'PG01', B)).toBe('Penang Office');
    expect(personnelOptionLabel(labels, 'branch', 'PG01', A)).toBe('PG01');
    expect(personnelOptionLabel(labels, 'branch', 'PG01', null)).toBe('PG01');
  });

  it('keeps an off-catalogue value, and leaves a blank value blank', () => {
    expect(personnelOptionLabel(labels, 'branch', 'JB-OLD', A)).toBe('JB-OLD');
    expect(personnelOptionLabel(labels, 'section', 'KLHQ', A)).toBe('KLHQ');
    expect(personnelOptionLabel(labels, 'branch', '', A)).toBeNull();
    expect(personnelOptionLabel(labels, 'branch', null, A)).toBeNull();
    expect(personnelOptionLabel(NO_PERSONNEL_EXPORT_LABELS, 'branch', 'KLHQ', A)).toBe('KLHQ');
  });

  it('reads a Department, Position or Business Unit by its identity, keeping the exported text when unknown', () => {
    expect(personnelOrgLabel(labels, 'department', DEPT, 'Finance')).toBe('Finance');
    expect(personnelOrgLabel(labels, 'position', POS, 'Clerk')).toBe('Clerk');
    expect(personnelOrgLabel(labels, 'business_unit', BU, 'Fictional Retail Unit')).toBe('Retail');
    // The identity is per owner: a department id is not a position.
    expect(personnelOrgLabel(labels, 'position', DEPT, 'Shown')).toBe('Shown');
    expect(personnelOrgLabel(labels, 'business_unit', null, 'Fictional Retail Unit')).toBe('Fictional Retail Unit');
    expect(personnelOrgLabel(labels, 'business_unit', null, null)).toBeNull();
  });
});

describe('07593f98 the one read an export needs', () => {
  it('asks once for every printed category, every exported company and every referenced organisation row', () => {
    const sources = personnelLabelSources(['code', 'department', 'businessUnit'],
      [field('employment.additional_organisation_labels.orgbranch'), field('profile.personal_details.nationality'),
        field('employment.additional_organisation_labels.orgbranch'), field('profile.personal_details.gender')]);
    const rows = [
      { companyId: B, departmentId: DEPT, positionId: POS, businessUnitId: BU },
      { companyId: A, departmentId: DEPT, positionId: null, businessUnitId: null },
      { companyId: B, departmentId: null },
      { companyId: null },
    ];
    expect(personnelLabelRequest(sources, rows)).toEqual({
      companyIds: [A, B].sort(), categories: ['branch', 'nationality'],
      // Position is not printed, so none of its rows is read.
      orgIds: { department: [DEPT], position: [], business_unit: [BU] },
    });
    expect(personnelLabelRequest(personnelLabelSources(['code', 'name'], []), rows)).toBeNull();
    expect(personnelLabelRequest(sources, [])).toBeNull();
    expect(personnelLabelRequest(personnelLabelSources(['code'], [field('profile.personal_details.race')]), rows))
      .toEqual({ companyIds: [A, B].sort(), categories: ['race'], orgIds: null });
  });
});

describe('07593f98 the file layout', () => {
  const row = {
    employmentId: 'fixture', employeeCode: 'FX-1', name: 'Fictional Person', email: '', company: 'Fictional Co', companyId: B,
    department: 'Finance', departmentId: DEPT, position: null, positionId: null, jobGrade: null, reportingTo: null,
    businessUnit: 'Fictional Retail Unit', businessUnitId: BU, costCenter: null, workLocation: null, hiredOn: '2020-01-02',
    joinDate: '2020-01-02', groupJoinDate: null, confirmationDate: null, finalConfirmationDate: null, employmentType: 'full_time',
  } as unknown as EmployeeListRow;
  const labels = personnelExportLabels(
    [{ category: 'branch', value: 'PG01', label: 'Penang Office', description: null, scopeCompanyIds: [B] }],
    [{ owner: 'business_unit', id: BU, name: 'Fictional Retail Unit', code: 'BU-R', label: 'Retail', description: null, title: null }]);
  const fields = [field('employment.additional_organisation_labels.orgbranch'), field('profile.personal_details.gender'),
    field('employment.additional_organisation_labels.orgsection'), field('employment.organisation_assignment.departmentname')];
  const columns = ['code', 'department', 'position', 'businessUnit', 'joinDate'] as const;
  // The detail heading of the department field is the listing's Department heading, so the existing rule drops it.
  const fieldLabel = (f: PersonnelFieldDescriptor) => f.id.endsWith('departmentname') ? 'list.colDepartment' : f.label;

  it('puts each Label column right after its column and leaves every existing heading where it was', () => {
    const headers = personnelBaseHeaders([...columns], text);
    const detail = personnelDetailColumns(headers, fields, fieldLabel);
    const layout = personnelSheetColumns([...columns], headers, detail, text.labelColumn);
    expect(layout.map((column) => column.header)).toEqual([
      'list.colCode', 'list.colDepartment', 'list.colDepartment Label', 'list.colPosition', 'list.colPosition Label',
      'list.colBusinessUnit', 'list.colBusinessUnit Label', 'list.colJoinDate',
      'Branch', 'Branch Label', 'Gender', 'Section', 'Section Label',
    ]);
    // Golden: without the Label columns, exactly the headings the file had before 07593f98.
    expect(layout.filter((column) => column.kind === 'base' || column.kind === 'detail').map((column) => column.header))
      .toEqual([...headers, ...detail.map((column) => column.label)]);
  });

  it('never drops a Label column, even where a detail heading reads like one', () => {
    const lookalike = { ...field('profile.personal_details.nationality'), label: 'list.colDepartment Label' };
    const headers = personnelBaseHeaders(['department'], text);
    const detail = personnelDetailColumns(headers, [lookalike], (f) => f.label);
    const layout = personnelSheetColumns(['department'], headers, detail, text.labelColumn);
    expect(layout.map((column) => [column.kind, column.header])).toEqual([
      ['base', 'list.colDepartment'], ['baseLabel', 'list.colDepartment Label'],
      ['detail', 'list.colDepartment Label'], ['detailLabel', 'list.colDepartment Label Label'],
    ]);
  });

  it('Current Page Information: Label columns only beside the chosen System Labels columns', () => {
    const chosen = ['code', 'name', 'position'] as const;
    const layout = personnelSheetColumns([...chosen], personnelBaseHeaders([...chosen], text), [], text.labelColumn);
    expect(layout.map((column) => column.header)).toEqual(['list.colCode', 'list.colName', 'list.colPosition', 'list.colPosition Label']);
    const plain = ['code', 'name', 'joinDate'] as const;
    expect(personnelSheetColumns([...plain], personnelBaseHeaders([...plain], text), [], text.labelColumn).map((column) => column.kind))
      .toEqual(['base', 'base', 'base']);
  });

  it('fills a row: the existing cells unchanged and the labels beside them', () => {
    const headers = personnelBaseHeaders([...columns], text);
    const detail = personnelDetailColumns(headers, fields, fieldLabel);
    const layout = personnelSheetColumns([...columns], headers, detail, text.labelColumn);
    const extra: MasterCell[] = [{ value: 'PG01', display: 'PG01' }, { value: 'female', display: 'Female' }, { value: null }, { value: 'Finance', referenceId: DEPT }];
    const base = personnelBaseCells(row, [...columns], text, '2026-12-15');
    const cells = personnelSheetRow(layout, base, row, extra, labels);
    expect(cells).toEqual([
      'FX-1', 'Finance', 'Finance', '', '', 'Fictional Retail Unit', 'Retail', { date: '2020-01-02' },
      'PG01', 'Penang Office', 'Female', null, null,
    ]);
    // Golden: without the Label cells, exactly the cells the row had before 07593f98.
    expect(cells.filter((_, index) => layout[index].kind === 'base' || layout[index].kind === 'detail'))
      .toEqual([...base, ...detail.map(({ field: f, index }) => personnelDetailCell(f, extra[index]))]);
    // The same row in another company: the scoped Branch label does not apply, so the stored value shows.
    const elsewhere = personnelSheetRow(layout, base, { ...row, companyId: A }, extra, labels);
    expect(elsewhere[layout.findIndex((column) => column.header === 'Branch Label')]).toBe('PG01');
    // A draft (no company, no details): its Label cells repeat its listing text; its detail cells are empty.
    const draft = personnelSheetRow(layout, ['', '', 'Draft position', '', ''], { companyId: null }, undefined, labels);
    expect(draft.slice(0, 7)).toEqual(['', '', '', 'Draft position', 'Draft position', '', '']);
    expect(draft.slice(8)).toEqual([null, null, null, null, null]);
  });
});
