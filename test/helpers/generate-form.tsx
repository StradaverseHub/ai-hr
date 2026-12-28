/**
 * THE GENERATE ENTITLEMENT FORM, mounted over a stubbed server (board ae9af453), for the DOM tests of the screen.
 *
 * The stub answers what the real actions answer: a rehearsal, a page of employees to pick from, and what a pasted list names.
 * It keeps every rehearsal question, so a test compares what the screen ASKED with what it shows and posts. Fictional data only.
 */
import type { ComponentProps } from 'react';
import { vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../../messages/en.json';
import type { ResolvePasted, SearchEmployees } from '../../components/employee-picker';
import { GenerateForm } from '../../components/leave/generate-form';
import type { GenerationQuestion } from '../../components/leave/generate-validation';
import type { LeaveGenerationEmployee, LeaveGenerationLine, LeaveGenerationResult } from '../../core/leave-generation';
import type { CriteriaSection } from '../../core/org-criteria-form';
import { matchesEmployeeSearch } from '../../lib/employee-search';
import type { EmployeePick } from '../../packs/leave/service';

/** The screen's words: its own, and those of the shared pieces it is made of. */
export const L = messages.admin.leave as unknown as Record<string, string>;
export const G = messages.admin.leaveGenerate;
export const PICKER = messages.components.employeePicker;
export const FILTER = messages.components.criteriaFilter;
export { messages };

/** The Malaysian day the screens are drawn on. */
export const TODAY = '2026-10-20';

export const leaveTypes = [
  { value: 'lt-annual', label: 'Annual Leave' },
  { value: 'lt-sick', label: 'Sick Leave' },
];

export const criteriaSections: CriteriaSection[] = [
  {
    key: 'company',
    title: 'Company Information',
    fields: [
      { name: 'companyIds', label: 'Company', kind: 'multi', options: [{ value: 'c1', label: 'Fictional Sdn Bhd' }] },
      { name: 'departmentIds', label: 'Department', kind: 'multi', options: [{ value: 'd1', label: 'Finance' }, { value: 'd2', label: 'Warehouse' }] },
    ],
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

/** The employees the picker finds, in name order as the server returns them. */
export const DANIEL = '33333333-3333-4333-8333-333333333333';
export const IRWIN = '11111111-1111-4111-8111-111111111111';
export const NADIA = '22222222-2222-4222-8222-222222222222';
export const people: EmployeePick[] = [
  { id: DANIEL, name: 'Daniel Tan', employeeCode: 'EMP-0005', position: 'Technician' },
  { id: IRWIN, name: 'Irwin Tan', employeeCode: 'EMP-0008', position: 'Payroll Executive' },
  { id: NADIA, name: 'Nadia Rahim', employeeCode: null, position: null },
];

/** One employee of a rehearsal. */
export const person = (n: number, status: LeaveGenerationEmployee['status'], over: Partial<LeaveGenerationEmployee> = {}): LeaveGenerationEmployee => ({
  employmentId: `e-${n}`,
  name: `Employee ${n}`,
  employeeCode: `EMP-${9000 + n}`,
  position: 'Technician',
  status,
  days: status === 'granted' ? 12 : 0,
  notIncluded: status === 'not_included' ? { reason: 'joined_after_year', hiredOn: '2027-02-01', terminatedOn: null } : null,
  ...over,
});

export const line = (over: Partial<LeaveGenerationLine> = {}): LeaveGenerationLine => ({
  employmentId: 'e-1',
  employeeName: 'Employee 1',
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

/** A rehearsal over these employees, with the service's own counters in step with the list. */
export function answerOf(employees: LeaveGenerationEmployee[], over: Partial<LeaveGenerationResult> = {}): LeaveGenerationResult {
  const count = (...statuses: LeaveGenerationEmployee['status'][]) => employees.filter((e) => statuses.includes(e.status)).length;
  const passed = count('granted', 'already_granted');
  const failed = count('not_granted');
  return {
    year: 2026,
    employeesSelected: employees.length,
    employeesReached: passed + failed,
    employeesPassed: passed,
    employeesFailed: failed,
    employeesNotIncluded: count('not_included'),
    granted: count('granted'),
    skipped: count('already_granted'),
    forfeits: 0,
    lines: [],
    decidedBy: [],
    accrual: null,
    employees,
    ...over,
  };
}

/** Ten employees, a different number of each result: 4 granted, 3 already granted, 2 not granted, 1 not included. */
export const mixed = answerOf([
  ...[1, 2, 3, 4].map((n) => person(n, 'granted')),
  ...[5, 6, 7].map((n) => person(n, 'already_granted')),
  ...[8, 9].map((n) => person(n, 'not_granted')),
  person(10, 'not_included'),
]);

type Answer = LeaveGenerationResult | ((question: GenerationQuestion) => LeaveGenerationResult | Promise<LeaveGenerationResult>);

export function stubServer(first: Answer = mixed) {
  let answer: Answer = first;
  const asked: GenerationQuestion[] = [];
  return {
    asked,
    last: () => asked[asked.length - 1],
    answerWith: (next: Answer) => {
      answer = next;
    },
    action: vi.fn(async (_data: FormData): Promise<void> => {}),
    preview: vi.fn(async (question: GenerationQuestion): Promise<LeaveGenerationResult> => {
      asked.push(question);
      return typeof answer === 'function' ? answer(question) : answer;
    }),
    search: vi.fn<SearchEmployees>(async ({ search }) => {
      const rows = people.filter((p) => matchesEmployeeSearch(p, search));
      return { ok: true, value: { rows, next: null, total: { count: rows.length, capped: false } } };
    }),
    readPasted: vi.fn<ResolvePasted>(async ({ pasted }) => {
      const tokens = pasted.split(/[\s,]+/).filter(Boolean);
      const named = (token: string) => people.find((p) => p.employeeCode === token || p.id === token);
      return {
        ok: true,
        value: {
          ids: tokens.map((token) => named(token)?.id ?? token),
          unmatched: tokens.filter((token) => !named(token)),
          employees: people.filter((p) => tokens.some((token) => named(token) === p)),
        },
      };
    }),
  };
}
export type StubServer = ReturnType<typeof stubServer>;

export function mountGenerate(server: StubServer, over: Partial<ComponentProps<typeof GenerateForm>> = {}) {
  const user = userEvent.setup();
  const view = render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <GenerateForm
        action={server.action}
        previewAction={server.preview}
        searchEmployees={server.search}
        readPasted={server.readPasted}
        years={[2025, 2026, 2027]}
        defaultYear={2026}
        today={TODAY}
        leaveTypes={leaveTypes}
        criteriaSections={criteriaSections}
        {...over}
      />
    </NextIntlClientProvider>,
  );
  return { user, ...view };
}
export type User = ReturnType<typeof userEvent.setup>;
export type StepKey = 'types' | 'employees' | 'validate' | 'process';

export const form = () => screen.getByTestId<HTMLFormElement>('generate-form');
/** The rehearsal has answered what the form holds now. */
export const settled = () => waitFor(() => expectAnswered(), { timeout: 8000 });
function expectAnswered() {
  if (form().getAttribute('aria-busy') !== 'false') throw new Error('The rehearsal of what the form holds now has not answered yet.');
}

export const stepButton = (key: StepKey) => form().querySelector<HTMLButtonElement>(`[data-step="${key}"] button`)!;
export const openStep = (user: User, key: StepKey) => user.click(stepButton(key));
export const section = (key: StepKey) => form().querySelector<HTMLElement>(`section[data-generate-step="${key}"]`)!;
export const currentStep = () => form().querySelector<HTMLElement>('[data-step][data-state="current"]')?.dataset.step;
/** The foot of the page: the lists inside a step have a Next of their own. */
const foot = () => within(screen.getByTestId('generate-footer'));
export const nextButton = () => foot().queryByRole<HTMLButtonElement>('button', { name: L.adjustmentsNext });
export const backButton = () => foot().queryByRole<HTMLButtonElement>('button', { name: L.adjustmentsBack });
export const generateButton = () => foot().queryByRole<HTMLButtonElement>('button', { name: L.generateButton });

/** Ticks in one list, which is on the step on screen. */
export async function choose(user: User, list: string, ...names: string[]) {
  const trigger = screen.getByRole('button', { name: list });
  await user.click(trigger);
  for (const name of names) await user.click(screen.getByRole('checkbox', { name }));
  await user.click(trigger);
}

export const box = (name: string) => form().querySelector<HTMLInputElement>(`input[name="${name}"]:not([type="hidden"])`)!;
export const pasteBox = () => form().querySelector<HTMLTextAreaElement>('textarea[name="employmentIdsRaw"]')!;
export const hidden = (name: string) => [...form().querySelectorAll<HTMLInputElement>(`input[type="hidden"][name="${name}"]`)].map((el) => el.value);
export const pickMethod = (user: User, method: 'criteria' | 'individual') =>
  user.click(screen.getByRole('radio', { name: method === 'criteria' ? L.adjustmentsByCriteria : L.adjustmentsByIndividual }));

/** Every figure of a block, by its name. */
export const figures = (block: HTMLElement) =>
  Object.fromEntries([...block.querySelectorAll<HTMLElement>('[data-figure]')].map((el) => [el.dataset.figure, el.textContent]));
export const employeeCount = () => figures(screen.getByTestId('generate-employee-count'));

/** What the server action received, in order. */
export const posted = (data: FormData): [string, string][] => [...data.entries()].map(([name, value]) => [name, String(value)]);
