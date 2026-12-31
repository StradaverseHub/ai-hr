/**
 * Board fda51b37 — PER-LEVEL MODE AND SEQUENTIAL SOURCES: the rules, without a database.
 *
 * What a level means has one owner (lib/leave-approval-kinds.ts) and the screen's working copy has another
 * (approval-chains/level-draft.ts). Pinned here: which flags survive a parse, the consecutive steps each combination
 * compiles to, which steps are skipped when somebody is missing, that no two different chains share a key, and that a
 * card opened from a stored template and left alone gives back exactly what was stored. Asking everyone at once
 * (bf9cab9e stage 2) is test/leave-approval-together-bf9cab9e.test.ts.
 */
import { describe, expect, it } from 'vitest';
import { applyChainDropRules, requiresApprovalSteps } from '../core/leave';
import {
  approvalChainKey, approvalLevelProblem, approvalSourcesOf, expandApprovalChain, expandLevelToSteps, isAnyOneLevel, levelKey,
  sanitizeApprovalLevels, serializeApprovalLevels, type ApprovalLevel,
} from '../lib/leave-approval-kinds';
import {
  draftsFromLevels, isSequential, levelFromDraft, levelIssue, levelsFromDrafts, moveItem, nextSourceKind, offersSequential, tooManySteps,
  type LevelDraft, type SourceDraft,
} from '../app/admin/leave-config/approval-chains/level-draft';
import { levelInWords } from '../app/admin/leave-config/approval-chains/level-words';
import { storedLevelShapes } from './helpers/leave-approval-levels-reference';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const person = (employmentId: string, source?: number) => ({ kind: 'specific_employee', employmentId, ...(source ? { source } : {}) });
const one = (stored: unknown): ApprovalLevel => {
  const levels = sanitizeApprovalLevels([stored]);
  expect(levels).toHaveLength(1);
  return levels[0];
};
/** Direct Superior, then either of two named people. */
const sequential = { kind: 'direct_manager', employmentId: null, source: 1, alternates: [person(A, 2), person(B, 2)], sequentialSources: true };
const everyone = { ...sequential, mode: 'all_required' };
/** A step as "kind or person, or …", so an expected chain reads as one. */
type StepLike = { kind: string; employmentId?: string | null };
const step = (l: StepLike & { alternates: readonly StepLike[] }) => [l, ...l.alternates].map((a) => a.employmentId ?? a.kind).join(' or ');

describe('fda51b37 — what a stored level may say', () => {
  it('a sequential level comes back as it was stored, byte for byte', () => {
    for (const stored of [sequential, everyone]) {
      expect(JSON.stringify(serializeApprovalLevels(sanitizeApprovalLevels([stored])))).toBe(JSON.stringify([stored]));
    }
  });
  it('drops both flags from a level with fewer than two sources', () => {
    const plain = { kind: 'hr_admin', employmentId: null, alternates: [] };
    expect(one({ kind: 'hr_admin', sequentialSources: true, mode: 'all_required', source: 1 })).toEqual(plain);
    const oneSource = one({ ...person(A, 1), alternates: [person(B, 1)], sequentialSources: true, mode: 'all_required' });
    expect(oneSource).toEqual({ ...person(A), alternates: [person(B)] });
    expect(Object.keys(oneSource)).toEqual(['kind', 'employmentId', 'alternates']);
    // The second source disappears in cleaning, so the flags go with it.
    expect(one({ kind: 'hr_admin', source: 1, alternates: [{ kind: 'retired_kind', source: 2 }], sequentialSources: true })).toEqual(plain);
  });
  it('drops a mode without sequentialSources, and any mode it does not know', () => {
    const either = { kind: 'direct_manager', employmentId: null, alternates: [{ kind: 'hr_admin', employmentId: null }] };
    expect(one({ kind: 'direct_manager', alternates: ['hr_admin'], mode: 'all_required' })).toEqual(either);
    expect(one({ kind: 'direct_manager', alternates: ['hr_admin'], sequentialSources: 'yes', mode: 'all_required' })).toEqual(either);
    expect(one({ ...sequential, mode: 'all_any_order' })).not.toHaveProperty('mode');
  });
  it('renumbers the sources in the order they are listed and keeps each one together', () => {
    const level = one({ kind: 'hr_admin', source: 7, alternates: [person(A, 3), { kind: 'payroll', source: 9 }, person(B, 3)], sequentialSources: true });
    expect(approvalSourcesOf(level).map((s) => s.map((a) => a.employmentId ?? a.kind))).toEqual([['hr_admin'], [A, B], ['payroll']]);
    expect([level, ...level.alternates].map((a) => a.source)).toEqual([1, 2, 2, 3]);
  });
  it('an approver with no source number is a source of its own', () => {
    expect(approvalSourcesOf(one({ kind: 'direct_manager', alternates: ['hr_admin', 'payroll'], sequentialSources: true }))).toHaveLength(3);
  });
  it('a sequential level is not an any-one level; the same approvers without the flag are', () => {
    expect(isAnyOneLevel(one(sequential))).toBe(false);
    expect(isAnyOneLevel(one({ kind: 'direct_manager', alternates: [person(A), person(B)] }))).toBe(true);
  });
});

