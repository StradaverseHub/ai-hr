/**
 * 30c294cc — Generate Entitlement step ②: the Live count panel, Clear all filters, "N in use" on each filter
 * section, the picked count, and the stale-response sequence guard. Screen only: every figure checked here
 * comes from the ONE dry run the screen already asks for (`previewAction`), and nothing posted changes.
 *
 * Pinned (the approved plan's test list):
 *   · a late OLDER preview answer does not overwrite a newer one; the summary and numbers come from the same request;
 *   · panel figures equal step ③'s tiles for the same answer (matched = Selected; new = status 'granted');
 *   · 0 matches shows 0 and the pane's existing "nobody selected" copy;
 *   · no leave type chosen: the panel says the number covers every configured type (see the PR: the engine
 *     reads an empty choice as "all types", so the plan's "choose leave types" prompt would contradict step ①);
 *   · Clear all filters empties every criteria field, keeps year and leave types, and triggers ONE preview;
 *   · section "in use" counts follow the fields, including a value inside a closed section;
 *   · Pick individually: the picked count; Select all shown, Clear and the paste box unchanged;
 *   · the posted form after Clear all filters is the hand-written field list (no new field, same order).
 *
 * Fictional data only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { GenerateForm } from '../components/leave/generate-form';
import type { CriteriaSection } from '../core/org-criteria-form';
import type { LeaveGenerationEmployee, LeaveGenerationResult } from '../core/leave-generation';

const L = messages.admin.leave as unknown as Record<string, string>;

const leaveTypes = [
  { value: 'lt-annual', label: 'Annual Leave' },
  { value: 'lt-sick', label: 'Sick Leave' },
];

const employees = [
  { id: 'emp-1', name: 'Irwin Tan', employeeCode: 'EMP-0008' },
  { id: 'emp-2', name: 'Nadia Rahim', employeeCode: 'EMP-0011' },
  { id: 'emp-3', name: 'Daniel Lee', employeeCode: 'EMP-0005' },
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

const person = (n: number, status: LeaveGenerationEmployee['status']): LeaveGenerationEmployee => ({
  employmentId: `e-${n}`,
  name: `Employee ${n}`,
  employeeCode: `EMP-9${String(n).padStart(3, '0')}`,
  status,
  days: status === 'granted' ? 12 : 0,
  notIncluded: status === 'not_included' ? { reason: 'joined_after_year', hiredOn: '2027-02-01', terminatedOn: null } : null,
});

/** A rehearsal over `people`, with the service's own counters consistent with the list. */
const answerOf = (people: LeaveGenerationEmployee[]): LeaveGenerationResult => {
  const passed = people.filter((e) => e.status === 'granted' || e.status === 'already_granted').length;
  const failed = people.filter((e) => e.status === 'not_granted').length;
  const notIncluded = people.filter((e) => e.status === 'not_included').length;
  return {
    year: 2026,
    employeesSelected: people.length,
    employeesReached: passed + failed,
    employeesPassed: passed,
    employeesFailed: failed,
    granted: people.filter((e) => e.status === 'granted').length,
    skipped: 0,
    forfeits: 0,
    lines: [],
    decidedBy: [],
    accrual: null,
    employees: people,
    employeesNotIncluded: notIncluded,
  };
};

/** Four people, one of each verdict: matched 4, new entitlement 1, the other 3 named at step ③. */
const mixed = answerOf([person(1, 'granted'), person(2, 'already_granted'), person(3, 'not_granted'), person(4, 'not_included')]);

type Payload = Parameters<Parameters<typeof GenerateForm>[0]['previewAction']>[0];
let payloads: Payload[] = [];
let answer: LeaveGenerationResult = mixed;
const preview = vi.fn(async (p: Payload) => {
  payloads.push(p);
  return answer;
});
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
  payloads = [];
  answer = mixed;
});

