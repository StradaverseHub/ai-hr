import { describe, expect, it } from 'vitest';
import { SHARE_PROFILE_ERROR, shareBlocker, shareGoalErrors } from '../packs/performance/onehr/career-plan-model';

const rules = { idpMinGoals: 1, idpMaxGoals: 2, idpRequireAllActions: false };
const career = { aspiration: 'Lead a small team', mobility: 'stay' };
const goal = { area: 'Planning', onJob: 'Run the weekly plan', fromOthers: '', formalLearning: '' };
const blank = { area: ' ', onJob: '', fromOthers: '', formalLearning: '' };

describe('career plan share gate', () => {
  it('lets a complete plan through', () => {
    expect(shareBlocker([goal, blank], career, rules)).toBeNull();
  });

  it('counts only filled goals against the limits', () => {
    expect(shareGoalErrors([blank], rules)).toEqual(['Add at least 1 development goal before sharing it.']);
    expect(shareGoalErrors([blank], { ...rules, idpMinGoals: 2 })).toEqual(['Add at least 2 development goals before sharing it.']);
    expect(shareGoalErrors([goal, goal, goal], rules)).toEqual([
      'This plan has 3 goals and the limit is 2 — fold the smaller ones into a larger goal, or drop them.',
    ]);
    expect(shareGoalErrors([goal, goal, goal], { ...rules, idpMaxGoals: 0 })).toEqual([]);
  });

  it('names each goal that is missing its area or actions', () => {
    expect(shareGoalErrors([blank, { ...goal, area: '' }], rules)).toEqual(['Goal 2: name the area you want to develop.']);
    expect(shareGoalErrors([{ ...goal, onJob: '' }], rules)).toEqual([
      "'Planning': add at least one action — on the job, from others, or formal learning.",
    ]);
    expect(shareGoalErrors([goal], { ...rules, idpRequireAllActions: true })).toEqual([
      "'Planning': still needs from others, formal learning.",
    ]);
  });

  it('asks for the profile only once the goals pass, and shows four errors at most', () => {
    expect(shareBlocker([goal], { ...career, mobility: null }, rules)).toBe(SHARE_PROFILE_ERROR);
    expect(shareBlocker([goal], { aspiration: ' ', mobility: 'stay' }, rules)).toBe(SHARE_PROFILE_ERROR);
    expect(shareBlocker([goal], { aspiration: '', aspirationLong: 'Run a unit', mobility: 'stay' }, rules)).toBeNull();
    const many = Array.from({ length: 5 }, (_, i) => ({ ...goal, area: `Area ${i}`, onJob: '' }));
    expect(shareBlocker(many, { ...career, mobility: null }, { ...rules, idpMaxGoals: 9 })).not.toContain('Area 4');
  });
});
