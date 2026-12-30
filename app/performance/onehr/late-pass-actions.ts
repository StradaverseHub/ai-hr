'use server';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { endLatePass, openAgain, teamOpenAgain, type LatePart, type OpeningResult } from '@/packs/performance/onehr/late-pass-service';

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

export async function openAgainAction(form: FormData) {
  const session = await requireOnehrAdminAccess();
  const days = text(form, 'days'), managerUntil = text(form, 'managerUntil');
  back(form, await openAgain(session, {
    cycleId: text(form, 'cycleId'), personId: text(form, 'personId'), parts: form.getAll('part').map(String) as LatePart[],
    days: days ? Number(days) : null, managerUntil: managerUntil ? myt(managerUntil) : undefined, reason: text(form, 'reason'), requestId: text(form, 'requestId') || null,
  }));
}

export async function teamOpenAgainAction(form: FormData) {
  const session = await requireOnehrAdminAccess();
  const days = text(form, 'days'), managerId = text(form, 'managerId');
  const result = await teamOpenAgain(session, {
    cycleId: text(form, 'cycleId'), managerId, personIds: form.getAll('person').map(String), parts: form.getAll('part').map(String),
    days: days ? Number(days) : null, reason: text(form, 'reason'),
  });
  const path = `/performance/${text(form, 'cycleId')}/late-passes`;
  const query = new URLSearchParams({ person: managerId, team: '1' });
  if (!result.ok) query.set('error', result.refusal);
  else revalidatePath(path);
  redirect(`${path}?${query}`);
}

export async function endLatePassAction(form: FormData) {
  const session = await requireOnehrAdminAccess();
  back(form, await endLatePass(session, text(form, 'passId')));
}
