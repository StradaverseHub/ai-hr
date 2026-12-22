/** AI-native S5 (S5 design §4) — a streamed turn on screen:
 *  - while it arrives: the latest progress line in the person's language, then the released words, and after a
 *    withdrawal the fixed "checking again" line until new words arrive;
 *  - at its end: the real ConversationReply rendered from the route's sealed card (no trace on it), the card's reply
 *    shown as it is and the S6b privacy notice rendered from the card's `privacyNotice` flag, set apart from the reply,
 *    in the person's language. The card's reply is already restored by the runner (typed names and type names:
 *    test/harness-stream-turn.test.ts and, on the database, test/teras-turn-stream.test.ts); nothing here restores;
 *  - askStreamed's outcomes: the rendered card with the conversation held, the words sent when only the card fails
 *    (the crisis safe message included), a failure when there are neither, a dropped stream, a closed error, and
 *    `null` (the chat action answers instead) when the route will not stream.
 * The route is a fake fetch, the render action a spy for the flow and the real renderer for the card. Fictional values
 * only; no database. */
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createFormatter, createTranslator, NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import ms from '../messages/ms.json';
import type { SessionContext } from '../db/client';
import { withAiCentre } from './helpers/ai-centre-messages';

const current = vi.hoisted(() => ({ locale: 'en' as 'en' | 'ms' }));
const posts = vi.hoisted(() => ({ confirm: vi.fn(), edit: vi.fn(), render: vi.fn() }));
vi.mock('next/link', () => ({ default: ({ children, prefetch: _prefetch, ...props }: any) => <a {...props}>{children}</a> }));
vi.mock('next/navigation', () => ({ usePathname: () => '/assistant', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('../app/assistant/launcher-actions', () => ({ renderStreamedTurnAction: posts.render }));
vi.mock('../app/assistant/leave-apply-proposal-actions', () => ({ confirmLeaveApplyProposalAction: posts.confirm, editLeaveApplyProposalAction: posts.edit }));
vi.mock('../app/assistant/attendance-request-proposal-actions', () => ({ confirmAttendanceRequestProposalAction: posts.confirm, editAttendanceRequestProposalAction: posts.edit }));
vi.mock('../app/assistant/own-change-proposal-actions', () => ({ confirmOwnChangeProposalAction: posts.confirm, editOwnChangeProposalAction: posts.edit }));
vi.mock('../app/assistant/toil-request-proposal-actions', () => ({ confirmToilRequestProposalAction: posts.confirm, editToilRequestProposalAction: posts.edit }));
vi.mock('../app/assistant/assigned-decision-proposal-actions', () => ({ confirmAssignedDecisionProposalAction: posts.confirm, editAssignedDecisionProposalAction: posts.edit }));
vi.mock('../app/assistant/letter-request-proposal-actions', () => ({ confirmLetterRequestProposalAction: posts.confirm, editLetterRequestProposalAction: posts.edit }));
vi.mock('../app/assistant/learning-actions', () => ({ recordCardSignalAction: vi.fn(async () => ({ recorded: true })), markAnswerAction: vi.fn() }));
const CATALOGUES = { en: withAiCentre('en', en as Record<string, unknown>), ms: withAiCentre('ms', ms as Record<string, unknown>) };
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: any) => createTranslator({ locale: current.locale, messages: CATALOGUES[current.locale] as never, namespace }),
  getFormatter: async () => createFormatter({ locale: current.locale, timeZone: 'Asia/Kuala_Lumpur' }),
}));
import { ConversationReply } from '../components/ai-centre/conversation-reply';
import { askStreamed, LiveReply } from '../components/assistant/streamed-turn';
import { issueTurnCard, verifyTurnCard, type TurnCard } from '../core/teras-wiring/turn-card';

const employee: SessionContext = { tenantId: '00000000-0000-4000-8000-0000000000aa', userId: '00000000-0000-4000-8000-0000000000bb', personId: '00000000-0000-4000-8000-0000000000cc', roles: ['employee'], grants: [{ role: 'employee', companyId: null }] };
const stream = (locale: keyof typeof CATALOGUES) => (CATALOGUES[locale] as any).aiCentre.conversation.stream as { progress: Record<string, string>; retracted: string; interrupted: string };
const notices = (locale: keyof typeof CATALOGUES) => (CATALOGUES[locale] as any).aiCentre.conversation.privacy as Record<'strict' | 'unavailable', string>;
const shell = (node: ReactNode, locale: keyof typeof CATALOGUES = 'en') =>
  <NextIntlClientProvider locale={locale} messages={CATALOGUES[locale] as never} timeZone="Asia/Kuala_Lumpur">{node}</NextIntlClientProvider>;
