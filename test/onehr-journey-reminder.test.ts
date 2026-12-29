import { describe, expect, it } from 'vitest';
import { cardMark, leaveCheck, moveWord, reminderWords, type LeaveReady } from '../packs/performance/onehr/journey-reminder-model';

const ready = (over: Partial<LeaveReady> = {}): LeaveReady => ({ id: 'competency-r1', mark: 'a', kind: 'submit', part: 'Competency Assessment', closesOn: '2026-12-31', ...over });
const DAY = '2026-12-29', LAST = '2026-12-31';

describe('when the reminder shows', () => {
  it('stays quiet while something is missing or the part is submitted', () => {
    expect(leaveCheck(null, false, {}, DAY)).toEqual({ hold: false, memory: {} });
  });
  it('shows once, and going again while it is up counts as later', () => {
    expect(leaveCheck(ready(), false, {}, DAY).hold).toBe(true);
    const left = leaveCheck(ready(), true, {}, DAY);
    expect(left).toEqual({ hold: false, memory: { later: 'a' } });
    expect(leaveCheck(ready(), false, left.memory, DAY).hold).toBe(false);
  });
  it('shows again once the card changes', () => {
    expect(leaveCheck(ready({ mark: 'b' }), false, { later: 'a' }, DAY).hold).toBe(true);
  });
  it('shows once more on the closing day, then never again that day', () => {
    const again = leaveCheck(ready(), false, { later: 'a' }, LAST);
    expect(again).toEqual({ hold: true, memory: { later: 'a', day: LAST } });
    expect(leaveCheck(ready(), false, again.memory, LAST).hold).toBe(false);
  });
});

it('marks a card without keeping its words', () => {
  const words = 'An invented remark';
  expect(cardMark([words])).toBe(cardMark([words]));
  expect(cardMark([words])).not.toBe(cardMark([`${words}.`]));
  expect(cardMark([words])).toMatch(/^[a-z0-9]+$/);
});

describe('what it says, in OneHR\'s words', () => {
  const TAIL = "If you'd like to look it over again first, it will wait for you here.";
  it('for a card of your own', () => {
    expect(reminderWords(ready(), 'Career Plan')).toEqual({
      say: `Before you go: your Competency Assessment is all filled in but not submitted yet. I'd submit it now so it reaches your line manager. ${TAIL}`,
      head: 'Ready to submit: Competency Assessment', later: 'Check it later, go to Career Plan', act: 'Save & submit Competency Assessment',
    });
  });
  it('for a career plan, which is shared', () => {
    expect(reminderWords(ready({ kind: 'share', part: 'Career Plan' }), null)).toEqual({
      say: `Before you go: your Career Plan is all filled in but not shared yet. I'd share it now so it reaches your line manager. ${TAIL}`,
      head: 'Ready to share: Career Plan', later: 'Check it later, go to the next part', act: 'Save & share Career Plan',
    });
  });
  it('for feedback about colleagues', () => {
    expect(reminderWords(ready({ kind: 'feedback', part: '360 Feedback', names: ['Person A', 'Person B', 'Person C'] }), 'KPI check-in')).toEqual({
      say: `Before you go: your feedback for Person A, Person B and Person C is filled in but not submitted yet. I'd submit it now. ${TAIL}`,
      head: 'Ready to submit: Person A, Person B, Person C', later: 'Check it later, go to KPI check-in', act: 'Save & submit feedback',
    });
  });
  it('for reviews of your people, one or many', () => {
    expect(reminderWords(ready({ kind: 'team', part: 'KPI review', names: ['Asha One'], verb: 'Lock' }), null)).toMatchObject({
      say: `Before you go: your KPI review for Asha One is filled in but not locked yet. I'd lock it now. ${TAIL}`, act: 'Lock Asha',
    });
    expect(reminderWords(ready({ kind: 'team', part: 'plan review', names: ['Asha One', 'Ben Two'], verb: 'Approve' }), 'KPI review')).toEqual({
      say: "Before you go: your plan reviews for Asha One and Ben Two are filled in but not approved yet. I'd approve them now. If you'd like to look them over again first, they will wait for you here.",
      head: 'Ready to approve: Asha One, Ben Two', later: 'Check them later, go to KPI review', act: 'Approve Asha',
    });
  });
});

it('names the part a tab leads to, and none for a calibration part', () => {
  expect([moveWord('pm', 'x', false), moveWord('pm', 'x', true), moveWord('idp', 'x', true), moveWord('tm', 'feedback', false), moveWord('tm', 'competency', true), moveWord('cal', 'x', false)])
    .toEqual(['KPI check-in', 'KPI review', 'Plan review', '360 Feedback', 'Competency review', null]);
});
