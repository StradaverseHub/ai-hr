import { describe, expect, it } from 'vitest';
import golden from './fixtures/onehr/competency-card-golden.json';
import {
  abilityLines, cardCounts, competencyCardData, competencyPages, focusPage, remarkBand, remarkTone,
  type CardAnswer, type CardGroup,
} from '../packs/performance/onehr/competency-card-model';
import { todoLine } from '../packs/performance/onehr/competency-card-text';
import { tcContext, type TcWorld } from '../packs/performance/onehr/midyear-competency-model';

type Raw = { category: string; items: { assignment_id: number; title: string; is_future: boolean; answer: string | null }[] }[];
type Rule = { w_current: number; w_future: number; w_dev_current: number; w_dev_future: number };
const ZERO: Rule = { w_current: 0, w_future: 0, w_dev_current: 0, w_dev_future: 0 };
const groupsOf = (raw: Raw, rule: Rule = ZERO): CardGroup[] => raw.map((g) => ({ category: g.category, items: g.items.map((i) => ({
  assignmentId: String(i.assignment_id), title: i.title, detail: '', abilities: [], answer: i.answer as CardAnswer | null, future: false,
  points: i.is_future ? { yes: rule.w_future, no: rule.w_dev_future } : { yes: rule.w_current, no: rule.w_dev_current },
})) }));
const pairs = golden.pages.find((p) => p.name === 'pairs')!.groups as Raw;
const ticks = (text: string) => Object.fromEntries(text.split(' ').filter(Boolean).map((t) => [t.slice(0, -1), t.endsWith('y') ? 'yes' : 'no'])) as Record<string, CardAnswer>;

describe("the competency card answers as OneHR's own functions do", () => {
  it.each(golden.pages)('pages: $name', ({ groups, want }) => {
    const got = competencyPages(groupsOf(groups as Raw)).map((p) => ({ key: p.key, category: p.category, title: p.title, ids: p.items.map((i) => i.assignmentId) }));
    expect(got).toEqual(want);
  });
  it('the remark wording follows the ticks', () => {
    expect(golden.tones.length).toBeGreaterThan(1000);
    for (const [rule, text, want] of golden.tones as [number, string, string | null][]) {
      const data = { groups: groupsOf(pairs, golden.rules[rule]), highPct: golden.rules[rule].high_pct };
      expect(remarkTone(data, ticks(text)), `rule ${rule}, ticks ${text}`).toBe(want);
    }
  });
  it('the to-do line', () => {
    for (const [missing, here, want] of golden.todo as [number, number, string][]) expect(todoLine(missing, here)).toBe(want);
  });
});

describe('the card the server sends', () => {
  const world = (): TcWorld => ({
    cycle: 1, sectionRemarks: [],
    skills: [{ id: 10, title: 'Skill A', level: 3, category: 'Core' }, { id: 11, title: 'Skill A', level: 4, category: 'Core' }],
    assignments: [{ id: 1, cycleId: 1, subjectId: 7, skillId: 10, isFuture: false, seq: 1, addedOpen: false }, { id: 2, cycleId: 1, subjectId: 7, skillId: 11, isFuture: true, seq: 1, addedOpen: false }],
    assessments: [{ id: 5, cycleId: 1, subjectId: 7, status: 'pending', onBehalf: false, overallRemark: ' My words. ', managerOverallRemark: 'PRIVATE', reviewedBy: null }],
    scores: [{ assessmentId: 5, assignmentId: 1, answer: 'yes', managerAnswer: 'no', remark: null, managerRemark: 'PRIVATE' }],
  });
  const card = (w: TcWorld) => competencyCardData(tcContext(w, { ownBeforeRelease: () => true }, { id: 7 })!,
    () => ({ description: 'What it looks like', abilities: '- First\n\n  -- Second ' }), { dc: 1, dn: 1.5, vc: 0, vn: 0.5 });

  it("carries the person's own answers and points, never a level or the manager's words", () => {
    const data = card(world());
    expect(data).toMatchObject({ total: 2, answered: 1, editable: true, status: 'pending', focusId: '2', overallRemark: 'My words.' });
    expect(data.groups[0].items.map((i) => [i.answer, i.points])).toEqual([['yes', { yes: 1, no: 0 }], [null, { yes: 1.5, no: 0.5 }]]);
    expect(data.groups[0].items[0].abilities).toEqual(['First', 'Second']);
    expect(JSON.stringify(data)).not.toMatch(/PRIVATE|level/i);
  });
  it('is locked once submitted, and a reviewed one still reads submitted', () => {
    for (const status of ['submitted', 'reviewed']) {
      const w = world(); w.assessments[0].status = status;
      expect(card(w)).toMatchObject({ editable: false, status: 'submitted' });
    }
  });
  it('shows only a competency added after they submitted, open', () => {
    const w = world(); w.assessments[0].status = 'submitted'; w.assignments[1].addedOpen = true;
    const data = card(w);
    expect(data).toMatchObject({ editable: true, addedOnly: true, total: 1, answered: 0 });
    expect(data.groups[0].items.map((i) => i.assignmentId)).toEqual(['2']);
  });
});

it('counts, focus and small bounds', () => {
  const pages = competencyPages(groupsOf(pairs));
  expect(cardCounts(pages, 0, { 1: 'yes', 4: 'no' })).toEqual({ answered: 2, missing: 4, missingHere: 1 });
  expect(cardCounts(pages, 99, {})).toEqual({ answered: 0, missing: 6, missingHere: 0 });
  expect([focusPage(pages, '3'), focusPage(pages, '6'), focusPage(pages, null)]).toEqual([0, 3, -1]);
  expect([0, 1, 49, 50, 100, 101].map(remarkBand)).toEqual(['none', 'short', 'short', 'good', 'good', 'long']);
  expect(abilityLines(null)).toEqual([]);
});
