import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { CardAnswer, CompetencyCardData } from '../packs/performance/onehr/competency-card-model';

const server = vi.hoisted(() => ({
  askCompetencyAgentAction: vi.fn(), readCompetencySelfAction: vi.fn(), saveCompetencyAnswersAction: vi.fn(),
  saveCompetencyRemarkAction: vi.fn(), submitCompetencySelfAction: vi.fn(),
}));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('../app/performance/onehr/competency-self-actions', () => server);
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../app/performance/workspace/workspace-rail', () => ({ WorkspaceRail: ({ children }: { children: React.ReactNode }) => <aside aria-label="Your review">{children}</aside> }));
import { CompetencyJourneyView, type CompetencyJourneyProps } from '../app/performance/onehr/competency-journey';

const WORDS = 'I run the weekly review and want to grow in planning.';
const card = (first: CardAnswer | null, second: CardAnswer | null, over: Partial<CompetencyCardData> = {}): CompetencyCardData => {
  const items = [{ id: 'a', title: 'Skill A', answer: first }, { id: 'b', title: 'Skill B', answer: second }]
    .map((i) => ({ assignmentId: i.id, title: i.title, detail: `What ${i.id} looks like`, abilities: [], answer: i.answer, future: false, points: { yes: 1, no: 0 } }));
  return { groups: [{ category: 'Core', items }], total: 2, answered: items.filter((i) => i.answer).length, editable: true, addedOnly: false,
    status: 'pending', focusId: items.find((i) => !i.answer)?.assignmentId ?? null, highPct: 75, overallRemark: '', ...over };
};
const journey = (data: CompetencyCardData, over = {}) => ({ firstName: 'Employee', card: data, window: null, nobodyReviews: false, partsLeft: ['Career Plan'], ...over });
/** The server's own copy of the part: only these stand-ins change it. */
let saved: CompetencyCardData;
/** What the server would say the page holds now; the redraw hands it to the view. */
let pageNow: { partsLeft: string[]; partsAfterSubmit?: string[] };
function open(data = card(null, null), over: Partial<CompetencyJourneyProps> = {}) {
  saved = data;
  const links = { 'Career Plan': '/plan', '360 Feedback': '/feedback' };
  const view = (now: CompetencyCardData, more = {}) => <CompetencyJourneyView reviewId="r1" journey={journey(now, more)} partLinks={links} talk={{ revision: null, earlier: [] }} switcher={null} {...over} />;
  const shown = render(view(data));
  router.replace.mockImplementation(() => { shown.rerender(view(saved, pageNow)); });
  return shown;
}
const log = () => screen.getByRole('log').textContent ?? '';
const press = async (name: string | RegExp, within_: ReturnType<typeof within> | typeof screen = screen) => { await act(async () => { fireEvent.click(within_.getByRole('button', { name })); }); };

beforeEach(() => {
  vi.clearAllMocks();
  pageNow = { partsLeft: ['Career Plan'] };
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));
  server.readCompetencySelfAction.mockImplementation(async () => ({ ok: true, journey: journey(saved) }));
  server.submitCompetencySelfAction.mockImplementation(async () => { saved = { ...saved, status: 'submitted', editable: false }; return { ok: true }; });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('opens with one greeting from the agent, the card under it and the list beside it', () => {
  open();
  expect(log()).toContain('Hi Employee.');
  expect(screen.getByRole('heading', { level: 3 }).textContent).toContain('Skill A');
  expect(within(screen.getByRole('complementary')).getByText('On screen')).toBeTruthy();
});

it('puts earlier messages first and does not greet twice', () => {
  open(undefined, { talk: { revision: 4, earlier: [{ id: 'm1', who: 'user', say: 'An earlier question', chips: [] }] } });
  expect(log()).toContain('An earlier question');
  expect(log()).not.toContain('Hi Employee.');
});

it('checks what is saved before asking to confirm, and shows what is missing', async () => {
  open(card('yes', 'no', { overallRemark: WORDS }));
  saved = card('yes', null, { overallRemark: WORDS });
  await press('Next');
  await press('Save & submit');
  const box = await screen.findByRole('dialog');
  expect(box.textContent).toContain('Not quite ready to submit');
  expect(within(box).queryByRole('button', { name: /Confirm/ })).toBeNull();
  expect(server.submitCompetencySelfAction).not.toHaveBeenCalled();
});

it('submits on Confirm alone, then locks the card and offers the next part', async () => {
  open(card('yes', 'no', { overallRemark: WORDS }));
  await press('Next');
  await press('Save & submit');
  const box = await screen.findByRole('dialog');
  expect(server.submitCompetencySelfAction).not.toHaveBeenCalled();
  await press('Cancel', within(box));
  expect(server.submitCompetencySelfAction).not.toHaveBeenCalled();
  await press('Save & submit');
  await press(/^Confirm/, within(await screen.findByRole('dialog')));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(server.submitCompetencySelfAction).toHaveBeenCalledTimes(1);
  expect(document.body.textContent).toContain('Submitted to your manager — locked in.');
  expect(router.replace).toHaveBeenCalledTimes(1); // the page is drawn again, the frame around it is not
  expect(screen.queryByRole('button', { name: 'Save & submit' })).toBeNull();
  await press('Career Plan');
  expect(router.push).toHaveBeenCalledWith('/plan');
});

