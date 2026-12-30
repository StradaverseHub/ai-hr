import { describe, expect, it } from 'vitest';
import { moduleTabs, teamStatus, type TabItem } from '../packs/performance/onehr/journey-tabs-model';
import { partTip, teamWords } from '../app/performance/journey/journey-text';

const item = (over: Partial<TabItem>): TabItem => ({ module: 'pm', view: 'mine', stage: 'checkin', state: 'open', locked: false, ...over });

describe('the tabs of the journey', () => {
  it('has a tab only for a module this person has something in, in OneHR\'s order', () => {
    expect(moduleTabs([item({ module: 'idp', stage: 'plan', locked: true, state: 'later' }), item({})]).map((t) => [t.module, t.locked])).toEqual([['pm', false], ['idp', true]]);
    expect(moduleTabs([])).toEqual([]);
  });
  it('splits Talent Management into its two parts, counts each and goes to the first still to do', () => {
    const [tm] = moduleTabs([
      item({ module: 'tm', stage: 'competency', count: { answered: 3, total: 5 } }),
      item({ module: 'tm', stage: 'feedback', state: 'done' }), item({ module: 'tm', stage: 'feedback', state: 'done' }),
    ]);
    expect(tm.parts).toEqual([
      { stage: 'feedback', done: 2, total: 2, complete: true, unit: 'colleagues' },
      { stage: 'competency', done: 3, total: 5, complete: false, unit: 'answers' },
    ]);
    expect(tm.stage).toBe('competency');
  });
  it('keeps one tab when only one part is there', () => {
    expect(moduleTabs([item({ module: 'tm', stage: 'feedback' })])[0].parts).toEqual([]);
  });
  it('counts people, never answers, on a team', () => {
    const [tm] = moduleTabs([item({ module: 'tm', view: 'team', stage: 'competency', count: { answered: 3, total: 5 } }), item({ module: 'tm', view: 'team', stage: 'results', state: 'done' })]);
    expect(tm.parts.map((p) => [p.stage, p.done, p.total, p.unit])).toContainEqual(['competency', 0, 1, 'people']);
  });
  it('says where a leader stands: waiting on you first, then on them, done only when all are', () => {
    const words = (...states: TabItem['state'][]) => teamWords(teamStatus(states.map((state) => ({ state }))));
    expect(words('open', 'open', 'waiting', 'done')).toBe('2 waiting on you');
    expect(words('waiting', 'later', 'done')).toBe('Waiting on 2');
    expect(words('done', 'done')).toBe('All 2 done');
    expect(words()).toBe('No one to review');
    expect(moduleTabs([item({})])[0].team).toBeNull();
  });
  it('writes the tooltips as OneHR does', () => {
    expect(partTip('360 Feedback', { done: 1, total: 2, complete: false, unit: 'colleagues' })).toBe('360 Feedback — 1 of 2 colleagues submitted');
    expect(partTip('Competency Assessment', { done: 5, total: 5, complete: true, unit: 'answers' })).toBe('Competency Assessment — 5 of 5 answered, submitted');
  });
});
