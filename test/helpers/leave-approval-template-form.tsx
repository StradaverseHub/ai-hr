/**
 * The leave approval template form, mounted with the labels its page builds (approval-chains/labels.ts), read from the
 * shipping English catalogue. Shared by the form's own test (d2736b4c) and the level cards' (fda51b37). A test file that
 * uses it must mock `next/navigation`. All names are invented.
 */
import * as React from 'react';
import { expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import en from '../../messages/en.json';
import type { SaveTemplateResult } from '../../app/admin/leave-approval/template-manager';
import { ApprovalTemplateForm, type TemplateFormLabels } from '../../app/admin/leave-config/approval-chains/template-form';
import type { ApprovalCcLabels, ApprovalLevelLabels, ApprovalPreviewLabels } from '../../app/admin/leave-config/approval-chains/labels';
import type { PreviewAction } from '../../app/admin/leave-config/approval-chains/template-preview';
import type { ApprovalLevel } from '../../lib/leave-approval-kinds';
import type { LeaveCcSource } from '../../lib/leave-approval-cc';

export const LA = en.leaveApproval as Record<string, string>;
export const P = en.leaveApprovalTemplates;
export const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k]));

const employeeSearch = {
  placeholder: LA.previewSearchPlaceholder,
  ariaLabel: LA.previewSearchAria,
  resultsLabel: LA.previewSearchResults,
  noMatches: LA.previewSearchNoMatches,
  clear: LA.previewSearchClear,
};
export const kindLabels = {
  direct_manager: LA.directSuperior, manager_manager: LA.managerManager, department_head: LA.departmentHead,
  business_unit_head: LA.businessUnitHead, hr_admin: LA.hr, hr_manager: LA.hrManager, payroll: LA.payroll,
  custom_role: LA.customRole, specific_employee: LA.selectedEmployees,
} as const;
const levelLabels: ApprovalLevelLabels = {
  levelTemplate: LA.levelN, kindLabels, badgeDynamic: LA.badgeDynamic, badgeFixed: LA.badgeFixed, fixedWarning: LA.fixedWarning,
  hints: {
    direct_manager: LA.hintDirectManager, manager_manager: LA.hintManagerManager, department_head: LA.hintDepartmentHead,
    business_unit_head: LA.hintBusinessUnitHead, hr_admin: LA.hintHr, hr_manager: LA.hintHrManager, payroll: LA.hintPayroll,
    custom_role: LA.hintCustomRole, specific_employee: LA.hintSpecificEmployee,
  },
};
const ccLabels: ApprovalCcLabels = {
  directSuperior: P.list.ccSuperior, directSuperiorOption: P.cc.directSuperiorOption, employees: P.cc.employees,
  addEmployee: P.cc.addEmployee, remove: P.cc.remove, limit: P.cc.limit, none: P.list.ccNone,
};
export const previewLabels: ApprovalPreviewLabels = {
  title: P.form.preview, help: P.form.previewHelp, employee: LA.previewEmployee, run: P.preview.run, idle: P.preview.idle,
  failed: P.preview.failed, levelTemplate: LA.levelN, role: P.preview.role, left: P.preview.left, skipped: LA.previewSkipped,
  skippedReasons: {
    no_manager: LA.previewSkippedNoManager, no_manager_manager: LA.previewSkippedNoManagerManager,
    no_department_head: LA.previewSkippedNoDepartmentHead, no_business_unit_head: LA.previewSkippedNoBusinessUnitHead,
  },
  orLabel: LA.orLabel, cc: P.preview.cc, noCc: P.preview.noCc, ccNoSuperior: P.preview.ccNoSuperior,
  oneLevel: P.preview.oneLevel, kindLabels,
};
const formLabels = (over: Partial<TemplateFormLabels> = {}): TemplateFormLabels => ({
  sections: P.form.sections, details: P.form.details, detailsHelp: P.form.detailsHelp, name: P.form.name,
  namePlaceholder: P.form.namePlaceholder, description: P.form.description, levels: P.form.levels,
  levelsHelp: P.form.levelsHelp, cc: P.form.cc, ccHelp: P.form.ccHelp, preview: P.form.preview, save: P.form.save,
  saveHelp: P.form.saveHelp, saveButton: P.form.saveButton, saving: P.form.saving, cancel: en.common.cancel,
  unsaved: P.form.unsaved, discard: P.form.discard, saved: P.form.saved, requestFailed: P.form.requestFailed,
  copyBanner: null, affected: null, defaultNote: null, ...over,
});

export const ALICE = '11111111-1111-4111-8111-111111111111';
export const BALA = '22222222-2222-4222-8222-222222222222';
export const EMPLOYEES = [
  { value: ALICE, name: 'Alice Fictional', employeeCode: 'E-001' },
  { value: BALA, name: 'Bala Invented', employeeCode: 'E-002' },
];
export const ONE_LEVEL: ApprovalLevel[] = [{ kind: 'direct_manager', employmentId: null, alternates: [] }];

export function mountTemplateForm(opts: {
  save?: (fd: FormData) => Promise<SaveTemplateResult>;
  preview?: PreviewAction;
  templateId?: string | null;
  initial?: Partial<{ name: string; description: string; levels: ApprovalLevel[]; cc: LeaveCcSource[] }>;
  labels?: Partial<TemplateFormLabels>;
  ended?: string[];
} = {}) {
  const errors: string[] = [];
  const save = vi.fn<(fd: FormData) => Promise<SaveTemplateResult>>(opts.save ?? (async () => ({ ok: true as const, id: 'tpl-1', name: 'x', created: true })));
  const preview = vi.fn<PreviewAction>(opts.preview ?? (async () => ({ ok: true as const, preview: null })));
  render(
    <NextIntlClientProvider locale="en" messages={en} onError={(e) => errors.push(String(e))}>
      <ApprovalTemplateForm
        templateId={opts.templateId ?? null}
        initial={{ name: '', description: '', levels: ONE_LEVEL, cc: [], ...opts.initial }}
        employees={EMPLOYEES}
        endedEmploymentIds={opts.ended ?? []}
        labels={formLabels(opts.labels)}
        levelLabels={levelLabels}
        searchLabels={employeeSearch}
        ccLabels={ccLabels}
        previewLabels={previewLabels}
        saveAction={save}
        previewAction={preview}
      />
    </NextIntlClientProvider>,
  );
  return { errors, save, preview };
}

const inside = (element: HTMLElement) => within(element);
export const section = (title: string) => inside(screen.getByRole('region', { name: new RegExp(title) }));

/** Pick an employee in the one employee search box of a section (or of any element). */
export async function pickEmployee(area: ReturnType<typeof inside>, typed: string, name: string) {
  const box = area.getByRole('combobox', { name: LA.previewSearchAria });
  await userEvent.clear(box);
  await userEvent.type(box, typed);
  await userEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: new RegExp(name) }));
}

export const postedLevels = (save: ReturnType<typeof mountTemplateForm>['save'], call = 0): unknown => {
  expect(save.mock.calls.length).toBeGreaterThan(call);
  return JSON.parse(String(save.mock.calls[call][0].get('levels')));
};
