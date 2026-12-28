/**
 * Board bf9cab9e, stage 2 — ASKING EVERYONE IN A LEVEL AT ONCE: the rules, without a database.
 *
 * Pinned here: what is stored with the Sequential Approval box ticked, not ticked, and for a workflow saved before the box
 * could be unticked; which steps are open; which of them one decision closes; and the words for such a level on the
 * workflow list, the employee's own request and Application Status. The database, the security functions and two decisions
 * at once are test/leave-approval-together-bf9cab9e-db.test.ts. All names are invented.
 */
import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '../messages/en.json';
import { requiresApprovalSteps } from '../core/leave';
import { draftsFromLevels, isSequential, levelsFromDrafts } from '../app/admin/leave-config/approval-chains/level-draft';
import { levelInWords } from '../app/admin/leave-config/approval-chains/level-words';
import {
  approvalChainKey, approvalLevelProblem, expandApprovalChain, isAskedTogether, placeApprovalSteps, sanitizeApprovalLevels, serializeApprovalLevels,
} from '../lib/leave-approval-kinds';
import {
  leaveStepLevels, openLeaveLevel, openLeaveSteps, openLevelProgress, stepsOfOneDecision, type LeaveStepState, type OpenStepApprover,
} from '../lib/leave-open-steps';
import { levelLines, type StatusLevel, type StatusTextDeps } from '../lib/leave-application-status';
import { approvalProgress, approverLine, pendingApprovalLine, type ApprovalTrailFull, type HistoryLineDeps } from '../lib/my-leave-history';
import { OPEN_STEP_CASES } from './helpers/leave-open-step-cases';

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333';
const person = (employmentId: string, source: number) => ({ kind: 'specific_employee', employmentId, source });
/** What a workflow saved before stage 2 holds for "Everyone Needs to Approve". */
const BEFORE = { kind: 'direct_manager', employmentId: null, source: 1, alternates: [person(A, 2), person(B, 2)], sequentialSources: true, mode: 'all_required' };
const TOGETHER = { ...BEFORE, askTogether: true };
const stored = (levels: unknown[]) => serializeApprovalLevels(sanitizeApprovalLevels(levels));

describe('what is stored', () => {
  it('a workflow saved before stage 2 reads as one after another, and saving it untouched writes the same bytes', () => {
    const [level] = sanitizeApprovalLevels([BEFORE]);
    expect(isAskedTogether(level!)).toBe(false);
    const drafts = draftsFromLevels([level!]);
    expect(drafts.map((d) => [d.mode, isSequential(d)])).toEqual([['all_required', true]]);
    expect(JSON.stringify(stored(levelsFromDrafts(drafts)))).toBe(JSON.stringify([BEFORE]));
  });
  it('the box ticked stores exactly what was stored before; not ticked adds askTogether and nothing else', () => {
    const drafts = draftsFromLevels(sanitizeApprovalLevels([BEFORE]));
    const save = (sequential: boolean) => JSON.stringify(stored(levelsFromDrafts(drafts.map((d) => ({ ...d, sequential })))));
    expect(save(true)).toBe(JSON.stringify([BEFORE]));
    expect(save(false)).toBe(JSON.stringify([TOGETHER]));
    // Opened again: not ticked, and back to the old bytes when it is ticked.
    const again = draftsFromLevels(sanitizeApprovalLevels([TOGETHER]));
    expect(again.map((d) => [d.mode, isSequential(d)])).toEqual([['all_required', false]]);
    expect(JSON.stringify(stored(levelsFromDrafts(again)))).toBe(JSON.stringify([TOGETHER]));
  });
  it('one Selected Employees card opens again as one card, whichever way its people are asked', () => {
    const people = { ...person(A, 1), alternates: [person(B, 2), person(C, 3)], sequentialSources: true, mode: 'all_required', askTogether: true };
    const drafts = draftsFromLevels(sanitizeApprovalLevels([people]));
    expect(drafts[0]!.sources.map((s) => s.employmentIds)).toEqual([[A, B, C]]);
    expect(JSON.stringify(stored(levelsFromDrafts(drafts)))).toBe(JSON.stringify([people]));
  });
  it('askTogether means nothing without Everyone Needs to Approve: it is never kept, and a post that says so is refused', () => {
    for (const without of [{ ...TOGETHER, mode: undefined }, { ...TOGETHER, sequentialSources: undefined }, { kind: 'hr_admin', askTogether: true }]) {
      expect(JSON.stringify(stored([without])), JSON.stringify(without)).not.toContain('askTogether');
    }
    expect(approvalLevelProblem(TOGETHER)).toBeNull();
    expect(approvalLevelProblem({ ...TOGETHER, mode: undefined })).toBe('unknown_mode');
    expect(approvalLevelProblem({ ...TOGETHER, askTogether: 'yes' })).toBe('unknown_mode');
    expect(approvalLevelProblem({ ...BEFORE, askTogether: false })).toBeNull();
  });
  it('the two ways are different chains', () => {
    expect(approvalChainKey(sanitizeApprovalLevels([BEFORE]))).not.toBe(approvalChainKey(sanitizeApprovalLevels([TOGETHER])));
  });
});

