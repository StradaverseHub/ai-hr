/**
 * Board 86f2a191 — the ordered list of leave approval workflows without a database: codes, who a workflow applies to, which one can
 * never be reached, what a new order may be, and what the search box means. The expected values are written out by hand. All names
 * are invented.
 */
import { describe, expect, it } from 'vitest';
import {
  LEAVE_WORKFLOW_FIELDS, LeaveWorkflowError, cleanLeaveWorkflowCode, cleanLeaveWorkflowEligibility, leaveWorkflowCodeFits, leaveWorkflowEmployeeSearch, leaveWorkflowGroupIsEmpty,
  leaveWorkflowGroups, leaveWorkflowIsForEveryone, leaveWorkflowMatchesText, leaveWorkflowNamesCompany, nextLeaveWorkflowCode, planLeaveWorkflowOrder, unreachedLeaveWorkflows,
  type LeaveWorkflowEligibility, type LeaveWorkflowPlace, type LeaveWorkflowProblem,
} from '../lib/leave-workflow-order';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const refused = (act: () => unknown): LeaveWorkflowProblem | 'accepted' => {
  try { act(); return 'accepted'; } catch (e) { if (e instanceof LeaveWorkflowError) return e.code; throw e; }
};

describe('the code of a workflow', () => {
  it('is 1 to 40 letters, digits, underscores or hyphens, without the spaces around it', () => {
    for (const code of ['A', 'WF-001', 'retail_2026', '0', 'x'.repeat(40), '  HQ-1  ']) {
      expect(cleanLeaveWorkflowCode(code), code).toBe(code.trim());
      expect(leaveWorkflowCodeFits(code), code).toBe(true);
    }
    for (const code of ['', '   ', null, undefined, 7, {}]) expect(refused(() => cleanLeaveWorkflowCode(code)), String(code)).toBe('codeMissing');
    for (const code of ['x'.repeat(41), 'WF 001', 'WF/001', 'WF.1', 'Kód', 'WF-001\nWF-002', '审批', "a'b"]) {
      expect(refused(() => cleanLeaveWorkflowCode(code)), code).toBe('codeInvalid');
      expect(leaveWorkflowCodeFits(code), code).toBe(false);
    }
  });
  it('the next free one skips what is taken, whatever the letter case, and goes past 999', () => {
    expect(nextLeaveWorkflowCode([])).toBe('WF-001');
    expect(nextLeaveWorkflowCode([null, 'wf-001', 'HQ', 'WF-003'])).toBe('WF-002');
    expect(nextLeaveWorkflowCode(Array.from({ length: 999 }, (_, i) => `WF-${String(i + 1).padStart(3, '0')}`))).toBe('WF-1000');
  });
});

describe('who a workflow applies to', () => {
  it('keeps Attendance’s fourteen fields, drops an empty field and repeats, and writes ids one way', () => {
    expect(LEAVE_WORKFLOW_FIELDS).toHaveLength(14);
    expect(cleanLeaveWorkflowEligibility({ departmentIds: [id(1).toUpperCase(), id(1)], gradeIds: [], employmentTypes: ['full_time'] }))
      .toEqual({ departmentIds: [id(1)], employmentTypes: ['full_time'] });
    expect(cleanLeaveWorkflowEligibility(null)).toEqual({});
    expect(cleanLeaveWorkflowEligibility({ groups: [{ departmentIds: [id(1)] }, { orgBranch: ['north'] }] })).toEqual({ groups: [{ departmentIds: [id(1)] }, { orgBranch: ['north'] }] });
  });
  it('refuses a field it does not know, a value that is no id, more than ten groups, and an empty group beside another', () => {
    for (const raw of [{ leaveTypeIds: [id(1)] }, { minDays: 3 }, { departmentIds: ['Finance'] }, { departmentIds: id(1) }, 'everyone', { groups: [] },
      { groups: Array.from({ length: 11 }, () => ({ departmentIds: [id(1)] })) }, { groups: [{ departmentIds: [id(1)] }], departmentIds: [id(2)] }]) {
      expect(refused(() => cleanLeaveWorkflowEligibility(raw)), JSON.stringify(raw)).toBe('eligibilityInvalid');
    }
    expect(refused(() => cleanLeaveWorkflowEligibility({ groups: [{ departmentIds: [id(1)] }, {}] }))).toBe('emptyGroup');
    expect(refused(() => cleanLeaveWorkflowEligibility({ groups: [{ departmentIds: [id(1)] }, { gradeIds: [] }] }))).toBe('emptyGroup');
  });
  it('nothing chosen is everyone in its companies; a company it does not name is never covered', () => {
    expect(leaveWorkflowIsForEveryone({})).toBe(true);
    expect(leaveWorkflowIsForEveryone(null)).toBe(true);
    expect(leaveWorkflowIsForEveryone({ gradeIds: [id(1)] })).toBe(false);
    expect(leaveWorkflowGroups({ groups: [{ gradeIds: [id(1)] }, { gradeIds: [id(2)] }] })).toHaveLength(2);
    expect(leaveWorkflowGroupIsEmpty({ gradeIds: [] })).toBe(true);
    expect(leaveWorkflowNamesCompany({ allCompanies: false, companyIds: ['a'] }, 'b')).toBe(false);
    expect(leaveWorkflowNamesCompany({ allCompanies: true, companyIds: [] }, 'b')).toBe(true);
    expect(leaveWorkflowNamesCompany({ allCompanies: false, companyIds: [] }, 'b'), 'no company at all is nobody').toBe(false);
  });
});

