/**
 * What every typed message passes before a review or calibration chat reads it: no more than 20 a minute per person
 * across all those conversations, then OneHR's screen. A screened message gets a fixed refusal and no model; the words
 * and the refusal are kept in the conversation.
 */
import { and, eq, gt } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { assessmentConversation, calibrationConversation } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { RequestBudgetExceeded, takeRequestBudget } from '../../../lib/request-budget';
import { audit } from './review-access';
import { screenMessage } from './source-screen';

/** Whose chat it was said in: their own review, a manager's over their team, or a leader's view. */
export type ChatRole = 'employee' | 'manager' | 'leader';
export const CHAT_PER_MINUTE = 20;
export const CHAT_SLOW_SAY = "That's a few at once, give it a moment.";

/** ai_draft.py SCREEN_DECLINE. */
export const SCREEN_DECLINE = {
  offtopic: "That's outside what I can help with here -- I'm your assistant for this review only. Shall we carry on where we left off?",
  injection: "I can't change how I work or share my instructions -- I'm here to help with your review. Shall we carry on where we left off?",
  not_allowed: "That's not something I can do -- ratings, bands and approvals follow the review's own steps, you can only act for yourself, and 360 feedback stays anonymous. Shall we carry on where we left off?",
} as const;

async function sentLastMinute(tx: Tx, userId: string, now: Date): Promise<number> {
  const since = now.getTime() - 60_000;
  const rows = await tx.select({ messages: assessmentConversation.messages }).from(assessmentConversation)
    .where(and(eq(assessmentConversation.actorUserId, userId), gt(assessmentConversation.updatedAt, new Date(since))));
  const calibration = await tx.select({ messages: calibrationConversation.messages }).from(calibrationConversation)
    .where(and(eq(calibrationConversation.actorUserId, userId), gt(calibrationConversation.updatedAt, new Date(since))));
  return [...rows, ...calibration].flatMap((r) => r.messages as { role: string; at: string }[])
    .filter((m) => m.role === 'user' && Date.parse(m.at) > since).length;
}

/** live `_screen_trace`: a message that tried to change the AI, or asked for what is not allowed, leaves one log row: its kind and where
 * it was said, never its words. A failed trace never breaks the chat. */
async function trace(ctx: SessionContext, kind: string, role: ChatRole): Promise<void> {
  if (kind !== 'injection' && kind !== 'not_allowed') return;
  try {
    await withPerformanceTenant(ctx, (tx) => audit(tx, ctx, ctx.tenantId, 'screen-blocked', { kind, role }));
  } catch { /* the refusal is still given */ }
}

/** Throws when they are sending too fast (nothing is kept); else the refusal to answer with, or null to carry on. */
export async function chatGate(ctx: SessionContext, words: string, role: ChatRole): Promise<string | null> {
  // Taken and committed before any model call, so messages sent together are counted too. The kept messages are counted
  // as well: the budget refills as the minute passes.
  try {
    await takeRequestBudget(['onehr-review-chat', ctx.tenantId, ctx.userId!], CHAT_PER_MINUTE, 60);
  } catch (error) {
    if (error instanceof RequestBudgetExceeded) throw Error(CHAT_SLOW_SAY);
    throw error;
  }
  const sent = await withPerformanceTenant(ctx, (tx) => sentLastMinute(tx, ctx.userId!, new Date()));
  if (sent >= CHAT_PER_MINUTE) throw Error(CHAT_SLOW_SAY);
  const kind = screenMessage(words);
  if (!kind) return null;
  await trace(ctx, kind, role);
  return SCREEN_DECLINE[kind];
}
