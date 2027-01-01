/**
 * What every typed message passes before the review chat reads or keeps it: no more than 20 a minute per person across
 * all their review conversations, then OneHR's screen. A screened message gets a fixed refusal: no model, nothing saved.
 */
import { and, eq, gt } from 'drizzle-orm';
import type { SessionContext, Tx } from '../../../db/client';
import { assessmentConversation } from '../../../db/schema';
import { withPerformanceTenant } from '../../../core/module-gate';
import { screenMessage } from './source-screen';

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
  return rows.flatMap((r) => r.messages as { role: string; at: string }[])
    .filter((m) => m.role === 'user' && Date.parse(m.at) > since).length;
}

/** Throws when they are sending too fast (nothing is kept); else the refusal to answer with, or null to carry on. */
export async function chatGate(ctx: SessionContext, words: string): Promise<string | null> {
  const sent = await withPerformanceTenant(ctx, (tx) => sentLastMinute(tx, ctx.userId!, new Date()));
  if (sent >= CHAT_PER_MINUTE) throw Error(CHAT_SLOW_SAY);
  const kind = screenMessage(words);
  return kind ? SCREEN_DECLINE[kind] : null;
}
