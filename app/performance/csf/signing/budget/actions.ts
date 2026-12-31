'use server';
/** The upload. The service checks who is asking, the file and every rule; its words are what the page shows. */
import { revalidatePath } from 'next/cache';
import { requireModule } from '@/lib/authz';
import { uploadBudget } from '@/packs/strategy-scorecard/onehr/csf-budget-store';
import { NOT_IN_GROUP, signScopeOf, type SignScope } from '@/packs/strategy-scorecard/onehr/csf-signing-store';
import type { Answer } from '../actions';

export async function uploadCsfBudget(at: SignScope, member: boolean, seen: string | null, sent: FormData): Promise<Answer> {
  const session = await requireModule('performance');
  const scope = signScopeOf(at);
  if (!scope) return { ok: false, message: NOT_IN_GROUP };
  const file = sent instanceof FormData ? sent.get('file') : null;
  const res = await uploadBudget(session, scope, member === true, typeof seen === 'string' ? seen : null, file instanceof File ? file.name : '',
    file instanceof File ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array());
  revalidatePath('/performance/csf/signing/budget');
  revalidatePath('/performance/csf/signing');
  return res;
}
