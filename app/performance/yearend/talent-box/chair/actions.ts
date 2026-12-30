'use server';
/** One person's summary on the Executive Chairman's Talent Box. The seat and the person are worked out again here. */
import { requireModule } from '@/lib/authz';
import type { ChairSummary } from '@/packs/performance/onehr/chair-review-model';
import { chairSummaryFor } from '@/packs/performance/onehr/chair-review-service';

export async function openChairSummary(id: number): Promise<ChairSummary | null> {
  return chairSummaryFor(await requireModule('performance'), Number(id));
}