describe('the steps such a level writes', () => {
  it('one for each approver, in the order shown, as before; what is new is the level and that they are open together', () => {
    const chain = sanitizeApprovalLevels(['department_head', TOGETHER, BEFORE, 'hr_admin']);
    const names = expandApprovalChain(chain).map((step) => [step.employmentId ?? step.kind, step.alternates.length]);
    expect(names).toEqual([['department_head', 0], ['direct_manager', 0], [A, 0], [B, 0], ['direct_manager', 0], [A, 0], [B, 0], ['hr_admin', 0]]);
    expect(placeApprovalSteps(chain).map((p) => `${p.levelIndex}${p.openTogether ? ' together' : ''}`)).toEqual(['0', '1 together', '1 together', '1 together', '2', '2', '2', '3']);
    expect(requiresApprovalSteps(sanitizeApprovalLevels([TOGETHER]))).toBe(true);
  });
});

describe('which steps are open', () => {
  it.each(OPEN_STEP_CASES.map((c) => [c.name, c] as const))('%s', (_name, { steps, open }) => {
    expect(openLeaveSteps(steps).map((s) => s.stepIndex)).toEqual(open);
    expect(openLeaveSteps([...steps].reverse()).map((s) => s.stepIndex), 'whatever order they come in').toEqual(open);
  });
  it('a level asked at once is one entry of the list a person reads, and only it has a count', () => {
    const steps: LeaveStepState[] = [
      { stepIndex: 0, status: 'approved', levelIndex: 0, openTogether: false }, { stepIndex: 1, status: 'approved', levelIndex: 1, openTogether: true },
      { stepIndex: 2, status: 'pending', levelIndex: 1, openTogether: true }, { stepIndex: 3, status: 'pending', levelIndex: 1, openTogether: true },
      { stepIndex: 4, status: 'pending', levelIndex: 2, openTogether: false }, { stepIndex: 5, status: 'pending', levelIndex: 2, openTogether: false },
    ];
    expect(leaveStepLevels(steps).map((level) => level.map((s) => s.stepIndex))).toEqual([[0], [1, 2, 3], [4], [5]]);
    expect(openLevelProgress(steps)).toEqual({ approved: 1, total: 3 });
    expect(openLeaveLevel(steps)!.map((s) => s.stepIndex)).toEqual([1, 2, 3]);
    const later = steps.map((s) => (s.levelIndex === 1 ? { ...s, status: 'approved' } : s));
    expect(openLevelProgress(later), 'the next level asks one at a time').toBeNull();
    expect(openLevelProgress([])).toBeNull();
  });
});

