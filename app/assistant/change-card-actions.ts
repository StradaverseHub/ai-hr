'use server';

import { authenticateOwnLeaveBrowserSession } from '@/core/assistant-actions/own-leave-server';
import { confirmChatChange, discardChatChange, type ChangeCardResult } from '@/core/change-cards/confirm';

/** AI-native S3b — the two posts of a change card prepared in chat through the checkpoint
 * (components/ai-centre/change-card-actions.tsx). The session comes from the person's own cookie login (the
 * browser-command authenticator the other chat cards use), never from the post. The posted token is only data: it opens
 * only for this login, and the checkpoint checks everything again before anything changes (core/change-cards/confirm.ts).
 * Each answers with the card's outcome and redraws nothing: the card shows it in place.
 * Read budget: test/change-cards-db.test.ts measures both. */

/** Confirm, with what the person typed or chose on the card. */
export async function confirmChangeCardAction(input: { token: unknown; human: unknown }): Promise<ChangeCardResult> {
  let session: Awaited<ReturnType<typeof authenticateOwnLeaveBrowserSession>>;
  try { session = await authenticateOwnLeaveBrowserSession(); } catch { return { kind: 'refused', reason: 'unavailable' }; }
  return confirmChatChange(session.ctx, input?.token, input?.human);
}

/** Discard: the change is not made, and the card cannot be confirmed later. */
export async function discardChangeCardAction(input: { token: unknown }): Promise<ChangeCardResult> {
  let session: Awaited<ReturnType<typeof authenticateOwnLeaveBrowserSession>>;
  try { session = await authenticateOwnLeaveBrowserSession(); } catch { return { kind: 'refused', reason: 'unavailable' }; }
  return discardChatChange(session.ctx, input?.token);
}
