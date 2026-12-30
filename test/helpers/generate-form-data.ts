/**
 * WHAT THE GENERATE ENTITLEMENT TESTS ARE FED (board ae9af453): the screen's words, fictional people and a stubbed server.
 *
 * Apart from test/helpers/generate-form.tsx, which mounts the form for the DOM tests with user-event: a real-engine
 * (`*.browser.test.tsx`) test cannot load user-event, and needs the same answers. Fictional data only.
 */
import { vi } from 'vitest';
import messages from '../../messages/en.json';
import type { ResolvePasted, SearchEmployees } from '../../components/employee-picker';
import type { PreviewPageAction } from '../../components/leave/generate-form';
import type { GenerationQuestion } from '../../components/leave/generate-validation';
import type { LeaveGenerationEmployee, LeaveGenerationLine, LeaveGenerationResult } from '../../core/leave-generation';
import type { CriteriaSection } from '../../core/org-criteria-form';
import { matchesEmployeeSearch } from '../../lib/employee-search';
import { GENERATION_PEOPLE_PAGE, rehearsalRows, type GenerationPersonRow, type GenerationWhyFacts } from '../../lib/leave-generation-people';
import { countPeople, statusLetter, type GenerationPersonStatus } from '../../lib/leave-generation-status';
import type { EmployeePick, LeaveGenerationPeoplePage, LeaveGenerationPreview } from '../../packs/leave/service';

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

/** The status the screen shows for what the engine came to, unless a test says otherwise. */
const STATUS_OF = { granted: 'ready', already_granted: 'granted', not_granted: 'not_eligible', not_included: 'not_eligible' } as const satisfies Record<LeaveGenerationEmployee['status'], GenerationPersonStatus>;

/** One employee of a rehearsal. */
export const person = (n: number, status: LeaveGenerationEmployee['status'], over: Partial<LeaveGenerationEmployee> = {}): LeaveGenerationEmployee => ({
  employmentId: `e-${n}`,
  name: `Employee ${n}`,
  employeeCode: `EMP-${9000 + n}`,
  position: 'Technician',
  status,
  person: over.notIncluded?.reason === 'information_correction_review' ? 'needs_review' : STATUS_OF[status],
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
    people: countPeople(employees.map((e) => e.person)),
    ...over,
  };
}

const byName = (a: GenerationPersonRow, b: GenerationPersonRow) => (a.name === b.name ? (a.employmentId < b.employmentId ? -1 : 1) : a.name < b.name ? -1 : 1);
const pageOf = (rows: readonly GenerationPersonRow[], after: string | null): LeaveGenerationPeoplePage => {
  const from = after === null ? 0 : rows.findIndex((r) => r.employmentId === after) + 1;
  const shown = rows.slice(from, from + GENERATION_PEOPLE_PAGE);
  return { rows: shown, next: from + shown.length < rows.length ? shown[shown.length - 1].employmentId : null, total: { count: rows.length, capped: false } };
};
/** What the server tells the screen of a rehearsal (core/leave-generation-list.ts): counts, a letter for each employee and the first page. */
export function previewOf(result: LeaveGenerationResult, asked?: GenerationQuestion, facts: GenerationWhyFacts = {}): LeaveGenerationPreview {
  const byId = [...result.employees].sort((a, b) => (a.employmentId < b.employmentId ? -1 : 1));
  const rows = rehearsalRows(result, facts).sort(byName);
  const granted = new Map<string, LeaveGenerationPreview['granted'][number]>();
  for (const l of result.lines) {
    if (l.outcome !== 'granted') continue;
    const was = granted.get(l.leaveTypeId) ?? { leaveTypeId: l.leaveTypeId, leaveTypeName: l.leaveTypeName, employees: 0, days: 0 };
    granted.set(l.leaveTypeId, { ...was, employees: was.employees + 1, days: was.days + l.days });
  }
  const known = new Set(byId.map((e) => e.employmentId));
  return {
    year: result.year,
    ...(result.untilMonth === undefined ? {} : { untilMonth: result.untilMonth }),
    people: result.people,
    granted: [...granted.values()],
    accrual: result.accrual,
    statuses: byId.map((e) => statusLetter(e.person)).join(''),
    selection: byId.map((e) => e.employmentId).join(' '),
    picked: asked?.targetMode === 'individual'
      ? { names: rows.slice(0, 10).map((r) => [r.name, r.employeeCode].filter(Boolean).join(' · ')), more: Math.max(rows.length - 10, 0), unread: asked.employmentIds.filter((id) => !known.has(id)) }
      : null,
    first: pageOf(rows, null),
  };
}

/** Left out because HR has a correction to review. */
export const inReview = { reason: 'information_correction_review', hiredOn: '2020-01-01', terminatedOn: null } as const;
/** Ten employees, a different number of each status: 4 to generate, 3 already granted, 2 not eligible, 1 to review. */
export const mixed = answerOf(
  [
    ...[1, 2, 3, 4].map((n) => person(n, 'granted')),
    ...[5, 6, 7].map((n) => person(n, 'already_granted')),
    ...[8, 9].map((n) => person(n, 'not_granted')),
    person(10, 'not_included', { notIncluded: inReview }),
  ],
  {
    lines: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) =>
      line({ employmentId: `e-${n}`, employeeName: `Employee ${n}`, outcome: n < 5 ? 'granted' : n < 8 ? 'already_open' : 'not_eligible', days: n < 5 ? 12 : 0 })),
  },
);

type Answer = LeaveGenerationResult | ((question: GenerationQuestion) => LeaveGenerationResult | Promise<LeaveGenerationResult>);

export function stubServer(first: Answer = mixed) {
  let answer: Answer = first;
  let known: GenerationWhyFacts = {};
  const asked: GenerationQuestion[] = [];
  const work = async (question: GenerationQuestion) => (typeof answer === 'function' ? answer(question) : answer);
  return {
    asked,
    last: () => asked[asked.length - 1],
    answerWith: (next: Answer) => {
      answer = next;
    },
    /** What the ledger and the audit log add to the reasons. */
    knowing: (facts: GenerationWhyFacts) => {
      known = facts;
    },
    action: vi.fn(async (_data: FormData): Promise<void> => {}),
    preview: vi.fn(async (question: GenerationQuestion): Promise<LeaveGenerationPreview> => {
      asked.push(question);
      return previewOf(await work(question), question, known);
    }),
    /** Another page of the answer, or `changed` when it is no longer the one the screen shows. */
    previewPage: vi.fn<PreviewPageAction>(async (p) => {
      const result = await work(p.asked);
      const now = previewOf(result, p.asked);
      if (now.selection !== p.selection || now.statuses !== p.statuses) return { ok: true, value: { changed: true } };
      const rows = rehearsalRows(result, known).sort(byName).filter((r) => (p.status === null || r.status === p.status) && (!p.search.trim() || matchesEmployeeSearch(r, p.search)));
      return { ok: true, value: pageOf(p.names ? rows.map((r) => ({ ...r, days: null, why: [], lines: undefined, summary: undefined })) : rows, p.after) };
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
