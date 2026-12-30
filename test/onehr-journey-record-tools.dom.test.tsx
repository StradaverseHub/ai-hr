/**
 * The row above the chat is gone (OneHR has none there): the cycle picker, Open cycle, Record, Evidence and Full
 * view sit at the foot of the left list. Each must still be there, named, and reachable by keyboard.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import messages from '../messages/en.json';

const mock = vi.hoisted(() => ({ feedback: vi.fn(async (..._args: unknown[]) => null), review: vi.fn(async (..._args: unknown[]): Promise<unknown> => null) }));
const ITEMS = vi.hoisted(() => {
  const base = { cycleId: 'c1', cycle: 'Annual 2026', periodEnd: '2026-12-31', locked: false };
  return [
    { ...base, key: 'f1', id: 'f1', kind: 'feedback', view: 'mine', module: 'tm', stage: 'feedback', state: 'open', title: 'Aisyah' },
    { ...base, key: 'f2', id: 'f2', kind: 'feedback', view: 'mine', module: 'tm', stage: 'feedback', state: 'done', title: 'Badrul' },
    { ...base, key: 'r1.pm', id: 'r1', kind: 'review', view: 'mine', module: 'pm', stage: 'results', state: 'open', title: 'My review' },
    { ...base, key: 'r2.pm', id: 'r2', kind: 'review', view: 'team', module: 'pm', stage: 'setting', state: 'open', title: 'Chong' },
    { ...base, cycleId: 'c0', cycle: 'Annual 2025', key: 'f0', id: 'f0', kind: 'feedback', view: 'mine', module: 'tm', stage: 'feedback', state: 'done', title: 'Devi' },
  ];
});
vi.mock('next/navigation', () => ({ notFound: () => { throw Error('NOT_FOUND'); }, usePathname: () => '/', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('next-intl/server', async () => { const { createTranslator } = await import('next-intl'); return { getTranslations: async (namespace: string) => createTranslator({ locale: 'en', messages, namespace: namespace as never }) }; });
vi.mock('../packs/performance/service', () => ({
  performanceWorkspace: async () => ITEMS, hasDepartmentView: async () => false,
  getOnehrFeedback: mock.feedback, getOnehrReview: mock.review, getOnehrCalibration: vi.fn(async () => null), getAssessmentPersonalRecord: vi.fn(async () => null),
  getReviewConversation: vi.fn(async () => null), getFeedbackConversation: vi.fn(async () => null), getCalibrationConversation: vi.fn(async () => null),
}));
vi.mock('../app/performance/workspace/performance-guide', () => ({ PerformanceGuide: () => null }));
vi.mock('../app/performance/workspace/review-conversation', () => ({ ReviewConversation: ({ children }: { children?: React.ReactNode }) => <>{children}</> }));
vi.mock('../app/performance/workspace/personal-record', () => ({ PersonalRecord: () => null }));
vi.mock('../app/performance/workspace/record-drawer', () => ({ RecordDrawer: () => null }));
vi.mock('../app/performance/onehr/review-view', () => ({ OnehrReviewView: () => null }));
vi.mock('../app/performance/onehr/feedback-view', () => ({ FeedbackView: () => null }));
vi.mock('../app/performance/onehr/calibration-view', () => ({ AssessmentCalibrationView: () => null }));

import { PerformanceWorkspaceScreen } from '../app/performance/workspace/workspace-screen';
import { JourneyFrame } from '../app/performance/journey/journey-frame';

// jsdom has no matchMedia; the workspace rail (workspace-rail.tsx) listens for the desktop breakpoint.
beforeEach(() => { vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))); });
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.unstubAllGlobals(); });
const s = { tenantId: 'tenant', userId: 'viewer', personId: 'person' } as never;
async function draw(node: Promise<React.ReactNode>) {
  return render(<NextIntlClientProvider locale="en" messages={messages}>{await node}</NextIntlClientProvider>);
}
/** The rail link for an item (found in the DOM: a closed "Done" group still holds its links). */
const railLink = (title: string) => { const found = [...document.querySelectorAll('a')].filter(link => link.textContent?.includes(title)); expect(found).toHaveLength(1); return found[0]; };
const href = (title: string) => railLink(title).getAttribute('href');

const TEAM_REVIEW = { reviewId: 'r2', revision: 1, self: false, manager: false, moderator: false, reviewer: false,
  drafts: [], kpis: [], competencies: [], canModerateIds: [], aiFeatures: {}, plans: [], policy: { kind: 'annual', modules: { evidence: true } } };
const list = () => document.querySelector('aside') as HTMLElement;
const reachable = (element: HTMLElement) => { expect(element.getAttribute('tabindex')).not.toBe('-1'); element.focus(); expect(document.activeElement).toBe(element); };
const team = () => draw(PerformanceWorkspaceScreen({ s, query: { view: 'team', module: 'pm', review: 'r2' } }));

describe('the record tools at the foot of the left list', () => {
  it('holds the cycle picker and Open cycle, labelled and focusable, on the desktop list and the phone drawer', async () => {
    await draw(PerformanceWorkspaceScreen({ s, query: { view: 'mine', module: 'tm', feedback: 'f1' } }));
    reachable(within(list()).getByRole('combobox', { name: messages.onehr.workspace.cycle }));
    reachable(within(list()).getByRole('button', { name: 'Open cycle' }));
    expect(document.querySelectorAll('select')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /To do/ }));
    reachable(within(screen.getByRole('dialog')).getByRole('combobox', { name: messages.onehr.workspace.cycle }));
  });
  it('holds Record, Evidence and Full view, and leaves no visible header above the chat', async () => {
    mock.review.mockResolvedValueOnce(TEAM_REVIEW);
    await team();
    const links = within(list()).getByRole('navigation', { name: messages.onehr.workspace.recordsLabel });
    for (const name of [messages.onehr.workspace.record, messages.onehr.evidence, messages.onehr.workspace.fullView]) reachable(within(links).getByRole('link', { name }));
    const main = document.querySelector('main') as HTMLElement;
    expect(main.querySelector('header')).toBeNull();
    expect(within(main).getByRole('heading', { name: 'Chong' }).className).toContain('sr-only');
  });
  it('is drawn at the foot of a journey part, whose panel is the competency journey', () => {
    render(<NextIntlClientProvider locale="en" messages={messages}><JourneyFrame frame={{ switcher: null, foot: <a href="/record">Record</a> }} part={{ title: 'Part', shortTitle: 'Part', opening: { say: 'Hello', chips: [] }, earlier: [], ask: null, queue: null, onRow: vi.fn() } as never} >{() => <p>body</p>}</JourneyFrame></NextIntlClientProvider>);
    reachable(within(list()).getByRole('link', { name: 'Record' }));
  });
});
describe('the way back', () => {
  it('is one round button named Dashboard', async () => {
    await draw(PerformanceWorkspaceScreen({ s, query: { view: 'mine', module: 'tm', feedback: 'f1' } }));
    const back = screen.getByRole('link', { name: messages.onehr.workspace.dashboard });
    expect(back.getAttribute('href')).toBe('/');
    expect(back.className).toContain('rounded-full');
    expect(back.className).toContain('size-9');
    expect(back.textContent).toBe('←');
  });
});
