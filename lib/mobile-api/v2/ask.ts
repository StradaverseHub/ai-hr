/**
 * AI-native P2-8, Ask on mobile (docs/adr/2026-12-14-ai-native-rebuild.md) — the app's Ask screen (mobile/app/ask.tsx)
 * puts one question at a time to AI Centre through the SAME server turn as the web's floating chat
 * (app/assistant/turn-stream.ts askFromMobile): the five fixed tools under the provider-data contract ask_page_turn_v1,
 * the same company switch (AIHR_ASK_EVERY_PAGE_COMPANIES), the same disclosure and the same card rule. v2 only.
 * Imported by the route handler AND by the Expo app, so this file stays dependency-free (zod and common.ts only).
 *
 *   POST /api/mobile/v2/ask {question, continuation?} → AskResultV2
 *   GET  /api/mobile/v2/home/summary                 → HomeSummaryV2.ask (whether Today offers Ask)
 *
 * PLAIN TEXT AND NO LINK. The reply arrives without Markdown. A page the reply links becomes a typed `destination` from
 * the closed list below, which the app maps to one of its own screens; a page the app has no screen for stays its label,
 * as plain text. No web path, record id, digest or confirm key ever leaves the server.
 *
 * A LEAVE CARD IS A SUMMARY. The phone cannot confirm a checkpoint record (the app's leave flow submits through the
 * mobile leave routes, not the checkpoint), so a prepared card (`answer: 'confirm'`) is shown with its summary and the
 * person is told to confirm it on the web; a card the leave rules send to its page (`answer: 'page'`) names its screen.
 *
 * NOT AVAILABLE. When the person's company is not switched on, the contract is not approved, or the conversation
 * switch is closed, the answer is the closed refusal `not_available`. The phone has no fallback to the old chat. The
 * other refusal codes are the web turn's own (core/teras-wiring/turn.ts ConversationErrorCode).
 */
import { z } from 'zod';
import { refusalOf } from './common';

/** The web turn's own bounds (app/assistant/turn-stream.ts, core/teras-wiring/history.ts, the reply's limit). */
export const ASK_QUESTION_MAX = 2000;
export const ASK_CONTINUATION_MAX = 200_000;
export const ASK_REPLY_MAX = 70_000;

/** The question, trimmed, and the signed continuation the previous answer gave. Identity and company never travel. */
export const AskCommandV2 = z.object({
  question: z.string().trim().min(1).max(ASK_QUESTION_MAX),
  continuation: z.string().min(1).max(ASK_CONTINUATION_MAX).optional(),
}).strict();
export type AskCommandV2 = z.infer<typeof AskCommandV2>;

/** The app screens an answer may open. Closed: a new screen is a contract change. */
export const ASK_SCREENS = ['leave', 'leaveHistory', 'approvals', 'pay', 'profile', 'attendanceRequests'] as const;
export const AskScreen = z.enum(ASK_SCREENS);
export type AskScreen = z.infer<typeof AskScreen>;
export const AskDestination = z.object({ screen: AskScreen }).strict();
export type AskDestination = z.infer<typeof AskDestination>;

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const text = z.string().max(200);
/**
 * One Leave card, as a summary. `kind` is the card's change: apply, withdraw a pending request, give approved dates
 * back, or an approver's decision. `answer`: `confirm` — prepared, waiting for the person to confirm it on the web;
 * `page` — the leave rules send it to its page, which `destination` names when the app has that screen.
 */
export const AskLeaveCard = z.object({
  kind: z.enum(['apply', 'withdraw', 'giveBack', 'decide']),
  answer: z.enum(['confirm', 'page']),
  leaveType: text.nullable(),
  startDate: day.nullable(),
  endDate: day.nullable(),
  days: z.number().nullable(),
  cancelDates: z.array(day).max(31),
  applicant: text.nullable(),
  destination: AskDestination.nullable(),
});
export type AskLeaveCard = z.infer<typeof AskLeaveCard>;

/**
 * Answers are not strict, so a later server can add a field an installed app ignores; the route still sends only what
 * this schema lists (lib/mobile-api/handler.ts parses every body before sending it).
 * `links`: each screen the reply linked, once, in the reply's order. `privacyNotice`: the web turn's own notice
 * (names were not sent to the AI), shown under the reply. `continuation`: sent back with the next question.
 */
export const AskAnswerV2 = z.object({
  outcome: z.literal('answered'),
  reply: z.string().max(ASK_REPLY_MAX),
  links: z.array(AskDestination).max(ASK_SCREENS.length),
  cards: z.array(AskLeaveCard).max(8),
  privacyNotice: z.enum(['strict', 'unavailable']).nullable(),
  continuation: z.string().min(1).max(ASK_CONTINUATION_MAX),
});
export type AskAnswerV2 = z.infer<typeof AskAnswerV2>;

export const ASK_REFUSALS = ['not_available', 'invalid_question', 'continuation_invalid', 'not_configured', 'provider_not_compliant',
  'budget_daily', 'budget_monthly', 'ai_control', 'protected_input', 'provider_error'] as const;
export type AskRefusalCode = (typeof ASK_REFUSALS)[number];
export const AskResultV2 = z.discriminatedUnion('outcome', [AskAnswerV2, refusalOf(ASK_REFUSALS)]);
export type AskResultV2 = z.infer<typeof AskResultV2>;