describe('fda51b37 — the steps a level compiles to', () => {
  it('Any One Approver, Sequential off: one step any of them clears, the level untouched', () => {
    const level = one({ kind: 'direct_manager', alternates: [person(A), person(B)] });
    expect(expandLevelToSteps(level)).toEqual([level]);
    expect(expandLevelToSteps(level)[0]).toBe(level);
  });
  it('Any One Approver, Sequential on: one approval per source, in order', () => {
    expect(expandLevelToSteps(one(sequential)).map(step)).toEqual(['direct_manager', `${A} or ${B}`]);
  });
  it('All Approvers, Sequential on: every approver, one after another, in the listed order', () => {
    expect(expandLevelToSteps(one(everyone)).map(step)).toEqual(['direct_manager', A, B]);
  });
  it('All Approvers without Sequential is not stored: it reads as the plain level', () => {
    expect(expandLevelToSteps(one({ kind: 'direct_manager', alternates: [person(A)], mode: 'all_required' })).map(step)).toEqual([`direct_manager or ${A}`]);
  });
  it('compiled steps are ordinary levels: no flags and no source numbers reach a step row', () => {
    for (const compiled of expandApprovalChain(sanitizeApprovalLevels([sequential, everyone]))) {
      expect(Object.keys(compiled)).toEqual(['kind', 'employmentId', 'alternates']);
      for (const a of compiled.alternates) expect(Object.keys(a)).toEqual(['kind', 'employmentId']);
    }
  });
  it('the steps of every level follow each other in level order', () => {
    expect(expandApprovalChain(sanitizeApprovalLevels(['department_head', sequential, 'hr_admin', everyone])).map(step))
      .toEqual(['department_head', 'direct_manager', `${A} or ${B}`, 'hr_admin', 'direct_manager', A, B]);
  });
  it('a chain with no sequential level is returned as it was', () => {
    for (const { stored } of storedLevelShapes(A, B)) {
      const levels = sanitizeApprovalLevels(stored);
      expect(expandApprovalChain(levels)).toEqual(levels);
    }
  });
});

describe('fda51b37 — missing approvers and step rows', () => {
  const facts = { hasManager: true, managerManager: null, deptHead: null, buHead: null, endedFixedApprovers: [] };
  const kept = (stored: unknown[], over: Partial<typeof facts> = {}) =>
    applyChainDropRules(expandApprovalChain(sanitizeApprovalLevels(stored)), { ...facts, ...over }).filter((l) => l.kept).map((l) => step(l));
  it('skips only the source that resolves to nobody', () => {
    expect(kept([sequential], { hasManager: false })).toEqual([`${A} or ${B}`]);
    expect(kept([everyone], { hasManager: false })).toEqual([A, B]);
    expect(kept([{ kind: 'department_head', source: 1, alternates: [{ kind: 'direct_manager', source: 2 }, { kind: 'hr_admin', source: 3 }], sequentialSources: true }]))
      .toEqual(['direct_manager', 'hr_admin']);
  });
  it('the same missing person on a plain level only narrows who may clear it', () => {
    expect(kept([{ kind: 'direct_manager', alternates: ['hr_admin'] }], { hasManager: false })).toEqual(['direct_manager or hr_admin']);
  });
  it('one plain Direct Superior level still writes no step; a sequential level always does', () => {
    expect(requiresApprovalSteps(sanitizeApprovalLevels(['direct_manager']))).toBe(false);
    expect(requiresApprovalSteps(sanitizeApprovalLevels([{ kind: 'direct_manager', sequentialSources: true, mode: 'all_required' }]))).toBe(false);
    expect(requiresApprovalSteps(sanitizeApprovalLevels([sequential]))).toBe(true);
    expect(requiresApprovalSteps(sanitizeApprovalLevels([everyone]))).toBe(true);
  });
});

