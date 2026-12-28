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
import type { SearchPeople } from '../../app/admin/leave-config/approval-chains/people';
import type { EmployeePick } from '../../packs/leave/service';
import type { ApprovalLevel } from '../../lib/leave-approval-kinds';
import type { LeaveCcSource } from '../../lib/leave-approval-cc';

type Catalogue = Pick<typeof en, 'leaveApproval' | 'leaveApprovalTemplates' | 'common'>;
export const LA = en.leaveApproval as Record<string, string>;
export const P = en.leaveApprovalTemplates;
export const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k]));

/** What approvalTemplateLabels() and the form page build, for one language. */
function labelsOf(catalogue: Catalogue) {
  const LA = catalogue.leaveApproval as Record<string, string>, P = catalogue.leaveApprovalTemplates;
  const employeeSearch = {
    placeholder: LA.previewSearchPlaceholder,
    ariaLabel: LA.previewSearchAria,
    resultsLabel: LA.previewSearchResults,
    noMatches: LA.previewSearchNoMatches,
    clear: LA.previewSearchClear,
  };
  const kindLabels = {
    direct_manager: LA.directSuperior, manager_manager: LA.managerManager, third_level_manager: LA.thirdLevelManager,
    fourth_level_manager: LA.fourthLevelManager, fifth_level_manager: LA.fifthLevelManager, department_head: LA.departmentHead,
    business_unit_head: LA.businessUnitHead, hr_admin: LA.hr, hr_manager: LA.hrManager, payroll: LA.payroll,
    custom_role: LA.customRole, specific_employee: LA.selectedEmployees,
  } as const;
  const superiorLevels = {
    direct_manager: LA.firstLevelManager, manager_manager: LA.managerManager, third_level_manager: LA.thirdLevelManager,
    fourth_level_manager: LA.fourthLevelManager, fifth_level_manager: LA.fifthLevelManager,
  } as const;
  const noSuperior = (kind: keyof typeof superiorLevels) => fill(LA.previewSkippedNoSuperiorLevel, { superior: superiorLevels[kind] });
  const level: ApprovalLevelLabels = {
    levelTemplate: P.level.title, kindLabels, superiorLevels, fixedWarning: LA.fixedWarning,
    hints: {
      direct_manager: LA.hintDirectManager, manager_manager: LA.hintManagerManager, third_level_manager: LA.hintManagerManager,
      fourth_level_manager: LA.hintManagerManager, fifth_level_manager: LA.hintManagerManager, department_head: LA.hintDepartmentHead,
      business_unit_head: LA.hintBusinessUnitHead, hr_admin: LA.hintHr, hr_manager: LA.hintHrManager, payroll: LA.hintPayroll,
      custom_role: LA.hintCustomRole, specific_employee: LA.hintSpecificEmployee,
    },
  };
  const cc: ApprovalCcLabels = {
    directSuperior: P.list.ccSuperior, directSuperiorOption: P.cc.directSuperiorOption, employees: P.cc.employees,
    remove: P.cc.remove, limit: P.cc.limit, none: P.list.ccNone,
  };
  const preview: ApprovalPreviewLabels = {
    title: P.form.preview, help: P.form.previewHelp, employee: LA.previewEmployee, run: P.preview.run, idle: P.preview.idle,
    failed: P.preview.failed, levelTemplate: P.level.title, role: P.preview.role, left: P.preview.left, skipped: LA.previewSkipped,
    skippedReasons: {
      no_manager: LA.previewSkippedNoManager, no_manager_manager: noSuperior('manager_manager'),
      no_third_level_manager: noSuperior('third_level_manager'), no_fourth_level_manager: noSuperior('fourth_level_manager'),
      no_fifth_level_manager: noSuperior('fifth_level_manager'),
      no_department_head: LA.previewSkippedNoDepartmentHead, no_business_unit_head: LA.previewSkippedNoBusinessUnitHead,
    },
    orLabel: LA.orLabel, cc: P.preview.cc, noCc: P.preview.noCc, ccNoSuperior: P.preview.ccNoSuperior,
    oneLevel: P.preview.oneLevel, kindLabels,
  };
  const form: TemplateFormLabels = {
    sections: P.form.sections, details: P.form.details, detailsHelp: P.form.detailsHelp, name: P.form.name,
    namePlaceholder: P.form.namePlaceholder, description: P.form.description, levels: P.form.levels,
    levelsHelp: P.form.levelsHelp, cc: P.form.cc, ccHelp: P.form.ccHelp, preview: P.form.preview, save: P.form.save,
    saveHelp: P.form.saveHelp, saveButton: P.form.saveButton, saving: P.form.saving, cancel: catalogue.common.cancel,
    unsaved: P.form.unsaved, discard: P.form.discard, saved: P.form.saved, requestFailed: P.form.requestFailed,
    copyBanner: null, affected: null, defaultNote: null,
  };
  return { employeeSearch, kindLabels, superiorLevels, level, cc, preview, form };
}
const english = labelsOf(en);
export const kindLabels = english.kindLabels, superiorLevels = english.superiorLevels, previewLabels = english.preview;

