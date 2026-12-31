'use server';
/** The Reset. The service checks who is asking, the reason and every rule; its words are what the page shows. */
import { revalidatePath } from 'next/cache';
import { requireModule } from '@/lib/authz';
import { resetSigningOf } from '@/packs/strategy-scorecard/onehr/csf-reset-store';
import type { SignScope } from '@/packs/strategy-scorecard/onehr/csf-signing-store';
import type { Answer } from '../actions';

export async function resetCsf(at: SignScope, keys: string[], seen: string, reason: string): Promise<Answer> {
  const session = await requireModule('performance');
  const scope = { groupId: String(at.groupId), companyId: at.companyId === null ? null : String(at.companyId), fy: Number(at.fy) };
  const res = await resetSigningOf(session, scope, keys.map(String), String(seen), String(reason));
  revalidatePath('/performance/csf/signing/reset');
  revalidatePath('/performance/csf/signing');
  return res;
}
