/**
 * Board 86f2a191 — the form of a workflow of the ordered list on the screen, for the tests that use it as a person does: three invented
 * companies, one value of each of the fourteen eligibility fields for each of the first two, and stand-ins for the form's server actions
 * that answer as the services do (core/leave-workflow-values.ts). A test file that uses it must mock `next/navigation`. Used by a rendered
 * test in a real browser too, so it does not import @testing-library/user-event. All names are invented.
 */
import type { ReactNode } from 'react';
import { vi } from 'vitest';
import type { OrderedWorkflowForm } from '../../app/admin/leave-config/approval-chains/template-form';
import type { LeaveWorkflowValue, LeaveWorkflowValuePage } from '../../core/leave-workflow-values';
import type { EmployeePick } from '../../packs/leave/service';
import { sanitizeApprovalLevels } from '../../lib/leave-approval-kinds';
import { LEAVE_WORKFLOW_FIELDS, leaveWorkflowGroups, type LeaveWorkflowEligibility, type LeaveWorkflowField } from '../../lib/leave-workflow-order';
import { mountTemplateForm } from './leave-approval-template-form-mount';
import { CATALOGUES, type Locale } from './leave-workflow-list-view';

const id = (kind: number, n: number) => `0bbbbbbb-0000-4000-8${String(kind).padStart(3, '0')}-0086f2a191${String(n).padStart(2, '0')}`;
export const COMPANIES = ['Cendana Retail', 'Cendana Foods', 'Kenari Works'].map((name, n) => ({ id: id(0, n), name }));
export const [RETAIL_CO, FOODS_CO, KENARI_CO] = COMPANIES.map((company) => company.id);

/** The field's name on the English form. */
export const FIELD_NAMES: Record<LeaveWorkflowField, string> = {
  departmentIds: 'Department', businessUnitIds: CATALOGUES.en.attendanceWorkflow.businessUnit, gradeIds: 'Job Grade', positionIds: 'Position', employmentTypes: 'Employment Type', employeeIds: 'Employee(s)',
  orgDivision: 'Division', orgBranch: 'Branch', orgRegion: 'Region', orgLine: 'Line', orgSection: 'Section', orgTeam: 'Team', orgBase: 'Base', employmentCategory: 'Category',
};
/** One value of a field that only the first company has, and one that only the second has. */
const pairs = LEAVE_WORKFLOW_FIELDS.map((field, n): [LeaveWorkflowField, [LeaveWorkflowValue, LeaveWorkflowValue]] => [field,
  field === 'employmentTypes' ? [{ value: 'full_time', label: 'full_time', code: null }, { value: 'contract', label: 'contract', code: null }]
    : field === 'employeeIds' ? [{ value: id(n + 1, 1), label: 'Aina Rahman', code: 'CHCE0067' }, { value: id(n + 1, 2), label: 'Budi Santoso', code: 'CHCE0068' }]
      : field.endsWith('Ids') ? [{ value: id(n + 1, 1), label: `${FIELD_NAMES[field]} of Retail`, code: null }, { value: id(n + 1, 2), label: `${FIELD_NAMES[field]} of Foods`, code: null }]
        : [{ value: `${FIELD_NAMES[field]} of Retail`, label: `${FIELD_NAMES[field]} of Retail`, code: null }, { value: `${FIELD_NAMES[field]} of Foods`, label: `${FIELD_NAMES[field]} of Foods`, code: null }]]);
export const VALUES = Object.fromEntries(pairs) as Record<LeaveWorkflowField, [LeaveWorkflowValue, LeaveWorkflowValue]>;
/** What the form shows of a value on its chip. */
export const shownAs = (field: LeaveWorkflowField, at: 0 | 1) => (field === 'employmentTypes' ? ['Permanent', 'Contract'][at]
  : field === 'employeeIds' ? `${VALUES[field][at].label} (${VALUES[field][at].code})` : VALUES[field][at].label);
export const NAMES = Object.fromEntries(pairs.flatMap(([field, both]) => both.map((one) => [`${field}:${one.value}`, one] as const)));

