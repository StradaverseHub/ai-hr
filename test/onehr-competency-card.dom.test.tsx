import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CompetencyCard, type AnswersSaved } from '../app/performance/onehr/competency-card';
import type { CardAnswer, CompetencyCardData, PendingAnswers } from '../packs/performance/onehr/competency-card-model';

const item = (id: string, title: string, answer: CardAnswer | null = null, abilities = ['One', 'Two', 'Three', 'Four', 'Five']) =>
  ({ assignmentId: id, title, detail: `What ${id} looks like`, abilities, answer, future: id === '2', points: { yes: 1, no: 0 } });
const start = (over: Partial<CompetencyCardData> = {}): CompetencyCardData => ({
  groups: [{ category: 'Core', items: [item('1', 'Skill A'), item('2', 'Skill A')] }, { category: 'Technical', items: [item('3', 'Skill B')] }],
  total: 3, answered: 0, editable: true, addedOnly: false, status: 'pending', focusId: '1', highPct: 75, overallRemark: '', ...over,
});
const answered = (data: CompetencyCardData, ticks: PendingAnswers): CompetencyCardData => {
  const groups = data.groups.map((g) => ({ ...g, items: g.items.map((i) => ({ ...i, answer: ticks[i.assignmentId] ?? i.answer })) }));
  const items = groups.flatMap((g) => g.items);
  return { ...data, groups, answered: items.filter((i) => i.answer).length, focusId: items.find((i) => !i.answer)?.assignmentId ?? null };
};
function mount(data = start(), refused: string[] = []) {
  const calls = {
    saveAnswers: vi.fn(async (ticks: PendingAnswers): Promise<AnswersSaved> => ({ ok: true, refused,
      data: answered(data, Object.fromEntries(Object.entries(ticks).filter(([id]) => !refused.includes(id)))) })),
    saveRemark: vi.fn(async () => ({ ok: true as const })), onSaved: vi.fn(), onSignOff: vi.fn(), onLeave: vi.fn(),
  };
  render(<CompetencyCard data={data} {...calls} />);
  return calls;
}
const tick = (id: string, label: 'Demonstrate' | 'Developing') =>
  fireEvent.click(within(screen.getByRole('group', { name: `What ${id} looks like` })).getByRole('button', { name: label }));
const press = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };
const wait = async (ms: number) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