describe('fda51b37 — two different chains never share a key', () => {
  const chains: Record<string, unknown[]> = {
    'superior or HR': [{ kind: 'direct_manager', alternates: ['hr_admin'] }],
    'superior then HR, two levels': ['direct_manager', 'hr_admin'],
    'superior then HR, one sequential level': [{ kind: 'direct_manager', source: 1, alternates: [{ kind: 'hr_admin', source: 2 }], sequentialSources: true }],
    'superior and HR, one sequential level': [{ kind: 'direct_manager', source: 1, alternates: [{ kind: 'hr_admin', source: 2 }], sequentialSources: true, mode: 'all_required' }],
    'HR then superior, one sequential level': [{ kind: 'hr_admin', source: 1, alternates: [{ kind: 'direct_manager', source: 2 }], sequentialSources: true }],
    'superior, then A or B': [sequential],
    'superior, then A, then B': [{ kind: 'direct_manager', source: 1, alternates: [person(A, 2), person(B, 3)], sequentialSources: true }],
    'superior or A, then B': [{ kind: 'direct_manager', source: 1, alternates: [person(A, 1), person(B, 2)], sequentialSources: true }],
    'superior, A and B': [everyone],
    'superior or A or B': [{ kind: 'direct_manager', alternates: [person(A), person(B)] }],
  };
  it('across the mode, the tick box, the grouping, the order and the level boundary', () => {
    const keys = Object.entries(chains).map(([name, stored]) => [name, approvalChainKey(sanitizeApprovalLevels(stored))] as const);
    for (const [name, key] of keys) expect(keys.filter(([, other]) => other === key).map(([n]) => n), key).toEqual([name]);
  });
  it('the key of every level without the flags is what it was', () => {
    expect(levelKey(one({ kind: 'direct_manager', alternates: ['hr_admin'] }))).toBe('direct_manager|hr_admin');
    expect(levelKey(one(person(A)))).toBe(`specific_employee:${A}`);
  });
});

describe('fda51b37 — a posted level that would be stored differently is named, not cleaned', () => {
  it('accepts what the cards post, and everything without the flags as before', () => {
    for (const posted of [sequential, everyone, 'hr_admin', { kind: 'retired_kind' }, null, { kind: 'direct_manager', alternates: ['hr_admin', 'hr_admin'] }]) {
      expect(approvalLevelProblem(posted), JSON.stringify(posted)).toBeNull();
    }
  });
  it('refuses All Approvers over the people of one source, an approver that would vanish, and an unknown mode', () => {
    expect(approvalLevelProblem({ ...person(A, 1), alternates: [person(B, 1)], sequentialSources: true, mode: 'all_required' })).toBe('all_needs_sources');
    expect(approvalLevelProblem({ kind: 'direct_manager', alternates: ['hr_admin'], mode: 'all_required' })).toBe('all_needs_sources');
    expect(approvalLevelProblem({ ...sequential, alternates: [person(A, 2), person(A, 3)] })).toBe('approver_dropped');
    expect(approvalLevelProblem({ ...sequential, alternates: [{ kind: 'specific_employee', source: 2 }] })).toBe('approver_dropped');
    expect(approvalLevelProblem({ ...sequential, mode: 'all_any_order' })).toBe('unknown_mode');
  });
});