describe('one decision is one person’s answer', () => {
  const step = (stepIndex: number): LeaveStepState => ({ stepIndex, status: 'pending', levelIndex: 0, openTogether: true });
  const asks = (stepIndex: number, who: string | null, kind = 'specific_employee'): OpenStepApprover => ({ stepIndex, kind, who });
  const all = [step(0), step(1), step(2)];
  const closes = (over: Partial<Parameters<typeof stepsOfOneDecision>[0]>) =>
    stepsOfOneDecision({ allowed: all, approvers: [], me: null, standIn: false, administers: false, ...over }).map((s) => s.stepIndex);

  it('somebody the level names twice decides once, for both', () => {
    expect(closes({ approvers: [asks(0, A), asks(1, B), asks(2, A, 'department_head')], me: A, allowed: [step(0), step(2)] })).toEqual([0, 2]);
  });
  it('an approver who also stands in for another one answers for themselves first, then for the other', () => {
    const approvers = [asks(0, B), asks(1, A), asks(2, C)];
    expect(closes({ approvers, me: A, allowed: [step(0), step(1)] })).toEqual([1]);
    expect(closes({ approvers, me: A, allowed: [step(0)] })).toEqual([0]);
  });
  it('somebody who stands in for two approvers closes one of them at a time', () => {
    const approvers = [asks(0, B), asks(1, C), asks(2, B, 'department_head')];
    expect(closes({ approvers, me: A })).toEqual([0, 2]);
    expect(closes({ approvers, me: A, allowed: [step(1)] })).toEqual([1]);
  });
  it('HR takes HR’s own step first, one role at a time, and otherwise one absent approver', () => {
    const approvers = [asks(0, B), asks(1, null, 'hr_admin'), asks(2, null, 'payroll')];
    expect(closes({ approvers, me: A, administers: true })).toEqual([1]);
    expect(closes({ approvers, me: A, administers: true, allowed: [step(0), step(2)] })).toEqual([0]);
    expect(closes({ approvers, me: A, administers: true, allowed: [step(2)] })).toEqual([2]);
    expect(closes({ approvers: [asks(0, null, 'hr_admin'), asks(1, null, 'hr_manager')], me: A, administers: true, allowed: [step(0), step(1)] })).toEqual([0]);
  });
  it('a stand-in who cannot see the employee answers for the person, not for a role they hold elsewhere', () => {
    const approvers = [asks(0, null, 'hr_admin'), asks(1, B)];
    expect(closes({ approvers, me: A, standIn: true, allowed: [step(0), step(1)] })).toEqual([1]);
  });
  it('nothing may be decided: nothing is closed', () => {
    expect(closes({ allowed: [], me: A })).toEqual([]);
  });
});

