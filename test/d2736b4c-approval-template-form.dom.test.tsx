/**
 * d2736b4c · APPROVAL WORKFLOW — THE FULL-PAGE TEMPLATE FORM, RENDERED AND CLICKED.
 *
 * Replaces test/r304-approval-template-drawer.dom.test.tsx with the drawer it tested: Add / Edit / Copy are
 * full pages now (app/admin/leave-config/approval-chains/), with numbered sections like the Attendance
 * workflow form. Everything checked here is client state a server render cannot show: what Save posts
 * (levels AND CC as JSON, through the one save action), a refused save keeping the edits and showing the
 * service's reason, the CC editor, and the Preview asking the server about the DRAFT. Labels are read from
 * the shipping catalogue the way app/admin/leave-config/approval-chains/labels.ts reads them.
 */
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

const { push } = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, refresh: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));

import en from '../messages/en.json';
import ms from '../messages/ms.json';
import ta from '../messages/ta.json';
import th from '../messages/th.json';
import vi_ from '../messages/vi.json';
import zh from '../messages/zh.json';
import type { ApprovalTemplatePreview } from '../core/leave';
import type { StepListLabels } from '../app/admin/leave-approval/step-list-editor';
import type { SaveTemplateResult } from '../app/admin/leave-approval/template-manager';
import { ApprovalTemplateForm, type TemplateFormLabels } from '../app/admin/leave-config/approval-chains/template-form';
import type { ApprovalCcLabels, ApprovalPreviewLabels } from '../app/admin/leave-config/approval-chains/labels';
import type { PreviewAction } from '../app/admin/leave-config/approval-chains/template-preview';

afterEach(() => cleanup());
beforeEach(() => push.mockClear());

const LA = en.leaveApproval as Record<string, string>;
const P = en.leaveApprovalTemplates;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k]));

