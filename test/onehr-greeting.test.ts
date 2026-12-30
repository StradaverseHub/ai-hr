import { describe, expect, it } from 'vitest';
import { careerOpening, feedbackOpening, kpiOpening, teamOpening, welcomeLines } from '../packs/performance/onehr/greeting-model';
import { pageGreeting, type GreetingFacts } from '../packs/performance/onehr/greeting-world';

const welcome = { firstName: 'Aisha', periodName: 'Year-End 2031 (pilot)', yearEnd: true, manages: false, buOnly: false,
  has: { pm: true, tm: true, idp: true }, todo: ['KPI check-in', '360 feedback', 'Competency'] as const };

describe('the first-time welcome', () => {
  it('is four lines in OneHR words, ending in the choice of parts', () => {
    const lines = welcomeLines(welcome);
    expect(lines).toHaveLength(4);
    expect(lines[0]!.say).toContain("Hi Aisha, I'm OneHR Agent, your AI assistant for your Year-End 2031 review.");
    expect(lines[3]!.chips).toEqual(['KPI check-in (recommended)', '360 feedback', 'Competency']);
    expect(lines[3]!.say).toContain("I'd suggest your KPI check-in first.");
  });
  it('never promises a part the person does not have, and never says HR', () => {
    const lines = welcomeLines({ ...welcome, yearEnd: false, buOnly: true, has: { pm: true, tm: false, idp: false }, todo: ['KPI check-in'] });
    const all = lines.map((l) => l.say).join(' ');
    expect(all).not.toMatch(/Career Plan|360 feedback|competency are|TM parts|\bHR\b/);
    expect(all).toContain('Group People');
    expect(lines[3]!.chips).toEqual(['KPIs and a note (optional)', 'I have a question']);
  });
});

describe('the one line that opens a named part', () => {
  const kpi = { total: 3, answered: 1, remark: false, submitted: false, next: 'Uptime', buOnly: false, shut: null };
  it('says what to do while there is something to do', () => {
    expect(kpiOpening('Aisha', kpi).say).toBe('Hi Aisha. Back to your KPI check-in: 1 of 3 results in. Next up: Uptime. Ask me anything as you go.');
    expect(feedbackOpening('Aisha', { total: 2, done: 0, next: 'Ben', shut: null }).say)
      .toBe("Hi Aisha. Here's your 360 Feedback: 2 colleagues to give feedback on. First up: Ben. Ask me anything as you go.");
  });
  it('invites nothing once sent, shared or closed', () => {
    for (const line of [kpiOpening('Aisha', { ...kpi, submitted: true }), kpiOpening('Aisha', { ...kpi, shut: { state: 'closed' } }),
      careerOpening('Aisha', { locked: false, shared: true, shut: null }), feedbackOpening('Aisha', { total: 2, done: 2, shut: null })]) {
      expect(line.say).not.toContain('Ask me anything');
    }
  });
  it('counts the team and names who is next, or says why nobody is', () => {
    expect(teamOpening('Mei', 'tm', [{ name: 'Ben', state: 'done' }, { name: 'Chen', state: 'open' }]).say)
      .toBe("Hi Mei. Your team's competency reviews: 1 of 2 done. Next up: Chen. Ask me anything as you go.");
    expect(teamOpening('Mei', 'pm', [{ name: 'Ben', state: 'waiting' }]).say)
      .toBe("Hi Mei. Your team's KPI reviews: 0 of 1 done. The rest are waiting on someone else.");
  });
});

describe('which greeting the page shows', () => {
  const item = { module: 'pm' as const, stage: 'results', state: 'open' as const, view: 'mine' as const, title: 'Aisha Rahman', kind: 'review' as const, locked: false, cycle: 'Year-End 2031' };
  const facts: GreetingFacts<typeof item> = { items: [item], inView: [item], cards: [item], selected: item, landing: true, untouched: true, policy: { kind: 'year_end', windows: {} },
    review: { buOnly: false, answered: 0, total: 2, remark: false, submitted: false }, now: new Date(), hrefOf: () => '/part', composerHref: '#box' };
  it('welcomes on the first landing only', () => {
    const first = pageGreeting(facts);
    expect(first.lines).toHaveLength(4);
    expect(first.lines[3]!.chips.every((c) => first.links[c])).toBe(true);
    for (const later of [pageGreeting({ ...facts, untouched: false }), pageGreeting({ ...facts, landing: false })]) {
      expect(later.lines).toHaveLength(1);
      expect(later.lines[0]!.say).toContain('Hi Aisha. ');
    }
  });
});
