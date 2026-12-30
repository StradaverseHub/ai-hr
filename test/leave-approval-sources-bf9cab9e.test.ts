/**
 * Board bf9cab9e, revision 3 — THE TWO APPROVER SOURCES OF ATTENDANCE: the rules, without a database.
 *
 * What a level means has one owner (lib/leave-approval-kinds.ts), the screen's working copy another (approval-chains/level-draft.ts).
 *
 *  1. Every shape a workflow is stored in comes back byte for byte when it is opened and saved: an older source is never rewritten.
 *  2. "HR can approve instead of this superior" is one stored shape, first to fifth level, and no other level shows the tick.
 *  3. Which older sources a save adds: what the same workflow holds stays, moves or goes; one more, and any in a new one, is refused.
 *  4. The refusal, the tick and the corrected sentence about a request with every level skipped, in six languages.
 *
 * The database half is test/leave-approval-sources-bf9cab9e-db.test.ts, the screen test/leave-approval-sources-bf9cab9e.dom.test.tsx.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ locale: 'en', messageErrors: [] as string[] }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  const { messagesForLocale } = await import('../i18n/catalogs');
  return { getTranslations: async (namespace: string) => createTranslator({ locale: state.locale, messages: await messagesForLocale(state.locale as never), namespace: namespace as never,
    onError: (error) => { state.messageErrors.push(String(error)); } }) };
});

import { olderSourceRefusal } from '../app/admin/leave-config/approval-chains/labels';
import {
  draftsFromLevels, isHrAlternative, isSequential, levelIssue, levelsFromDrafts, nextLevelKind, nextSourceKind, offersHrAlternative, offersSequential, withSources,
  type LevelDraft, type SourceDraft,
} from '../app/admin/leave-config/approval-chains/level-draft';
import { messagesForLocale } from '../i18n/catalogs';
import { locales } from '../i18n/config';
import {
  LEVEL_KINDS, OLDER_SOURCE_KINDS, SUPERIOR_LEVEL_KINDS, hasHrAlternative, isOlderSourceKind, olderSourcesAdded, olderSourcesOf, sanitizeApprovalLevels, serializeApprovalLevels,
  type LeaveLevelKind,
} from '../lib/leave-approval-kinds';
import en from '../messages/en.json';
import { storedLevelShapes } from './helpers/leave-approval-levels-reference';

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222';
const person = (employmentId: string) => ({ kind: 'specific_employee', employmentId });
const orHr = (kind: string) => ({ kind, employmentId: null, alternates: ['hr_admin'] });
/** Two sources, one after another. */
const inOrder = (kind: string, second: string, more: object = {}) => ({ kind, employmentId: null, source: 1, alternates: [{ kind: second, source: 2 }], sequentialSources: true, ...more });
const drafts = (...stored: unknown[]) => draftsFromLevels(sanitizeApprovalLevels(stored));
const only = (...stored: unknown[]): LevelDraft => { const all = drafts(...stored); expect(all).toHaveLength(1); return all[0]!; };
const source = (kind: LeaveLevelKind, employmentIds: string[] = []): SourceDraft => ({ id: `s-${kind}`, kind, employmentIds });
const saved = (all: LevelDraft[]) => serializeApprovalLevels(levelsFromDrafts(all));

/** Not the tick: HR is a source of its own in all of them, or not in the level at all. */
const OTHER_LEVELS: [string, unknown, number][] = [
  ['HR first, the superior second', { kind: 'hr_admin', employmentId: null, alternates: ['direct_manager'] }, 2],
  ['superior, HR and a named person', { kind: 'direct_manager', employmentId: null, alternates: ['hr_admin', person(A)] }, 3],
  ['two superiors and HR', { kind: 'direct_manager', employmentId: null, alternates: ['manager_manager', 'hr_admin'] }, 3],
  ['superior or HR Manager', { kind: 'direct_manager', employmentId: null, alternates: ['hr_manager'] }, 2],
  ['department head or HR', orHr('department_head'), 2],
  ['superior, then HR, one after another', inOrder('direct_manager', 'hr_admin'), 2],
  ['superior and HR, everyone, in order', inOrder('direct_manager', 'hr_admin', { mode: 'all_required' }), 2],
  ['superior and HR, everyone at once', inOrder('direct_manager', 'hr_admin', { mode: 'all_required', askTogether: true }), 2],
  ['superior alone', 'direct_manager', 1],
  ['HR alone', 'hr_admin', 1],
];

afterEach(() => { state.locale = 'en'; state.messageErrors.length = 0; });

