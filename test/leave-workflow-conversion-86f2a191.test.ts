/**
 * Board 86f2a191 — the conversion of an account to the ordered list, without a database: the plan (what the list becomes, or why it
 * cannot be one), the numbers of days that are asked, and what the operator's script accepts and prints. Every list is written out by hand. All
 * names are invented.
 */
import { describe, expect, it } from 'vitest';
import { leaveWorkflowDayProbes, type LeaveWorkflowConversionReport } from '../core/leave-workflow-conversion';
import { mergeLeaveWorkflowGroups, planLeaveWorkflowConversion, type ConversionInput, type ConversionRule } from '../lib/leave-workflow-conversion';
import type { LeaveWorkflowGroup } from '../lib/leave-workflow-order';
import { conversionLines, conversionOptions } from '../scripts/convert-leave-workflow-order';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const FINANCE = id(1), RETAIL_HR = id(2), G1 = id(11), G2 = id(12);
let n = 0;
const rule = (workflow: string, companyIds: string[], over: Partial<ConversionRule> = {}): ConversionRule =>
  ({ id: `rule ${++n}`, leaveTypeId: null, companyIds, groups: [{}], minDays: null, maxDays: null, workflow, ...over });
const plan = (rules: ConversionRule[], over: Partial<ConversionInput> = {}) => planLeaveWorkflowConversion({
  rules, leaveTypeIds: ['annual', 'medical'], companyIds: ['retail', 'foods'], workflowIds: ['standard', 'managers', 'directors', 'spare'], defaultId: 'standard', chosenIds: [], ...over });
/** One line per workflow, first to last. */
const lines = (rules: ConversionRule[], over: Partial<ConversionInput> = {}) => {
  const { problems, placed } = plan(rules, over);
  expect(problems).toEqual([]);
  return placed.map((p) => `${p.workflow} | ${p.allCompanies ? 'all' : p.companyIds.join('+')} | ${JSON.stringify(p.eligibility)} | ${p.reason}`);
};
const kinds = (rules: ConversionRule[], over: Partial<ConversionInput> = {}) => {
  const { problems, placed } = plan(rules, over);
  expect(placed, 'an account with a problem gets no list at all').toEqual([]);
  return problems.map((p) => p.kind);
};
const REST = ['managers | all | {} | unused', 'directors | all | {} | unused', 'spare | all | {} | unused'];

describe('the list of an account whose rules can be one', () => {
  it('nothing assigned: the default first, for everyone, and the unused ones below it', () => {
    expect(lines([])).toEqual(['standard | all | {} | default', ...REST]);
  });
  it('every assignment uses the default: they say nothing more than the default does (the usual shape)', () => {
    const { placed, unreachable, problems } = plan([rule('standard', ['retail'], { leaveTypeId: 'annual' }), rule('standard', ['foods'], { leaveTypeId: 'medical' }), rule('standard', ['retail'])]);
    expect(problems).toEqual([]);
    expect(placed.map((p) => p.workflow)).toEqual(['standard', 'managers', 'directors', 'spare']);
    expect(unreachable).toBe(3);
  });
  it('an assignment of an archived leave type decides for nobody and is counted, not carried over', () => {
    const { placed, unreachable, problems } = plan([rule('managers', ['retail'], { leaveTypeId: 'archived long ago' })]);
    expect(problems).toEqual([]);
    expect(placed.map((p) => `${p.workflow} ${p.reason}`)).toEqual(['standard default', 'managers unused', 'directors unused', 'spare unused']);
    expect(unreachable).toBe(1);
  });
  it('a workflow for a department stands above the one for its company, and that above the default', () => {
    expect(lines([rule('managers', ['retail'], { groups: [{ departmentIds: [FINANCE] }] }), rule('directors', ['retail'])]))
      .toEqual([`managers | retail | ${JSON.stringify({ departmentIds: [FINANCE] })} | rules`, 'directors | retail | {} | rules', 'standard | all | {} | default', 'spare | all | {} | unused']);
  });
  it('one workflow in several companies with the same conditions is one line; what is said for every leave type one by one is said once', () => {
    const forBoth = (leaveTypeId: string) => rule('managers', ['retail', 'foods'], { leaveTypeId, groups: [{ gradeIds: [G2, G1] }] });
    expect(lines([forBoth('annual'), forBoth('medical')])[0]).toBe(`managers | foods+retail | ${JSON.stringify({ gradeIds: [G2, G1] })} | rules`);
  });
  it('departments of two companies stand side by side, because each reaches only its own company', () => {
    const { problems, placed } = plan([rule('managers', ['retail'], { groups: [{ departmentIds: [RETAIL_HR] }] }), rule('managers', ['foods'], { groups: [{ departmentIds: [FINANCE] }] })],
      { companyOfUnit: new Map([[RETAIL_HR, 'retail'], [FINANCE, 'foods']]) });
    expect(problems).toEqual([]);
    expect(placed[0]).toMatchObject({ workflow: 'managers', companyIds: ['foods', 'retail'] });
    expect([...placed[0].eligibility.departmentIds!].sort()).toEqual([FINANCE, RETAIL_HR].sort());
  });
  it('without a default the built-in steps become a workflow above the unused ones, and nothing is made when there are none', () => {
    expect(lines([], { defaultId: null })).toEqual(['built-in | all | {} | builtIn', 'standard | all | {} | unused', ...REST]);
    expect(lines([rule('managers', ['retail'])], { defaultId: null, workflowIds: ['managers'] })).toEqual(['managers | retail | {} | rules']);
    expect(lines([], { defaultId: null, workflowIds: [] })).toEqual([]);
  });
  it('a workflow that only a leave type chose stands at the bottom, for everyone, so the leave type keeps following it', () => {
    expect(lines([], { chosenIds: ['spare'] }).at(-1)).toBe('spare | all | {} | chosen');
  });
});

