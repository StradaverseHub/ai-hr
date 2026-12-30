'use server';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { endLatePass, giveLatePass, reopenSubmission, type LatePart, type OpeningResult, type ReopenPart } from '@/packs/performance/onehr/late-pass-service';

const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
/** A date-and-time field is Kuala Lumpur time. */
const myt = (value: string) => new Date(`${value}+08:00`);

function back(form: FormData, result: OpeningResult): never {
  const path = `/performance/${text(form, 'cycleId')}/late-passes`, person = text(form, 'personId');
  const query = new URLSearchParams(person ? { person } : {});
  if (!result.ok) query.set('error', result.refusal);
  else revalidatePath(path);
  redirect(`${path}?${query}`);
}

export async function giveLatePassAction(form: FormData) {
  const session = await requireOnehrAdminAccess();
  const managerUntil = text(form, 'managerUntil');
  back(form, await giveLatePass(session, {
    cycleId: text(form, 'cycleId'), personId: text(form, 'personId'), parts: form.getAll('part').map(String) as LatePart[],
    until: myt(text(form, 'until')), managerUntil: managerUntil ? myt(managerUntil) : undefined, reason: text(form, 'reason'),
  }));
}

export async function endLatePassAction(form: FormData) {
  const session = await requireOnehrAdminAccess();
  back(form, await endLatePass(session, text(form, 'passId')));
}

export async function reopenAction(form: FormData) {
  const session = await requireOnehrAdminAccess();
  const days = text(form, 'days');
  back(form, await reopenSubmission(session, {
    cycleId: text(form, 'cycleId'), personId: text(form, 'personId'), part: text(form, 'part') as ReopenPart,
    reason: text(form, 'reason'), days: days ? Number(days) : null,
  }));
}
