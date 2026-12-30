'use server';
/** Grade H settings: one save for each card. The service decides who may, and what is refused. */
import { revalidatePath } from 'next/cache';
import { notFound } from 'next/navigation';
import { requireOnehrAdminAccess } from '@/lib/authz';
import { publicErrorMessage } from '@/lib/public-error';
import { saveGradehSetting, type GradehSettingAction } from '@/packs/performance/onehr/gradeh-settings-service';

export type SettingState = { error?: string; message?: string };

export async function saveGradehSettingAction(_before: SettingState, form: FormData): Promise<SettingState> {
  const s = await requireOnehrAdminAccess();
  const fields = Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v)]));
  try {
    const message = await saveGradehSetting(s, fields.action as GradehSettingAction, fields);
    revalidatePath('/performance/[cycleId]/grade-h', 'page');
    return { message };
  } catch (error) {
    if (error instanceof Error && error.message === 'Not found.') notFound();
    return { error: publicErrorMessage(error) };
  }
}