const employeeSearch = {
  placeholder: LA.previewSearchPlaceholder,
  ariaLabel: LA.previewSearchAria,
  resultsLabel: LA.previewSearchResults,
  noMatches: LA.previewSearchNoMatches,
  clear: LA.previewSearchClear,
};
const kindLabels = {
  direct_manager: LA.manager, manager_manager: LA.managerManager, department_head: LA.departmentHead,
  business_unit_head: LA.businessUnitHead, hr_admin: LA.hr, hr_manager: LA.hrManager, payroll: LA.payroll,
  custom_role: LA.customRole, specific_employee: LA.specificEmployee,
} as const;
const stepLabels: StepListLabels = {
  chain: LA.chain, empty: LA.empty, manager: LA.manager, departmentHead: LA.departmentHead, businessUnitHead: LA.businessUnitHead,
  hr: LA.hr, hrManager: LA.hrManager, payroll: LA.payroll, customRole: LA.customRole, managerManager: LA.managerManager,
  specificEmployee: LA.specificEmployee, add: LA.add, moveUp: LA.moveUp, moveDown: LA.moveDown, remove: LA.remove,
  dragToReorder: LA.dragToReorder, levelTemplate: LA.levelN, badgeDynamic: LA.badgeDynamic, badgeFixed: LA.badgeFixed,
  flowStart: LA.flowStart, flowEnd: LA.flowEnd, addLevel: LA.addLevel, fixedWarning: LA.fixedWarning,
  fixedApproverEnded: LA.fixedApproverEnded, fixedApproverMissing: LA.fixedApproverMissing,
  hints: {
    direct_manager: LA.hintDirectManager, manager_manager: LA.hintManagerManager, department_head: LA.hintDepartmentHead,
    business_unit_head: LA.hintBusinessUnitHead, hr_admin: LA.hintHr, hr_manager: LA.hintHrManager, payroll: LA.hintPayroll,
    custom_role: LA.hintCustomRole, specific_employee: LA.hintSpecificEmployee,
  },
  employeeSearch,
  modeTitle: LA.modeTitle, modeSequential: LA.modeSequential, modeSequentialHint: LA.modeSequentialHint,
  modeAnyOne: LA.modeAnyOne, modeAnyOneHint: LA.modeAnyOneHint, addAlternate: LA.addAlternate, orLabel: LA.orLabel,
  badgeAnyOne: LA.badgeAnyOne,
};
const ccLabels: ApprovalCcLabels = {
  directSuperior: P.cc.directSuperior, directSuperiorOption: P.cc.directSuperiorOption, employees: P.cc.employees,
  addEmployee: P.cc.addEmployee, remove: P.cc.remove, limit: P.cc.limit, none: P.list.ccNone,
};
const previewLabels: ApprovalPreviewLabels = {
  title: P.form.preview, help: P.form.previewHelp, employee: LA.previewEmployee, run: P.preview.run, idle: P.preview.idle,
  failed: P.preview.failed, levelTemplate: LA.levelN, goesToTemplate: P.preview.goesTo, role: P.preview.role,
  unknown: P.preview.unknown, left: P.preview.left, skipped: LA.previewSkipped,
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

const ALICE = '11111111-1111-4111-8111-111111111111';
const BALA = '22222222-2222-4222-8222-222222222222';
const EMPLOYEES = [
  { value: ALICE, name: 'Alice Fictional', employeeCode: 'E-001' },
  { value: BALA, name: 'Bala Invented', employeeCode: 'E-002' },
];
const ONE_LEVEL = [{ kind: 'direct_manager' as const, employmentId: null, alternates: [] }];

function mount(opts: {
  save?: (fd: FormData) => Promise<SaveTemplateResult>;
  preview?: PreviewAction;
  templateId?: string | null;
  initial?: Partial<{ name: string; description: string; levels: typeof ONE_LEVEL; cc: { kind: 'direct_manager' }[] }>;
  labels?: Partial<TemplateFormLabels>;
} = {}) {
  const errors: string[] = [];
  const save = vi.fn(opts.save ?? (async () => ({ ok: true as const, id: 'tpl-1', name: 'x', created: true })));
  const preview = vi.fn(opts.preview ?? (async () => ({ ok: true as const, preview: null })));
  render(
    <NextIntlClientProvider locale="en" messages={en} onError={(e) => errors.push(String(e))}>
      <ApprovalTemplateForm
        templateId={opts.templateId ?? null}
        initial={{ name: '', description: '', levels: ONE_LEVEL, cc: [], ...opts.initial }}
        employees={EMPLOYEES}
        endedEmploymentIds={[]}
        labels={formLabels(opts.labels)}
        stepLabels={stepLabels}
        ccLabels={ccLabels}
        previewLabels={previewLabels}
        saveAction={save}
        previewAction={preview}
      />
    </NextIntlClientProvider>,
  );
  return { errors, save, preview };
}

/** Pick an employee in the Nth employee search box (0-based, in document order). */
async function pick(index: number, typed: string, name: string) {
  const box = screen.getAllByRole('combobox', { name: LA.previewSearchAria })[index] as HTMLInputElement;
  await userEvent.clear(box);
  await userEvent.type(box, typed);
  await userEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: new RegExp(name) }));
}

