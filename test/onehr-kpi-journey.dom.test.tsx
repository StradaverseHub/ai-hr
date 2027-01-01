import React from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { KpiCardLine } from '../packs/performance/onehr/kpi-card-model';
import type { KpiSelf } from '../packs/performance/onehr/kpi-self-service';

const server = vi.hoisted(() => ({ saveKpiSelfAction: vi.fn(), submitKpiSelfAction: vi.fn(), addKpiFileAction: vi.fn(), removeKpiFileAction: vi.fn(), askKpiAgentAction: vi.fn() }));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock('../app/performance/onehr/kpi-self-actions', () => server);
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../app/performance/workspace/workspace-rail', () => ({ WorkspaceRail: ({ children }: { children: React.ReactNode }) => <aside aria-label="Your review">{children}</aside> }));
import { KpiJourneyView } from '../app/performance/onehr/kpi-journey';

const line = (id: string, over: Partial<KpiCardLine> = {}): KpiCardLine => ({
  id, title: `Line ${id}`, category: null, description: null, unit: 'units', weightBp: 5000,
  scoring: { mechanism: 'A', method: 'more', rates: [1, 2, 3, 4, 5], target: 3 }, setting: null,
  actual: null, note: '', score: null, band: null, byPeople: false, needsFile: false, locked: false, ...over,
} as KpiCardLine);
const self = (over: { lines?: KpiCardLine[]; remark?: string; editable?: boolean; files?: KpiSelf['files']; revision?: number; score?: number | null } = {}): KpiSelf => ({
  firstName: 'Employee', window: null, closesOn: null, revision: (over.revision ?? 1) as never, draftRevision: null, files: over.files ?? [],
  card: {
    lines: over.lines ?? [line('a'), line('b', { byPeople: true, locked: true })], remark: over.remark ?? '', editable: over.editable ?? true,
    overall: { mechanism: 'A', score: over.score ?? null, band: null }, blocked: null,
  },
});
const open = (data = self()) => render(<KpiJourneyView reviewId="r1" self={data} earlier={[]} switcher={null} />);
const box = () => screen.getByRole('textbox', { name: 'Result for Line a' }) as HTMLInputElement;
const remark = () => screen.getByRole('textbox', { name: 'Your overall remark' }) as HTMLTextAreaElement;
const type = async (el: HTMLElement, value: string) => { await act(async () => { fireEvent.change(el, { target: { value } }); }); };
const blur = async (el: HTMLElement) => { await act(async () => { fireEvent.blur(el); }); };

beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })));
});
afterEach(cleanup);

it('labels the boxes and draws no box for a company line', () => {
  open();
  expect(box().value).toBe('');
  expect(remark()).toBeTruthy();
  expect(screen.queryByRole('textbox', { name: 'Result for Line b' })).toBeNull();
  expect(screen.getByText('Group People fills this in')).toBeTruthy();
  expect(screen.getByLabelText('Add file for Line a')).toBeTruthy();
  expect(screen.queryByLabelText('Add file for Line b')).toBeNull();
});

it('saves on Enter, sends own lines only and shows the server score', async () => {
  server.saveKpiSelfAction.mockResolvedValue({ ok: true, data: self({ lines: [line('a', { actual: 1200, score: 4.5 }), line('b', { byPeople: true, locked: true })], score: 4.25, revision: 2 }) });
  open();
  await type(box(), '1,200');
  await act(async () => { fireEvent.keyDown(box(), { key: 'Enter' }); });
  expect(server.saveKpiSelfAction).toHaveBeenCalledTimes(1);
  expect(server.saveKpiSelfAction.mock.calls[0][2]).toEqual({ lines: [{ id: 'a', actual: 1200, note: '' }], remark: '' });
  expect(screen.getByText('4.50')).toBeTruthy();
  expect(screen.getByText('4.25')).toBeTruthy();
});

it('the next save carries the revision the last one returned', async () => {
  server.saveKpiSelfAction.mockResolvedValue({ ok: true, data: self({ revision: 2 }) });
  open();
  await type(box(), '1'); await blur(box());
  await type(remark(), 'Done well'); await blur(remark());
  expect(server.saveKpiSelfAction.mock.calls.map((c) => c[1].revision)).toEqual([1, 2]);
});

it('a refused save keeps the typed words and says why', async () => {
  server.saveKpiSelfAction.mockResolvedValue({ ok: false, error: 'This draft changed. Reload before saving.' });
  open();
  await type(remark(), 'My own words'); await blur(remark());
  expect(remark().value).toBe('My own words');
  expect(screen.getByRole('alert').textContent).toBe('This draft changed. Reload before saving.');
  expect(screen.getByText('Not saved yet')).toBeTruthy();
});

it('a save that never arrives keeps the typed words', async () => {
  server.saveKpiSelfAction.mockRejectedValue(new Error('offline'));
  open();
  await type(box(), '7'); await blur(box());
  expect(box().value).toBe('7');
  expect(screen.getByRole('alert').textContent).toContain('Your words are still here');
});