describe('what the list cannot say is refused, never approximated', () => {
  it('another workflow for another leave type', () => {
    const rules = [rule('managers', ['retail'], { leaveTypeId: 'medical' })];
    expect(kinds(rules)).toEqual(['leaveType']);
    expect(plan(rules).problems[0]).toMatchObject({ companyIds: ['retail'], ruleIds: [rules[0].id] });
    // In the same words for both, and it is one list again.
    expect(plan([rules[0], rule('managers', ['retail'], { leaveTypeId: 'annual' })]).problems).toEqual([]);
  });
  it('a number of days', () => {
    expect(kinds([rule('managers', ['retail'], { minDays: 5 })])).toContain('days');
    expect(kinds([rule('directors', ['foods'], { maxDays: 2.5 })])).toContain('days');
  });
  it('one workflow with other conditions in another company', () => {
    expect(kinds([rule('managers', ['retail'], { groups: [{ gradeIds: [G1] }] }), rule('managers', ['foods'], { groups: [{ gradeIds: [G2] }] })])).toEqual(['companies']);
    expect(kinds([rule('managers', ['retail']), rule('managers', ['foods'], { groups: [{ gradeIds: [G2] }] })])).toEqual(['companies']);
  });
  it('two workflows above each other in turn, and the default above something else', () => {
    expect(kinds([rule('managers', ['retail'], { groups: [{ gradeIds: [G1] }] }), rule('directors', ['retail']),
      rule('directors', ['foods'], { groups: [{ gradeIds: [G1] }] }), rule('managers', ['foods'])])).toContain('order');
    expect(kinds([rule('standard', ['retail'], { groups: [{ gradeIds: [G1] }] }), rule('managers', ['retail'])])).toContain('order');
  });
  it('a limited workflow that a leave type has chosen for everyone', () => {
    expect(kinds([rule('managers', ['retail'])], { chosenIds: ['managers'] })).toEqual(['chosen']);
  });
  it('more eligibility groups than one workflow has', () => {
    const groups = Array.from({ length: 11 }, (_, i): LeaveWorkflowGroup => ({ gradeIds: [id(100 + i)], orgBranch: [`branch ${i}`] }));
    expect(kinds([rule('managers', ['retail'], { groups })])).toEqual(['groups']);
    expect(plan([rule('managers', ['retail'], { groups: groups.slice(0, 10) })]).problems).toEqual([]);
  });
});

describe('groups that say the same in fewer groups', () => {
  it('twelve departments are one field, not twelve groups; what differs in two fields stays apart', () => {
    const merged = mergeLeaveWorkflowGroups(Array.from({ length: 12 }, (_, i) => ({ departmentIds: [id(i)] })));
    expect(merged).toHaveLength(1);
    expect(merged[0].departmentIds).toHaveLength(12);
    const apart: LeaveWorkflowGroup[] = [{ departmentIds: [FINANCE], gradeIds: [G1] }, { departmentIds: [RETAIL_HR], gradeIds: [G2] }];
    expect(mergeLeaveWorkflowGroups(apart)).toEqual(apart);
    // A field one of them does not ask about is not a value to add.
    expect(mergeLeaveWorkflowGroups([{ departmentIds: [FINANCE] }, { departmentIds: [FINANCE], gradeIds: [G1] }])).toHaveLength(2);
    expect(mergeLeaveWorkflowGroups([{ departmentIds: [FINANCE] }, {}])).toEqual([{}]);
    expect(mergeLeaveWorkflowGroups([{ gradeIds: [G1, G2] }, { gradeIds: [G2, G1] }])).toHaveLength(1);
  });
});

