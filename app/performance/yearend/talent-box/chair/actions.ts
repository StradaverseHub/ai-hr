'use server';
/** The Executive Chairman's Talent Box: one person's summary, and the talent chat. The seat and the person are worked out again on every call. */
import { requireModule } from '@/lib/authz';
import type { ChairSummary } from '@/packs/performance/onehr/chair-review-model';
import { chairSummaryFor } from '@/packs/performance/onehr/chair-review-service';
import type { ChairState } from '@/packs/performance/onehr/chair-talent-model';
import { askChairTalent, hideChairChat, type ChairReply } from '@/packs/performance/onehr/chair-talent-service';

export async function openChairSummary(id: number): Promise<ChairSummary | null> {
  return chairSummaryFor(await requireModule('performance'), Number(id));
}

/** One question to the talent chat. Null, as the page's not found, for anyone but the holder of the seat and while the chat is off. */
export async function askChairTalentAction(input: { message: string; chatId: string | null; state: ChairState }): Promise<ChairReply | null> {
  return askChairTalent(await requireModule('performance'), input);
}
export async function hideChairChatAction(id: string): Promise<boolean | null> {
  return hideChairChat(await requireModule('performance'), id);
}
