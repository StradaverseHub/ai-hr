/**
 * d2736b4c part 2 · LEAVE TYPE TAB 5 "WHO APPROVES IT" — THE PRIORITY RULES, RENDERED AND CLICKED.
 *
 * What a server render cannot show: the table in priority order with the "Everyone else" line last (the default
 * template's name), a rule of another administrator's companies shown locked, Add rule prefilling the next priority,
 * the administrator's one company and the default template, Save posting the whole list in priority order with the
 * versions it was loaded at, the shared list checks refusing before any request (a rule for everyone above another,
 * a duplicate priority), and, before the conversion, the read-out with the conversion card (Check, then Convert now
 * only when nothing differs). Words are read from the shipping catalogue.
 */
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';

const { replace, save, convert } = vi.hoisted(() => ({ replace: vi.fn(), save: vi.fn(), convert: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace, back: vi.fn(), forward: vi.fn(), prefetch: vi.fn() }),
}));
vi.mock('../app/admin/leave-config/types/approval-rules-actions', () => ({
  saveLeaveTypeApprovalRulesAction: save,
  convertLeaveApprovalAssignmentsAction: convert,
  previewLeaveTypeApprovalAction: vi.fn(),
  searchLeaveRuleEmployeesAction: vi.fn(async () => ({ ok: true, value: { rows: [], more: false } })),
}));

import en from '../messages/en.json';
import { LeaveTypeApprovalRules, type ApprovalRulesEditorData, type LeaveRuleRowData } from '../app/admin/leave-config/types/approval-rules-editor';
import type { ApprovalPreviewLabels } from '../app/admin/leave-config/approval-chains/labels';

afterEach(() => cleanup());
beforeEach(() => { replace.mockClear(); save.mockReset(); convert.mockReset(); });

const R = en.leaveApprovalRules;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k]));
const LEAVE_TYPE = '0aaaaaaa-0000-4000-8000-000000000001';
const MINE = '0bbbbbbb-0000-4000-8000-000000000001';
const THEIRS = '0bbbbbbb-0000-4000-8000-000000000002';
const DEPT = '0ccccccc-0000-4000-8000-000000000001';
const TPL_HR = '0ddddddd-0000-4000-8000-000000000001';
const TPL_DEFAULT = '0ddddddd-0000-4000-8000-000000000002';
const L1 = '0eeeeeee-0000-4000-8000-000000000001';
const L2 = '0eeeeeee-0000-4000-8000-000000000002';

const data = (over: Partial<ApprovalRulesEditorData> = {}): ApprovalRulesEditorData => ({
  active: true,
  adminCompanyIds: [MINE],
  companies: [{ id: MINE, name: 'Fictional Mine Sdn Bhd' }, { id: THEIRS, name: 'Fictional Theirs Sdn Bhd' }],
  departments: [{ id: DEPT, name: 'Fictional Finance' }],
  businessUnits: [], grades: [], gradeGroups: [], positions: [], divisions: [], profileFields: {},
  templates: [
    { id: TPL_HR, name: 'Fictional HR only', summary: 'HR Admin', active: true, isTenantDefault: false },
    { id: TPL_DEFAULT, name: 'Fictional Default', summary: 'Direct Superior → HR Admin', active: true, isTenantDefault: true },
  ],
  employees: [],
  fallbackSummary: 'Direct Superior → HR Admin',
  previewLabels: {} as ApprovalPreviewLabels,
  ...over,
});
const RULES: LeaveRuleRowData[] = [
  { lineageId: L2, version: 3, priority: 20, companyIds: [THEIRS], criteria: {}, minDays: null, maxDays: null, templateId: TPL_HR },
  { lineageId: L1, version: 1, priority: 10, companyIds: [MINE], criteria: { departmentIds: [DEPT] }, minDays: null, maxDays: 2, templateId: TPL_HR },
];

function mount(rules = RULES, over: Partial<ApprovalRulesEditorData> = {}, readout?: React.ReactNode) {
  const errors: string[] = [];
  render(
    <NextIntlClientProvider locale="en" timeZone="Asia/Kuala_Lumpur" messages={en} onError={(e) => errors.push(String(e))}>
      <LeaveTypeApprovalRules leaveTypeId={LEAVE_TYPE} rules={rules} data={data(over)} readout={readout} />
    </NextIntlClientProvider>,
  );
  return { errors };
}
const rows = () => within(screen.getByRole('table')).getAllByRole('row').slice(1);

