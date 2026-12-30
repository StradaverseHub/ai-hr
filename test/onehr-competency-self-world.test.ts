import { describe, expect, it } from 'vitest';
import { competencySchema, type Competency } from '../packs/performance/onehr/model';
import { assignmentNumber, rowOf, SELF, selfCard, selfHooks, selfWindow, worldOf, type CompetencyRow } from '../packs/performance/onehr/competency-self-world';
import { tcDoSubmit, tcSetCompetency } from '../packs/performance/onehr/midyear-competency-model';

const NOW = new Date('2026-10-20T04:00:00Z');
const one = (id: string, title: string, future = false, over: Partial<Competency> = {}): Competency => competencySchema.parse({
  id, principle: 'Technical', text: `What ${id} looks like`, future, skillTitle: title, skillLevel: future ? 4 : 3, skillCode: id, ability: '- First\n- Second',
  self: null, manager: null, managerRemark: '', ...over,
});
const row = (over: Partial<CompetencyRow> = {}): CompetencyRow => ({
  competencies: [one('a-now', 'Skill A'), one('a-next', 'Skill A', true), one('b-now', 'Skill B')], competencyStatus: 'pending', competencySelfRemark: '', ...over,
});
const policy = (opensAt: string | null = null, closesAt: string | null = null, tm = true) =>
  ({ windows: { tc_self: { opensAt, closesAt } }, modules: { tm } }) as unknown as Parameters<typeof selfHooks>[0];

describe("a review row as OneHR's competency working set, and back", () => {
  it('comes back as it went in when nothing changed', () => {
    const full = row({ competencyStatus: 'submitted', competencySelfRemark: 'My words',
      competencies: [one('a-now', 'Skill A', false, { self: 'yes', selfRemark: 'Old note', manager: 'no', managerRemark: 'Theirs' }), one('b-now', 'Skill B', false, { self: 'no', selfRemark: '', addedOpen: true })] });
    expect(rowOf(worldOf(full), full)).toEqual(full);
  });
  it("never takes the manager's side into the person's working set, or loses it on the way back", () => {
    const own = row({ competencies: [one('a-now', 'Skill A', false, { manager: 'no', managerRemark: 'PRIVATE_MANAGER_WORDS' })] });
    expect(JSON.stringify(worldOf(own))).not.toContain('PRIVATE');
    expect(JSON.stringify(selfCard(own, policy(), NOW))).not.toContain('PRIVATE');
    const world = worldOf(own);
    expect(tcSetCompetency(world, selfHooks(policy(), NOW), SELF, 1, { assignment_id: 1, answer: 'yes' }).ok).toBe(true);
    expect(rowOf(world, own).competencies[0]).toMatchObject({ self: 'yes', manager: 'no', managerRemark: 'PRIVATE_MANAGER_WORDS' });
  });
  it("shows the card with the row's own ids", () => {
    const card = selfCard(row({ competencies: [one('a-now', 'Skill A', false, { self: 'yes' }), one('a-next', 'Skill A', true)] }), policy(), NOW)!;
    expect(card).toMatchObject({ total: 2, answered: 1, editable: true, focusId: 'a-next' });
    expect(card.groups[0].items.map((i) => [i.assignmentId, i.abilities])).toEqual([['a-now', ['First', 'Second']], ['a-next', ['First', 'Second']]]);
  });
  it('knows only the competencies on the list', () => {
    expect([assignmentNumber(row(), 'b-now'), assignmentNumber(row(), 'c-now')]).toEqual([3, null]);
  });
  it('closes what was added once it is submitted, and leaves the rest as it was', () => {
    const added = row({ competencyStatus: 'submitted', competencySelfRemark: 'My words', competencies: [one('a-now', 'Skill A', false, { self: 'no' }), one('b-now', 'Skill B', false, { addedOpen: true })] });
    expect(selfCard(added, policy(), NOW)).toMatchObject({ addedOnly: true, editable: true, total: 1 });
    const world = worldOf(added), hooks = selfHooks(policy(), NOW);
    expect(tcSetCompetency(world, hooks, SELF, 1, { assignment_id: 1, answer: 'yes' }).ok).toBe(false);
    expect(tcDoSubmit(world, hooks, SELF, 1)[0]).toBe(false);
    expect(tcSetCompetency(world, hooks, SELF, 1, { assignment_id: 2, answer: 'yes' }).ok).toBe(true);
    expect(tcDoSubmit(world, hooks, SELF, 1)[0]).toBe(true);
    const after = rowOf(world, added);
    expect(after.competencies.map((c) => [c.self, c.addedOpen])).toEqual([['no', undefined], ['yes', undefined]]);
    expect(after).toMatchObject({ competencyStatus: 'submitted', competencySelfRemark: 'My words' });
  });
});

describe('the dates of the part, in Malaysia time', () => {
  it.each([
    ['before it opens', '2026-10-21T01:00:00Z', null, { state: 'not_open', note: 'The competency self-assessment opens on 21 Oct 2026, 09:00.' }],
    ['after it closed', null, '2026-10-19T10:00:00Z', { state: 'closed', note: 'The competency self-assessment closed on 19 Oct 2026, 18:00.' }],
    ['between the two', '2026-10-19T01:00:00Z', '2026-10-21T10:00:00Z', null], ['with no dates', null, null, null],
  ])('%s', (_name, opens, closes, want) => { expect(selfWindow(policy(opens, closes), NOW)).toEqual(want); });
  it('leaves the card to read, not to change', () => {
    expect(selfCard(row(), policy(null, '2026-10-19T10:00:00Z'), NOW)!.editable).toBe(false);
  });
  it('says so when the part is switched off', () => {
    expect(tcDoSubmit(worldOf(row()), selfHooks(policy(null, null, false), NOW), SELF, 1)).toEqual([false, "Talent Management isn't running this cycle."]);
  });
});
