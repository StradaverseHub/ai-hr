'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { requireAdmin } from '@/lib/authz';
import { setPayrollCorrectionControls, TenantSettingError } from '@/core/tenant-settings';

export type CorrectionsState = { saved?: boolean; error?: string };

/** One posted switch: absent is off, exactly one `on` is on, anything else is refused. */
function switchValue(values: FormDataEntryValue[]): boolean | null {
  if (values.length === 0) return false;
  return values.length === 1 && values[0] === 'on' ? true : null;
}

/** The two fixed payroll switches (ADR-0162): neither a setting key nor tenant identity comes from the browser. */
export async function savePayrollCorrections(
  _previous: CorrectionsState,
  formData: FormData,
): Promise<CorrectionsState> {
  const s = await requireAdmin();
  const t = await getTranslations('payroll.setup.corrections');
  const resetEnabled = switchValue(formData.getAll('resetEnabled'));
  const unlockEnabled = switchValue(formData.getAll('unlockEnabled'));
  if (resetEnabled === null || unlockEnabled === null) {
    return { error: t('invalid') };
  }
  try {
    // The canonical writer re-proves current group authority under the Access lock on every save, then commits
    // each changed setting with its actor-attributed audit event in the same transaction.
    await setPayrollCorrectionControls(s, { resetEnabled, unlockEnabled });
  } catch (error) {
    return { error: t(error instanceof TenantSettingError && error.reason === 'not_group_admin' ? 'readOnly' : 'failed') };
  }
  revalidatePath('/payroll', 'layout');
  return { saved: true };
}
