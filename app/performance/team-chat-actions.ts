'use server';
import { revalidatePath } from 'next/cache';
import { getSession } from '@/lib/session';
import { publicErrorMessage } from '@/lib/public-error';
import { askTeamChat, confirmTeamAct, type TeamReply } from '@/packs/performance/onehr/team-chat-service';

// Errors come back as values, so the words on the page stay.
export async function askTeamChatAction(words: string, openId: string | null, requestId: string): Promise<TeamReply | { error: string }> {
  const session = await getSession();
  try { return await askTeamChat(session, words, openId, requestId); } catch (e) { return { error: publicErrorMessage(e) }; }
}

export async function confirmTeamActAction(input: unknown): Promise<TeamReply | { error: string }> {
  const session = await getSession();
  try {
    const reply = await confirmTeamAct(session, input);
    revalidatePath('/performance/workspace');
    revalidatePath('/performance/team');
    return reply;
  } catch (e) { return { error: publicErrorMessage(e) }; }
}