const panel = () => screen.getByRole('region', { name: L.generateLiveTitle });
const primary = () => within(panel()).getByTestId('generate-live-primary').textContent;
const newCount = () => within(panel()).getByTestId('generate-live-new').textContent;
const summaryLines = () => [...panel().querySelectorAll('[data-testid="generate-live-summary"] > li')].map((li) => li.textContent);
const inUse = (key: string) => screen.getByTestId(`generate-section-in-use-${key}`).textContent;
const rightPane = () => screen.getByRole('complementary', { name: /Selected employees/ });
const lastPayload = () => payloads[payloads.length - 1];

async function pickDepartment(user: ReturnType<typeof userEvent.setup>, label: string) {
  const picker = screen.getByRole('button', { name: 'Department' });
  await user.click(picker);
  await user.click(screen.getByRole('checkbox', { name: label }));
  await user.click(picker);
}

async function pickLeaveType(user: ReturnType<typeof userEvent.setup>, label: string) {
  const picker = screen.getByRole('button', { name: L.adjustmentsStepTypes });
  await user.click(picker);
  await user.click(screen.getByRole('checkbox', { name: label }));
  await user.click(picker);
}

describe('30c294cc · the Live count panel', () => {
  it('shows matched and new-entitlement figures equal to step ③’s tiles, and names the rest', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    await user.click(screen.getByRole('button', { name: L.generateStepWho }));
    await waitFor(() => expect(primary()).toBe('4'));
    expect(within(panel()).getByText(L.generateLiveMatched)).toBeTruthy();
    expect(newCount()).toBe('1');
    // The expected values are independent of the component: one 'granted' person of four.
    expect(within(panel()).getByTestId('generate-live-other').textContent).toBe(
      '3 others are named at Validation & Preview, with the reason.',
    );
    expect(within(panel()).getByText(L.generateLiveNote)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: L.generateStepValidate }));
    const tiles = container.querySelector('form > section:nth-of-type(3) [data-testid="generate-validation-tiles"]')!;
    const selectedTile = [...tiles.querySelectorAll(':scope > div')].find((d) => d.querySelector('dt')?.textContent === L.generateValidationSelected);
    expect(selectedTile?.querySelector('dd')?.textContent).toBe(primary());
    expect(mixed.employees.filter((e) => e.status === 'granted')).toHaveLength(Number(newCount()));
  });

  it('0 matches shows 0 and the pane’s existing “nobody selected” copy', async () => {
    answer = answerOf([]);
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('button', { name: L.generateStepWho }));
    await waitFor(() => expect(primary()).toBe('0'));
    expect(newCount()).toBe('0');
    expect(within(panel()).queryByTestId('generate-live-other')).toBeNull();
    expect(within(rightPane()).getByText(L.generateSelectedNone)).toBeTruthy();
  });

  it('no leave type chosen: the panel says the number covers every configured type; choosing one removes that line', async () => {
    const user = userEvent.setup();
    mount();
    await waitFor(() => expect(primary()).toBe('4'));
    expect(within(panel()).getByTestId('generate-live-all-types').textContent).toBe(L.generateLiveAllTypes);

    await pickLeaveType(user, 'Annual Leave');
    await waitFor(() => expect(lastPayload()?.leaveTypeIds).toEqual(['lt-annual']));
    await waitFor(() => expect(within(panel()).queryByTestId('generate-live-all-types')).toBeNull());
  });

  it('a failed preview says so in the panel and shows no figure', async () => {
    preview.mockRejectedValueOnce(new Error('boom'));
    mount();
    await waitFor(() => expect(within(panel()).getByText(L.generateMatchedUnknown)).toBeTruthy());
    expect(primary()).toBe('—');
    expect(newCount()).toBe('—');
    expect(within(panel()).queryByText(L.adjustmentsMatchedPending)).toBeNull();
  });

  it('filters in use counts FILTERS, not values, and the summary lists each with its values', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    await waitFor(() => expect(within(panel()).getByTestId('generate-live-filters').textContent).toBe('No filters in use'));
    expect(summaryLines()).toEqual([]);

    await pickDepartment(user, 'Finance');
    await pickDepartment(user, 'Warehouse');
    fireEvent.change(container.querySelector('input[name="hiredFrom"]')!, { target: { value: '2020-01-01' } });
    await waitFor(() => expect(lastPayload()?.criteria).toEqual({ departmentIds: ['d1', 'd2'], hiredFrom: '2020-01-01' }));
    // Two departments ticked are ONE filter (D2).
    await waitFor(() => expect(within(panel()).getByTestId('generate-live-filters').textContent).toBe('2 filters in use'));
    expect(summaryLines()).toEqual(['Department: Finance, Warehouse', 'Hired on or after: 01-Jan-2020']);
  });
});