describe('a workflow that can never be reached (D4)', () => {
  type W = { id: string; allCompanies: boolean; companyIds: string[]; eligibility: LeaveWorkflowEligibility };
  const all = (name: string, eligibility: LeaveWorkflowEligibility = {}): W => ({ id: name, allCompanies: true, companyIds: [], eligibility });
  const of = (name: string, companyIds: string[], eligibility: LeaveWorkflowEligibility = {}): W => ({ id: name, allCompanies: false, companyIds, eligibility });
  const some = { gradeIds: [id(1)] };
  const behind = (list: W[]) => Object.fromEntries([...unreachedLeaveWorkflows(list)].map(([below, above]) => [below, above.map((w) => w.id)]));
  it.each<[string, W[], Record<string, string[]>]>([
    ['everything below one for everyone, whatever it asks for', [all('standard'), of('retail', ['r']), all('managers', some), all('second')], { retail: ['standard'], managers: ['standard'], second: ['standard'] }],
    ['nothing above it', [of('retail', ['r']), all('managers', some), all('standard')], {}],
    ['one with conditions holds nobody else back', [all('managers', some), all('standard')], {}],
    ['one for a company holds back only what is for that company', [of('retail', ['r']), of('retail managers', ['r'], some), of('both', ['r', 'f'])], { 'retail managers': ['retail'] }],
    ['two companies together hold back one for both', [of('retail', ['r']), of('foods', ['f']), of('both', ['f', 'r'], some)], { both: ['foods', 'retail'] }],
    ['companies one by one never hold back one for all companies: a company may be added', [of('retail', ['r']), of('foods', ['f']), all('standard')], {}],
    ['one without a company covers nobody and is not said to be behind anything', [of('retail', ['r']), of('unfinished', [])], {}],
    ['the first that covers a company is the one named', [of('first', ['r']), of('second', ['r']), of('third', ['r'])], { second: ['first'], third: ['first'] }],
  ])('%s', (_name, list, expected) => expect(behind(list)).toEqual(expected));
});

