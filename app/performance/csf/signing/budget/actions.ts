'use server';
/** The uploads and the edit of the figures. The service checks who is asking, the file and every rule; its words are what the page shows. */
import { revalidatePath } from 'next/cache';
import { requireModule } from '@/lib/authz';
import { requireCsf } from '@/app/performance/csf/gate';
import { budgetEditOf, editBudgetLines, uploadBudgetLines, type BudgetEdit } from '@/packs/strategy-scorecard/onehr/csf-budget-lines-store';
import { uploadBudget } from '@/packs/strategy-scorecard/onehr/csf-budget-store';
import { NOT_IN_GROUP, signScopeOf, type SignScope } from '@/packs/strategy-scorecard/onehr/csf-signing-store';
import type { Answer } from '../actions';

export async function uploadCsfBudget(at: SignScope, member: boolean, seen: string | null, version: number, sent: FormData): Promise<Answer> {
  const session = await requireModule('performance');
  await requireCsf(session, '/csf/commit/budget', 'POST');
  const scope = signScopeOf(at);
  if (!scope) return { ok: false, message: NOT_IN_GROUP };
  const file = sent instanceof FormData ? sent.get('file') : null;
  const res = await uploadBudget(session, scope, member === true, typeof seen === 'string' ? seen : null, Number.isInteger(version) ? version : -1, file instanceof File ? file.name : '',
    file instanceof File ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array());
  revalidatePath('/performance/csf/signing/budget');
  revalidatePath('/performance/csf/signing');
  return res;
}

const refresh = () => {
  revalidatePath('/performance/csf/signing/budget', 'layout');
  revalidatePath('/performance/csf/signing');
};

export async function uploadCsfBudgetLines(at: SignScope, member: boolean, seen: number, sent: FormData): Promise<Answer> {
  const session = await requireModule('performance');
  await requireCsf(session, '/csf/commit/budget/lines', 'POST');
  const scope = signScopeOf(at);
  if (!scope) return { ok: false, message: NOT_IN_GROUP };
  const file = sent instanceof FormData ? sent.get('file') : null;
  const res = await uploadBudgetLines(session, scope, member === true, Number.isInteger(seen) ? seen : -1, file instanceof File ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array());
  refresh();
  return res;
}

export async function editCsfBudgetLines(at: SignScope, seen: number, sent: BudgetEdit, reason: string): Promise<Answer> {
  const session = await requireModule('performance');
  await requireCsf(session, '/csf/commit/budget/lines', 'POST');
  const scope = signScopeOf(at);
  if (!scope) return { ok: false, message: NOT_IN_GROUP };
  const edit = budgetEditOf(sent);
  if (!edit) return { ok: false, message: 'Those are not Budget figures. Nothing was changed.' };
  const res = await editBudgetLines(session, scope, Number.isInteger(seen) ? seen : -1, edit, typeof reason === 'string' ? reason : '');
  refresh();
  return res;
}
