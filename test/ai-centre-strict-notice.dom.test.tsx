/** AI-native S6b part B (spec v33), after the part B review: a turn that sent no names to the AI says so under the reply,
 * in the person's language and set apart from the reply. The runner records which notice applies (`privacyNotice`,
 * kept in the turn's trace: 'strict', 'unavailable' when the privacy read failed, or null; test/harness-type-marks.test.ts
 * proves when), and the real ConversationReply renders it from the messages key aiCentre.conversation.privacy.<key>,
 * never as text of the reply. Server actions are spies; fictional values only; no database. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createFormatter, createTranslator, NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import zh from '../messages/zh.json';
import { withAiCentre } from './helpers/ai-centre-messages';

const current = vi.hoisted(() => ({ locale: 'en' as 'en' | 'ms' | 'zh' }));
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
const CATALOGUES = { en: withAiCentre('en', en as Record<string, unknown>), ms: withAiCentre('ms', ms as Record<string, unknown>), zh: withAiCentre('zh', zh as Record<string, unknown>) };
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: any) => createTranslator({ locale: current.locale, messages: CATALOGUES[current.locale] as never, namespace }),
  getFormatter: async () => createFormatter({ locale: current.locale, timeZone: 'Asia/Kuala_Lumpur' }),
}));
import { ConversationReply } from '../components/ai-centre/conversation-reply';

const notices = (locale: keyof typeof CATALOGUES) => (CATALOGUES[locale] as any).aiCentre.conversation.privacy as Record<'strict' | 'unavailable', string>;
const REPLY = 'Fictional Colleague Mei and Fictional Colleague Raj are away this week.';
async function show(notice: 'strict' | 'unavailable' | null | 'no-trace', locale: keyof typeof CATALOGUES = 'en') {
  current.locale = locale;
  const trace = notice === 'no-trace' ? null : { privacy: { strict: notice !== null, failed: notice === 'unavailable', typeNames: 3, notice } };
  const turn = { turnId: 'fictional-strict-turn', reply: REPLY, mode: 'answer', slot: null, suggestion: null, proposals: [], reads: ['who_is_away'], sensitive: false, refused: false,
    crisis: false, fallback: false, caseRoute: null, continuation: '', trace: trace as never, modelTurn: [] };
  const element = await ConversationReply({ turn: turn as never });
  render(<NextIntlClientProvider locale={locale} messages={CATALOGUES[locale] as never} timeZone="Asia/Kuala_Lumpur">{element}</NextIntlClientProvider>);
  return { text: document.querySelector('[data-teras-text]') as HTMLElement, notice: document.querySelector('[data-teras-privacy-notice]') as HTMLElement | null };
}
afterEach(() => { cleanup(); current.locale = 'en'; });

describe('the privacy notice in the chat', () => {
  it('renders a strict turn\'s notice under the reply, as its own note and never as part of the reply', async () => {
    const { text, notice } = await show('strict');
    expect(text.textContent).toBe(REPLY);
    expect(notice?.getAttribute('data-teras-privacy-notice')).toBe('strict');
    expect(notice?.getAttribute('role')).toBe('note');
    expect(notice?.textContent).toBe(notices('en').strict);
    expect(notices('en').strict).toMatch(/^“Send no names to the AI” is on, so no names were sent to the AI for this answer/);
    expect(text.contains(notice)).toBe(false);
  });
  it('says the privacy settings could not be checked when the read failed, not that strict is on', async () => {
    const { notice } = await show('unavailable');
    expect(notice?.textContent).toBe(notices('en').unavailable);
    expect(notice?.textContent).toMatch(/could not be checked/);
    expect(notice?.textContent).not.toMatch(/is on/);
  });
  it('is translated: the person reads it in their own language', async () => {
    const malay = await show('strict', 'ms');
    expect(malay.notice?.textContent).toBe(notices('ms').strict);
    expect(malay.notice?.textContent).not.toBe(notices('en').strict);
    cleanup();
    const chinese = await show('unavailable', 'zh');
    expect(chinese.notice?.textContent).toBe(notices('zh').unavailable);
  });
  it('is absent from a turn with no notice, and from a turn rendered without its trace', async () => {
    for (const notice of [null, 'no-trace'] as const) {
      const shown = await show(notice);
      expect(shown.text.textContent).toBe(REPLY);
      expect(shown.notice).toBeNull();
      expect(screen.queryByText(notices('en').strict)).toBeNull();
      cleanup();
    }
  });
});