describe('a workflow that is opened and saved without a change', () => {
  const SHAPES = [
    ...storedLevelShapes(A, B),
    ...SUPERIOR_LEVEL_KINDS.map((kind) => ({ name: `${kind} or HR`, stored: [orHr(kind)], canonical: true })),
    ...OTHER_LEVELS.map(([name, stored]) => ({ name, stored: [stored], canonical: true })),
    { name: 'the built-in route with the tick', stored: [orHr('direct_manager'), 'hr_admin'], canonical: true },
  ];
  it.each(SHAPES)('$name: the same bytes', ({ stored, canonical }) => {
    const levels = sanitizeApprovalLevels(stored), again = JSON.stringify(saved(draftsFromLevels(levels)));
    expect(again).toBe(JSON.stringify(serializeApprovalLevels(levels)));
    if (canonical) expect(again).toBe(JSON.stringify(stored));
    // And the server has nothing to refuse, whatever the workflow holds.
    expect(olderSourcesAdded(sanitizeApprovalLevels(JSON.parse(again)), levels)).toEqual([]);
  });
});

describe('HR can approve instead of this superior', () => {
  it.each(SUPERIOR_LEVEL_KINDS)('%s or HR opens as one source with the tick', (kind) => {
    const level = only(orHr(kind));
    expect([level.sources.map((one) => one.kind), offersHrAlternative(level), isHrAlternative(level)]).toEqual([[kind], true, true]);
    expect(olderSourcesOf(sanitizeApprovalLevels([orHr(kind)])), 'HR beside the superior is no older source').toEqual([]);
    // Unticked it is the superior alone; ticked again it is what it was.
    expect(saved([{ ...level, hrAlternative: false }])).toEqual([kind]);
    expect(saved([{ ...only(kind), hrAlternative: true }])).toEqual([orHr(kind)]);
  });

  it.each(OTHER_LEVELS)('%s is not the tick', (_name, stored, cards) => {
    const level = only(stored);
    expect([level.sources.length, level.hrAlternative, isHrAlternative(level)]).toEqual([cards, false, false]);
    expect(hasHrAlternative(sanitizeApprovalLevels([stored])[0]!)).toBe(false);
  });

  it('is offered for one Direct Superior with Any One Approver, and the ticked level still counts as one source', () => {
    const level = only('direct_manager');
    expect([offersHrAlternative(level), isHrAlternative(level), offersSequential({ ...level, hrAlternative: true })]).toEqual([true, false, false]);
    for (const other of [{ ...level, mode: 'all_required' as const }, { ...level, sources: [] }, { ...level, sources: [source('specific_employee', [A])] },
      { ...level, sources: [source('hr_admin')] }, { ...level, sources: [source('direct_manager'), source('manager_manager')] }]) {
      expect(offersHrAlternative(other)).toBe(false);
      expect(isHrAlternative({ ...other, hrAlternative: true }), 'a tick that does not apply is not stored').toBe(false);
    }
    expect(saved([{ ...level, mode: 'all_required', hrAlternative: true }])).toEqual(['direct_manager']);
  });

  it('another superior level keeps the tick; any other change of the sources takes it away, and it does not come back by itself', () => {
    const level = only(orHr('direct_manager'));
    expect(saved([withSources(level, [source('third_level_manager')])])).toEqual([orHr('third_level_manager')]);
    for (const sources of [[...level.sources, source('manager_manager')], [source('specific_employee', [A])], []]) {
      const changed = withSources(level, sources);
      expect(changed.hrAlternative).toBe(false);
      expect(isHrAlternative(withSources(changed, level.sources))).toBe(false);
    }
  });
});

