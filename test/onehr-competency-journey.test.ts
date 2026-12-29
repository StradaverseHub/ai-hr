import { describe, expect, it } from 'vitest';
import golden from './fixtures/onehr/competency-journey-golden.json';
import type { CardAnswer, CompetencyCardData } from '../packs/performance/onehr/competency-card-model';
import {
  afterSubmitLine, competencyQueue, competencySteps, hereLine, openingLine, savedLine, signOffCheck, switchLine, type CompetencyJourney,
} from '../packs/performance/onehr/competency-journey-model';

type Case = (typeof golden.cases)[number];
function journeyOf(c: Case): CompetencyJourney {
  const groups = c.groups.map((g) => ({ category: g.category, items: g.items.map((i) => ({
    assignmentId: String(i.assignment_id), title: i.title, detail: i.detail, abilities: [], answer: i.answer as CardAnswer | null, future: i.is_future, points: { yes: 1, no: 0 },
  })) }));
  const items = groups.flatMap((g) => g.items);
  const card: CompetencyCardData = {
    groups, total: items.length, answered: items.filter((i) => i.answer).length, editable: c.status === 'pending', addedOnly: false,
    status: c.status as CompetencyCardData['status'], focusId: items.find((i) => !i.answer)?.assignmentId ?? null, highPct: 75, overallRemark: c.remark,
  };
  return { firstName: 'Employee', card, window: c.window as CompetencyJourney['window'], partsLeft: c.left, nobodyReviews: c.nobody };
}

describe.each(golden.cases)("the journey around the card, as OneHR's own functions have it: $name", (c) => {
  const journey = journeyOf(c), want = c.want;
  it('the agent opens, moves, stays and signs off with the same line', () => {
    expect({ opening: openingLine(journey), switch: switchLine(journey), here: hereLine(journey), after: afterSubmitLine(journey) })
      .toEqual({ opening: want.opening, switch: want.switch, here: want.here, after: want.after });
  });
  it("the agent's line after Save", () => {
    if (want.saved) expect(savedLine(journey.card)).toEqual({ say: want.saved, chips: [] });
  });
  it('the left panel', () => {
    const queue = competencyQueue(journey.card);
    if (!want.queue || !queue) { expect(queue).toBe(want.queue); return; }
    const { keys, start, ...rest } = want.queue;
    const { toDo, ...got } = queue;
    expect(got).toEqual(rest);
    expect(start).toBeNull();
    expect(keys).toEqual([{ state: 'turn', n: toDo, label: 'to do' }, { state: 'done', n: queue.done.length, label: 'done' }].filter((k) => k.n));
  });
  it('the step bar', () => { expect(competencySteps(journey.card)).toEqual(want.steps); });
  it('the check before submitting', () => {
    const todo = want.signOff.todo.map((t) => ({ text: t.text, go: 'id' in t.go ? { kind: t.go.kind, id: String(t.go.id) } : t.go }));
    expect(signOffCheck(journey)).toEqual({ ...want.signOff, todo });
  });
});

it('a competency added after submitting needs no remark', () => {
  const journey = journeyOf(golden.cases.find((c) => c.name === 'all answered, no remark')!);
  expect(signOffCheck(journey).ready).toBe(false);
  expect(signOffCheck({ ...journey, card: { ...journey.card, addedOnly: true, status: 'submitted' } })).toMatchObject({ ready: true, todo: [] });
});

it('the panel follows the page on the card', () => {
  const { card } = journeyOf(golden.cases.find((c) => c.name === 'one page done')!);
  expect(competencyQueue(card, 'Technical::Skill D')).toMatchObject({ on: { name: 'Skill D' }, prev: { name: 'Skill C' }, next: { name: 'Skill E' },
    up: [{ name: 'Skill E' }, { name: 'Skill B' }, { name: 'Skill C' }] });
});