const sse = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
const route = (text: string, status = 200) => vi.fn(async () => new Response(text, { status, headers: { 'Content-Type': 'text/event-stream' } }));

beforeEach(() => { vi.stubEnv('TERAS_PROPOSAL_SECRET', 'fictional-turn-card-secret-0123456789abcdef'); });
afterEach(() => { cleanup(); current.locale = 'en'; vi.unstubAllEnvs(); vi.unstubAllGlobals(); posts.render.mockReset(); });

describe('while a streamed turn arrives', () => {
  it('shows the latest step in the person\'s language, then the released words', async () => {
    const { rerender } = render(shell(<LiveReply thinkingLabel="Thinking…" />));
    expect(screen.getByRole('status').textContent).toBe('Thinking…');
    rerender(shell(<LiveReply view={{ progress: 'looking_up', text: '', retracted: false }} thinkingLabel="Thinking…" />));
    expect(screen.getByRole('status').textContent).toBe(stream('en').progress.looking_up);
    // A key the catalogue does not hold shows the plain waiting line, never the key.
    rerender(shell(<LiveReply view={{ progress: 'not_a_step', text: '', retracted: false }} thinkingLabel="Thinking…" />));
    expect(screen.getByRole('status').textContent).toBe('Thinking…');
    rerender(shell(<LiveReply view={{ progress: 'writing', text: 'Tan Mei Ling is on Annual Leave', retracted: false }} thinkingLabel="Thinking…" />));
    expect((await screen.findByText(/Tan Mei Ling is on Annual Leave/)).closest('[data-teras-provisional]')).not.toBeNull();
    expect(document.querySelector('[data-teras-live]')?.getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByRole('status')).toBeNull();
  });
  it('says the answer is being checked again after withdrawn words, in Malay too', () => {
    render(shell(<LiveReply view={{ progress: 'writing', text: '', retracted: true }} thinkingLabel="Thinking…" />));
    expect(screen.getByRole('status').textContent).toBe(stream('en').retracted);
    cleanup();
    render(shell(<LiveReply view={{ progress: 'reading', text: '', retracted: false }} thinkingLabel="Berfikir…" />, 'ms'));
    expect(screen.getByRole('status').textContent).toBe(stream('ms').progress.reading);
    expect(stream('ms').progress.reading).not.toBe(stream('en').progress.reading);
  });
});

describe('the card a streamed turn ends with', () => {
  const card = (privacyNotice: TurnCard['privacyNotice'], reply = 'Tan Mei Ling and Fictional Colleague Raj are away this week.'): TurnCard => ({
    turnId: '00000000-0000-4000-8000-0000000000f1', reply, mode: 'answer', slot: null, suggestion: null, proposals: [], changes: [], reads: ['who_is_away'],
    sensitive: false, refused: false, crisis: false, fallback: false, caseRoute: null, privacyNotice, askPage: null });
  async function shown(privacyNotice: TurnCard['privacyNotice'], locale: keyof typeof CATALOGUES = 'en') {
    current.locale = locale;
    // Through the sealed card exactly as the render action reads it: no trace on it.
    const verified = verifyTurnCard(employee, issueTurnCard(employee, card(privacyNotice)));
    expect('trace' in verified).toBe(false);
    render(shell(await ConversationReply({ turn: verified }), locale));
    return { text: document.querySelector('[data-teras-text]') as HTMLElement, notice: document.querySelector('[data-teras-privacy-notice]') as HTMLElement | null };
  }
  it('renders the strict notice from the card\'s flag, apart from the reply, and the reply as the card holds it', async () => {
    const { text, notice } = await shown('strict');
    expect(text.textContent).toBe('Tan Mei Ling and Fictional Colleague Raj are away this week.');
    expect(text.textContent).not.toMatch(/\{\{|\}\}/);
    expect(notice?.getAttribute('data-teras-privacy-notice')).toBe('strict');
    expect(notice?.textContent).toBe(notices('en').strict);
    expect(text.contains(notice)).toBe(false);
  });
  it('renders the unavailable notice, in the person\'s language, and none when the flag is null', async () => {
    const unavailable = await shown('unavailable', 'ms');
    expect(unavailable.notice?.getAttribute('data-teras-privacy-notice')).toBe('unavailable');
    expect(unavailable.notice?.textContent).toBe(notices('ms').unavailable);
    cleanup();
    const none = await shown(null);
    expect(none.notice).toBeNull();
    expect(screen.queryByText(notices('en').strict)).toBeNull();
  });
});

