'use server';
/** Agree and sign. The service works out the signer's seat and every rule again, and its words are what the page shows. */
import { revalidatePath } from 'next/cache';
import { requireModule } from '@/lib/authz';
import { requireCsf } from '@/app/performance/csf/gate';
import { makeSignedCopies } from '@/packs/strategy-scorecard/onehr/csf-signed-copy-store';
import { NO_PICTURE, type SignaturePicture } from '@/packs/strategy-scorecard/onehr/csf-signature-picture';
import { agreePlan, NOT_IN_GROUP, signPlans, signScopeOf, type SignScope } from '@/packs/strategy-scorecard/onehr/csf-signing-store';

/** `picture` is a data URL: a drawing is always a PNG, an upload a PNG, JPEG or WebP. */
export interface Signature { kind: 'draw' | 'upload'; picture: string }
export interface Answer { ok: boolean; message: string }

/** What the page sent, whatever its shape: null when it holds no picture. The service looks at the file itself. */
function pictureOf(sent: unknown): SignaturePicture | null {
  if (typeof sent !== 'object' || sent === null) return null;
  const { kind, picture } = sent as Record<string, unknown>;
  if ((kind !== 'draw' && kind !== 'upload') || typeof picture !== 'string' || !picture.startsWith('data:')) return null;
  const at = picture.indexOf(';base64,');
  return at < 0 || at > 100 ? null : { kind, image: new Uint8Array(Buffer.from(picture.slice(at + 8), 'base64')) };
}
const text = (sent: unknown): string => (typeof sent === 'string' ? sent : '');

export async function agreeCsf(at: SignScope, words: string): Promise<Answer> {
  const session = await requireModule('performance');
  await requireCsf(session, '/csf/commit/agree', 'POST');
  const scope = signScopeOf(at);
  if (!scope) return { ok: false, message: NOT_IN_GROUP };
  const res = await agreePlan(session, scope, text(words));
  revalidatePath('/performance/csf/signing');
  return res;
}

export async function signCsf(at: SignScope, signature: Signature, words: string): Promise<Answer> {
  const session = await requireModule('performance');
  await requireCsf(session, '/csf/commit/sign', 'POST');
  const scope = signScopeOf(at);
  if (!scope) return { ok: false, message: NOT_IN_GROUP };
  const picture = pictureOf(signature);
  if (!picture) return { ok: false, message: NO_PICTURE };
  const res = await signPlans(session, scope, picture, text(words));
  if (res.ok) await makeSignedCopies(session, scope.groupId, scope.fy);
  revalidatePath('/performance/csf/signing');
  return res;
}
