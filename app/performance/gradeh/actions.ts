'use server';
/**
 * Grade H people: list, filter, open and add. Every one goes through the service, which asks the shared access rule;
 * what is switched off or outside the admin's scope reads as not found.
 */
import { revalidatePath } from 'next/cache';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { publicErrorMessage } from '@/lib/public-error';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { PERSON_NOT_FOUND, SEARCH_FIELDS, type SearchField } from '@/packs/performance/onehr/gradeh-people-model';
import { addGradehPerson, gradehPeople, gradehPerson } from '@/packs/performance/onehr/gradeh-people-service';
import { changeGradehFinal, gradehFinalForm, gradehForCeoForm, moveGradehForCeo, releaseGradeh, revokeGradeh } from '@/packs/performance/onehr/release-service';
import { changeOfflineResult, offlineResultForm, offlineResults, takeBackOfflineResult } from '@/packs/performance/onehr/offline-result-service';
import { gradehHeld, markGradehConfirmed } from '@/packs/performance/onehr/gradeh-confirm-service';
import { setGradehHods, setGradehHodsBulk } from '@/packs/performance/onehr/gradeh-hods-service';
import { gradehReopenForm, reopenGradeh } from '@/packs/performance/onehr/gradeh-reopen-service';

const searchIn = ['all', ...Object.keys(SEARCH_FIELDS)] as [SearchField | 'all', ...(SearchField | 'all')[]];
/** A value the list doesn't offer is dropped, never passed on. */
const filterSchema = z.object({
  q: z.string().max(200).optional().catch(undefined),
  in: z.enum(searchIn).optional().catch(undefined),
  route: z.enum(['A', 'B', 'offline']).optional().catch(undefined),
  company: z.string().max(300).optional().catch(undefined),
});

const hidden = (error: unknown): boolean => error instanceof Error && (error.message === 'Not found.' || error.message === PERSON_NOT_FOUND);

export async function listGradehAction(filter: unknown) {
  const s = await requireOnehrAdminAccess();
  try {
    return await gradehPeople(s, filterSchema.parse(filter));
  } catch (error) {
    if (hidden(error)) notFound();
    throw error;
  }
}

export async function openGradehAction(employmentId: string) {
  const s = await requireOnehrAdminAccess();
  try {
    return await gradehPerson(s, employmentId);
  } catch (error) {
    if (hidden(error)) notFound();
    throw error;
  }
}

export type AddGradehState = { error?: string; message?: string };