describe('a new order', () => {
  const place = (name: string, priority: number | null, mine = true): LeaveWorkflowPlace => ({ id: name, priority, mine });
  const ask = (current: LeaveWorkflowPlace[], wanted: string[]) => Object.fromEntries(planLeaveWorkflowOrder(current, wanted));
  /** What the list reads afterwards: by number, as the database orders it. */
  const read = (current: LeaveWorkflowPlace[], wanted: string[]) => {
    const next = planLeaveWorkflowOrder(current, wanted);
    return [...current].map((p) => ({ id: p.id, at: next.get(p.id) ?? p.priority! })).sort((a, b) => a.at - b.at).map((p) => p.id);
  };
  const three = [place('a', 1), place('b', 2), place('c', 3)];

  it('of an administrator of every company is numbered 1, 2, 3, writing only what changed', () => {
    expect(ask(three, ['a', 'b', 'c'])).toEqual({});
    expect(ask(three, ['b', 'a', 'c'])).toEqual({ b: 1, a: 2 });
    expect(ask([place('a', 1), place('b', 1.5), place('c', null)], ['a', 'b', 'c'])).toEqual({ b: 2, c: 3 });
  });
  it('is refused when it is not exactly the saved workflows', () => {
    for (const wanted of [['a', 'b'], ['a', 'b', 'c', 'd'], ['a', 'b', 'd'], ['a', 'b', 'b'], []]) expect(refused(() => planLeaveWorkflowOrder(three, wanted)), wanted.join()).toBe('stale');
  });
  it('of an administrator of some companies moves only their own rows, between the numbers of the others', () => {
    const list = [place('x', 1, false), place('mine 1', 2), place('y', 3, false), place('mine 2', 4)];
    expect(ask(list, ['x', 'mine 1', 'y', 'mine 2'])).toEqual({});
    // To the top, to the bottom, together between the two others, and past each other.
    for (const wanted of [['mine 2', 'x', 'mine 1', 'y'], ['x', 'y', 'mine 1', 'mine 2'], ['x', 'y', 'mine 2', 'mine 1'], ['x', 'mine 2', 'mine 1', 'y'], ['mine 2', 'mine 1', 'x', 'y']]) {
      expect(read(list, wanted), wanted.join()).toEqual(wanted);
      const next = planLeaveWorkflowOrder(list, wanted);
      expect([...next.keys()].filter((name) => name === 'x' || name === 'y'), wanted.join()).toEqual([]);
      expect([...next.values()].every((n) => n > 0), wanted.join()).toBe(true);
    }
  });
  it('that changes the order of the others among themselves is refused', () => {
    const list = [place('x', 1, false), place('mine', 2), place('y', 3, false)];
    for (const wanted of [['y', 'mine', 'x'], ['mine', 'y', 'x'], ['y', 'x', 'mine']]) expect(refused(() => planLeaveWorkflowOrder(list, wanted)), wanted.join()).toBe('scope');
    const none = [place('x', 1, false), place('y', 2, false)];
    expect(refused(() => planLeaveWorkflowOrder(none, ['y', 'x']))).toBe('scope');
    expect(ask(none, ['x', 'y'])).toEqual({});
  });
  it('that has no number left between two others says so, and an administrator of every company numbers it again', () => {
    const list = [place('x', 1, false), place('y', 1 + Number.EPSILON, false), place('mine', 3)];
    expect(refused(() => planLeaveWorkflowOrder(list, ['x', 'mine', 'y']))).toBe('noRoom');
    expect(ask(list.map((p) => ({ ...p, mine: true })), ['x', 'mine', 'y'])).toEqual({ mine: 2, y: 3 });
    // A workflow the previous build made has no number, so nothing can be put beside it by number.
    expect(refused(() => planLeaveWorkflowOrder([place('x', null, false), place('mine', 3)], ['mine', 'x']))).toBe('noRoom');
  });
  it('forty moves in a row between the same two still have room', () => {
    let list = [place('x', 1, false), place('m1', 2), place('m2', 3), place('y', 4, false)];
    for (let i = 0; i < 40; i++) {
      const wanted = i % 2 ? ['x', 'm1', 'm2', 'y'] : ['x', 'm2', 'm1', 'y'];
      const next = planLeaveWorkflowOrder(list, wanted);
      list = wanted.map((name) => { const had = list.find((p) => p.id === name)!; return { ...had, priority: next.get(name) ?? had.priority }; });
      expect(list.every((p, n) => n === 0 || p.priority! > list[n - 1].priority!), `move ${i}`).toBe(true);
    }
  });
});

describe('the search box', () => {
  it('finds part of a name or a code, whatever the letter case and the spaces', () => {
    const workflow = { code: 'WF-RT-01', name: 'Retail Approval, North' };
    for (const typed of ['', '  ', 'retail', 'APPROVAL,', 'tail app', ' retail   approval', 'wf-rt', 'rt-01']) expect(leaveWorkflowMatchesText(workflow, typed), typed).toBe(true);
    for (const typed of ['foods', 'wf-02', 'approval north', 'rt01']) expect(leaveWorkflowMatchesText(workflow, typed), typed).toBe(false);
    expect(leaveWorkflowMatchesText({ code: null, name: 'Head Office' }, 'office')).toBe(true);
  });
  it('is an Employee ID from three letters and digits, not counting separators, and never a whole page of text', () => {
    for (const typed of ['CHC', 'chce0067', ' 0067 ', 'a-1-b', '006']) expect(leaveWorkflowEmployeeSearch(typed), typed).toBe(typed.trim());
    for (const typed of ['', 'ch', '--', 'a-1', '. _ -', 'x'.repeat(101)]) expect(leaveWorkflowEmployeeSearch(typed), typed).toBeNull();
  });
});
