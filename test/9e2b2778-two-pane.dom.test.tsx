/**
 * 9e2b2778 (revision 2) — STEP ② TWO PANES AND STEP ③ RESULTS BY EMPLOYEE, rendered and driven.
 *
 * Pinned here (the plan's test list):
 *   · picking, removing from the right pane, Clear all and paste all post the SAME `employmentIds` /
 *     `employmentIdsRaw` the form always posted for the same choice;
 *   · By criteria: the right pane lists exactly `preview.employees`, read only;
 *   · step ③: four tiles that add up, the filter, not granted first, a reason per leave type with its fix link;
 *   · step ④: "N employees will not be granted" when N > 0, and nothing when N = 0.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';
import { GenerateForm } from '../components/leave/generate-form';
import type { LeaveGenerationLine, LeaveGenerationResult } from '../core/leave-generation';

const L = messages.admin.leave as unknown as Record<string, string>;

const IRWIN = '11111111-1111-4111-8111-111111111111';
const NADIA = '22222222-2222-4222-8222-222222222222';
const DANIEL = '33333333-3333-4333-8333-333333333333';
const employees = [
  { id: DANIEL, name: 'Daniel Tan', employeeCode: 'EMP-0005' },
  { id: IRWIN, name: 'Irwin Tan', employeeCode: 'EMP-0008' },
  { id: NADIA, name: 'Nadia Rahim', employeeCode: null },
];

const line = (over: Partial<LeaveGenerationLine>): LeaveGenerationLine => ({
  employmentId: IRWIN,
  employeeName: 'Irwin Tan',
  leaveTypeId: 'lt-annual',
  leaveTypeName: 'Annual Leave',
  outcome: 'granted',
  days: 12,
  carry: 0,
  forfeit: 0,
  belowStatutoryFloor: false,
  earnedMethodNotAnnualLeave: false,
  earnedAccrual: null,
  ...over,
});

/** The service's answer for "everyone": Irwin granted (and not eligible for Maternity), Daniel no band, Nadia not included. */
const everyone: LeaveGenerationResult = {
  year: 2026,
  employeesSelected: 2,
  employeesReached: 2,
  employeesPassed: 1,
  employeesFailed: 1,
  granted: 1,
  skipped: 0,
  forfeits: 0,
  lines: [
    line({}),
    line({ leaveTypeId: 'lt-mat', leaveTypeName: 'Maternity Leave', outcome: 'not_eligible', days: 0 }),
    line({ employmentId: DANIEL, employeeName: 'Daniel Tan', outcome: 'no_entitlement', days: 0, noEntitlementDetail: 'no_band' }),
  ],
  decidedBy: [],
  accrual: null,
  employees: [
    { employmentId: IRWIN, name: 'Irwin Tan', employeeCode: 'EMP-0008', status: 'granted', days: 12, notIncluded: null },
    { employmentId: DANIEL, name: 'Daniel Tan', employeeCode: 'EMP-0005', status: 'not_granted', days: 0, notIncluded: null },
    {
      employmentId: NADIA,
      name: 'Nadia Rahim',
      employeeCode: null,
      status: 'not_included',
      days: 0,
      notIncluded: { reason: 'joined_after_year', hiredOn: '2027-02-01', terminatedOn: null },
    },
  ],
  employeesNotIncluded: 1,
};

const allGranted: LeaveGenerationResult = {
  ...everyone,
  employeesPassed: 1,
  employeesFailed: 0,
  employeesNotIncluded: 0,
  lines: [line({})],
  employees: [everyone.employees[0]],
};

let payloads: Parameters<Parameters<typeof GenerateForm>[0]['previewAction']>[0][] = [];
let answer: LeaveGenerationResult = everyone;
const preview = vi.fn(async (p: (typeof payloads)[number]) => {
  payloads.push(p);
  return answer;
});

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
  payloads = [];
  answer = everyone;
});

const rightPane = () => screen.getByRole('complementary', { name: /Selected employees/ });
const rightRows = () => [...rightPane().querySelectorAll('ul > li')].map((li) => li.querySelector('span')?.textContent);
const posted = (container: HTMLElement) =>
  [...container.querySelectorAll('input[type="hidden"][name="employmentIds"]')].map((el) => (el as HTMLInputElement).value).sort();
