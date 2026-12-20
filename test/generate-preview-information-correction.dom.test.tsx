/**
 * Generate Entitlement — the screen side of an employee whose records had an information-only correction dated after
 * 1 January. The preview names them (reason 'information_correction_review') instead of failing; the screen must:
 *   · list the rest of the selection in step ② (never "We could not work out who this covers");
 *   · say in step ③ who needs review and why, and give the reason on their row;
 *   · keep Process off in step ④ with the same sentence, because the run would refuse the whole selection.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { GenerateForm } from '../components/leave/generate-form';
import type { LeaveGenerationResult } from '../core/leave-generation';

const L = messages.admin.leave as unknown as Record<string, string>;

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const employees = [
  { id: ALICE, name: 'Alice Clean', employeeCode: 'EMP-0001' },
  { id: BOB, name: 'Bob Corrected', employeeCode: 'EMP-0002' },
];

const answer: LeaveGenerationResult = {
  year: 2026,
  employeesSelected: 2,
  employeesReached: 1,
  employeesPassed: 1,
  employeesFailed: 0,
  granted: 1,
  skipped: 0,
  forfeits: 0,
  lines: [
    {
      employmentId: ALICE,
      employeeName: 'Alice Clean',
      leaveTypeId: 'lt-annual',
      leaveTypeName: 'Annual Leave',
      outcome: 'granted',
      days: 12,
      carry: 0,
      forfeit: 0,
      belowStatutoryFloor: false,
      earnedMethodNotAnnualLeave: false,
      earnedAccrual: null,
    },
  ],
  decidedBy: [],
  accrual: null,
  employees: [
    { employmentId: ALICE, name: 'Alice Clean', employeeCode: 'EMP-0001', status: 'granted', days: 12, notIncluded: null },
    {
      employmentId: BOB,
      name: 'Bob Corrected',
      employeeCode: 'EMP-0002',
      status: 'not_included',
      days: 0,
      notIncluded: { reason: 'information_correction_review', hiredOn: '2020-01-01', terminatedOn: null },
    },
  ],
  employeesNotIncluded: 1,
};

const preview = vi.fn(async () => answer);

function mount() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <GenerateForm
        action={() => {}}
        previewAction={preview}
        years={[2026]}
        defaultYear={2026}
        leaveTypes={[{ value: 'lt-annual', label: 'Annual Leave' }]}
        criteriaSections={[]}
        employees={employees}
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  preview.mockClear();
});

const notice =
  '1 employee needs review before 2026 entitlement can be generated: Bob Corrected (EMP-0002). Their records were corrected with an effective date after 1 January 2026.';

describe('Generate Entitlement · an employee needing review after an information-only correction', () => {
  it('step ② lists the selection instead of the generic failure sentence', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('button', { name: L.generateStepWho }));
    const pane = screen.getByRole('complementary', { name: /Selected employees/ });
    await waitFor(() => expect(within(pane).getByText('Selected employees (2)')).toBeTruthy());
    expect(pane.textContent).not.toContain(L.generateMatchedUnknown);
  });

  it('step ③ names who needs review and why; step ④ keeps Process off with the same sentence', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    await waitFor(() => expect(preview).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: L.generateStepValidate }));

    expect(container.querySelector('[data-testid="generate-needs-review"]')?.textContent).toContain(notice);
    const list = screen.getByRole('list', { name: L.generateResultsTitle });
    const bob = [...list.querySelectorAll(':scope > li')].find((li) => li.textContent?.includes('Bob Corrected'))!;
    expect(bob.getAttribute('data-status')).toBe('not_included');
    expect(bob.textContent).toContain(L.generateNotIncluded_information_correction_review.replaceAll('{year}', '2026'));

    await user.click(screen.getByRole('button', { name: L.generateStepProcess }));
    expect(container.querySelector('[data-testid="generate-process-needs-review"]')?.textContent).toContain(notice);
    expect(screen.queryByRole('button', { name: L.generateButton })).toBeNull();
  });
});