export const ALICE = '11111111-1111-4111-8111-111111111111';
export const BALA = '22222222-2222-4222-8222-222222222222';
export const EMPLOYEES: EmployeePick[] = [
  { id: ALICE, name: 'Alice Fictional', employeeCode: 'E-001', position: 'Fictional Manager' },
  { id: BALA, name: 'Bala Invented', employeeCode: 'E-002', position: 'Fictional Engineer' },
];
export const ONE_LEVEL: ApprovalLevel[] = [{ kind: 'direct_manager', employmentId: null, alternates: [] }];

export function mountTemplateForm(opts: {
  save?: (fd: FormData) => Promise<SaveTemplateResult>;
  preview?: PreviewAction;
  templateId?: string | null;
  initial?: Partial<{ name: string; description: string; levels: ApprovalLevel[]; cc: LeaveCcSource[] }>;
  labels?: Partial<TemplateFormLabels>;
  /** Who has left, by id. */
  ended?: string[];
  /** The company's employees, in the order the server lists them. */
  employees?: EmployeePick[];
  /** Another language than English. */
  language?: { locale: string; messages: Catalogue };
  /** What stands around the form, for a test that measures it. */
  frame?: (form: React.ReactNode) => React.ReactNode;
} = {}) {
  const errors: string[] = [];
  const save = vi.fn<(fd: FormData) => Promise<SaveTemplateResult>>(opts.save ?? (async () => ({ ok: true as const, id: 'tpl-1', name: 'x', created: true })));
  const preview = vi.fn<PreviewAction>(opts.preview ?? (async () => ({ ok: true as const, preview: null })));
  const everybody = (opts.employees ?? EMPLOYEES).map((e) => ({ ...e, left: (opts.ended ?? []).includes(e.id) }));
  // The server's part: a page of the employees the typed text matches, never the whole list.
  const search = vi.fn<SearchPeople>(async ({ search: typed, after }) => {
    const found = everybody.filter((e) => `${e.name} ${e.employeeCode}`.toLowerCase().includes(typed.trim().toLowerCase()));
    const from = after ? found.findIndex((e) => e.id === after.id) + 1 : 0, rows = found.slice(from, from + 20), last = rows[rows.length - 1];
    return { ok: true, value: { rows, next: from + 20 < found.length ? { name: last.name, id: last.id } : null, total: { count: found.length, capped: false } } };
  });
  const labels = opts.language ? labelsOf(opts.language.messages) : english, frame = opts.frame ?? ((form: React.ReactNode) => form);
  const names = JSON.stringify([opts.initial?.levels ?? [], opts.initial?.cc ?? []]);
  render(
    <NextIntlClientProvider locale={opts.language?.locale ?? 'en'} messages={(opts.language?.messages ?? en) as never} onError={(e) => errors.push(String(e))}>
      {frame(<ApprovalTemplateForm
        templateId={opts.templateId ?? null}
        initial={{ name: '', description: '', levels: ONE_LEVEL, cc: [], ...opts.initial }}
        // As the page does: only the people the template names already.
        people={everybody.filter((e) => names.includes(e.id))}
        labels={{ ...labels.form, ...opts.labels }}
        levelLabels={labels.level}
        searchLabels={labels.employeeSearch}
        ccLabels={labels.cc}
        previewLabels={labels.preview}
        saveAction={save}
        previewAction={preview}
        searchAction={search}
      />)}
    </NextIntlClientProvider>,
  );
  return { errors, save, preview, search };
}

const inside = (element: HTMLElement) => within(element);
export const section = (title: string) => inside(screen.getByRole('region', { name: new RegExp(title) }));

/** Tick (or untick) an employee in the one employee table of a section (or of any element), found by typing. */
export async function tickEmployee(area: ReturnType<typeof inside>, typed: string, name: string) {
  const box = area.getByRole('searchbox', { name: en.components.employeePicker.search });
  await userEvent.clear(box);
  await userEvent.type(box, typed);
  await userEvent.click(await area.findByRole('checkbox', { name: new RegExp(name) }));
}

/** Pick the one employee of a Preview, found by typing. */
export async function pickEmployee(area: ReturnType<typeof inside>, typed: string, name: string) {
  const box = area.getByRole('combobox', { name: LA.previewSearchAria });
  await userEvent.clear(box);
  await userEvent.type(box, typed);
  await userEvent.click(await within(await screen.findByRole('listbox')).findByRole('option', { name: new RegExp(name) }));
}

export const postedLevels = (save: ReturnType<typeof mountTemplateForm>['save'], call = 0): unknown => {
  expect(save.mock.calls.length).toBeGreaterThan(call);
  return JSON.parse(String(save.mock.calls[call][0].get('levels')));
};