describe('the words', () => {
  const words = { or: 'or', and: 'and', then: 'then', anyOne: 'Any One Approver', all: 'Everyone Needs to Approve', sequential: 'Sequential Approval', atOnce: 'all asked at once' };
  const kinds = new Proxy({}, { get: (_, kind) => `<${String(kind)}>` }) as Parameters<typeof levelInWords>[2];
  it('a workflow in one line says whether its people are asked at once or one after another', () => {
    const say = (level: unknown) => levelInWords(sanitizeApprovalLevels([level])[0]!, words, kinds, (id) => ({ [A]: 'Aina', [B]: 'Daniel' })[id] ?? null);
    expect(say(TOGETHER)).toBe('<direct_manager> and Aina and Daniel (Everyone Needs to Approve, all asked at once)');
    expect(say(BEFORE)).toBe('<direct_manager>, then Aina, then Daniel (Everyone Needs to Approve, Sequential Approval)');
  });

  const tLeave = createTranslator({ locale: 'en', messages: { screen: en.leave }, namespace: 'screen' }) as unknown as HistoryLineDeps['t'];
  const names = (type: 'conjunction' | 'disjunction') => (list: string[]) => new Intl.ListFormat('en', { type }).format(list);
  const at = (day: number) => new Date(Date.UTC(2027, 0, day, 2));
  const own: HistoryLineDeps = {
    t: tLeave, kindLabel: (kind) => (kind === 'hr_admin' ? 'HR' : kind ? 'Approver' : null), fmtInstant: (d) => (d ? `day ${new Date(d).getUTCDate()}` : null),
    listNames: (list, everyone) => names(everyone ? 'conjunction' : 'disjunction')(list),
  };
  const ownStep = (stepIndex: number, approverName: string | null, over: Partial<ApprovalTrailFull['steps'][number]> = {}): ApprovalTrailFull['steps'][number] =>
    ({ stepIndex, kind: approverName ? 'specific_employee' : 'hr_admin', approverName, alternateNames: [], status: 'pending', decidedByName: null, decidedAt: null, levelIndex: 0, openTogether: true, ...over });
  const trail = (steps: ApprovalTrailFull['steps']) => ({ status: 'pending', singleLevelApproverName: null, steps }) as unknown as ApprovalTrailFull;
  const request = { status: 'pending', appliedOn: at(1), decidedAt: null };

  it('the employee reads everyone who has not decided, and the level counts as one', () => {
    const steps = [ownStep(0, 'Aina', { status: 'approved', decidedByName: 'Aina', decidedAt: at(2) }), ownStep(1, 'Daniel'), ownStep(2, null), ownStep(3, 'Farah', { levelIndex: 1, openTogether: false })];
    expect(pendingApprovalLine(trail(steps))).toEqual({ level: 1, of: 2, kind: 'specific_employee', names: ['Daniel'], everyone: true, roles: ['hr_admin'] });
    expect(approverLine(request, trail(steps), null, own)).toBe('Waiting for Daniel and HR · Level 1 of 2');
    const lines = approvalProgress(request, trail(steps), null, own);
    expect(lines.filter((l) => l.state === 'current')).toHaveLength(2);
    expect(lines.filter((l) => l.label.startsWith('Level 1'))).toHaveLength(3);
    expect(lines.filter((l) => l.label.startsWith('Level 2')).map((l) => l.state)).toEqual(['upcoming']);
  });
  it('who decided, and for whom: the one who ended it, whatever their place in the level', () => {
    const decided = (stepIndex: number, by: string, day: number, over: Partial<ApprovalTrailFull['steps'][number]> = {}) =>
      ownStep(stepIndex, by, { status: 'approved', decidedByName: by, decidedAt: at(day), actingMode: 'assigned', ...over });
    const cover = { actingMode: 'delegate', onBehalfOfName: 'Marcus' };
    const said = (status: 'approved' | 'rejected', by: string, steps: ApprovalTrailFull['steps']) =>
      approverLine({ ...request, status }, { ...trail(steps), status, decidedByName: by }, null, own);
    const alone = said('approved', 'Daniel', [decided(0, 'Aina', 2, cover), decided(1, 'Daniel', 3)]);
    expect(alone).toBe(tLeave('myLeave.approvedBy', { name: 'Daniel' }));
    expect(said('approved', 'Aina', [decided(0, 'Aina', 4, cover), decided(1, 'Daniel', 3)]), 'the first in order, last to decide').toContain('Marcus');
    expect(said('approved', 'Aina', [decided(0, 'Aina', 4, cover), decided(1, 'Aina', 3)]), 'one person: for another last').toContain('Marcus');
    expect(said('rejected', 'Daniel', [decided(0, 'Aina', 4, cover), decided(1, 'Daniel', 3, { status: 'rejected' }), ownStep(2, 'Farah')])).toBe(tLeave('myLeave.rejectedBy', { name: 'Daniel' }));
    expect(said('approved', 'Daniel', [decided(0, 'Aina', 4, { ...cover, openTogether: false }), decided(1, 'Daniel', 3, { openTogether: false })]), 'in order: the last level').toBe(alone);
  });
  it('an approval from a login without an employment has no name: the line says the approver type and the time, never an empty name', () => {
    const steps = [ownStep(0, 'Aina', { status: 'approved', decidedByName: 'Aina', decidedAt: at(2) }), ownStep(1, null, { status: 'approved', decidedAt: at(3) })];
    const level = (role: string, name?: string) => name ? tLeave('myLeave.progressLevelNamed', { level: 1, role, name }) : tLeave('myLeave.progressLevel', { level: 1, role });
    const lines = (status: string, given: ApprovalTrailFull['steps']) => approvalProgress({ ...request, status, decidedAt: at(3) }, { ...trail(given), status }, null, own).slice(1).map((l) => [l.label, l.state]);
    expect(lines('approved', steps)).toEqual([[level('Approver', 'Aina'), 'done'], [level('HR'), 'done'], [tLeave('myLeave.progressOutcomeApproved'), 'done']]);
    expect(lines('rejected', [steps[0]!, { ...steps[1]!, status: 'rejected' }])).toEqual([[level('Approver', 'Aina'), 'done'], [level('HR'), 'rejected'], [tLeave('myLeave.progressOutcomeRejected'), 'rejected']]);
    // The row's own cell has nobody to name, and says nothing: never "Approved by" and no name.
    expect(approverLine({ ...request, status: 'approved' }, { ...trail(steps), status: 'approved', decidedByName: null }, null, own)).toBeNull();
  });
  it('a level that runs in order still waits for one, and each step counts as a level, as before', () => {
    const steps = [ownStep(0, 'Aina', { openTogether: false }), ownStep(1, 'Daniel', { openTogether: false })];
    expect(pendingApprovalLine(trail(steps))).toEqual({ level: 1, of: 2, kind: 'specific_employee', names: ['Aina'] });
    const before = steps.map(({ levelIndex: _l, openTogether: _o, ...rest }) => rest) as ApprovalTrailFull['steps'];
    expect(approverLine(request, trail(before), null, own)).toBe(approverLine(request, trail(steps), null, own));
    expect(approvalProgress(request, trail(before), null, own)).toEqual(approvalProgress(request, trail(steps), null, own));
  });

  const screen = createTranslator({ locale: 'en', messages: { screen: en.leaveApplicationStatus }, namespace: 'screen' }) as unknown as StatusTextDeps['t'];
  const status: StatusTextDeps = { t: screen, tLeave, either: names('disjunction'), every: names('conjunction') };
  const line = (name: string, over: Partial<StatusLevel> = {}): StatusLevel => ({
    kind: 'specific_employee', status: 'pending', levelIndex: 0, openTogether: true, approvers: [{ kind: 'specific_employee', name, code: null }],
    decidedByName: null, decidedAt: null, actingMode: null, onBehalfOfName: null, ...over,
  } as StatusLevel);
  it('Application Status: each approver has a line of the level, and all wait since the level opened', () => {
    const shown = levelLines([
      line('Aina', { status: 'approved', decidedByName: 'Aina', decidedAt: at(5) }), line('Daniel'), line('Farah'), line('Grace', { levelIndex: 1, openTogether: false }),
    ], at(1), true, at(6), status);
    expect(shown.map((l) => [l.level, l.state])).toEqual([[1, 'done'], [1, 'current'], [1, 'current'], [2, 'upcoming']]);
    const waiting = shown.filter((l) => l.state === 'current').map((l) => l.detail);
    expect(waiting, 'Aina’s answer does not restart the clock of the others').toEqual([screen('waitingFor', { days: 5 }), screen('waitingFor', { days: 5 })]);
    const inOrder = levelLines([line('Aina', { status: 'approved', decidedByName: 'Aina', decidedAt: at(5), openTogether: false }), line('Daniel', { openTogether: false })], at(1), true, at(6), status);
    expect(inOrder.at(-1)!.detail, 'one after another: since the one before decided').toBe(screen('waitingFor', { days: 1 }));
  });
});
