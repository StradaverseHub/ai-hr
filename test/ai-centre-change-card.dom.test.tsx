/** AI-native S3b — a Leave change prepared in chat through the checkpoint, rendered by the real ConversationReply for the
 * person it serves (core/change-cards, components/ai-centre/change-card-actions.tsx).
 *
 * The card holds a sealed confirm token only: the record id, the digest and the confirm key are not on the page. Nothing
 * posts until a press. An approver's decision starts with neither Approve nor Reject chosen; Confirm stays off until they
 * choose, and a rejection is sent only with the reason they typed. A leave application's reason box starts with the
 * person's own words. Confirm shows the outcome with the Maker's Mark; a refusal is shown in place with its page; Discard
 * closes the card. A card only its page can take links there and has no Confirm. The server actions are spies
 * (test/change-cards-db.test.ts covers what the server checks). Fictional values only; no database. */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createFormatter, createTranslator, NextIntlClientProvider } from 'next-intl';
import en from '../messages/en.json';
import { withAiCentre } from './helpers/ai-centre-messages';

const state = vi.hoisted(() => ({ locale: 'en', messages: {} as Record<string, unknown> }));
const posts = vi.hoisted(() => ({ confirm: vi.fn(), discard: vi.fn(), other: vi.fn() }));
vi.mock('next/link', () => ({ default: ({ children, prefetch: _prefetch, ...props }: any) => <a {...props}>{children}</a> }));
vi.mock('next/navigation', () => ({ usePathname: () => '/assistant', useSearchParams: () => new URLSearchParams(), useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock('../app/assistant/change-card-actions', () => ({ confirmChangeCardAction: posts.confirm, discardChangeCardAction: posts.discard }));
vi.mock('../app/assistant/leave-apply-proposal-actions', () => ({ confirmLeaveApplyProposalAction: posts.other, editLeaveApplyProposalAction: posts.other }));
vi.mock('../app/assistant/attendance-request-proposal-actions', () => ({ confirmAttendanceRequestProposalAction: posts.other, editAttendanceRequestProposalAction: posts.other }));
vi.mock('../app/assistant/own-change-proposal-actions', () => ({ confirmOwnChangeProposalAction: posts.other, editOwnChangeProposalAction: posts.other }));
vi.mock('../app/assistant/toil-request-proposal-actions', () => ({ confirmToilRequestProposalAction: posts.other, editToilRequestProposalAction: posts.other }));
vi.mock('../app/assistant/assigned-decision-proposal-actions', () => ({ confirmAssignedDecisionProposalAction: posts.other, editAssignedDecisionProposalAction: posts.other }));
vi.mock('next-intl/server', () => ({
  getTranslations: async (namespace: any) => createTranslator({ locale: state.locale, messages: state.messages as never, namespace }),
  getFormatter: async () => createFormatter({ locale: state.locale, timeZone: 'Asia/Kuala_Lumpur' }),
}));
import { emptyChangeCardView, type ChatChangeAsk, type ChatChangeCard, type ChatChangeRefusal } from '../core/change-cards/card';
import { openChangeCard } from '../core/change-cards/token';
import { ConversationReply } from '../components/ai-centre/conversation-reply';

const MESSAGES = withAiCentre('en', en as Record<string, unknown>);
const change = (MESSAGES as any).aiCentre.conversation.change as Record<string, any>;
const inline = (MESSAGES as any).aiCentre.conversation.inline as Record<string, any>;
const tenantId = randomUUID(), userId = randomUUID();
const ask = (over: Partial<ChatChangeAsk>): ChatChangeAsk => ({ cardId: randomUUID(), action: 'leave.apply', contract: 'leave.apply', answer: 'ask_me', tenantId, userId,
  reviewId: randomUUID(), shownDigest: 'b'.repeat(64), confirmKey: randomUUID(), createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
  humanInputs: ['reason', 'employeeRemark'], href: '/leave?apply=1&leaveTypeId=fixture',
  view: { ...emptyChangeCardView('submitted_not_approved'), leaveType: 'Annual Leave', startDate: '2026-12-18', endDate: '2026-12-18', days: 1, durationType: 'full_day',
    balanceAfter: 9, reason: 'Fictional family day' }, ...over } as ChatChangeAsk);
const decide = () => ask({ action: 'approvals.leave.decide', contract: 'leave.decide_request', humanInputs: ['decision', 'rejectReason'], href: '/approvals',
  view: { ...emptyChangeCardView('decision_if_confirmed'), leaveType: 'Annual Leave', startDate: '2026-12-21', endDate: '2026-12-21', days: 1, applicant: 'Fictional Card Applicant',
    balanceNow: 8, othersAway: 0, recommendation: { verdict: 'recommend_approve', failedRules: [] } } });
const turn = (changes: readonly ChatChangeCard[]) => ({ turnId: randomUUID(), reply: '', mode: 'propose', slot: null, suggestion: { action: 'leave.apply', reviewRoute: '/assistant/leave', inlineCard: true },
  proposals: [], changes, reads: [], sensitive: false, refused: false, crisis: false, fallback: false, caseRoute: null });
async function show(changes: readonly ChatChangeCard[]) {
  state.locale = 'en'; state.messages = MESSAGES as Record<string, unknown>;
  const element = await ConversationReply({ turn: turn(changes) as never });
  render(<NextIntlClientProvider locale="en" messages={MESSAGES as never} timeZone="Asia/Kuala_Lumpur">{element}</NextIntlClientProvider>);
}
const button = (scope: HTMLElement, label: string) => within(scope).getByRole('button', { name: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) });
const card = () => screen.getByRole('article');

beforeEach(() => { vi.stubEnv('TERAS_PROPOSAL_SECRET', 'fictional-change-card-dom-secret-0123456789abcdef'); posts.confirm.mockReset(); posts.discard.mockReset(); posts.other.mockReset(); });
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('an approver\'s decision card', () => {
  it('starts with neither answer chosen and sends a rejection only with the person\'s own reason', async () => {
    const decision = decide();
    await show([decision]);
    // Nothing of the record is on the page: no record id, digest or confirm key, and no suggestion pointer beside the card.
    const page = document.body.innerHTML;
    for (const held of [decision.reviewId, decision.shownDigest, decision.confirmKey]) expect(page).not.toContain(held);
    expect(page).toContain('Fictional Card Applicant');
    const approve = within(card()).getByRole('radio', { name: change.approve }) as HTMLInputElement;
    const reject = within(card()).getByRole('radio', { name: change.reject }) as HTMLInputElement;
    expect(approve.checked).toBe(false); expect(reject.checked).toBe(false);
    const confirm = button(card(), change.confirm.decide) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(reject);
    const reason = within(card()).getByRole('textbox', { name: change.rejectReasonLabel }) as HTMLTextAreaElement;
    expect(reason.required).toBe(true);
    expect(confirm.disabled).toBe(true);
    fireEvent.change(reason, { target: { value: '   ' } });
    expect(confirm.disabled).toBe(true);
    fireEvent.change(reason, { target: { value: 'Fictional team offsite that day' } });
    expect(confirm.disabled).toBe(false);
    expect(posts.confirm).not.toHaveBeenCalled();
    posts.confirm.mockResolvedValue({ kind: 'done', done: 'decisionRejected' });
    await act(async () => { fireEvent.click(confirm); });
    expect(posts.confirm).toHaveBeenCalledTimes(1);
    const [{ token, human }] = posts.confirm.mock.calls[0];
    expect(human).toEqual({ decision: 'rejected', rejectReason: 'Fictional team offsite that day' });
    // The token opens only for this login and names this card's record.
    expect(openChangeCard({ tenantId, userId } as never, token).reviewId).toBe(decision.reviewId);
    expect(token).not.toContain(decision.reviewId);
    expect(within(card()).getByRole('status').textContent).toContain(change.done.decisionRejected);
  });

  it('sends an approval without a reason, and shows a refusal in place with its page', async () => {
    await show([decide()]);
    fireEvent.click(within(card()).getByRole('radio', { name: change.approve }));
    expect(within(card()).queryByRole('textbox', { name: change.rejectReasonLabel })).toBeNull();
    posts.confirm.mockResolvedValue({ kind: 'refused', reason: 'aiStopped', href: '/approvals' });
    await act(async () => { fireEvent.click(button(card(), change.confirm.decide)); });
    expect(posts.confirm.mock.calls[0][0].human).toEqual({ decision: 'approved' });
    const alert = within(card()).getByRole('alert');
    expect(alert.textContent).toContain(change.refused.aiStopped);
    expect(within(alert).getByRole('link').getAttribute('href')).toBe('/approvals');
  });

  // a57a182b — Sick Leave over approved Annual Leave: the card says where to approve it, and the same card still rejects it.
  it('says to open Approvals when the approval also replaces Annual Leave, and then sends a rejection from the same card', async () => {
    await show([decide()]);
    fireEvent.click(within(card()).getByRole('radio', { name: change.approve }));
    posts.confirm.mockResolvedValue({ kind: 'refused', reason: 'openApprovals', href: '/approvals' });
    await act(async () => { fireEvent.click(button(card(), change.confirm.decide)); });
    const alert = within(card()).getByRole('alert');
    expect(alert.textContent).toContain('Open Approvals to approve this, because it also replaces approved Annual Leave on the same dates. Nothing was saved. You can still reject it here.');
    expect(within(alert).getByRole('link').getAttribute('href')).toBe('/approvals');
    fireEvent.click(within(card()).getByRole('radio', { name: change.reject }));
    fireEvent.change(within(card()).getByRole('textbox', { name: change.rejectReasonLabel }), { target: { value: 'Fictional reason' } });
    posts.confirm.mockResolvedValue({ kind: 'done', done: 'decisionRejected' });
    await act(async () => { fireEvent.click(button(card(), change.confirm.decide)); });
    expect(posts.confirm.mock.calls[1][0].human).toEqual({ decision: 'rejected', rejectReason: 'Fictional reason' });
    expect(within(card()).queryByRole('alert')).toBeNull();
    expect(within(card()).getByRole('status').textContent).toContain(change.done.decisionRejected);
  });
});

describe('a leave application card', () => {
  it('starts the reason with the person\'s own words, confirms with what they typed, and opens the form to edit', async () => {
    await show([ask({})]);
    const reason = within(card()).getByRole('textbox', { name: change.reasonLabel }) as HTMLTextAreaElement;
    expect(reason.value).toBe('Fictional family day');
    expect(within(card()).getByRole('link', { name: new RegExp('^' + inline.edit) }).getAttribute('href')).toBe('/leave?apply=1&leaveTypeId=fixture');
    fireEvent.change(reason, { target: { value: 'Fictional family day out' } });
    posts.confirm.mockResolvedValue({ kind: 'done', done: 'leaveSubmitted' });
    await act(async () => { fireEvent.click(button(card(), change.confirm.apply)); });
    expect(posts.confirm.mock.calls[0][0].human).toEqual({ reason: 'Fictional family day out' });
    expect(within(card()).getByRole('status').textContent).toContain(change.done.leaveSubmitted);
  });

  it('asks for the remark the leave type requires before Confirm', async () => {
    const remarked = ask({}); (remarked.view as { remarkRequired: boolean }).remarkRequired = true;
    await show([remarked]);
    const confirm = button(card(), change.confirm.apply) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(card()).getByRole('textbox', { name: change.remarkLabel }), { target: { value: 'Fictional remark' } });
    expect(confirm.disabled).toBe(false);
  });

  it('discards: the card closes and nothing is confirmed', async () => {
    await show([ask({})]);
    posts.discard.mockResolvedValue({ kind: 'discarded' });
    await act(async () => { fireEvent.click(button(card(), inline.discard)); });
    expect(posts.discard).toHaveBeenCalledTimes(1);
    expect(posts.confirm).not.toHaveBeenCalled();
    expect(screen.queryByRole('article')).toBeNull();
  });

  it('only links to its page without the secret: no Confirm', async () => {
    vi.stubEnv('TERAS_PROPOSAL_SECRET', '');
    await show([ask({})]);
    expect(within(card()).queryByRole('button', { name: new RegExp('^' + change.confirm.apply) })).toBeNull();
    expect(within(card()).getByRole('link').getAttribute('href')).toBe('/leave?apply=1&leaveTypeId=fixture');
  });
});

describe('a card only its page can take', () => {
  it('says so and links there, with no Confirm', async () => {
    const refusal: ChatChangeRefusal = { cardId: randomUUID(), action: 'leave.cancel', contract: 'leave.request_cancellation', answer: 'refuse', code: 'use_leave_page',
      href: '/leave', createdAt: new Date().toISOString(), view: { ...emptyChangeCardView('give_back_requested'), leaveType: 'Annual Leave', startDate: '2026-12-22', endDate: '2026-12-22' } };
    await show([refusal]);
    expect(card().textContent).toContain(change.pageOnly.giveBack);
    expect(within(card()).queryByRole('button')).toBeNull();
    expect(within(card()).getByRole('link').getAttribute('href')).toBe('/leave');
  });
});