describe('30c294cc · the sequence guard', () => {
  it('a late OLDER answer does not overwrite a newer one; summary and numbers stay from the newer request', async () => {
    const waiting: { p: Payload; resolve: (r: LeaveGenerationResult) => void }[] = [];
    preview.mockImplementation(
      (p: Payload) =>
        new Promise<LeaveGenerationResult>((resolve) => {
          payloads.push(p);
          waiting.push({ p, resolve });
        }),
    );
    try {
      const user = userEvent.setup();
      const { container } = mount();
      await waitFor(() => expect(waiting).toHaveLength(1)); // the mount request: no filters

      await pickDepartment(user, 'Finance');
      await waitFor(() => expect(waiting).toHaveLength(2)); // the newer request: Department = Finance
      expect(waiting[1].p.criteria).toEqual({ departmentIds: ['d1'] });

      // The NEWER answer arrives first, then the OLDER, slower one. The older one must be dropped whole:
      // without the guard it is applied last and the panel would read 5 beside "Department: Finance".
      waiting[1].resolve(answerOf([person(1, 'granted'), person(2, 'granted')]));
      await new Promise((r) => setTimeout(r, 50));
      waiting[0].resolve(answerOf([person(1, 'granted'), person(2, 'granted'), person(3, 'granted'), person(4, 'granted'), person(5, 'granted')]));
      await waitFor(() => expect(within(panel()).queryByText(L.adjustmentsMatchedPending)).toBeNull());
      await new Promise((r) => setTimeout(r, 50));
      expect(primary()).toBe('2');
      expect(newCount()).toBe('2');
      expect(summaryLines()).toEqual(['Department: Finance']);

      // Step ③ shows the same request: its summary names Finance and its tile counts 2.
      await user.click(screen.getByRole('button', { name: L.generateStepValidate }));
      const tiles = container.querySelector('form > section:nth-of-type(3) [data-testid="generate-validation-tiles"]')!;
      expect(tiles.querySelector(':scope > div dd')?.textContent).toBe('2');
      expect(container.querySelector('form > section:nth-of-type(3)')!.textContent).toContain('Department: Finance');
    } finally {
      preview.mockReset();
      preview.mockImplementation(async (p: Payload) => {
        payloads.push(p);
        return answer;
      });
    }
  });
});