describe('fda51b37 — the level cards\' working copy', () => {
  const source = (id: string, kind: SourceDraft['kind'], employmentIds: string[] = []): SourceDraft => ({ id, kind, employmentIds });
  const card = (over: Partial<LevelDraft> = {}): LevelDraft =>
    ({ id: 'l', mode: 'any_one', sequential: false, hrAlternative: false, sources: [source('a', 'direct_manager'), source('b', 'specific_employee', [A, B])], ...over });
  const saved = (draft: LevelDraft) => serializeApprovalLevels(sanitizeApprovalLevels(levelsFromDrafts([draft])));

  it('opening any stored template and saving it unchanged stores the same bytes', () => {
    const shapes = [...storedLevelShapes(A, B).filter((s) => s.canonical), { name: 'sequential', stored: [sequential] }, { name: 'everyone', stored: ['hr_admin', everyone] }];
    expect(shapes.length).toBeGreaterThan(15);
    for (const { name, stored } of shapes) {
      const levels = sanitizeApprovalLevels(stored);
      const back = levelsFromDrafts(draftsFromLevels(levels));
      expect(JSON.stringify(back), name).toBe(JSON.stringify(levels));
      expect(JSON.stringify(serializeApprovalLevels(sanitizeApprovalLevels(back))), name).toBe(JSON.stringify(stored));
    }
  });
  it('stores each combination as the plan says', () => {
    expect(saved(card())).toEqual([{ kind: 'direct_manager', employmentId: null, alternates: [person(A), person(B)] }]);
    expect(saved(card({ sequential: true }))).toEqual([sequential]);
    expect(saved(card({ sequential: true, mode: 'all_required' }))).toEqual([everyone]);
    // bf9cab9e stage 2: with the tick box off everyone is asked at once, and it is the unticked box that is stored.
    expect(saved(card({ sequential: false, mode: 'all_required' }))).toEqual([{ ...everyone, askTogether: true }]);
  });
  it('offers the tick box at two sources, with either mode, and leaves it to HR', () => {
    const single = card({ sources: [source('a', 'direct_manager')], sequential: true, mode: 'all_required' });
    expect([offersSequential(single), isSequential(single)]).toEqual([false, false]);
    expect(saved(single)).toEqual(['direct_manager']);
    expect([offersSequential(card()), isSequential(card())]).toEqual([true, false]);
    expect([offersSequential(card({ mode: 'all_required' })), isSequential(card({ mode: 'all_required' })), isSequential(card({ mode: 'all_required', sequential: true }))]).toEqual([true, false, true]);
  });
  it('names what stops a save, on the source it belongs to', () => {
    expect(levelIssue(card(), true)).toBeNull();
    expect(levelIssue(card({ sources: [] }), true)).toEqual({ code: 'no_source', source: null });
    expect(levelIssue(card({ sources: [source('a', 'hr_admin'), source('b', 'specific_employee')] }), true)).toEqual({ code: 'incomplete', source: 1 });
    // bf9cab9e: one source of several people is stored as one source each, so every one of them approves.
    expect(levelIssue(card({ mode: 'all_required', sources: [source('b', 'specific_employee', [A, B])] }), true)).toBeNull();
    expect(levelIssue(card({ mode: 'all_required', sources: [source('b', 'specific_employee', [A])] }), true)).toBeNull();
    expect(levelFromDraft(card({ sources: [source('b', 'specific_employee')] }))).toBeNull();
  });
  it('counts the steps a request would carry when a level runs in order or everyone must approve', () => {
    const people = Array.from({ length: 21 }, (_, i) => `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`);
    const many = card({ sources: [source('a', 'hr_admin'), source('b', 'specific_employee', people)] });
    expect(tooManySteps([many])).toBeNull();
    expect(tooManySteps([{ ...many, sequential: true }])).toBeNull();
    for (const sequential of [true, false]) expect(tooManySteps([{ ...many, mode: 'all_required', sequential }])).toBe(22);
  });
  it('a new source starts on the lowest superior the level does not ask, and moving keeps every item', () => {
    expect(nextSourceKind(card())).toBe('manager_manager');
    expect(nextSourceKind(card({ sources: [source('a', 'hr_admin')] }))).toBe('direct_manager');
    expect(moveItem(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(moveItem(['a', 'b'], 0, 2)).toEqual(['a', 'b']);
  });
});

describe('fda51b37 — a level in one line', () => {
  const words = { or: 'or', and: 'and', then: 'then', anyOne: 'Any One Approver', all: 'All Approvers', sequential: 'Sequential Approval', atOnce: 'all asked at once' };
  const kinds = {
    direct_manager: 'Direct Superior', manager_manager: 'Second-Level Direct Superior', third_level_manager: 'Third-Level Direct Superior',
    fourth_level_manager: 'Fourth-Level Direct Superior', fifth_level_manager: 'Fifth-Level Direct Superior', department_head: 'Department Head', business_unit_head: 'Business Unit Head',
    hr_admin: 'HR', hr_manager: 'HR Manager', payroll: 'Payroll', custom_role: 'Custom Role', specific_employee: 'Selected Employees',
  };
  const names: Record<string, string> = { [A]: 'Aina', [B]: 'Daniel' };
  const say = (stored: unknown, nameOf: (id: string) => string | null = (id) => names[id]) => levelInWords(one(stored), words, kinds, nameOf);
  it('says the mode, the tick box and the source order; one approver is just their name', () => {
    expect(say('direct_manager')).toBe('Direct Superior');
    expect(say(person(A))).toBe('Aina');
    expect(say({ kind: 'direct_manager', alternates: ['hr_admin'] })).toBe('Direct Superior or HR (Any One Approver)');
    expect(say(sequential)).toBe('Direct Superior, then Aina or Daniel (Any One Approver, Sequential Approval)');
    expect(say(everyone)).toBe('Direct Superior, then Aina, then Daniel (All Approvers, Sequential Approval)');
  });
  it('where people cannot be named, a source of several is counted once', () => {
    expect(say(sequential, () => null)).toBe('Direct Superior, then Selected Employees (2) (Any One Approver, Sequential Approval)');
    expect(say(person(A), () => null)).toBe('Selected Employees');
  });
});