const pasteBox = () => document.querySelector('textarea[name="employmentIdsRaw"]') as HTMLTextAreaElement;
const lastPayload = () => payloads[payloads.length - 1];

async function openPickIndividually(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: L.generateStepWho }));
  await user.click(screen.getByRole('radio', { name: L.adjustmentsByIndividual }));
}

describe('9e2b2778 r2 · step ② two panes — Pick individually', () => {
  it('the chosen employees are always listed on the right, with a count, and removing one there unticks it on the left', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    await openPickIndividually(user);
    expect(within(rightPane()).getByText(L.generateSelectedNone)).toBeTruthy();

    await user.click(screen.getByRole('checkbox', { name: 'Irwin Tan · EMP-0008' }));
    await user.click(screen.getByRole('checkbox', { name: 'Nadia Rahim' }));
    expect(within(rightPane()).getByText('Selected employees (2)')).toBeTruthy();
    expect(rightRows()).toEqual(['Irwin Tan · EMP-0008', 'Nadia Rahim']);
    expect(posted(container)).toEqual([IRWIN, NADIA].sort());

    await user.click(within(rightPane()).getByRole('button', { name: 'Remove Irwin Tan · EMP-0008' }));
    expect(rightRows()).toEqual(['Nadia Rahim']);
    expect((screen.getByRole('checkbox', { name: 'Irwin Tan · EMP-0008' }) as HTMLInputElement).checked).toBe(false);
    expect(posted(container)).toEqual([NADIA]);
    await waitFor(() => expect(lastPayload()?.employmentIds).toEqual([NADIA]));
  });

  it('Select all shown takes the search’s matches only; Clear empties the picks', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    await openPickIndividually(user);
    await user.type(screen.getByPlaceholderText(L.generateEmployeeSearchPlaceholder), 'Tan');
    await user.click(screen.getByRole('button', { name: L.generateSelectAllShown }));
    expect(posted(container)).toEqual([DANIEL, IRWIN].sort());
    await user.click(screen.getByRole('button', { name: L.generateClearPicked }));
    expect(posted(container)).toEqual([]);
  });

  it('pasted employees are listed too (marked Pasted, removed from the box); unread references are named in red; Clear all clears both doors', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    await openPickIndividually(user);
    await user.click(screen.getByRole('checkbox', { name: 'Nadia Rahim' }));
    await user.type(pasteBox(), 'EMP-0008, ghost-ref');

    expect(rightRows()).toEqual(['Nadia Rahim', 'Irwin Tan · EMP-0008']);
    expect(within(rightPane()).getByText(L.generateSelectedFromPaste)).toBeTruthy();
    expect(within(rightPane()).queryByRole('button', { name: 'Remove Irwin Tan · EMP-0008' })).toBeNull();
    expect(rightPane().textContent).toContain(L.generatePasteUnmatched.replace('{list}', 'ghost-ref'));
    // The SAME merged list goes to the server as before this change: picked first, then pasted.
    await waitFor(() => expect(lastPayload()?.employmentIds).toEqual([NADIA, IRWIN, 'ghost-ref']));

    await user.click(within(rightPane()).getByRole('button', { name: L.generateSelectedClearAll }));
    expect(posted(container)).toEqual([]);
    expect(pasteBox().value).toBe('');
    expect(within(rightPane()).getByText(L.generateSelectedNone)).toBeTruthy();
    await waitFor(() => expect(lastPayload()?.employmentIds).toEqual([]));
  });

  it('the search boxes and the tick boxes post nothing of their own', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    await openPickIndividually(user);
    for (const el of container.querySelectorAll('input[type="search"], input[type="checkbox"]')) {
      expect(el.getAttribute('name')).toBeNull();
    }
  });
});

