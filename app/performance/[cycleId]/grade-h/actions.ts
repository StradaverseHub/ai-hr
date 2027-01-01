'use server';
/** Grade H settings: one save for each card. The service decides who may, and what is refused. */
import { revalidatePath } from 'next/cache';
import { notFound } from 'next/navigation';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { publicErrorMessage } from '@/lib/public-error';
import { checkGradehSetting, saveGradehSetting, type GradehSettingAction, type GradehSettingCheck } from '@/packs/performance/onehr/gradeh-settings-service';

export type SettingState = { error?: string; message?: string };
const fieldsOf = (form: FormData) => Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)]));

/** What the save would change. Writes nothing. */
export async function checkGradehSettingAction(form: FormData): Promise<{ error: string } | GradehSettingCheck> {
  const s = await requireOnehrAdminAccess(), fields = fieldsOf(form);
  try {
    return await checkGradehSetting(s, fields.action as GradehSettingAction, fields);
  } catch (error) {
    if (error instanceof Error && error.message === 'Not found.') notFound();
    return { error: publicErrorMessage(error) };
  }
}

export async function saveGradehSettingAction(_before: SettingState, form: FormData): Promise<SettingState> {
  const s = await requireOnehrAdminAccess();
  const fields = fieldsOf(form);
  try {
    const message = await saveGradehSetting(s, fields.action as GradehSettingAction, fields);
    revalidatePath('/performance/[cycleId]/grade-h', 'page');
    return { message };
  } catch (error) {
    if (error instanceof Error && error.message === 'Not found.') notFound();
    return { error: publicErrorMessage(error) };
  }
}
