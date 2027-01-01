'use server';
/** The Reset. The service checks who is asking, the reason and every rule; its words are what the page shows. */
import { revalidatePath } from 'next/cache';
import { requireModule } from '@/lib/authz';
import { requireCsf } from '@/app/performance/csf/gate';
import { resetBudgetsOf, resetSigningOf } from '@/packs/strategy-scorecard/onehr/csf-reset-store';
import { NOT_IN_GROUP, signScopeOf, type SignScope } from '@/packs/strategy-scorecard/onehr/csf-signing-store';
import type { Answer } from '../actions';

const text = (sent: unknown): string => (typeof sent === 'string' ? sent : '');

/** Before the confirm box: the Budgets this Reset clears the figures of, or why it is refused. Saves nothing. */
export async function askResetCsf(at: SignScope, keys: string[], seen: string, reason: string): Promise<{ ok: true; budgets: string[] } | { ok: false; message: string }> {
  const session = await requireModule('performance');
  await requireCsf(session, '/admin/csf/commit/reset', 'POST');
  const scope = signScopeOf(at);
  if (!scope) return { ok: false, message: NOT_IN_GROUP };
  return resetBudgetsOf(session, scope, Array.isArray(keys) ? keys.map(text) : [], text(seen), text(reason));
}

export async function resetCsf(at: SignScope, keys: string[], seen: string, reason: string): Promise<Answer> {
  const session = await requireModule('performance');
  await requireCsf(session, '/admin/csf/commit/reset', 'POST');
  const scope = signScopeOf(at);
  if (!scope) return { ok: false, message: NOT_IN_GROUP };
  const res = await resetSigningOf(session, scope, Array.isArray(keys) ? keys.map(text) : [], text(seen), text(reason));
  revalidatePath('/performance/csf/signing/reset');
  revalidatePath('/performance/csf/signing');
  return res;
}
