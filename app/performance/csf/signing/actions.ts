'use server';
/** Agree and sign. The service works out the signer's seat and every rule again, and its words are what the page shows. */
import { revalidatePath } from 'next/cache';
import { requireModule } from '@/lib/authz';
import { agreePlan, saveSignature, signPlans, type SignScope } from '@/packs/strategy-scorecard/onehr/csf-signing-store';

export type Signature = { saved: number } | { kind: 'draw' | 'upload'; png: string };
export interface Answer { ok: boolean; message: string }

const scope = (at: SignScope): SignScope => ({ groupId: String(at.groupId), companyId: at.companyId === null ? null : String(at.companyId), fy: Number(at.fy) });

export async function agreeCsf(at: SignScope, words: string): Promise<Answer> {
  const session = await requireModule('performance');
  const res = await agreePlan(session, scope(at), String(words));
  revalidatePath('/performance/csf/signing');
  return res;
}

export async function signCsf(at: SignScope, signature: Signature, words: string): Promise<Answer> {
  const session = await requireModule('performance');
  let id: number;
  if ('saved' in signature) id = Number(signature.saved);
  else {
    const kept = await saveSignature(session, signature.kind === 'upload' ? 'upload' : 'draw', new Uint8Array(Buffer.from(String(signature.png).replace(/^data:image\/png;base64,/, ''), 'base64')));
    if (!kept.ok) return kept;
    id = kept.id;
  }
  const res = await signPlans(session, scope(at), id, String(words));
  revalidatePath('/performance/csf/signing');
  return res;
}