it('offers what the redrawn page holds, not what was open when the page loaded', async () => {
  open(card('yes', 'no', { overallRemark: WORDS }));
  await press('Next');
  await press('Save & submit');
  pageNow = { partsLeft: ['360 Feedback'] };
  await press(/^Confirm/, within(await screen.findByRole('dialog')));
  await waitFor(() => expect(screen.getByRole('button', { name: '360 Feedback' })).toBeTruthy());
  expect(screen.queryByRole('button', { name: 'Career Plan' })).toBeNull();
});

it('names what the submit just opened in the last word, not only what was open before it', async () => {
  open(card('yes', 'no', { overallRemark: WORDS }));
  await press('Next');
  await press('Save & submit');
  pageNow = { partsLeft: [], partsAfterSubmit: ['360 Feedback'] };
  await press(/^Confirm/, within(await screen.findByRole('dialog')));
  await waitFor(() => expect(screen.getByRole('button', { name: '360 Feedback' })).toBeTruthy());
});

it('stays on the page they submitted from, with the last word under the card', async () => {
  open(card('yes', 'no', { overallRemark: WORDS }));
  await press('Next');
  await press('Save & submit');
  await press(/^Confirm/, within(await screen.findByRole('dialog')));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(screen.getByRole('heading', { level: 3 }).textContent).toContain('Skill B');
  const said = log();
  expect(said.indexOf('Done --')).toBeGreaterThan(said.indexOf('locked in.'));
});

it('counts an answer in the left panel as soon as it is picked, before it is saved', async () => {
  open();
  const panel = screen.getByRole('complementary');
  expect(panel.textContent).toContain('0 of 2 answered');
  fireEvent.click(screen.getByRole('button', { name: /^Demonstrate/ }));
  await waitFor(() => expect(panel.textContent).toContain('1 of 2 answered'));
  expect(server.saveCompetencyAnswersAction).not.toHaveBeenCalled();
});

it('keeps the pop-up open and says why when the server refuses', async () => {
  server.submitCompetencySelfAction.mockResolvedValue({ ok: false, error: 'The competency self-assessment closed on 19 Oct 2026, 18:00.' });
  open(card('yes', 'no', { overallRemark: WORDS }));
  await press('Next');
  await press('Save & submit');
  await press(/^Confirm/, within(await screen.findByRole('dialog')));
  expect(within(screen.getByRole('dialog')).getByRole('alert').textContent).toContain('closed on 19 Oct 2026');
  expect(log()).not.toContain('is submitted');
});

it('shows an answer set by typing on the card, and carries the conversation on', async () => {
  server.askCompetencyAgentAction.mockResolvedValueOnce({ ok: true, revision: 7, say: 'Set.', card: card('yes', null) }).mockResolvedValueOnce({ ok: true, revision: 8, say: 'Sure.', card: card('yes', null) });
  open();
  for (const words of ['Demonstrate for Skill A', 'Thanks']) {
    fireEvent.change(screen.getByRole('textbox', { name: 'Type your reply…' }), { target: { value: words } });
    await press('Send');
  }
  expect(server.askCompetencyAgentAction.mock.calls).toEqual([['r1', null, 'Demonstrate for Skill A'], ['r1', 7, 'Thanks']]);
  expect(log()).toContain('Set.');
  expect(screen.getByRole('complementary').textContent).toMatch(/1 of 2/);
});

it('locks the reply box when the part is shut or the assistant is off, and says why', () => {
  open(card('yes', null, { editable: false }), { journey: journey(card('yes', null, { editable: false }), { window: { state: 'closed', note: 'The competency self-assessment closed on 19 Oct 2026, 18:00.' } }) });
  const box = () => screen.getByPlaceholderText(/./) as HTMLTextAreaElement;
  expect([box().disabled, box().placeholder]).toEqual([true, 'The competency self-assessment closed on 19 Oct 2026, 18:00.']);
  cleanup();
  open(undefined, { talk: null });
  expect([box().disabled, box().placeholder]).toEqual([true, 'The assistant is switched off for this cycle.']);
});

it('opens the check when the words typed are the sign-off, and only its Confirm submits', async () => {
  saved = card('yes', 'yes');
  server.askCompetencyAgentAction.mockResolvedValueOnce({ ok: true, revision: 7, say: 'Carry on.', card: saved, openSignOff: false })
    .mockResolvedValueOnce({ ok: true, revision: 8, say: 'Here is the confirmation.', card: saved, openSignOff: true });
  open(card('yes', 'yes', { overallRemark: WORDS }));
  const send = async (words: string) => {
    const at = screen.getAllByRole('textbox').at(-1)!;
    await act(async () => { fireEvent.change(at, { target: { value: words } }); });
    await act(async () => { fireEvent.keyDown(at, { key: 'Enter' }); });
  };
  await send('How do I submit?');
  expect(screen.queryByRole('dialog')).toBeNull();
  await send('confirm & submit');
  expect(await screen.findByRole('dialog')).toBeTruthy();
  expect(server.submitCompetencySelfAction).not.toHaveBeenCalled();
});