describe('older sources', () => {
  it('are the six kinds that are neither a superior nor a named person', () => {
    expect(LEVEL_KINDS.filter((kind) => isOlderSourceKind(kind)).sort()).toEqual([...OLDER_SOURCE_KINDS].sort());
    expect(LEVEL_KINDS.filter((kind) => !isOlderSourceKind(kind)).sort()).toEqual([...SUPERIOR_LEVEL_KINDS, 'specific_employee'].sort());
  });

  it('never start a new source or a new level: those are the lowest free superior, then employees', () => {
    const all = drafts(...SUPERIOR_LEVEL_KINDS);
    expect(all.map((_, count) => nextLevelKind(all.slice(0, count)))).toEqual([...SUPERIOR_LEVEL_KINDS]);
    expect(nextLevelKind(all)).toBe('specific_employee');
    expect(nextLevelKind(drafts('hr_admin'))).toBe('direct_manager');
    const level = only({ kind: 'direct_manager', alternates: SUPERIOR_LEVEL_KINDS.slice(1) });
    expect(level.sources.map((_, count) => nextSourceKind({ ...level, sources: level.sources.slice(0, count) }))).toEqual([...SUPERIOR_LEVEL_KINDS]);
    expect(nextSourceKind(level)).toBe('specific_employee');
    expect(nextSourceKind(only('hr_admin'))).toBe('direct_manager');
  });

  it.each<[string, unknown[], unknown[] | null, { level: number; kind: string }[]]>([
    ['kept', ['direct_manager', 'hr_admin'], ['direct_manager', 'hr_admin'], []],
    ['moved to another place', ['hr_admin', 'direct_manager'], ['direct_manager', 'hr_admin'], []],
    ['moved into another level', [{ kind: 'manager_manager', alternates: ['hr_admin', person(A)] }], ['manager_manager', 'hr_admin'], []],
    ['replaced', ['direct_manager', person(A)], ['direct_manager', 'hr_admin'], []],
    ['removed', ['direct_manager'], ['direct_manager', 'hr_admin'], []],
    ['a second one beside it', ['hr_admin', 'hr_admin'], ['direct_manager', 'hr_admin'], [{ level: 2, kind: 'hr_admin' }]],
    ['another kind in its place', ['direct_manager', 'payroll'], ['direct_manager', 'hr_admin'], [{ level: 2, kind: 'payroll' }]],
    ['one in a workflow that had none', ['direct_manager', 'hr_admin'], ['direct_manager'], [{ level: 2, kind: 'hr_admin' }]],
    ['HR as a source, where only the tick was stored', ['direct_manager', 'hr_admin'], [orHr('direct_manager')], [{ level: 2, kind: 'hr_admin' }]],
    ['the tick, in a workflow that had none', [orHr('direct_manager')], ['direct_manager'], []],
    ['the tick, on a new workflow', [orHr('fifth_level_manager')], null, []],
    ['HR first and the superior second, on a new workflow', [{ kind: 'hr_admin', alternates: ['direct_manager'] }], null, [{ level: 1, kind: 'hr_admin' }]],
    ['the tick, asked one after another, on a new workflow', [inOrder('direct_manager', 'hr_admin')], null, [{ level: 1, kind: 'hr_admin' }]],
    ['all six, on a new workflow', [...OLDER_SOURCE_KINDS], null, OLDER_SOURCE_KINDS.map((kind, i) => ({ level: i + 1, kind }))],
    ['what is offered, on a new workflow', ['direct_manager', person(A), 'fifth_level_manager'], null, []],
  ])('%s', (_name, next, held, added) => {
    expect(olderSourcesAdded(sanitizeApprovalLevels(next), held && sanitizeApprovalLevels(held))).toEqual(added);
  });

  it.each(OLDER_SOURCE_KINDS)('a level with %s can be saved in the workflow that holds it, not in a new one or a copy', (kind) => {
    const level = only({ kind: 'direct_manager', alternates: [person(A), kind] });
    expect(levelIssue(level, true)).toBeNull();
    expect(levelIssue(level, false)).toEqual({ code: 'older_source', source: 2 });
    // What is missing is said first: an empty card has nothing to keep.
    expect(levelIssue({ ...level, sources: [source('specific_employee'), source(kind)] }, false)).toEqual({ code: 'incomplete', source: 0 });
  });

  it('the order of a level that holds one can still be chosen', () => {
    const level = only(inOrder('direct_manager', 'hr_admin'));
    expect([offersSequential(level), isSequential(level), offersHrAlternative(level)]).toEqual([true, true, false]);
  });
});

describe('the words', () => {
  it('are there in six languages', () => expect(locales).toHaveLength(6));

  it('English: the refusal names each source and its level', async () => {
    expect(await olderSourceRefusal([{ level: 1, kind: 'payroll' }, { level: 3, kind: 'department_head' }])).toBe(
      'No longer offered as an approver source: Payroll (level 1), Department Head (level 3). Choose Direct Superior or Selected Employees instead.');
    expect(en.leaveApproval.previewAllDropped).toBe('Every level was skipped. The request is not approved by itself: it waits until the Direct Superior or HR decides it.');
    expect(en.leaveApprovalTemplates.level.hrAlternative).toBe('HR can approve instead of this superior');
  });

  it.each(locales)('%s: the refusal is whole, the tick names HR, and a request without a level is not said to be approved', async (locale) => {
    state.locale = locale;
    // As the pages show them, with the account's own names filled in.
    const { leaveApproval: words, leaveApprovalTemplates: { level } } = await messagesForLocale(locale);
    const kinds = { hr_admin: words.hr, hr_manager: words.hrManager, payroll: words.payroll, custom_role: words.customRole, department_head: words.departmentHead, business_unit_head: words.businessUnitHead };
    for (const [at, kind] of OLDER_SOURCE_KINDS.entries()) {
      const said = await olderSourceRefusal([{ level: at + 1, kind }]);
      for (const part of [kinds[kind], String(at + 1), words.directSuperior]) expect(said, `${kind}: ${part}`).toContain(part);
      expect(said).not.toMatch(/[{}]|\[\[|leaveApproval/);
    }
    expect(state.messageErrors).toEqual([]);
    expect(level.hrAlternative).toContain(words.hr);
    for (const part of [words.directSuperior, words.hr]) expect(words.previewAllDropped).toContain(part);
    if (locale !== 'en') expect(words.previewAllDropped).not.toBe(en.leaveApproval.previewAllDropped);
  });
});
