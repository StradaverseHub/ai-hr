'use server';
/** The Reset. The service checks who is asking, the reason and every rule; its words are what the page shows. */
import { revalidatePath } from 'next/cache';
import { requireModule } from '@/lib/authz';
import { resetSigningOf } from '@/packs/strategy-scorecard/onehr/csf-reset-store';
import { NOT_IN_GROUP, signScopeOf, type SignScope } from '@/packs/strategy-scorecard/onehr/csf-signing-store';
import type { Answer } from '../actions';

export async function resetCsf(at: SignScope, keys: string[], seen: string, reason: string): Promise<Answer> {
  const session = await requireModule('performance');
  const scope = signScopeOf(at);
  if (!scope) return { ok: false, message: NOT_IN_GROUP };
  const text = (sent: unknown): string => (typeof sent === 'string' ? sent : '');
  const res = await resetSigningOf(session, scope, Array.isArray(keys) ? keys.map(text) : [], text(seen), text(reason));
  revalidatePath('/performance/csf/signing/reset');
  revalidatePath('/performance/csf/signing');
  return res;
}