describe('the numbers of days that are asked', () => {
  it('both sides of every bound, half days as well, and one above the largest', () => {
    expect(leaveWorkflowDayProbes([])).toEqual([0, 0.5, 1, 2]);
    expect(leaveWorkflowDayProbes([null, 2])).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3]);
    expect(leaveWorkflowDayProbes([0, 5])).toEqual([0, 0.5, 1, 4, 4.5, 5, 5.5, 6]);
  });
});

describe('the operator’s script', () => {
  const tenant = id(7);
  it('is a dry run unless it is told to apply, and guesses at nothing', () => {
    expect(conversionOptions([`--tenant=${tenant}`])).toEqual({ tenantId: tenant, apply: false, names: false, json: false });
    expect(conversionOptions(['--names', `--tenant=${tenant}`, '--json', '--apply'])).toEqual({ tenantId: tenant, apply: true, names: true, json: true });
    for (const args of [[], ['--apply'], ['--tenant=all'], [`--tenant=${tenant}`, `--tenant=${id(8)}`], [`--tenant=${tenant}`, '--aply'], [`--tenant=${tenant}`, 'apply'], [tenant]]) {
      expect(conversionOptions(args), args.join(' ')).toBeNull();
    }
  });
  const report: LeaveWorkflowConversionReport = {
    outcome: 'refused', source: 'assignments',
    counts: { companies: 2, activeWorkflows: 3, inactiveWorkflows: 1, rules: 9, rulesNamingALeaveType: 8, rulesNamingDays: 1, rulesWithConditions: 2, unreachableRules: 4,
      gradeGroupsWrittenAsGrades: 1, leaveTypes: 12, leaveTypesWithTheirOwnWorkflow: 1, employees: 40, employeesStartingLater: 3, cases: 1920, differences: 6 },
    days: [0, 0.5, 1, 2], problems: [{ kind: 'days', workflows: ['workflow id'], companyIds: ['company id'], leaveTypeIds: [], ruleIds: ['rule id'] }],
    workflows: [{ id: 'workflow id', code: 'WF-001', name: 'Fictional Managers', reason: 'rules', allCompanies: false, companies: 2, groups: 1 },
      { id: 'old id', code: 'WF-002', name: 'Fictional Old', reason: 'archived', allCompanies: false, companies: 0, groups: 0 }],
    created: [{ id: 'made id', name: 'Fictional Made' }], employmentIds: ['employment id'],
    examples: [{ employmentId: 'employment id', companyId: 'company id', leaveTypeId: 'leave type id', days: 0.5, before: 'direct_manager', after: 'hr_admin' }],
  };
  it('prints the counts the plan asks for and whose leave it is about, and a name only when asked', () => {
    const text = conversionLines(report).join('\n');
    for (const part of ['9 assignment(s); 8 name a leave type, 1 a number of days, 2 a condition', '4 decide for nobody', '40 employee(s) who have not left, 3 of them not started yet; 1920 case(s) at 0, 0.5, 1, 2 day(s); 6 difference(s)',
      'WF-001: rules; 2 company(ies), 1 eligibility group(s)', 'WF-002: archived; no place', 'IN THE WAY: the workflow depends on the number of days', '  employment id', 'direct_manager  →  hr_admin', 'REFUSED. Nothing was written.']) {
      expect(text).toContain(part);
    }
    expect(text).not.toContain('Fictional');
    expect(conversionLines(report, true).join('\n')).toContain('WF-001 Fictional Managers');
  });
  it('says what a dry run, a conversion and a second run did', () => {
    const clean = { ...report, problems: [], employmentIds: [], examples: [] };
    expect(conversionLines({ ...clean, outcome: 'ready' }).at(-1)).toMatch(/^Dry run: .* nothing was written/);
    expect(conversionLines({ ...clean, outcome: 'converted' }).at(-1)).toMatch(/^Converted/);
    expect(conversionLines({ ...clean, outcome: 'alreadyConverted' })).toEqual(['Already converted. Nothing was changed.']);
  });
});
