/**
 * WHAT THE GENERATE ENTITLEMENT TESTS ARE FED (board ae9af453): the screen's words, fictional people and a stubbed server.
 *
 * REWRITTEN FOR 470dbc9d revision 2: nothing is rehearsed any more. The server answers one question, who is selected.
 *
 * Apart from test/helpers/generate-form.tsx, which mounts the form for the DOM tests with user-event: a real-engine
 * (`*.browser.test.tsx`) test cannot load user-event, and needs the same answers. Fictional data only.
 */
import { vi } from 'vitest';
import messages from '../../messages/en.json';
import type { ResolvePasted, SearchEmployees } from '../../components/employee-picker';
import type { GenerationQuestion, SelectEmployees } from '../../components/leave/generate-selection';
import type { CriteriaSection } from '../../core/org-criteria-form';
import { matchesEmployeeSearch } from '../../lib/employee-search';
import { GENERATION_PEOPLE_PAGE, type GenerationSelectedRow } from '../../lib/leave-generation-people';
import type { EmployeePick, LeaveGenerationSelectionPage } from '../../packs/leave/service';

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

/** One employee of the list in step 2. */
export const employee = (n: number, over: Partial<GenerationSelectedRow> = {}): GenerationSelectedRow => ({
  employmentId: `e-${n}`,
  name: `Fictional Person ${String(n).padStart(4, '0')}`,
  employeeCode: `FP-${String(n).padStart(4, '0')}`,
  company: 'Fictional Sdn Bhd',
  department: 'Finance',
  position: 'Technician',
  ...over,
});
/** The first so many of them, in name order as the server returns them. */
export const staff = (count: number): GenerationSelectedRow[] => Array.from({ length: count }, (_, i) => employee(i + 1));

/** Everybody a choice selects, and who is in no table of its leave types ("All employees in the entitlement tables" only). */
export type Selected = { all: GenerationSelectedRow[]; outside?: LeaveGenerationSelectionPage['outside'] };
type Answer = Selected | ((question: GenerationQuestion) => Selected | Promise<Selected>);

/** Picked one by one: the ones who are employees. By filters or by the tables: ten people. */
export const usual = (question: GenerationQuestion): Selected =>
  question.targetMode === 'individual'
    ? { all: people.filter((p) => question.employmentIds.includes(p.id)).map((p) => employee(0, { employmentId: p.id, name: p.name, employeeCode: p.employeeCode, position: p.position })) }
    : { all: staff(10), outside: { employees: 0, leaveType: null } };

/** One page of a selection, as core/leave-generation-list.ts answers. */
export function pageOf(selected: Selected, asked: Pick<GenerationQuestion, 'targetMode'>, at: { search: string; after: string | null }): LeaveGenerationSelectionPage {
  const found = selected.all.filter((r) => !at.search.trim() || matchesEmployeeSearch(r, at.search));
  const from = at.after === null ? 0 : found.findIndex((r) => r.employmentId === at.after) + 1;
  const rows = found.slice(from, from + GENERATION_PEOPLE_PAGE);
  return {
    rows,
    next: from + rows.length < found.length ? rows[rows.length - 1].employmentId : null,
    total: { count: found.length, capped: false },
    selected: selected.all.length,
    outside: asked.targetMode === 'tables' ? (selected.outside ?? { employees: 0, leaveType: null }) : null,
  };
}

export function stubServer(first: Answer = usual) {
  let answer: Answer = first;
  const asked: GenerationQuestion[] = [];
  return {
    /** The choices of every first page asked for, in order. */
    asked,
    last: () => asked[asked.length - 1],
    answerWith: (next: Answer) => {
      answer = next;
    },
    action: vi.fn(async (_data: FormData): Promise<void> => {}),
    select: vi.fn<SelectEmployees>(async (p) => {
      if (p.after === null && !p.search.trim()) asked.push(p.asked);
      return { ok: true, value: pageOf(typeof answer === 'function' ? await answer(p.asked) : answer, p.asked, p) };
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
