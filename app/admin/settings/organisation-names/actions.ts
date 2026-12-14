'use server';
import { getSession } from '@/lib/session';
import { OrganisationNamesError, saveOrganisationNames } from '@/core/organisation-names';
import { locales } from '@/i18n/config';
import { ORGANISATION_TERMS } from '@/lib/organisation-names';

export type OrganisationNamesResult = {
  status: 'idle' | 'saved' | 'unchanged' | 'invalid' | 'stale' | 'forbidden' | 'readOnly' | 'unavailable';
  revision?: string;
};

/**
 * Board 0364a272. Saves the names and answers with a value; the form reloads the whole document after a change,
 * because every catalogue the frame holds was filled with the old names. No revalidatePath (ADR 0181 rule 4).
 */
export async function saveOrganisationNamesAction(_previous: OrganisationNamesResult, form: FormData): Promise<OrganisationNamesResult> {
  const ctx = await getSession();
  const names: Record<string, Record<string, string>> = {};
  for (const locale of locales) for (const term of ORGANISATION_TERMS) {
    const value = form.get(`${locale}:${term}`);
    if (typeof value === 'string') (names[locale] ??= {})[term] = value;
  }
  try {
    const saved = await saveOrganisationNames(ctx, { revision: String(form.get('revision') ?? ''), names });
    return { status: saved.changed ? 'saved' : 'unchanged', revision: saved.revision };
  } catch (error) {
    if (error instanceof OrganisationNamesError) {
      if (error.reason === 'not_admin' || error.reason === 'not_group_admin') return { status: 'forbidden' };
      if (error.reason === 'read_only') return { status: 'readOnly' };
      return { status: error.reason };
    }
    // setTenantSetting re-checks app.is_group_admin() inside the transaction: a grant removed since sign-in.
    if (error instanceof Error && error.name === 'TenantSettingError') return { status: 'forbidden' };
    return { status: 'unavailable' };
  }
}