it('does not send a figure that is not a number', async () => {
  open();
  await type(box(), 'ten'); await blur(box());
  expect(server.saveKpiSelfAction).not.toHaveBeenCalled();
  expect(screen.getByRole('alert').textContent).toBe('Enter a number for Line a.');
});

it('shows what was saved after a reload', () => {
  open(self({ lines: [line('a', { actual: 12 })], remark: 'Kept', files: [{ kpiId: 'a', id: 'f1', fileName: 'proof.pdf', canRemove: true }] }));
  expect(box().value).toBe('12');
  expect(remark().value).toBe('Kept');
  expect(screen.getByRole('link', { name: 'proof.pdf' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Remove proof.pdf' })).toBeTruthy();
  expect(screen.getByText('Saved')).toBeTruthy();
});

it('is read only after submit', async () => {
  open(self({ editable: false, lines: [line('a', { actual: 12 })], remark: 'Kept', files: [{ kpiId: 'a', id: 'f1', fileName: 'proof.pdf', canRemove: true }] }));
  expect(box().readOnly).toBe(true);
  expect(remark().readOnly).toBe(true);
  expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Remove proof.pdf' })).toBeNull();
  expect(screen.queryByLabelText('Add file for Line a')).toBeNull();
  await blur(box());
  expect(server.saveKpiSelfAction).not.toHaveBeenCalled();
});

it('asks for evidence where the server says a file is needed', () => {
  open(self({ lines: [line('a', { actual: 5, needsFile: true, band: 'OU' })] }));
  expect(within(screen.getByRole('table')).getByText('Evidence required')).toBeTruthy();
});

it('submits only after the pop-up is confirmed, then draws the locked card', async () => {
  const ready = () => ({ lines: [line('a', { actual: 3 })], remark: 'Kept' });
  server.submitKpiSelfAction.mockResolvedValue({ ok: true, data: self({ ...ready(), editable: false, revision: 2 }) });
  open(self(ready()));
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: /Save & submit/ })[0]); });
  expect(server.submitKpiSelfAction).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirm & submit' })); });
  expect(server.submitKpiSelfAction).toHaveBeenCalledWith('r1', { revision: 1, draftRevision: null });
  expect(box().readOnly).toBe(true);
});

it('opens the same check when the words typed are the sign-off, and only Confirm submits', async () => {
  const mine = self({ lines: [line('a', { actual: 3 })], remark: 'Kept' });
  server.askKpiAgentAction.mockResolvedValueOnce({ ok: true, revision: 2, say: 'Here is the confirmation.', data: mine, openSignOff: true })
    .mockResolvedValueOnce({ ok: true, revision: 2, say: 'Carry on.', data: mine, openSignOff: false });
  const send = async (words: string) => {
    const at = screen.getAllByRole('textbox').at(-1)!;
    await type(at, words);
    await act(async () => { fireEvent.keyDown(at, { key: 'Enter' }); });
  };
  render(<KpiJourneyView reviewId="r1" self={mine} earlier={[]} switcher={null} talk={{ revision: 1 }} />);
  await send('confirm & submit');
  expect(server.askKpiAgentAction).toHaveBeenCalledWith('r1', 1, 'confirm & submit');
  expect(screen.getByRole('button', { name: 'Confirm & submit' })).toBeTruthy();
  expect(server.submitKpiSelfAction).not.toHaveBeenCalled();
  cleanup();
  render(<KpiJourneyView reviewId="r1" self={mine} earlier={[]} switcher={null} talk={{ revision: 1 }} />);
  await send('submit a question for me');
  expect(screen.queryByRole('button', { name: 'Confirm & submit' })).toBeNull();
  expect(server.submitKpiSelfAction).not.toHaveBeenCalled();
});

it('keeps the pop-up open with the refusal when a submit is refused', async () => {
  server.submitKpiSelfAction.mockResolvedValue({ ok: false, error: 'Still to key: Line a.' });
  open(self({ lines: [line('a', { actual: 3 })], remark: 'Kept' }));
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: /Save & submit/ })[0]); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirm & submit' })); });
  expect(screen.getByRole('button', { name: 'Confirm & submit' })).toBeTruthy();
  expect(screen.getByText('Still to key: Line a.')).toBeTruthy();
  expect(box().readOnly).toBe(false);
});

it('adds a file through the server after saving what is typed', async () => {
  server.saveKpiSelfAction.mockResolvedValue({ ok: true, data: self({ revision: 2 }) });
  server.addKpiFileAction.mockResolvedValue({ ok: true, data: self({ revision: 3, files: [{ kpiId: 'a', id: 'f1', fileName: 'proof.pdf', canRemove: true }] }) });
  open();
  await type(box(), '9');
  await act(async () => { fireEvent.change(screen.getByLabelText('Add file for Line a'), { target: { files: [new File(['x'], 'proof.pdf')] } }); });
  expect(server.saveKpiSelfAction).toHaveBeenCalledTimes(1);
  expect((server.addKpiFileAction.mock.calls[0][0] as FormData).get('kpiId')).toBe('a');
  expect(screen.getByRole('link', { name: 'proof.pdf' })).toBeTruthy();
  expect(box().value).toBe('9');
});