const page = (rows: LeaveWorkflowValue[]): { ok: true; value: LeaveWorkflowValuePage } => ({ ok: true, value: { rows: rows.slice(0, 20), next: null, total: { count: rows.length, capped: false } } });
/** Which of the two values the chosen companies use. */
const used = (o: { allCompanies: boolean; companyIds: readonly string[] }) => [o.allCompanies || o.companyIds.includes(RETAIL_CO), o.allCompanies || o.companyIds.includes(FOODS_CO)];

export function mountWorkflowForm(o: {
  id?: string | null; code?: string; name?: string; reach?: Partial<OrderedWorkflowForm['reach']>; names?: OrderedWorkflowForm['names']; everyCompany?: boolean; checkFirst?: boolean;
  /** The stored levels it opens with (without them, a new workflow's one Direct Superior), and the employees its searches find. */
  levels?: unknown[]; employees?: EmployeePick[];
  save?: OrderedWorkflowForm['save']; locale?: Locale; affected?: string; copyBanner?: string; frame?: (form: ReactNode) => ReactNode;
} = {}) {
  const locale = o.locale ?? 'en', messages = CATALOGUES[locale], w = messages.leaveApprovalTemplates.workflows.form;
  const reach = { allCompanies: false, companyIds: [], eligibility: {} as LeaveWorkflowEligibility, ...o.reach };
  const save = vi.fn<OrderedWorkflowForm['save']>(o.save ?? (async (stored, input) => ({ ok: true, id: stored ?? 'new-workflow', name: input.name, created: stored === null })));
  const companies = vi.fn<OrderedWorkflowForm['actions']['companies']>(async ({ search }) =>
    page(COMPANIES.filter((company) => company.name.toLowerCase().includes(search.toLowerCase())).map((company) => ({ value: company.id, label: company.name, code: null }))));
  const values = vi.fn<OrderedWorkflowForm['actions']['values']>(async ({ field, search, ...of }) => {
    const theirs = used(of);
    return page(VALUES[field as LeaveWorkflowField].filter((one, at) => theirs[at] && `${one.label} ${one.code ?? ''}`.toLowerCase().includes(search.toLowerCase())));
  });
  const check = vi.fn<OrderedWorkflowForm['actions']['check']>(async ({ eligibility, ...of }) => {
    const theirs = used(of);
    return { ok: true, value: leaveWorkflowGroups(eligibility as LeaveWorkflowEligibility).flatMap((group, index) => LEAVE_WORKFLOW_FIELDS.flatMap((field) =>
      (group[field] ?? []).filter((value) => !VALUES[field].some((one, at) => theirs[at] && one.value === value)).map((value) => ({ group: index, field, value })))) };
  });
  const ordered: OrderedWorkflowForm = {
    code: o.code ?? 'WF-003', reach, companies: COMPANIES.filter((company) => reach.companyIds.includes(company.id)), names: o.names ?? NAMES,
    everyCompany: o.everyCompany ?? true, checkFirst: o.checkFirst ?? false, save, actions: { companies, values, check },
    labels: { code: w.code, codeHelp: w.codeHelp, codeWrong: w.codeWrong, who: w.who, whoHelp: w.whoHelp },
  };
  const mounted = mountTemplateForm({
    templateId: o.id ?? null, initial: { name: o.name ?? '', ...(o.levels ? { levels: sanitizeApprovalLevels(o.levels) } : {}) }, employees: o.employees, ordered, frame: o.frame, language: { locale, messages: messages as never },
    labels: { sections: w.sections, details: w.details, detailsHelp: w.detailsHelp, name: w.name, preview: w.previewAndSave, saveButton: w.saveButton, saved: w.saved, requestFailed: w.requestFailed,
      affected: o.affected ?? null, copyBanner: o.copyBanner ?? null },
  });
  return { errors: mounted.errors, /** The save of the form without an ordered list: never used here. */ oldSave: mounted.save, save, companies, values, check };
}
