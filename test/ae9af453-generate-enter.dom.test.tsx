/**
 * ae9af453: GENERATE ENTITLEMENT, ENTER NEVER STARTS A RUN.
 *
 * The page is one form and its submit is a real entitlement run. The Generate button used to stay in the page while its
 * step was hidden, so Enter in "Hired on or after", or in the search box of a filter, pressed it. Here Enter is pressed in
 * every field of steps 1 and 2, in both selection methods, after the rehearsal has answered (which is when the button
 * exists): nothing may be posted. Then the button on the last step is pressed, and exactly one run is posted.
 *
 * user-event sends the form as a browser does: Enter in a box submits it when it holds a submit button, shown or not.
 * Fictional data only.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { GenerateForm } from '../components/leave/generate-form';
import type { CriteriaSection } from '../core/org-criteria-form';
import type { LeaveGenerationResult } from '../core/leave-generation';

const L = messages.admin.leave;

const criteriaSections: CriteriaSection[] = [
  {
    key: 'company',
    title: 'Company Information',
    fields: [{ name: 'departmentIds', label: 'Department', kind: 'multi', options: [{ value: 'd1', label: 'Finance' }, { value: 'd2', label: 'Warehouse' }] }],
  },
  {
    key: 'service',
    title: 'Service Information',
    fields: [
      { name: 'hiredFrom', label: 'Hired on or after', kind: 'date' },
      { name: 'minYearsOfService', label: 'Years of service, at least', kind: 'number' },
    ],
  },
];

const answer: LeaveGenerationResult = {
  year: 2026, employeesSelected: 1, employeesReached: 1, employeesPassed: 1, employeesFailed: 0, employeesNotIncluded: 0,
  granted: 1, skipped: 0, forfeits: 0, lines: [], decidedBy: [], accrual: null,
  employees: [{ employmentId: 'emp-1', name: 'Irwin Tan', employeeCode: 'EMP-0008', status: 'granted', days: 12, notIncluded: null }],
};
const preview = vi.fn(async () => answer);
const action = vi.fn(async (_data: FormData) => {});

async function mount() {
  const view = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <GenerateForm
        action={action}
        previewAction={preview}
        years={[2025, 2026]}
        defaultYear={2026}
        leaveTypes={[{ value: 'lt-annual', label: 'Annual Leave' }, { value: 'lt-sick', label: 'Sick Leave' }]}
        criteriaSections={criteriaSections}
        employees={[{ id: 'emp-1', name: 'Irwin Tan', employeeCode: 'EMP-0008' }]}
      />
    </NextIntlClientProvider>,
  );
  // The rehearsal has answered: from here on there is something to generate.
  await screen.findByRole('list', { name: L.generateResultsTitle });
  return view;
}

const isTextBox = (el: Element) => el instanceof HTMLInputElement && !['hidden', 'checkbox', 'radio'].includes(el.type);

beforeEach(() => {
  window.localStorage.clear();
  preview.mockClear();
  action.mockClear();
});

describe('ae9af453: Enter in a field posts nothing', () => {
  for (const [method, label] of [['by criteria', L.adjustmentsByCriteria], ['pick individually', L.adjustmentsByIndividual]] as const) {
    it(`steps 1 and 2, ${method}: every box, the year, and the search box of every list`, async () => {
      const user = userEvent.setup();
      const { container } = await mount();
      await user.click(screen.getByRole('radio', { name: label }));
      // The search box a list opens is not in the page until the list is open.
      for (const name of [L.adjustmentsStepTypes, ...(method === 'by criteria' ? ['Department'] : [])]) {
        const list = screen.getByRole('button', { name });
        await user.click(list);
        const search = list.parentElement!.querySelector<HTMLInputElement>('input[type="search"]')!;
        await user.type(search, 'a{Enter}');
        expect(action, `the search box of ${name}`).not.toHaveBeenCalled();
        await user.keyboard('{Escape}');
      }
      const fields = [...container.querySelectorAll<HTMLElement>('form input, form select')].filter(
        (el) => isTextBox(el) || el instanceof HTMLSelectElement || (el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type)),
      );
      expect(fields.length, 'non-vacuous').toBeGreaterThan(3);
      for (const field of fields) {
        if (field.matches(':disabled')) continue;
        field.focus();
        expect(document.activeElement).toBe(field);
        await user.keyboard('{Enter}');
        expect(action, `${field.getAttribute('name') ?? field.getAttribute('aria-label') ?? field.outerHTML}`).not.toHaveBeenCalled();
      }
    });
  }

  it('the Generate button is in the page only on the last step, and pressing it posts one run', async () => {
    const user = userEvent.setup();
    const { container } = await mount();
    const submits = () => container.querySelectorAll('button:not([type="button"]), input[type="submit"]').length;
    for (const step of [L.generateStepTypes, L.generateStepWho, L.generateStepValidate]) {
      await user.click(screen.getByRole('button', { name: step }));
      expect(submits(), step).toBe(0);
    }
    await user.click(screen.getByRole('button', { name: L.generateStepProcess }));
    expect(submits()).toBe(1);
    await user.click(screen.getByRole('button', { name: L.generateButton }));
    await waitFor(() => expect(action).toHaveBeenCalledTimes(1));
  });
});
