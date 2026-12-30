'use server';
/** The Executive Chairman's move and lock. Every call works out the seat, the dates and the box again on the server. */
import { getTranslations } from 'next-intl/server';
import { requireModule } from '@/lib/authz';
import { scopedSession } from '@/lib/scope';
import { lockChairLeaders, moveChairLeader } from '@/packs/performance/onehr/chair-leaders-service';

export async function moveOnChairLeaders(subjectId: number, perf: string, potential: string, remark: string): Promise<string> {
  await requireModule('performance');
  try {
    return (await moveChairLeader((await scopedSession()).s, Number(subjectId), String(perf), String(potential), String(remark))).message;
  } catch {
    return (await getTranslations('onehr.chairReview.leaders'))('failedMove');
  }
}

export async function lockOnChairLeaders(seen: string): Promise<string> {
  await requireModule('performance');
  try {
    return (await lockChairLeaders((await scopedSession()).s, String(seen))).message;
  } catch {
    return (await getTranslations('onehr.chairReview.leaders'))('failedLock');
  }
}