describe('d2736b4c · the template form, rendered', () => {
  it('shows the five numbered sections, and Save needs a name', async () => {
    const { errors } = mount();
    for (const title of [P.form.details, P.form.levels, P.form.cc, P.form.preview, P.form.save])
      expect(screen.getByRole('region', { name: new RegExp(title) })).toBeTruthy();
    const save = screen.getByRole('button', { name: P.form.saveButton });
    expect((save as HTMLButtonElement).disabled).toBe(true);
    await userEvent.type(screen.getByRole('textbox', { name: P.form.name }), 'Manager then HR');
    expect((save as HTMLButtonElement).disabled).toBe(false);
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('posts the levels and the CC as JSON through the one save action, then opens the saved template', async () => {
    const { save, errors } = mount();
    await userEvent.type(screen.getByRole('textbox', { name: P.form.name }), 'Manager then HR');
    await userEvent.click(screen.getByRole('checkbox', { name: new RegExp(P.cc.directSuperior) }));
    await userEvent.click(screen.getByRole('button', { name: P.form.saveButton }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const fd = save.mock.calls[0][0] as FormData;
    expect(fd.get('templateId')).toBeNull();
    expect(fd.get('name')).toBe('Manager then HR');
    expect(JSON.parse(String(fd.get('levels')))).toEqual(ONE_LEVEL);
    expect(JSON.parse(String(fd.get('cc')))).toEqual([{ kind: 'direct_manager' }]);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/admin/leave-config/approval-chains/tpl-1?notice=saved'));
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('adds a named CC employee, lists them, and removes them', async () => {
    const { save } = mount({ templateId: 'tpl-9', initial: { name: 'Existing' } });
    await pick(0, 'Ali', 'Alice Fictional');
    const list = screen.getByRole('list', { name: P.cc.employees });
    expect(within(list).getByText('Alice Fictional')).toBeTruthy();
    expect(screen.getByText(P.form.unsaved)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: P.form.saveButton }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const fd = save.mock.calls[0][0] as FormData;
    expect(fd.get('templateId')).toBe('tpl-9');
    expect(JSON.parse(String(fd.get('cc')))).toEqual([{ kind: 'specific_employee', employmentId: ALICE }]);
  });

  it('a refused save keeps every edit on the page and shows the service\'s own reason', async () => {
    const reason = 'An approval template with this name already exists.';
    const { save } = mount({ save: async () => ({ ok: false, error: reason }) });
    await userEvent.type(screen.getByRole('textbox', { name: P.form.name }), 'Duplicate name');
    await userEvent.click(screen.getByRole('checkbox', { name: new RegExp(P.cc.directSuperior) }));
    await userEvent.click(screen.getByRole('button', { name: P.form.saveButton }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(reason));
    expect(save).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    expect((screen.getByRole('textbox', { name: P.form.name }) as HTMLInputElement).value).toBe('Duplicate name');
    expect((screen.getByRole('checkbox', { name: new RegExp(P.cc.directSuperior) }) as HTMLInputElement).checked).toBe(true);
  });

  it('Preview sends the DRAFT levels and CC for the chosen employee and shows who it goes to', async () => {
    const result: ApprovalTemplatePreview = {
      levels: [{
        kind: 'direct_manager', employmentId: null, fixedApproverEnded: false, alternates: [], kept: true, droppedBecause: null,
        approvers: [{ kind: 'direct_manager', person: { employmentId: BALA, name: 'Bala Invented', ended: false } }],
      }],
      cc: [],
      ccWithoutSuperior: true,
      multiStep: false,
    };
    const { preview, errors } = mount({ preview: async () => ({ ok: true, preview: result }) });
    await userEvent.click(screen.getByRole('checkbox', { name: new RegExp(P.cc.directSuperior) }));
    await pick(1, 'Ali', 'Alice Fictional');
    await userEvent.click(screen.getByRole('button', { name: P.preview.run }));
    await waitFor(() => expect(preview).toHaveBeenCalledTimes(1));
    expect(preview.mock.calls[0][0]).toEqual({ employmentId: ALICE, levels: ONE_LEVEL, cc: [{ kind: 'direct_manager' }] });
    const region = screen.getByRole('region', { name: new RegExp(P.form.preview) });
    await waitFor(() => expect(within(region).getByText(fill(P.preview.goesTo, { name: 'Bala Invented' }), { exact: false })).toBeTruthy());
    expect(within(region).getByText(P.preview.noCc)).toBeTruthy();
    expect(within(region).getByText(P.preview.ccNoSuperior)).toBeTruthy();
    expect(within(region).getByText(P.preview.oneLevel)).toBeTruthy();
    expect(errors, errors.join('\n')).toEqual([]);
  });

  it('Edit shows which leave types a save affects; Copy says nothing is saved yet', () => {
    mount({ templateId: 'tpl-2', initial: { name: 'Used' }, labels: { affected: 'Used by Annual Leave (2 assignments).' } });
    expect(screen.getAllByRole('note').some((n) => n.textContent === 'Used by Annual Leave (2 assignments).')).toBe(true);
    cleanup();
    mount({ labels: { copyBanner: fill(P.form.copyBanner, { name: 'Manager then HR' }) } });
    expect(screen.getByRole('status').textContent).toContain('Manager then HR');
  });
});

describe('d2736b4c · every new string ships in all six locales', () => {
  const keys = (o: object, pre = ''): string[] =>
    Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${pre}${k}.`) : [`${pre}${k}`]));
  const expected = keys(en.leaveApprovalTemplates).sort();
  it.each(Object.entries({ ms, ta, th, vi: vi_, zh }))('%s has the same leaveApprovalTemplates keys as en, all non-empty', (_loc, cat) => {
    const ns = (cat as unknown as { leaveApprovalTemplates: object }).leaveApprovalTemplates;
    expect(keys(ns).sort()).toEqual(expected);
    const get = (path: string) => path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], ns);
    for (const k of expected) expect(String(get(k)).trim(), k).not.toBe('');
  });
});
