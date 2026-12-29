// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { JourneyTabs } from '../app/performance/journey/journey-tabs';
import { JourneyViews } from '../app/performance/journey/journey-views';
import { moduleTabs, type TabItem } from '../packs/performance/onehr/journey-tabs-model';

afterEach(cleanup);
const item = (over: Partial<TabItem>): TabItem => ({ module: 'pm', view: 'mine', stage: 'checkin', state: 'open', locked: false, ...over });
const names = { pm: 'Performance Management', tm: 'Talent Management', idp: 'Individual Development Plan', cal: 'Calibration' };
const href = (m: string, stage?: string) => `/w?module=${m}&stage=${stage}`;

describe('the tabs of the journey on screen', () => {
  const tabs = moduleTabs([item({}), item({ module: 'tm', stage: 'feedback', state: 'done' }), item({ module: 'tm', stage: 'competency', count: { answered: 1, total: 5 } }), item({ module: 'idp', stage: 'plan', locked: true, state: 'later' })]);
  it('makes each part of Talent Management a tab, ticks the finished one and marks the one on screen', () => {
    render(<JourneyTabs tabs={tabs} module="tm" stage="competency" names={names} href={href} steps={<i>steps</i>} />);
    const tm = within(screen.getByRole('group', { name: 'Talent Management' }));
    const [feedback, competency] = tm.getAllByRole('link');
    expect(feedback.textContent).toContain('Submitted');
    expect(competency.textContent).toBe('Competency1/5');
    expect([feedback.getAttribute('aria-current'), competency.getAttribute('aria-current')]).toEqual([null, 'page']);
    expect(tm.getByText('steps')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Performance Management' }).getAttribute('href')).toBe('/w?module=pm&stage=checkin');
  });
  it('marks only the links that leave the part on screen, with the name of the part they open', () => {
    render(<JourneyTabs tabs={tabs} module="tm" stage="competency" names={names} href={href} />);
    expect(screen.getAllByRole('link').map((a) => [a.getAttribute('aria-current'), a.getAttribute('data-journey-move')]))
      .toEqual([[null, 'KPI check-in'], [null, '360 Feedback'], ['page', null]]);
  });
  it('shows a locked plan with its reason and no way in', () => {
    render(<JourneyTabs tabs={tabs} module="pm" names={names} href={href} />);
    const idp = screen.getByTitle('Individual Development Plan — opens once your KPI check-in and competency assessment are done');
    expect(idp.closest('a')).toBeNull();
    expect(idp.getAttribute('aria-disabled')).toBe('true');
  });
  it('gives a leader their standing in place of the steps', () => {
    render(<JourneyTabs tabs={moduleTabs([item({ view: 'team', stage: 'results' }), item({ view: 'team', stage: 'results', state: 'done' })])} module="pm" names={names} href={href} steps={<i>steps</i>} />);
    expect(screen.getByText('1 waiting on you')).toBeTruthy();
    expect(screen.queryByText('steps')).toBeNull();
  });
});

describe('the Mine / Team switch', () => {
  const words = { mine: 'Mine', team: 'Team', dept: 'Dept', bu: 'BU', bg: 'BG', group: 'Group' };
  it('has no Team for someone who was given no team work', () => {
    render(<JourneyViews views={['mine']} view="mine" names={words} href={(v) => `/w?view=${v}`} />);
    expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual(['Mine']);
  });
  it('names each view in full and marks the one on screen', () => {
    render(<JourneyViews views={['mine', 'team']} view="team" names={words} href={(v) => `/w?view=${v}`} />);
    expect(screen.getByTitle('My Review').getAttribute('aria-current')).toBeNull();
    expect(screen.getByTitle('Team Review').getAttribute('aria-current')).toBe('page');
  });
});