describe('asking through the streamed route', () => {
  const copy = { error: (code: string) => `error:${code}`, dropped: 'The connection dropped. Ask again.' };
  it('renders the card through the chat command and holds the conversation it returned', async () => {
    vi.stubGlobal('fetch', route(sse('progress', { key: 'writing' }) + sse('text', { text: 'Tan Mei Ling is away.' })
      + sse('done', { card: 'tk2.fictional.card', continuation: 'fictional-continuation-2', exchangeId: 'teras-f1', chatId: '00000000-0000-4000-8000-0000000000f3' })));
    posts.render.mockResolvedValue({ ok: true, exchangeId: 'teras-f1', answer: <p>Rendered card</p> });
    const views: unknown[] = [];
    const result = await askStreamed({ question: 'Is Tan Mei Ling away?', previousConversationToken: 'fictional-continuation-1' }, view => { views.push(view); }, copy);
    expect(posts.render).toHaveBeenCalledWith({ card: 'tk2.fictional.card' });
    expect(views).toEqual([{ progress: 'writing', text: '', retracted: false }, { progress: 'writing', text: 'Tan Mei Ling is away.', retracted: false }]);
    expect(result?.dropped).toBe(false);
    expect(result?.reply).toMatchObject({ ok: true, exchangeId: 'teras-f1', conversationToken: 'fictional-continuation-2', chatId: '00000000-0000-4000-8000-0000000000f3' });
  });
  it('keeps the words shown when only the card could not be rendered, and the conversation still goes on', async () => {
    vi.stubGlobal('fetch', route(sse('text', { text: 'Your balance is on the Leave page.' }) + sse('done', { card: 'tk2.c.s', continuation: 'k2', exchangeId: 'teras-f1' })));
    posts.render.mockResolvedValue({ ok: false, message: 'error' });
    const result = await askStreamed({ question: 'Leave?' }, () => undefined, copy);
    expect(result?.reply).toMatchObject({ ok: true, exchangeId: 'teras-f1', conversationToken: 'k2' });
    render(shell((result!.reply as { answer: ReactNode }).answer));
    expect(await screen.findByText('Your balance is on the Leave page.')).toBeTruthy();
  });
  it('keeps the crisis safe message the route sent whole when the card cannot be rendered, and fails with no words at all', async () => {
    const safe = 'If you are in danger or thinking about ending your life, contact emergency services now.\n\nPlease contact HR directly.';
    vi.stubGlobal('fetch', route(sse('progress', { key: 'reading' }) + sse('text', { text: safe }) + sse('done', { card: 'tk2.c.s', continuation: 'k3', exchangeId: 'teras-f2' })));
    posts.render.mockRejectedValue(Error('Fictional: render failed.'));
    const result = await askStreamed({ question: 'Fictional crisis question' }, () => undefined, copy);
    expect(result?.reply).toMatchObject({ ok: true, exchangeId: 'teras-f2', conversationToken: 'k3' });
    render(shell((result!.reply as { answer: ReactNode }).answer));
    expect(await screen.findByText(/contact emergency services now/)).toBeTruthy();
    expect(screen.getByText(/Please contact HR directly/)).toBeTruthy();
    cleanup();
    // No words were sent and no card could be shown: the turn failed, it does not pass for an answer.
    vi.stubGlobal('fetch', route(sse('done', { card: 'tk2.c.s', continuation: 'k4', exchangeId: 'teras-f3' })));
    posts.render.mockResolvedValue({ ok: false, message: 'error' });
    expect(await askStreamed({ question: 'Hi' }, () => undefined, copy)).toEqual({ reply: { ok: false, message: 'error:provider_error' }, dropped: false });
  });
  it('reports a dropped stream and a closed error, and returns null when the route will not stream', async () => {
    vi.stubGlobal('fetch', route(sse('text', { text: 'Half' })));
    expect(await askStreamed({ question: 'Hi' }, () => undefined, copy)).toEqual({ reply: { ok: false, message: copy.dropped }, dropped: true });
    vi.stubGlobal('fetch', route(sse('error', { code: 'ai_control' })));
    expect(await askStreamed({ question: 'Hi' }, () => undefined, copy)).toEqual({ reply: { ok: false, message: 'error:ai_control' }, dropped: false });
    vi.stubGlobal('fetch', route('', 409));
    expect(await askStreamed({ question: 'Hi' }, () => undefined, copy)).toBeNull();
    expect(posts.render).not.toHaveBeenCalled();
  });
});