describe('9e2b2778 r2 · step ② two panes — By criteria', () => {
  it('the right pane lists exactly the employees the server says the criteria match, read only', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('button', { name: L.generateStepWho }));
    await waitFor(() => expect(within(rightPane()).getByText('Selected employees (3)')).toBeTruthy());
    expect(rightRows()).toEqual(['Irwin Tan · EMP-0008', 'Daniel Tan · EMP-0005', 'Nadia Rahim']);
    expect(within(rightPane()).queryAllByRole('button')).toEqual([]);
    expect(within(rightPane()).getByText(L.generateSelectedByCriteria)).toBeTruthy();
  });

  it('a failed preview says so in the pane rather than listing anybody', async () => {
    preview.mockRejectedValueOnce(new Error('boom'));
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('button', { name: L.generateStepWho }));
    await waitFor(() => expect(within(rightPane()).getByText(L.generateMatchedUnknown)).toBeTruthy());
    expect(rightPane().querySelectorAll('ul > li')).toHaveLength(0);
  });
});

describe('9e2b2778 r2 · step ③ results by employee, step ④ the not-granted line', () => {
  it('tiles add up; not granted and not included come first; each reason names the type, says why and links the fix', async () => {
    const user = userEvent.setup();
    const { container } = mount();
    await waitFor(() => expect(preview).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: L.generateStepValidate }));

    const tiles = container.querySelector('form > section:nth-of-type(3) [data-testid="generate-validation-tiles"]')!;
    const pairs = [...tiles.querySelectorAll(':scope > div')].map((d) => [d.querySelector('dt')?.textContent, d.querySelector('dd')?.textContent]);
    expect(pairs).toEqual([
      [L.generateValidationSelected, '3'],
      [L.generateValidationPassed, '1'],
      [L.generateValidationNotGranted, '1'],
      [L.generateValidationNotIncluded, '1'],
    ]);

    const list = screen.getByRole('list', { name: L.generateResultsTitle });
    const rows = [...list.querySelectorAll(':scope > li')];
    expect(rows.map((r) => r.getAttribute('data-status'))).toEqual(['not_granted', 'not_included', 'granted']);
    // Daniel: no band, with the entitlement tables link.
    expect(rows[0].textContent).toContain(`Annual Leave: ${L.generateReason_no_band}`);
    expect(within(rows[0] as HTMLElement).getByRole('link', { name: L.generateResultFix }).getAttribute('href')).toBe(
      '/admin/leave-config/entitlement-tables',
    );
    // Nadia: not included, with the date in the house format and the year.
    expect(rows[1].textContent).toContain(
      L.generateNotIncluded_joined_after_year.replace('{date}', '01-Feb-2027').replace('{year}', '2026'),
    );
    // Irwin: granted 12 days, and Maternity's reason under him.
    expect(rows[2].textContent).toContain(L.generateResultStatus_granted.replace('{days}', '12'));
    expect(rows[2].textContent).toContain(`Maternity Leave: ${L.generateOutcome_not_eligible}`);

    await user.click(screen.getByRole('button', { name: L.generateResultsFilter_not_included.replace('{count}', '1') }));
    expect([...list.querySelectorAll(':scope > li')].map((r) => r.getAttribute('data-status'))).toEqual(['not_included']);
    await user.click(screen.getByRole('button', { name: L.generateResultsFilter_granted.replace('{count}', '1') }));
    expect(
      [...screen.getByRole('list', { name: L.generateResultsTitle }).querySelectorAll(':scope > li')].map((r) => r.getAttribute('data-status')),
    ).toEqual(['granted']);

    await user.click(screen.getByRole('button', { name: L.generateStepProcess }));
    const notGranted = container.querySelector('[data-testid="generate-process-not-granted"]');
    expect(notGranted?.textContent).toContain('2 employees will not be granted');
  });

  it('when everybody is granted, step ③ says so and step ④ adds no warning', async () => {
    answer = allGranted;
    const user = userEvent.setup();
    const { container } = mount();
    await waitFor(() => expect(preview).toHaveBeenCalled());
    await user.click(screen.getByRole('button', { name: L.generateStepValidate }));
    expect(screen.getByText(L.generateIssuesNone)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: L.generateStepProcess }));
    expect(container.querySelector('[data-testid="generate-process-not-granted"]')).toBeNull();
  });
});
