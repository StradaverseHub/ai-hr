/**
 * 9e2b2778 — Generate Entitlement: WHAT THE FORM POSTS does not change when the wizard loses its empty
 * Generation Settings step.
 *
 * The approved plan removes a step that held no inputs, groups Step 1, and adds a summary to Validation &
 * Preview. None of that may change what `openLeaveYearAction` receives, because that action is the one route
 * from a browser to the grant sweep and it reads the posted fields by name (app/admin/actions.ts: `year`,
 * `leaveTypeIds`, `targetMode`, the criteria fields, `employmentIds`, `employmentIdsRaw`).
 *
 * So this file fills the wizard the way an administrator would, submits it, and compares the FormData the
 * action receives — entry by entry, in order — with a list WRITTEN OUT BY HAND under those field names. The
 * expected lists are not derived from the component: a new field (a "prorate leavers" switch, a "generate
 * until month" select), a renamed field or a dropped field fails here.
 *
 * It was committed and run green against the five-step wizard first, then left unchanged for the four-step
 * one; the same file passing on both sides is the evidence that the payload is today's (run ids in the PR).
 * It therefore drives the flow only through controls both versions have: the year select, the two pickers,
 * the radio, the paste box, the Process step button and the Generate button.
 *
 * Fictional data only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { GenerateForm } from '../components/leave/generate-form';
import type { CriteriaSection } from '../core/org-criteria-form';
import type { LeaveGenerationResult } from '../core/leave-generation';

const L = messages.admin.leave;

const leaveTypes = [
  { value: 'lt-annual', label: 'Annual Leave' },
  { value: 'lt-sick', label: 'Sick Leave' },
];

const employees = [
  { id: 'emp-1', name: 'Irwin Tan', employeeCode: 'EMP-0008' },
  { id: 'emp-2', name: 'Nadia Rahim', employeeCode: 'EMP-0011' },
];

const criteriaSections: CriteriaSection[] = [
  {
    key: 'company',
    title: 'Company Information',
    fields: [
      { name: 'companyIds', label: 'Company', kind: 'multi', options: [{ value: 'c1', label: 'Fictional Sdn Bhd' }] },
      {
        name: 'departmentIds',
        label: 'Department',
        kind: 'multi',
        options: [
          { value: 'd1', label: 'Finance' },
          { value: 'd2', label: 'Warehouse' },
        ],
      },
    ],
  },
  {
    key: 'service',
    title: 'Service Information',
    fields: [
      { name: 'hiredFrom', label: 'Hired on or after', kind: 'date' },
      { name: 'minYearsOfService', label: 'Years of service — at least', kind: 'number' },
    ],
  },
];

/** A rehearsal that reaches two people, so Process offers the Generate button. */
const result: LeaveGenerationResult = {
  year: 2026,
  employeesSelected: 2,
  employeesReached: 2,
  employeesPassed: 2,
  employeesFailed: 0,
  granted: 2,
  skipped: 0,
  forfeits: 0,
  lines: [],
  decidedBy: [],
  accrual: null,
  // 9e2b2778 (revision 2) — the two people the rehearsal reaches, both granted.
  employees: [
    { employmentId: 'emp-a', name: 'Employee A', employeeCode: null, status: 'granted', days: 12, notIncluded: null },
    { employmentId: 'emp-b', name: 'Employee B', employeeCode: null, status: 'granted', days: 12, notIncluded: null },
  ],
  employeesNotIncluded: 0,
};

const preview = vi.fn(async () => result);
const action = vi.fn(async (_data: FormData) => {});

function mount() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <GenerateForm
        action={action}
        previewAction={preview}
        years={[2025, 2026, 2027]}
        defaultYear={2026}
        leaveTypes={leaveTypes}
        criteriaSections={criteriaSections}
        employees={employees}
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  preview.mockClear();
  action.mockClear();
});

/** What the server action receives, in order. No field here is a file. */
const posted = (data: FormData): [string, string][] =>
  [...data.entries()].map(([name, value]) => [name, typeof value === 'string' ? value : `file:${value.name}`]);

/** Walk to Process, wait for its Generate button, submit the one form, and return what the action got. */
async function submitFromProcess(user: ReturnType<typeof userEvent.setup>): Promise<[string, string][]> {
  await waitFor(() => expect(preview).toHaveBeenCalled());
  await user.click(screen.getByRole('button', { name: L.generateStepProcess }));
  const generate = await screen.findByRole('button', { name: L.generateButton });
  fireEvent.submit(generate.closest('form')!);
  await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
  return posted(action.mock.calls[0][0]);
}

describe('9e2b2778 · the posted form is the same fields, values and order as before', () => {
  it('BY CRITERIA: year, two leave types, a department and a hire date post exactly these entries', async () => {
    const user = userEvent.setup();
    const { container } = mount();

    await user.selectOptions(screen.getByRole('combobox'), '2025');
    const typePicker = screen.getByRole('button', { name: L.adjustmentsStepTypes });
    await user.click(typePicker);
    await user.click(screen.getByRole('checkbox', { name: 'Annual Leave' }));
    await user.click(screen.getByRole('checkbox', { name: 'Sick Leave' }));
    await user.click(typePicker);

    const departmentPicker = screen.getByRole('button', { name: 'Department' });
    await user.click(departmentPicker);
    await user.click(screen.getByRole('checkbox', { name: 'Finance' }));
    await user.click(departmentPicker);
    fireEvent.change(container.querySelector('input[name="hiredFrom"]')!, { target: { value: '2020-01-01' } });

    expect(await submitFromProcess(user)).toEqual([
      ['year', '2025'],
      ['leaveTypeIds', 'lt-annual'],
      ['leaveTypeIds', 'lt-sick'],
      ['targetMode', 'criteria'],
      ['targetModeRadio', 'on'],
      ['departmentIds', 'd1'],
      ['hiredFrom', '2020-01-01'],
      ['minYearsOfService', ''],
    ]);
  });

  it('PICK INDIVIDUALLY: one picked employee and one pasted Employee ID post exactly these entries', async () => {
    const user = userEvent.setup();
    const { container } = mount();

    await user.click(screen.getByRole('radio', { name: L.adjustmentsByIndividual }));
    await user.click(screen.getByRole('checkbox', { name: 'Nadia Rahim · EMP-0011' }));
    await user.type(container.querySelector('textarea[name="employmentIdsRaw"]')!, 'EMP-0008');

    // No leave type picked and the default year: the unscoped run the old bare Generate button made.
    expect(await submitFromProcess(user)).toEqual([
      ['year', '2026'],
      ['targetMode', 'individual'],
      ['targetModeRadio', 'on'],
      ['employmentIds', 'emp-2'],
      ['employmentIdsRaw', 'EMP-0008'],
    ]);
  });
});