describe('d2736b4c part 2 — tab 5 priority rules', () => {
  it('lists the rules in priority order, locks another administrator\'s rule and ends with Everyone else', () => {
    const { errors } = mount();
    const [first, second, last] = rows();
    expect(within(first).getAllByRole('cell')[0].textContent).toBe('10');
    expect(first.textContent).toContain('Fictional Mine Sdn Bhd');
    expect(first.textContent).toContain('Fictional Finance');
    expect(first.textContent).toContain(fill(R.daysUpTo, { max: 2 }));
    expect(within(first).getByRole('button', { name: R.edit })).toBeTruthy();
    expect(within(second).getAllByRole('cell')[0].textContent).toBe('20');
    expect(second.textContent).toContain(R.locked);
    expect(within(second).queryByRole('button', { name: R.edit }), 'no edit on another administrator\'s rule').toBeNull();
    expect(last.textContent).toContain(R.everyoneElse);
    expect(last.textContent).toContain(fill(R.defaultTemplate, { name: 'Fictional Default' }));
    expect(screen.getByRole('button', { name: R.save })).toHaveProperty('disabled', true);
    expect(errors).toEqual([]);
  });

  it('adds a rule with the next priority, the administrator\'s company and the default template, and saves the whole list', async () => {
    save.mockResolvedValue({ ok: true, changed: 1 });
    mount();
    await userEvent.click(screen.getByRole('button', { name: R.addRule }));
    expect(screen.getByRole('group', { name: fill(R.editing, { priority: 21 }) })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: R.save }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const sent = save.mock.calls[0][0];
    expect(sent.leaveTypeId).toBe(LEAVE_TYPE);
    expect(sent.basis).toEqual([{ lineageId: L2, version: 3 }, { lineageId: L1, version: 1 }]);
    expect(sent.rules.map((r: { priority: number }) => r.priority)).toEqual([10, 20, 21]);
    expect(sent.rules[2]).toEqual({ lineageId: null, priority: 21, companyIds: [MINE], criteria: {}, minDays: null, maxDays: null, templateId: TPL_DEFAULT });
    expect(sent.rules[0]).toMatchObject({ lineageId: L1, maxDays: 2, criteria: { departmentIds: [DEPT] } });
    await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
  });

  it('refuses a rule for everyone above another rule of the same company, and a duplicate priority, before any request', async () => {
    mount();
    await userEvent.click(screen.getByRole('button', { name: R.addRule }));
    await userEvent.click(screen.getByRole('button', { name: R.addRule }));
    await userEvent.click(screen.getByRole('button', { name: R.save }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(fill(R.rowProblem, { row: 3, problem: R.errors.hidesRulesBelow }));
    const priority = within(screen.getByRole('group', { name: fill(R.editing, { priority: 22 }) })).getAllByRole('textbox')[0] as HTMLInputElement;
    expect(priority.value).toBe('22');
    await userEvent.clear(priority);
    await userEvent.type(priority, '10');
    await userEvent.click(screen.getByRole('button', { name: R.save }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain(R.errors.duplicatePriority));
    expect(save).not.toHaveBeenCalled();
  });

  it('shows the service\'s refusal on its row', async () => {
    save.mockResolvedValue({ ok: false, code: 'stale', row: null, error: R.errors.stale });
    mount();
    await userEvent.click(screen.getByRole('button', { name: R.addRule }));
    await userEvent.click(screen.getByRole('button', { name: R.save }));
    expect((await screen.findByRole('alert')).textContent).toBe(R.errors.stale);
    expect(replace).not.toHaveBeenCalled();
  });

  it('before the conversion shows the read-out and the conversion card; Convert now appears only with no difference', async () => {
    convert.mockResolvedValueOnce({ ok: true, report: { applied: false, oldRules: 4, newRules: 3, unreachable: 1, templatesCreated: [],
      employmentsChecked: 10, leaveTypesChecked: 2, dayProbes: [1], casesChecked: 40, differences: 0, sample: [] } });
    convert.mockResolvedValueOnce({ ok: true, report: { applied: true, oldRules: 4, newRules: 3, unreachable: 1, templatesCreated: [],
      employmentsChecked: 10, leaveTypesChecked: 2, dayProbes: [1], casesChecked: 40, differences: 0, sample: [] } });
    mount([], { active: false }, <p>Fictional read-out</p>);
    expect(screen.getByText('Fictional read-out')).toBeTruthy();
    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.queryByRole('button', { name: R.convert.apply })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: R.convert.check }));
    await screen.findByText(fill(R.convert.summary, { oldRules: 4, newRules: 3, cases: 40 }));
    expect(screen.getByText(fill(R.convert.unreachable, { count: 1 }))).toBeTruthy();
    expect(convert).toHaveBeenLastCalledWith({ apply: false });
    await userEvent.click(screen.getByRole('button', { name: R.convert.apply }));
    await waitFor(() => expect(convert).toHaveBeenLastCalledWith({ apply: true }));
    await screen.findByText(R.convert.done);
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it('keeps Convert now hidden when an approver would change', async () => {
    convert.mockResolvedValueOnce({ ok: true, report: { applied: false, oldRules: 2, newRules: 2, unreachable: 0, templatesCreated: [],
      employmentsChecked: 5, leaveTypesChecked: 1, dayProbes: [1], casesChecked: 5, differences: 2, sample: [] } });
    mount([], { active: false });
    await userEvent.click(screen.getByRole('button', { name: R.convert.check }));
    await screen.findByText(fill(R.convert.differences, { count: 2 }));
    expect(screen.queryByRole('button', { name: R.convert.apply })).toBeNull();
  });
});