it('shows one competency a page, its two levels unnamed, three abilities and a fold', () => {
  mount();
  expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('Skill A(1 of 2)');
  expect(screen.getAllByRole('group')).toHaveLength(2);
  expect(document.body.textContent).not.toMatch(/current level|next level|stretch/i);
  expect(screen.queryByText('Four')).toBeNull();
  fireEvent.click(screen.getAllByRole('button', { name: '+2 more' })[0]);
  expect(screen.getByText('Four')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
});

it('ticks stay on the card, count at once, and a blank page that fills turns by itself', async () => {
  const calls = mount();
  tick('1', 'Demonstrate');
  expect(screen.getByText('Competencies — 1 of 3 answered')).toBeTruthy();
  expect(screen.getByText(/^1 answer not saved yet/)).toBeTruthy();
  tick('2', 'Developing');
  await wait(649);
  expect(screen.getByRole('heading', { level: 3 }).textContent).toContain('Skill A');
  await wait(1);
  expect(screen.getByText('Skill A is done. Moved you on to Skill B.')).toBeTruthy();
  await press('Go back');
  await wait(2000);
  expect(screen.getByRole('heading', { level: 3 }).textContent).toContain('Skill A');
  expect(calls.saveAnswers).not.toHaveBeenCalled();
});

it('Save sends the remark, then the answers, and lands on the first one still open, in red', async () => {
  const calls = mount();
  await press('Next'); tick('3', 'Demonstrate');
  fireEvent.change(screen.getByLabelText('Your overall remark'), { target: { value: 'My own words' } });
  await press('Save');
  expect(calls.saveRemark).toHaveBeenCalledWith('My own words');
  expect(calls.saveAnswers).toHaveBeenCalledWith({ 3: 'yes' });
  expect(calls.saveRemark.mock.invocationCallOrder[0]).toBeLessThan(calls.saveAnswers.mock.invocationCallOrder[0]);
  expect(calls.onSaved).toHaveBeenCalledOnce();
  expect(screen.getByText('2 competencies still to answer — marked in red below.')).toBeTruthy();
  expect(document.querySelectorAll('[data-todo]')).toHaveLength(2);
});

it('a refused answer stays ticked, is said so, and nothing moves on', async () => {
  const calls = mount(start(), ['3']);
  await press('Next'); tick('3', 'Demonstrate'); await press('Save & submit');
  expect(screen.getByRole('alert').textContent).toBe("Some answers couldn't be saved — they're still selected on the card.");
  expect(calls.onSignOff).not.toHaveBeenCalled();
  await press('Next');
  expect(within(screen.getByRole('group')).getByRole('button', { name: 'Demonstrate' }).getAttribute('aria-pressed')).toBe('true');
});

it('a remark over 300 words is never sent and stops Save & submit', async () => {
  const calls = mount();
  await press('Next'); tick('3', 'Demonstrate');
  fireEvent.change(screen.getByLabelText('Your overall remark'), { target: { value: Array(301).fill('word').join(' ') } });
  await press('Save & submit');
  expect(screen.getByText('Too long to save — keep it under 300 words (about 100 is the aim)')).toBeTruthy();
  expect([calls.saveRemark, calls.saveAnswers, calls.onSignOff].map((c) => c.mock.calls.length)).toEqual([0, 0, 0]);
});

it('the remark saves as they type and survives turning the page', async () => {
  const calls = mount();
  await press('Next');
  fireEvent.change(screen.getByLabelText('Your overall remark'), { target: { value: 'Kept' } });
  await press('Previous'); await wait(700);
  expect(calls.saveRemark).toHaveBeenCalledWith('Kept');
  await press('Next');
  expect((screen.getByLabelText('Your overall remark') as HTMLTextAreaElement).value).toBe('Kept');
});

it('locks once submitted: no Save, dead buttons, the remark to read', async () => {
  const calls = mount(start({ editable: false, status: 'submitted', overallRemark: 'What I wrote', focusId: null }));
  tick('1', 'Demonstrate'); await press('Next');
  expect(screen.getByText('Submitted to your manager — locked in.')).toBeTruthy();
  expect(screen.getByText('What I wrote')).toBeTruthy();
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.queryByRole('button', { name: /Save/ })).toBeNull();
  expect(screen.getByText('Competencies — 0 of 3 answered')).toBeTruthy();
  expect(calls.saveAnswers).not.toHaveBeenCalled();
});

it('a competency added after submitting asks for no remark', () => {
  mount(start({ groups: [{ category: 'Core', items: [item('9', 'Skill New')] }], total: 1, focusId: '9', addedOnly: true, status: 'submitted' }));
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(screen.getByRole('button', { name: 'Save & submit' })).toBeTruthy();
});

it('leaving saves the ticks and the remark still on the page, once there is something to save', async () => {
  const calls = mount();
  fireEvent(window, new Event('pagehide'));
  expect(calls.onLeave).not.toHaveBeenCalled();
  tick('1', 'Developing');
  await press('Next');
  fireEvent.change(screen.getByLabelText('Your overall remark'), { target: { value: 'Half a thought' } });
  cleanup();
  expect(calls.onLeave).toHaveBeenCalledExactlyOnceWith({ answers: { 1: 'no' }, remark: 'Half a thought' });
});

it('leaving never sends a remark over the limit, or anything from a locked card', async () => {
  const calls = mount();
  await press('Next');
  fireEvent.change(screen.getByLabelText('Your overall remark'), { target: { value: Array(301).fill('word').join(' ') } });
  cleanup();
  expect(calls.onLeave).not.toHaveBeenCalled();
  const locked = mount(start({ editable: false, status: 'submitted' }));
  tick('1', 'Demonstrate'); cleanup();
  expect(locked.onLeave).not.toHaveBeenCalled();
});
