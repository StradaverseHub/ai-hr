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
const GRADE = '00000000-0000-4000-8000-0000000000a1';
const EMP1 = '00000000-0000-4000-8000-000000000101', EMP2 = '00000000-0000-4000-8000-000000000102', EMP3 = '00000000-0000-4000-8000-000000000103';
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
      'employment.organisation_assignment.gradename': 'job_grade',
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

  it('marks the Department, Position, Job Grade, Business Unit and Cost Centre listing columns', () => {
    expect(EMPLOYEE_COLUMN_KEYS.filter((key) => PERSONNEL_LISTING_LABEL_SOURCES[key]))
      .toEqual(['department', 'position', 'jobGrade', 'businessUnit', 'costCenter']);
    // A Cost Centre is found by the employment (the listing row carries its name only); a Job Grade by its identity.
    expect(PERSONNEL_LISTING_LABEL_SOURCES.costCenter).toEqual({ kind: 'org', owner: 'cost_center' });
    expect(PERSONNEL_LISTING_LABEL_SOURCES.jobGrade).toEqual({ kind: 'org', owner: 'job_grade' });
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
    // core/read.ts listJobGrades: a grade's label is its name.
    { owner: 'job_grade', id: GRADE, name: 'Senior Executive', code: 'G5', label: 'Senior Executive', description: 'Band five', title: null },
    // Cost Centres, keyed by employment, each with the name found for that employment's assignment.
    { owner: 'cost_center', id: EMP1, name: 'Fictional Finance Centre', code: 'CC-FIN', label: 'Finance CC', description: null, title: null, listed: 'Fictional Finance Centre' },
    { owner: 'cost_center', id: EMP2, name: 'Fictional Sales Centre', code: 'CC-SAL', label: null, description: null, title: null, listed: 'Fictional Sales Centre' },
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

  it('reads a Job Grade by its identity: its label is its name, the text the listing already prints', () => {
    expect(personnelOrgLabel(labels, 'job_grade', GRADE, 'Senior Executive')).toBe('Senior Executive');
    expect(personnelOrgLabel(labels, 'job_grade', null, 'Senior Executive')).toBe('Senior Executive');
    expect(personnelOrgLabel(labels, 'job_grade', null, null)).toBeNull();
  });

  it('reads a Cost Centre by the employment: its label, else its name, and never another row\'s label', () => {
    expect(personnelOrgLabel(labels, 'cost_center', EMP1, 'Fictional Finance Centre')).toBe('Finance CC');
    // No label configured: the profile shows the name, which is what the listing prints.
    expect(personnelOrgLabel(labels, 'cost_center', EMP2, 'Fictional Sales Centre')).toBe('Fictional Sales Centre');
    // The employment's Cost Centre was not found (none, or not readable): the exported text.
    expect(personnelOrgLabel(labels, 'cost_center', EMP3, 'Fictional Other Centre')).toBe('Fictional Other Centre');
    expect(personnelOrgLabel(labels, 'cost_center', EMP3, null)).toBeNull();
    // Found under another name than the row shows (the assignment changed between the reads): the exported text.
    expect(personnelOrgLabel(labels, 'cost_center', EMP1, 'Fictional Moved Centre')).toBe('Fictional Moved Centre');
    expect(personnelOrgLabel(labels, 'cost_center', EMP1, null)).toBeNull();
    // An employment id is not a grade, and a grade id is not an employment.
    expect(personnelOrgLabel(labels, 'job_grade', EMP1, 'Shown')).toBe('Shown');
    expect(personnelOrgLabel(labels, 'cost_center', GRADE, 'Shown')).toBe('Shown');
  });
});

describe('07593f98 the one read an export needs', () => {
  it('asks once for every printed category, every exported company and every referenced organisation row', () => {
    const sources = personnelLabelSources(['code', 'department', 'businessUnit', 'costCenter', 'jobGrade'],
      [field('employment.additional_organisation_labels.orgbranch'), field('profile.personal_details.nationality'),
        field('employment.additional_organisation_labels.orgbranch'), field('profile.personal_details.gender')]);
    const rows = [
      { companyId: B, employmentId: EMP2, departmentId: DEPT, positionId: POS, businessUnitId: BU, jobGradeId: GRADE },
      { companyId: A, employmentId: EMP1, departmentId: DEPT, positionId: null, businessUnitId: null, jobGradeId: GRADE },
      { companyId: B, employmentId: EMP3, departmentId: null, jobGradeId: null },
      // A draft: no employment, so no Cost Centre to find.
      { companyId: null },
    ];
    expect(personnelLabelRequest(sources, rows, '2026-12-15')).toEqual({
      asOf: '2026-12-15', companyIds: [A, B].sort(), categories: ['branch', 'nationality'],
      // Position is not printed, so none of its rows is read. Cost Centres are asked for by employment.
      orgIds: { department: [DEPT], position: [], business_unit: [BU], cost_center: [EMP1, EMP2, EMP3], job_grade: [GRADE] },
    });
    expect(personnelLabelRequest(personnelLabelSources(['code', 'name'], []), rows, '2026-12-15')).toBeNull();
    expect(personnelLabelRequest(sources, [], '2026-12-15')).toBeNull();
    expect(personnelLabelRequest(personnelLabelSources(['code'], [field('profile.personal_details.race')]), rows, '2026-12-15'))
      .toEqual({ asOf: '2026-12-15', companyIds: [A, B].sort(), categories: ['race'], orgIds: null });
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

  it('fills the Job Grade and Cost Centre Label cells beside their columns', () => {
    const chosen = ['code', 'jobGrade', 'costCenter'] as const;
    const layout = personnelSheetColumns([...chosen], personnelBaseHeaders([...chosen], text), [], text.labelColumn);
    expect(layout.map((column) => column.header)).toEqual([
      'list.colCode', 'list.colJobGrade', 'list.colJobGrade Label', 'list.colCostCenter', 'list.colCostCenter Label',
    ]);
    const found = personnelExportLabels([], [
      { owner: 'job_grade', id: GRADE, name: 'Senior Executive', code: 'G5', label: 'Senior Executive', description: null, title: null },
      { owner: 'cost_center', id: EMP1, name: 'Fictional Finance Centre', code: 'CC-FIN', label: 'Finance CC', description: null, title: null, listed: 'Fictional Finance Centre' },
    ]);
    const graded = { ...row, employmentId: EMP1, jobGrade: 'Senior Executive', jobGradeId: GRADE, costCenter: 'Fictional Finance Centre' } as unknown as EmployeeListRow;
    const base = personnelBaseCells(graded, [...chosen], text, '2026-12-15');
    expect(personnelSheetRow(layout, base, graded, undefined, found))
      .toEqual(['FX-1', 'Senior Executive', 'Senior Executive', 'Fictional Finance Centre', 'Finance CC']);
    // Without a grade or a Cost Centre the Label cells are as blank as their columns.
    const bare = { ...row, employmentId: EMP2 } as unknown as EmployeeListRow;
    expect(personnelSheetRow(layout, personnelBaseCells(bare, [...chosen], text, '2026-12-15'), bare, undefined, found))
      .toEqual(['FX-1', '', '', '', '']);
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