describe('30c294cc · Clear all filters and the section headings', () => {
  it('section headings count fields with a value, including one inside a closed section', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    await waitFor(() => expect(preview).toHaveBeenCalled());
    expect(inUse('company')).toBe('none in use');
    expect(inUse('service')).toBe('none in use');
    // The service section starts CLOSED (only the first section opens).
    expect((container.querySelectorAll('details')[1] as HTMLDetailsElement).open).toBe(false);

    await pickDepartment(user, 'Finance');
    await pickDepartment(user, 'Warehouse');
    await waitFor(() => expect(inUse('company')).toBe('1 in use'));
    fireEvent.change(container.querySelector('input[name="hiredFrom"]')!, { target: { value: '2020-01-01' } });
    fireEvent.change(container.querySelector('input[name="minYearsOfService"]')!, { target: { value: '3' } });
    await waitFor(() => expect(inUse('service')).toBe('2 in use'));
    expect(inUse('company')).toBe('1 in use');
  });

  it('empties every criteria field, keeps year and leave types, and triggers exactly one preview', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    await user.selectOptions(screen.getByRole('combobox'), '2025');
    await pickLeaveType(user, 'Annual Leave');
    await pickDepartment(user, 'Finance');
    fireEvent.change(container.querySelector('input[name="hiredFrom"]')!, { target: { value: '2020-01-01' } });
    fireEvent.change(container.querySelector('input[name="minYearsOfService"]')!, { target: { value: '3' } });
    await waitFor(() =>
      expect(lastPayload()?.criteria).toEqual({ departmentIds: ['d1'], hiredFrom: '2020-01-01', minYearsOfService: '3' }),
    );
    await new Promise((r) => setTimeout(r, 400));
    const before = preview.mock.calls.length;

    await user.click(screen.getByRole('button', { name: L.generateClearAllFilters }));
    await waitFor(() => expect(preview.mock.calls.length).toBe(before + 1));
    expect(lastPayload()).toMatchObject({ year: 2025, leaveTypeIds: ['lt-annual'], targetMode: 'criteria', criteria: {} });
    // Exactly one: nothing else fires once the debounce has settled.
    await new Promise((r) => setTimeout(r, 400));
    expect(preview.mock.calls.length).toBe(before + 1);

    expect(container.querySelectorAll('input[type="hidden"][name="departmentIds"]')).toHaveLength(0);
    expect((container.querySelector('input[name="hiredFrom"]') as HTMLInputElement).value).toBe('');
    expect((container.querySelector('input[name="minYearsOfService"]') as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('2025');
    expect([...container.querySelectorAll('input[type="hidden"][name="leaveTypeIds"]')].map((el) => (el as HTMLInputElement).value)).toEqual([
      'lt-annual',
    ]);
    await waitFor(() => expect(inUse('company')).toBe('none in use'));
    expect(inUse('service')).toBe('none in use');
    expect(screen.getByText(L.generateEveryoneWarning)).toBeTruthy();
  });

  it('the posted form after Clear all filters is exactly the hand-written field list', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    await pickLeaveType(user, 'Sick Leave');
    await pickDepartment(user, 'Finance');
    fireEvent.change(container.querySelector('input[name="hiredFrom"]')!, { target: { value: '2020-01-01' } });
    await user.click(screen.getByRole('button', { name: L.generateClearAllFilters }));
    await waitFor(() => expect(lastPayload()?.criteria).toEqual({}));

    await user.click(screen.getByRole('button', { name: L.generateStepProcess }));
    const generate = await screen.findByRole('button', { name: L.generateButton });
    fireEvent.submit(generate.closest('form')!);
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
    const data = action.mock.calls[0][0];
    expect([...data.entries()].map(([k, v]) => [k, String(v)])).toEqual([
      ['year', '2026'],
      ['leaveTypeIds', 'lt-sick'],
      ['targetMode', 'criteria'],
      ['targetModeRadio', 'on'],
      ['hiredFrom', ''],
      ['minYearsOfService', ''],
    ]);
  });
});

describe('30c294cc · Pick individually', () => {
  it('the panel shows how many are picked; Select all shown, Clear and the paste box are unchanged', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    await user.click(screen.getByRole('button', { name: L.generateStepWho }));
    await user.click(screen.getByRole('radio', { name: L.adjustmentsByIndividual }));
    expect(within(panel()).getByText(L.generateLivePicked)).toBeTruthy();
    expect(primary()).toBe('0');
    // No filters in Pick individually, so no filter summary either.
    expect(within(panel()).queryByTestId('generate-live-filters')).toBeNull();

    await user.click(screen.getByRole('checkbox', { name: 'Nadia Rahim · EMP-0011' }));
    expect(primary()).toBe('1');
    await user.type(container.querySelector('textarea[name="employmentIdsRaw"]')!, 'EMP-0008');
    expect(primary()).toBe('2');
    await waitFor(() => expect(lastPayload()?.employmentIds).toEqual(['emp-2', 'emp-1']));

    await user.type(screen.getByPlaceholderText(L.generateEmployeeSearchPlaceholder), 'Lee');
    await user.click(screen.getByRole('button', { name: L.generateSelectAllShown }));
    expect(primary()).toBe('3');
    await user.click(screen.getByRole('button', { name: L.generateClearPicked }));
    // Clear empties the ticks only; the pasted employee is still picked, as before this change.
    expect(primary()).toBe('1');
    expect((container.querySelector('textarea[name="employmentIdsRaw"]') as HTMLTextAreaElement).value).toBe('EMP-0008');
  });
});
