import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { CardAnswer, CompetencyCardData } from '../packs/performance/onehr/competency-card-model';

const server = vi.hoisted(() => ({
  askCompetencyAgentAction: vi.fn(), readCompetencySelfAction: vi.fn(), saveCompetencyAnswersAction: vi.fn(),
  saveCompetencyRemarkAction: vi.fn(), submitCompetencySelfAction: vi.fn(),
}));
const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('../app/performance/onehr/competency-self-actions', () => server);
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../app/performance/workspace/workspace-rail', () => ({ WorkspaceRail: ({ children }: { children: React.ReactNode }) => <aside aria-label="Your review">{children}</aside> }));
import { journeyMove } from '../app/performance/journey/journey-move';
import { CompetencyJourneyView } from '../app/performance/onehr/competency-journey';

const card = (first: CardAnswer | null, second: CardAnswer | null, over: Partial<CompetencyCardData> = {}): CompetencyCardData => {
  const items = [{ id: 'a', title: 'Skill A', answer: first }, { id: 'b', title: 'Skill B', answer: second }]
    .map((i) => ({ assignmentId: i.id, title: i.title, detail: `What ${i.id} looks like`, abilities: [], answer: i.answer, future: false, points: { yes: 1, no: 0 } }));
  return { groups: [{ category: 'Core', items }], total: 2, answered: items.filter((i) => i.answer).length, editable: true, addedOnly: false,
    status: 'pending', focusId: items.find((i) => !i.answer)?.assignmentId ?? null, highPct: 75, overallRemark: 'I run the weekly review and want to grow in planning.', ...over };
};
const FULL = card('yes', 'no');
let arrived: string[];
/** The tabs sit outside the frame, as they do on the page. `arrived` is every click the page let through. */
function open(data = FULL, over: { closesOn?: string } = {}) {
  const journey = { firstName: 'Employee', card: data, window: null, nobodyReviews: false, partsLeft: ['Career Plan'], ...over };
  server.readCompetencySelfAction.mockResolvedValue({ ok: true, journey });
  return render(<>
    <nav onClick={(e) => { if (!e.defaultPrevented) arrived.push((e.target as HTMLElement).textContent ?? ''); e.preventDefault(); }}>
      <a href="/kpi" {...journeyMove('KPI check-in')}>KPI</a><a href="/here">Here</a>
    </nav>
    <CompetencyJourneyView reviewId="r1" journey={journey} partLinks={{ 'Career Plan': '/plan' }} talk={{ revision: null, earlier: [] }} switcher={null} />
  </>);
}
const go = (name: string, how = {}) => fireEvent.click(screen.getByRole('link', { name }), how);
const reminder = () => screen.queryByRole('region', { name: 'Ready to submit: Competency Assessment' });
const press = async (name: string) => { await act(async () => { fireEvent.click(within(reminder()!).getByRole('button', { name })); await new Promise((r) => setTimeout(r, 40)); }); };

beforeEach(() => { vi.clearAllMocks(); sessionStorage.clear(); arrived = []; Element.prototype.scrollIntoView = vi.fn(); });
afterEach(cleanup);

it('lets them go while something is missing, or once it is submitted', () => {
  open(card('yes', null)); go('KPI'); cleanup();
  open(card('yes', 'no', { overallRemark: '' })); go('KPI'); cleanup();
  open(card('yes', 'no', { editable: false, status: 'submitted' })); go('KPI');
  expect(arrived).toEqual(['KPI', 'KPI', 'KPI']);
  expect(reminder()).toBeNull();
});

it('stops the first move, says why in the chat, and lets the second one go', () => {
  open(); go('KPI');
  expect(arrived).toEqual([]);
  expect(screen.getByRole('log').textContent).toContain('your Competency Assessment is all filled in but not submitted yet');
  expect(within(reminder()!).getAllByRole('button').map((b) => b.textContent)).toEqual(['Check it later, go to KPI check-in', 'Save & submit Competency Assessment']);
  go('KPI');
  expect(arrived).toEqual(['KPI']);
});

it('leaves the part\'s own links and a new browser tab alone', () => {
  open(); go('Here'); go('KPI', { metaKey: true });
  expect(arrived).toEqual(['Here', 'KPI']);
  expect(reminder()).toBeNull();
});

it('goes where they were going on "later", and stays quiet when they come back', async () => {
  open(); go('KPI');
  await press('Check it later, go to KPI check-in');
  expect(router.push.mock.calls).toEqual([['/kpi']]);
  cleanup(); open(); go('KPI');
  expect(arrived).toEqual(['KPI']);
  expect(JSON.stringify(sessionStorage)).not.toContain('weekly review');
});

it('opens the confirm pop-up from its button and submits nothing itself', async () => {
  open(); go('KPI');
  await press('Save & submit Competency Assessment');
  expect((await screen.findByRole('dialog')).textContent).toContain('Confirm');
  expect(server.submitCompetencySelfAction).not.toHaveBeenCalled();
});