export async function addGradehAction(_before: AddGradehState, form: FormData): Promise<AddGradehState> {
  const s = await requireOnehrAdminAccess();
  const text = (key: string) => String(form.get(key) ?? '').trim();
  if (!text('employmentId')) return { error: 'Choose the person.' };
  try {
    const done = await addGradehPerson(s, {
      cycleId: text('cycleId'), employmentId: text('employmentId'), route: text('route'),
      bringIn: form.get('bringIn') === '1', reason: text('reason'),
    });
    revalidatePath('/performance/gradeh');
    return { message: done.message };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

/** What of this person's can be sent back; null when there is nothing or it isn't this admin's to do. */
export async function gradehReopenAction(employmentId: string) {
  return gradehReopenForm(await requireOnehrAdminAccess(), employmentId);
}

export type ReopenGradehState = { error?: string; message?: string };

export async function reopenGradehAction(_before: ReopenGradehState, form: FormData): Promise<ReopenGradehState> {
  const s = await requireOnehrAdminAccess();
  const text = (key: string) => String(form.get(key) ?? '').trim();
  const kind = z.enum(['lm', 'hod', 'bu']).safeParse(text('kind')), part = z.enum(['pot', 'perf']).safeParse(text('part'));
  if (!kind.success) return { error: 'This page is out of date. Open it again.' };
  try {
    const done = await reopenGradeh(s, {
      cycleId: text('cycleId'), employmentId: text('employmentId'), kind: kind.data, target: text('target'),
      part: part.success ? part.data : null, fresh: text('start') === 'fresh', reason: text('reason'), until: text('until'), seen: text('seen'),
    });
    revalidatePath('/performance/gradeh', 'layout');
    return { message: done.message };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

export type GradehActionState = { error?: string; message?: string };

/** The super admin's final bands for one person; null for anyone else. */
export async function gradehFinalAction(employmentId: string) {
  return gradehFinalForm(await requireOnehrAdminAccess(), employmentId);
}

export async function changeGradehFinalAction(_before: GradehActionState, form: FormData): Promise<GradehActionState> {
  const s = await requireOnehrAdminAccess();
  const text = (key: string) => String(form.get(key) ?? '').trim();
  try {
    const done = await changeGradehFinal(s, {
      cycleId: text('cycleId'), employmentId: text('employmentId'), perf: text('perf'), pot: text('pot'), remark: text('remark'), seen: text('seen'),
    });
    revalidatePath('/performance/gradeh', 'layout');
    return { message: done.message };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

/** The super admin's card for moving one person on the BU CEO's behalf; null for anyone else. */
export async function gradehForCeoAction(employmentId: string) {
  return gradehForCeoForm(await requireOnehrAdminAccess(), employmentId);
}

export async function moveGradehForCeoAction(_before: GradehActionState, form: FormData): Promise<GradehActionState> {
  const s = await requireOnehrAdminAccess();
  const text = (key: string) => String(form.get(key) ?? '').trim();
  try {
    const done = await moveGradehForCeo(s, {
      cycleId: text('cycleId'), employmentId: text('employmentId'), perf: text('perf'), pot: text('pot'), remark: text('remark'),
      seen: { perf: text('seenPerf'), pot: text('seenPot') },
    });
    revalidatePath('/performance/gradeh', 'layout');
    return { message: done.message };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

/** Who the confirmation cut-off holds off the list; null for anyone but the super admin. */
export async function heldPeopleAction() {
  return gradehHeld(await requireOnehrAdminAccess());
}

export async function confirmHeldAction(_before: GradehActionState, form: FormData): Promise<GradehActionState> {
  const s = await requireOnehrAdminAccess();
  const text = (key: string) => String(form.get(key) ?? '').trim();
  try {
    const done = await markGradehConfirmed(s, { employmentId: text('employmentId'), confirmedOn: text('confirmedOn'), seen: text('seen') });
    revalidatePath('/performance/gradeh', 'layout');
    return { message: done.message };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

/** The current offline results; null for anyone but the super admin. */
export async function offlineResultsAction() {
  return offlineResults(await requireOnehrAdminAccess());
}

/** One person's offline result; null for anyone but the super admin, or when there is none. */
export async function offlineResultAction(employmentId: string) {
  return offlineResultForm(await requireOnehrAdminAccess(), employmentId);
}

export async function takeBackOfflineResultAction(_before: GradehActionState, form: FormData): Promise<GradehActionState> {
  const s = await requireOnehrAdminAccess();
  const text = (key: string) => String(form.get(key) ?? '').trim();
  try {
    const done = await takeBackOfflineResult(s, { cycleId: text('cycleId'), employmentId: text('employmentId'), seen: text('seen'), reason: text('reason') });
    revalidatePath('/performance/gradeh', 'layout');
    return { message: done.message };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

export async function changeOfflineResultAction(_before: GradehActionState, form: FormData): Promise<GradehActionState> {
  const s = await requireOnehrAdminAccess();
  const text = (key: string) => String(form.get(key) ?? '').trim();
  try {
    const done = await changeOfflineResult(s, {
      cycleId: text('cycleId'), employmentId: text('employmentId'), seen: text('seen'), perf: text('perf'), pot: text('pot'),
      rater: text('rater'), on: text('on'), remark: text('remark'), reason: text('reason'),
    });
    revalidatePath('/performance/gradeh', 'layout');
    return { message: done.message };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

/** Releases the ready units the page listed, or takes one back. */
export async function gradehReleaseAction(_before: GradehActionState, form: FormData): Promise<GradehActionState> {
  const s = await requireOnehrAdminAccess();
  const text = (key: string) => String(form.get(key) ?? '').trim();
  const cycleId = text('cycleId'), revoke = text('revoke');
  try {
    const done = revoke ? await revokeGradeh(s, { cycleId, companyId: revoke })
      : await releaseGradeh(s, { cycleId, companyIds: form.getAll('unit').map(String), expect: Number(text('expect')), email: form.get('email') === '1' });
    revalidatePath(`/performance/${cycleId}/release`);
    return { message: done.message };
  } catch (error) {
    return { error: publicErrorMessage(error) };
  }
}

export type HodsState = { error?: string; message?: string };

const picks = (form: FormData) => ({
  cycleId: String(form.get('cycleId') ?? ''),
  hodId: String(form.get('hodId') ?? '') || null,
  hod2Id: String(form.get('hod2Id') ?? '') || null,
  split: String(form.get('split') ?? '') ? Number(form.get('split')) : null,
  clearSecond: form.get('clearSecond') === '1',
});
const read = (form: FormData, name: string): unknown => JSON.parse(String(form.get(name) ?? 'null'));
const refusal = (error: unknown): HodsState =>
  ({ error: error instanceof z.ZodError ? error.issues[0]?.message : publicErrorMessage(error) });

export async function setHodsAction(_before: HodsState, form: FormData): Promise<HodsState> {
  const s = await requireOnehrAdminAccess();
  try {
    const done = await setGradehHods(s, { ...picks(form), employmentId: String(form.get('employmentId') ?? ''), seen: read(form, 'seen') as never });
    revalidatePath('/performance/gradeh', 'layout');
    return done;
  } catch (error) {
    return refusal(error);
  }
}

export async function setHodsBulkAction(_before: HodsState, form: FormData): Promise<HodsState> {
  const s = await requireOnehrAdminAccess();
  try {
    const p = picks(form);
    const done = await setGradehHodsBulk(s, { ...p, hodId: p.hodId ?? '', people: read(form, 'people') as never });
    revalidatePath('/performance/gradeh', 'layout');
    return done;
  } catch (error) {
    return refusal(error);
  }
}
