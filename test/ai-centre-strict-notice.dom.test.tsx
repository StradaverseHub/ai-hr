/** AI-native S6b part B (spec v33): when a company in the turn's scope sends no names to the AI service, the person reads
 * a plain notice of what did leave, under the reply. The runner appends the spec's notice to the person's reply as its own
 * paragraph (test/harness-type-marks.test.ts proves the reply is exactly the model's reply, a blank line and the notice);
 * here the real ConversationReply renders such a reply in the chat, and a turn that was not strict shows none. Server
 * actions are spies; fictional values only; no database. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { createFormatter, createTranslator, NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import { withAiCentre } from './helpers/ai-centre-messages';

const posts = vi.hoisted(() => ({ confirm: vi.fn(), edit: vi.fn() }));
vi.mock('next/link', () => ({ default: ({ children, prefetch: _prefetch, ...props }: any) => <a {...props}>{children}</a> }));
vi.mock('next/navigation', () => ({ usePathname: () => '/assistant', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('../app/assistant/leave-apply-proposal-actions', () => ({ confirmLeaveApplyProposalAction: posts.confirm, editLeaveApplyProposalAction: posts.edit }));
vi.mock('../app/assistant/attendance-request-proposal-actions', () => ({ confirmAttendanceRequestProposalAction: posts.confirm, editAttendanceRequestProposalAction: posts.edit }));
vi.mock('../app/assistant/own-change-proposal-actions', () => ({ confirmOwnChangeProposalAction: posts.confirm, editOwnChangeProposalAction: posts.edit }));
vi.mock('../app/assistant/toil-request-proposal-actions', () => ({ confirmToilRequestProposalAction: posts.confirm, editToilRequestProposalAction: posts.edit }));
vi.mock('../app/assistant/assigned-decision-proposal-actions', () => ({ confirmAssignedDecisionProposalAction: posts.confirm, editAssignedDecisionProposalAction: posts.edit }));
vi.mock('../app/assistant/letter-request-proposal-actions', () => ({ confirmLetterRequestProposalAction: posts.confirm, editLetterRequestProposalAction: posts.edit }));
vi.mock('../app/assistant/learning-actions', () => ({ recordCardSignalAction: vi.fn(async () => ({ recorded: true })), markAnswerAction: vi.fn() }));
const MESSAGES = withAiCentre('en', en as Record<string, unknown>);
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: any) => createTranslator({ locale: 'en', messages: MESSAGES as never, namespace }),
  getFormatter: async () => createFormatter({ locale: 'en', timeZone: 'Asia/Kuala_Lumpur' }),
}));
import { HARNESS_SPEC } from '../core/harness/spec';
import { ConversationReply } from '../components/ai-centre/conversation-reply';

const NOTICE = HARNESS_SPEC.disclosurePolicy.strictNotice;
async function show(reply: string) {
  const turn = { turnId: 'fictional-strict-turn', reply, mode: 'answer', slot: null, suggestion: null, proposals: [], reads: ['who_is_away'], sensitive: false, refused: false,
    crisis: false, fallback: false, continuation: '', trace: null as never, modelTurn: [] };
  const element = await ConversationReply({ turn: turn as never });
  render(<NextIntlClientProvider locale="en" messages={MESSAGES as never} timeZone="Asia/Kuala_Lumpur">{element}</NextIntlClientProvider>);
  return document.querySelector('[data-teras-text]') as HTMLElement;
}
afterEach(() => { cleanup(); });

describe('the strict privacy notice in the chat', () => {
  it('renders under the reply as its own paragraph, in plain words', async () => {
    const text = await show('Fictional Colleague Mei and Fictional Colleague Raj are away this week.\n\n' + NOTICE);
    const paragraphs = within(text).getAllByText((_content, node) => node?.tagName === 'P');
    expect(paragraphs.map(paragraph => paragraph.textContent)).toEqual(['Fictional Colleague Mei and Fictional Colleague Raj are away this week.', NOTICE]);
    expect(screen.getByText(NOTICE).tagName).toBe('P');
    expect(text.textContent).toMatch(/Strict privacy is on for your company, so no names were sent to the AI service\./);
  });
  it('is absent from a turn that was not strict', async () => {
    const text = await show('Fictional Colleague Mei is away this week.');
    expect(text.textContent).toBe('Fictional Colleague Mei is away this week.');
    expect(screen.queryByText(NOTICE)).toBeNull();
  });
});
